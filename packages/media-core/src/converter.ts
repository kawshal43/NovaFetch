import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  type AudioCodec,
  type ConversionOptions,
  type HardwareProbeReport,
  type MediaProbeResult,
  type VideoCodec,
  clampFilenameForDirectory,
  resolveCollisionFilename,
  sanitizeFilename,
} from '@novafetch/shared';
import {
  CONTAINER_COMPATIBILITY_MATRIX,
  type StandardVideoComplianceReport,
  canRemuxLosslessly,
  isAudioOnlyFormat,
  validateConversionOptions,
} from './compatibility.js';
import { probeMediaFile } from './probe.js';

export interface ConversionProgressEvent {
  progress: number; // 0..100
  fps: number;
  speedRatio: number;
  etaSec: number | null;
  outTimeSec: number;
}

export interface ConversionResult {
  outputPath: string;
  encoderUsed: string;
  hardwareAccelerated: boolean;
  fallbackReason: string | null;
  probe: MediaProbeResult;
  wasRemuxed: boolean;
}

export interface RunConversionParams {
  jobId: string;
  ffmpegPath: string;
  ffprobePath: string;
  inputPath: string;
  outputDir: string;
  outputFilename?: string;
  options: ConversionOptions;
  hwReport: HardwareProbeReport;
  onProgress?: (ev: ConversionProgressEvent) => void;
  onSpawned?: (proc: ChildProcess) => void;
  signal?: AbortSignal;
}

const SOFTWARE_VIDEO_ENCODER: Record<Exclude<VideoCodec, 'copy'>, string> = {
  h264: 'libx264',
  hevc: 'libx265',
  av1: 'libsvtav1',
  vp8: 'libvpx',
  vp9: 'libvpx-vp9',
  mpeg2: 'mpeg2video',
  prores: 'prores_ks',
  dnxhd: 'dnxhd',
  dnxhr: 'dnxhd',
};

const AUDIO_ENCODER_MAP: Record<AudioCodec, string> = {
  copy: 'copy',
  aac: 'aac',
  mp3: 'libmp3lame',
  opus: 'libopus',
  vorbis: 'libvorbis',
  flac: 'flac',
  pcm_s16le: 'pcm_s16le',
  pcm_s24le: 'pcm_s24le',
  pcm_s24be: 'pcm_s24be',
};

const FORMAT_MUXER_OVERRIDE: Partial<Record<string, string>> = {
  ts: 'mpegts',
  m4a: 'ipod',
  m4v: 'mp4',
  aac: 'adts',
  opus: 'ogg',
  aiff: 'aiff',
};

function selectVideoEncoder(
  codec: VideoCodec,
  pref: ConversionOptions['hardwareAccel'],
  hwReport: HardwareProbeReport,
): { ffmpegEncoder: string; hardwareAccelerated: boolean; fallbackSoftwareEncoder?: string } {
  if (codec === 'copy') {
    return { ffmpegEncoder: 'copy', hardwareAccelerated: false };
  }
  const sw = SOFTWARE_VIDEO_ENCODER[codec];
  const hw = hwReport.availableHardwareCodecs[codec];

  if ((pref === 'auto' || pref === 'hardware') && hw) {
    return { ffmpegEncoder: hw, hardwareAccelerated: true, fallbackSoftwareEncoder: sw };
  }
  return { ffmpegEncoder: sw, hardwareAccelerated: false };
}

function buildFilterGraph(options: ConversionOptions, isBroadcastMxf: boolean): string[] {
  const filters: string[] = [];

  if (options.resolution && options.resolution !== 'original') {
    const m = options.resolution.match(/^(\d+)x(\d+)$/);
    if (m) {
      const w = Number(m[1]);
      const h = Number(m[2]);
      if (isBroadcastMxf) {
        // Exact raster with letterbox/pillarbox preserving aspect ratio
        filters.push(`scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`);
      } else {
        // Keep aspect ratio with even dimensions for H.264/HEVC/NVENC compatibility
        filters.push(`scale='min(${w},iw)':'min(${h},ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`);
      }
    }
  } else if (options.aspectRatio && options.aspectRatio !== 'original') {
    filters.push(`setdar=${options.aspectRatio.replace(':', '/')}`);
  }

  if (options.fps && options.fps !== 'original') {
    filters.push(`fps=${options.fps}`);
  }

  return filters;
}

export function buildFfmpegArgs(params: {
  inputPath: string;
  tempOutputPath: string;
  options: ConversionOptions;
  probe: MediaProbeResult;
  videoEncoder: string;
  hardwareAccelerated: boolean;
  audioEncoder: string;
}): string[] {
  const { inputPath, tempOutputPath, options, probe, videoEncoder, hardwareAccelerated, audioEncoder } = params;
  const rule = CONTAINER_COMPATIBILITY_MATRIX[options.outputFormat];
  const audioOnly = rule.audioOnly || Boolean(options.audioOnly);

  const args: string[] = [
    '-hide_banner',
    '-y',
    '-loglevel', 'error',
    '-progress', 'pipe:1',
    '-nostats',
    '-i', inputPath,
  ];

  // Stream mapping (explicitly reference probed stream indices so album art / attached_pic is never mapped as video)
  const resolvedAudioStream = (() => {
    if (options.audioLanguage) {
      const lang = options.audioLanguage.trim().toLowerCase();
      const matched = probe.streams.find(
        (s) => s.codecType === 'audio' && s.language?.toLowerCase() === lang,
      );
      if (matched) return matched;
    }
    return probe.audioStream;
  })();

  if (audioOnly) {
    args.push('-vn');
    if (resolvedAudioStream) {
      args.push('-map', `0:${resolvedAudioStream.index}`);
    } else {
      args.push('-map', '0:a:0');
    }
  } else {
    if (probe.videoStream) {
      args.push('-map', `0:${probe.videoStream.index}`);
    } else {
      args.push('-map', '0:v:0');
    }
    if (resolvedAudioStream) {
      args.push('-map', `0:${resolvedAudioStream.index}`);
    }
    const hasSubtitles = probe.streams.some((s) => s.codecType === 'subtitle');
    if (
      options.subtitleMode === 'embed' &&
      hasSubtitles &&
      options.outputFormat !== 'mxf' &&
      options.outputFormat !== 'avi'
    ) {
      args.push('-map', '0:s?');
      const subCodec =
        options.outputFormat === 'mp4' || options.outputFormat === 'mov' || options.outputFormat === 'm4v'
          ? 'mov_text'
          : options.outputFormat === 'webm'
            ? 'webvtt'
            : options.outputFormat === 'ts'
              ? 'copy'
              : 'srt';
      args.push('-c:s', subCodec);
    } else {
      args.push('-sn');
    }
  }

  // Video encoding parameters
  if (!audioOnly) {
    const isMxf = options.outputFormat === 'mxf';
    const filters = buildFilterGraph(options, isMxf);
    if (videoEncoder === 'copy' && filters.length === 0 && !options.constantFrameRate) {
      args.push('-c:v', 'copy');
    } else {
      const effectiveEnc = videoEncoder === 'copy' ? 'libx264' : videoEncoder;
      const isH264Enc =
        effectiveEnc === 'libx264' ||
        effectiveEnc === 'h264_nvenc' ||
        effectiveEnc === 'h264_qsv' ||
        effectiveEnc === 'h264_amf' ||
        effectiveEnc === 'h264_videotoolbox';

      // yuv420p requires even width/height; guard odd-dimension sources without altering normal even resolutions
      if (
        isH264Enc &&
        (!options.resolution || options.resolution === 'original') &&
        probe.videoStream?.width &&
        probe.videoStream?.height &&
        (probe.videoStream.width % 2 !== 0 || probe.videoStream.height % 2 !== 0)
      ) {
        filters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
      }

      args.push('-c:v', effectiveEnc);
      if (filters.length > 0) {
        args.push('-vf', filters.join(','));
      }
      if (options.constantFrameRate) {
        args.push('-fps_mode', 'cfr');
      } else if (!options.fps || options.fps === 'original') {
        args.push('-fps_mode', 'passthrough');
      }

      if (effectiveEnc === 'prores_ks') {
        const profileNum = options.proresProfile === 'proxy' ? '0' : options.proresProfile === 'lt' ? '1' : options.proresProfile === 'hq' ? '3' : '2';
        args.push('-profile:v', profileNum, '-pix_fmt', 'yuv422p10le');
      } else if (effectiveEnc === 'dnxhd') {
        if (options.videoCodec === 'dnxhr') {
          const dnxProfile = options.dnxhdProfile || 'dnxhr_hq';
          const dnxPixFmt =
            dnxProfile === 'dnxhr_hqx'
              ? 'yuv422p10le'
              : dnxProfile === 'dnxhr_444'
                ? 'yuv444p10le'
                : 'yuv422p';
          args.push('-profile:v', dnxProfile, '-pix_fmt', dnxPixFmt);
        } else {
          // Strict SMPTE DNxHD profile matching 1080p or 720p raster & frame rate
          const res =
            options.resolution && options.resolution !== 'original'
              ? options.resolution
              : probe.videoStream
                ? `${probe.videoStream.width}x${probe.videoStream.height}`
                : '1920x1080';
          const targetFps =
            typeof options.fps === 'number' ? options.fps : Math.round(probe.videoStream?.fps ?? 25);
          const defaultBitrate =
            res === '1280x720'
              ? targetFps >= 50
                ? '110M'
                : '90M'
              : targetFps >= 29
                ? '145M'
                : '120M';
          const bitrate = options.videoBitrateKbps ? `${options.videoBitrateKbps}k` : defaultBitrate;
          args.push('-b:v', bitrate, '-pix_fmt', 'yuv422p');
        }
      } else if (effectiveEnc === 'mpeg2video' && isMxf) {
        const br = options.videoBitrateKbps ? `${options.videoBitrateKbps}k` : '50000k';
        args.push(
          '-pix_fmt', 'yuv422p',
          '-b:v', br,
          '-minrate', br,
          '-maxrate', br,
          '-bufsize', '17825792',
          '-g', '12',
          '-bf', '2',
        );
      } else if (hardwareAccelerated) {
        // Intel QSV requires nv12 pixel format; other hardware encoders use yuv420p
        args.push('-pix_fmt', effectiveEnc.endsWith('_qsv') ? 'nv12' : 'yuv420p');
        if (effectiveEnc.endsWith('_nvenc')) {
          const preset = options.encoderPreset && /^p[1-7]$/.test(options.encoderPreset) ? options.encoderPreset : 'p4';
          args.push('-preset', preset);
          if (options.videoBitrateKbps) {
            args.push('-b:v', `${options.videoBitrateKbps}k`);
          } else {
            const cq = options.crf ?? 22;
            args.push('-rc', 'vbr', '-cq', String(cq), '-b:v', '0');
          }
        } else if (effectiveEnc.endsWith('_qsv')) {
          args.push('-preset', 'medium');
          if (options.videoBitrateKbps) {
            args.push('-b:v', `${options.videoBitrateKbps}k`);
          } else {
            args.push('-global_quality', String(options.crf ?? 22));
          }
        } else if (effectiveEnc.endsWith('_amf')) {
          args.push('-quality', 'balanced');
          if (options.videoBitrateKbps) {
            args.push('-b:v', `${options.videoBitrateKbps}k`);
          } else {
            const rawCrf = options.crf ?? 22;
            // av1_amf uses 0..255 qindex scale whereas h264_amf/hevc_amf use 0..51 QP
            const qp = String(effectiveEnc === 'av1_amf' ? Math.min(255, Math.round(rawCrf * 5)) : rawCrf);
            args.push('-rc', 'cqp', '-qp_i', qp, '-qp_p', qp);
          }
        } else if (effectiveEnc.endsWith('_videotoolbox')) {
          if (options.videoBitrateKbps) {
            args.push('-b:v', `${options.videoBitrateKbps}k`);
          } else {
            const crf = options.crf ?? 22;
            const qv = Math.max(15, Math.min(95, Math.round(100 - crf * 1.6)));
            args.push('-q:v', String(qv));
          }
        }
      } else {
        // Software encoders
        args.push('-pix_fmt', 'yuv420p');
        if (effectiveEnc === 'libx264' || effectiveEnc === 'libx265') {
          const swPreset = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'].includes(options.encoderPreset ?? '')
            ? options.encoderPreset!
            : 'medium';
          args.push('-preset', swPreset);
          if (options.videoBitrateKbps) {
            args.push('-b:v', `${options.videoBitrateKbps}k`);
          } else {
            args.push('-crf', String(options.crf ?? (effectiveEnc === 'libx265' ? 26 : 20)));
          }
        } else if (effectiveEnc === 'libsvtav1') {
          const svtPresetMap: Record<string, string> = {
            ultrafast: '10',
            superfast: '9',
            veryfast: '8',
            faster: '7',
            fast: '7',
            medium: '6',
            slow: '4',
            slower: '3',
            veryslow: '2',
          };
          const svtPreset = svtPresetMap[options.encoderPreset ?? ''] ?? '6';
          if (options.videoBitrateKbps) {
            args.push('-preset', svtPreset, '-b:v', `${options.videoBitrateKbps}k`);
          } else {
            args.push('-preset', svtPreset, '-crf', String(options.crf ?? 30));
          }
        } else if (effectiveEnc === 'libvpx-vp9') {
          if (options.videoBitrateKbps) {
            args.push('-b:v', `${options.videoBitrateKbps}k`);
          } else {
            args.push('-crf', String(options.crf ?? 30), '-b:v', '0');
          }
        } else if (effectiveEnc === 'libvpx') {
          // VP8 requires a non-zero target bitrate ceiling when using -crf (passing -b:v 0 crushes VP8 to ~256 kbps)
          if (options.videoBitrateKbps) {
            args.push('-b:v', `${options.videoBitrateKbps}k`);
          } else {
            args.push('-crf', String(options.crf ?? 22), '-b:v', '2500k');
          }
        } else if (options.videoBitrateKbps) {
          args.push('-b:v', `${options.videoBitrateKbps}k`);
        }
      }

      if (
        options.outputFormat === 'mp4' &&
        (effectiveEnc === 'libx264' ||
          effectiveEnc === 'h264_nvenc' ||
          effectiveEnc === 'h264_qsv' ||
          effectiveEnc === 'h264_amf' ||
          effectiveEnc === 'h264_videotoolbox')
      ) {
        args.push('-tag:v', 'avc1');
      }

      // Tag HEVC as hvc1 in MP4/MOV/M4V across all encoders (NVIDIA/Intel/AMD/CPU/Apple) for QuickTime/Apple playback
      if (
        (options.outputFormat === 'mp4' || options.outputFormat === 'mov' || options.outputFormat === 'm4v') &&
        (effectiveEnc === 'libx265' ||
          effectiveEnc === 'hevc_nvenc' ||
          effectiveEnc === 'hevc_qsv' ||
          effectiveEnc === 'hevc_amf' ||
          effectiveEnc === 'hevc_videotoolbox')
      ) {
        args.push('-tag:v', 'hvc1');
      }
    }
  }

  // Audio encoding parameters
  if (probe.audioStream || audioOnly) {
    args.push('-c:a', audioEncoder);
    if (audioEncoder !== 'copy') {
      const isPcm = audioEncoder.startsWith('pcm_') || audioEncoder === 'flac';
      if (!isPcm && options.audioBitrateKbps) {
        args.push('-b:a', `${options.audioBitrateKbps}k`);
      }
      if (options.sampleRate) {
        args.push('-ar', String(options.sampleRate));
      } else if (options.outputFormat === 'mxf') {
        args.push('-ar', '48000');
      }
      if (options.channels) {
        args.push('-ac', String(options.channels));
      }
    }
  }

  // Fast-start MP4/MOV atom for web playback
  if (options.fastStart && rule.supportsFastStart) {
    args.push('-movflags', '+faststart');
  }

  // Explicit muxer when temp filename or format needs it
  const muxer = FORMAT_MUXER_OVERRIDE[options.outputFormat];
  if (muxer) {
    args.push('-f', muxer);
  }

  args.push(tempOutputPath);
  return args;
}

function executeFfmpeg(
  ffmpegPath: string,
  args: string[],
  durationSec: number,
  onProgress?: (ev: ConversionProgressEvent) => void,
  onSpawned?: (proc: ChildProcess) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Conversion cancelled'));
      return;
    }

    const proc = spawn(ffmpegPath, args, { shell: false, windowsHide: true });
    proc.stdin?.on('error', () => {
      // Ignore EPIPE when FFmpeg exits before 'q\n' flushes
    });
    onSpawned?.(proc);

    let stderrBuf = '';
    let stdoutBuf = '';
    let currentFps = 0;
    let currentSpeed = 0;
    let cancelled = false;

    const onAbort = () => {
      cancelled = true;
      try {
        proc.stdin?.write('q\n');
      } catch {}
      setTimeout(() => {
        if (proc.exitCode === null) {
          try {
            proc.kill('SIGKILL');
          } catch {}
        }
      }, 2000);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 16000) stderrBuf = stderrBuf.slice(-16000);
    });

    proc.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';

      for (const line of lines) {
        const eq = line.indexOf('=');
        if (eq < 0) continue;
        const key = line.slice(0, eq).trim();
        const val = line.slice(eq + 1).trim();

        if (key === 'fps') {
          const parsed = Number(val);
          if (Number.isFinite(parsed)) currentFps = parsed;
        } else if (key === 'speed') {
          const parsed = Number(val.replace(/x$/i, ''));
          if (Number.isFinite(parsed)) currentSpeed = parsed;
        } else if (key === 'out_time_us') {
          const rawUs = Number(val);
          if (Number.isFinite(rawUs) && rawUs >= 0) {
            const outTimeSec = rawUs / 1_000_000;
            const pct = durationSec > 0 ? Math.min(99.5, Math.max(0, (outTimeSec / durationSec) * 100)) : 0;
            const remaining = durationSec > 0 && currentSpeed > 0.01 ? Math.max(0, (durationSec - outTimeSec) / currentSpeed) : null;
            onProgress?.({
              progress: Math.round(pct * 10) / 10,
              fps: currentFps,
              speedRatio: currentSpeed,
              etaSec: remaining !== null ? Math.ceil(remaining) : null,
              outTimeSec,
            });
          }
        }
      }
    });

    proc.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });

    proc.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (cancelled) {
        reject(new Error('Conversion cancelled'));
      } else if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderrBuf.trim() || 'unknown error'}`));
      }
    });
  });
}

export async function runMediaConversion(params: RunConversionParams): Promise<ConversionResult> {
  const { jobId, ffmpegPath, ffprobePath, inputPath, outputDir, options, hwReport, onProgress, onSpawned, signal } = params;

  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input media file does not exist: ${inputPath}`);
  }
  fs.mkdirSync(outputDir, { recursive: true });

  const probe = await probeMediaFile(ffprobePath, inputPath);
  const validation = validateConversionOptions(options, probe, hwReport);
  if (!validation.valid) {
    const msg = validation.issues.filter((i) => i.severity === 'error').map((i) => i.message).join(' ');
    throw new Error(`Invalid conversion configuration: ${msg}`);
  }

  const rule = CONTAINER_COMPATIBILITY_MATRIX[options.outputFormat];
  const audioOnly = rule.audioOnly || Boolean(options.audioOnly);

  // Determine target codecs using mode (original / smart / custom)
  let wasRemuxed = false;
  let desiredVideoCodec: VideoCodec = options.videoCodec ?? rule.defaultVideoCodec ?? 'h264';
  let desiredAudioCodec: AudioCodec = options.audioCodec ?? rule.defaultAudioCodec;

  const hasFilters = Boolean(
    (options.resolution && options.resolution !== 'original') ||
    (options.aspectRatio && options.aspectRatio !== 'original') ||
    (options.fps && options.fps !== 'original') ||
    options.constantFrameRate,
  );

  if (options.mode === 'original') {
    // Original mode preserves downloaded file as-is without re-encoding
    const targetName = params.outputFilename
      ? sanitizeFilename(params.outputFilename)
      : path.basename(inputPath);
    const finalName = resolveCollisionFilename(
      clampFilenameForDirectory(outputDir, targetName),
      (cand) => fs.existsSync(path.join(outputDir, cand)),
    );
    const finalPath = path.join(outputDir, finalName);
    if (path.resolve(inputPath) !== path.resolve(finalPath)) {
      fs.copyFileSync(inputPath, finalPath);
    }
    return {
      outputPath: finalPath,
      encoderUsed: 'original (passthrough)',
      hardwareAccelerated: false,
      fallbackReason: null,
      probe,
      wasRemuxed: true,
    };
  }

  if (options.mode === 'smart' && !hasFilters) {
    const remux = canRemuxLosslessly(probe, options.outputFormat);
    const srcVCodec = probe.videoStream?.codecName.toLowerCase() ?? '';
    const srcPixFmt = probe.videoStream?.pixFmt?.toLowerCase() ?? '';
    const srcACodec = probe.audioStream?.codecName.toLowerCase() ?? '';
    const requestedExplicitVideo = Boolean(options.videoCodec && options.videoCodec !== 'copy');
    const requestedExplicitAudio = Boolean(options.audioCodec && options.audioCodec !== 'copy');

    const videoMatchesExplicit =
      !requestedExplicitVideo ||
      (options.videoCodec === 'h264'
        ? srcVCodec === 'h264' && (srcPixFmt === '' || srcPixFmt === 'yuv420p' || srcPixFmt === 'yuvj420p')
        : srcVCodec === options.videoCodec || (options.videoCodec === 'mpeg2' && srcVCodec === 'mpeg2video'));
    const audioMatchesExplicit = !requestedExplicitAudio || !probe.audioStream || srcACodec === options.audioCodec;

    if (!audioOnly && remux.canRemuxVideo && videoMatchesExplicit) {
      desiredVideoCodec = 'copy';
      wasRemuxed = true;
    } else if (!audioOnly && desiredVideoCodec === 'copy') {
      desiredVideoCodec = rule.defaultVideoCodec ?? 'h264';
    }
    if (remux.canRemuxAudio && audioMatchesExplicit) {
      desiredAudioCodec = 'copy';
      if (audioOnly) wasRemuxed = true;
    } else if (desiredAudioCodec === 'copy') {
      desiredAudioCodec = rule.defaultAudioCodec;
    }
  }

  // Never allow videoCodec='copy' with filters
  if (!audioOnly && desiredVideoCodec === 'copy' && hasFilters) {
    desiredVideoCodec = rule.defaultVideoCodec ?? 'h264';
    wasRemuxed = false;
  }

  const videoChoice = audioOnly
    ? { ffmpegEncoder: 'none', hardwareAccelerated: false }
    : selectVideoEncoder(desiredVideoCodec, options.hardwareAccel, hwReport);
  const audioEncoder = AUDIO_ENCODER_MAP[desiredAudioCodec];

  // Prepare safe staging output path on same volume for atomic rename
  // Only strip trailing extension if it is an actual media container extension (preserves dotted titles like "Node.js v24.10")
  const KNOWN_MEDIA_EXT_RE = /\.(mp4|mkv|mov|webm|avi|m4v|mxf|ts|flv|wmv|ogv|3gp|mp3|wav|aac|m4a|flac|ogg|opus|aiff|aif)$/i;
  const baseStem = params.outputFilename
    ? params.outputFilename.replace(KNOWN_MEDIA_EXT_RE, '')
    : path.basename(inputPath, path.extname(inputPath));
  const rawFinalName = clampFilenameForDirectory(outputDir, `${baseStem}.${options.outputFormat}`);
  const finalName = resolveCollisionFilename(rawFinalName, (cand) => fs.existsSync(path.join(outputDir, cand)));
  const finalPath = path.join(outputDir, finalName);
  const tempOutputPath = path.join(outputDir, `.novafetch-conv-${sanitizeFilename(jobId)}.${options.outputFormat}`);

  let encoderUsed = audioOnly ? audioEncoder : videoChoice.ffmpegEncoder;
  let hardwareAccelerated = videoChoice.hardwareAccelerated;
  let fallbackReason: string | null = null;

  try {
    const args = buildFfmpegArgs({
      inputPath,
      tempOutputPath,
      options: { ...options, videoCodec: desiredVideoCodec, audioCodec: desiredAudioCodec },
      probe,
      videoEncoder: videoChoice.ffmpegEncoder,
      hardwareAccelerated,
      audioEncoder,
    });

    try {
      await executeFfmpeg(ffmpegPath, args, probe.durationSec, onProgress, onSpawned, signal);
    } catch (firstErr) {
      // Automatic CPU software fallback if hardware encoder failed at runtime
      if (
        !signal?.aborted &&
        hardwareAccelerated &&
        options.allowCpuFallback &&
        videoChoice.fallbackSoftwareEncoder
      ) {
        fs.rmSync(tempOutputPath, { force: true });
        fallbackReason = `Hardware encoder ${videoChoice.ffmpegEncoder} failed (${firstErr instanceof Error ? firstErr.message.slice(0, 140) : 'runtime error'}); fell back to CPU ${videoChoice.fallbackSoftwareEncoder}`;
        hardwareAccelerated = false;
        encoderUsed = videoChoice.fallbackSoftwareEncoder;

        const swArgs = buildFfmpegArgs({
          inputPath,
          tempOutputPath,
          options: { ...options, videoCodec: desiredVideoCodec, audioCodec: desiredAudioCodec },
          probe,
          videoEncoder: videoChoice.fallbackSoftwareEncoder,
          hardwareAccelerated: false,
          audioEncoder,
        });
        await executeFfmpeg(ffmpegPath, swArgs, probe.durationSec, onProgress, onSpawned, signal);
      } else {
        throw firstErr;
      }
    }

    // Verify converted output with FFprobe BEFORE atomic finalization
    if (!fs.existsSync(tempOutputPath) || fs.statSync(tempOutputPath).size === 0) {
      throw new Error('Converted output file is empty or missing');
    }
    const outProbe = await probeMediaFile(ffprobePath, tempOutputPath);
    if (outProbe.streams.length === 0) {
      throw new Error('Converted output failed FFprobe validation (no media streams found)');
    }

    // Atomic finalization
    fs.renameSync(tempOutputPath, finalPath);
    onProgress?.({ progress: 100, fps: 0, speedRatio: 0, etaSec: 0, outTimeSec: outProbe.durationSec });

    return {
      outputPath: finalPath,
      encoderUsed,
      hardwareAccelerated,
      fallbackReason,
      probe: outProbe,
      wasRemuxed: wasRemuxed && encoderUsed === 'copy',
    };
  } catch (err) {
    fs.rmSync(tempOutputPath, { force: true });
    throw err;
  }
}

export function buildStandardH264Mp4Options(params: {
  compliance: StandardVideoComplianceReport;
  hardwareAccel: ConversionOptions['hardwareAccel'];
  allowCpuFallback: boolean;
  outputDir: string;
  outputFilename?: string;
}): ConversionOptions {
  return {
    mode: 'custom',
    presetId: 'max-compatibility',
    outputFormat: 'mp4',
    videoCodec: params.compliance.needsVideoEncode ? 'h264' : 'copy',
    audioCodec: params.compliance.needsAudioEncode ? 'aac' : 'copy',
    resolution: 'original',
    fps: 'original',
    crf: 18,
    audioBitrateKbps: 192,
    encoderPreset: 'fast',
    fastStart: true,
    hardwareAccel: params.hardwareAccel,
    allowCpuFallback: params.allowCpuFallback,
    keepOriginal: false,
    outputDir: params.outputDir,
    outputFilename: params.outputFilename,
  };
}

export function isOutputFormatAudioOnly(fmt: ConversionOptions['outputFormat']): boolean {
  return isAudioOnlyFormat(fmt);
}
