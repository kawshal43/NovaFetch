import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  EncoderCapability,
  GpuVendor,
  HardwareProbeReport,
  MediaProbeResult,
  ProbeStreamInfo,
  VideoCodec,
} from '@novafetch/shared';

const execFileAsync = promisify(execFile);

interface EncoderCandidate {
  ffmpegName: string;
  codec: VideoCodec;
  vendor: GpuVendor;
  hardware: boolean;
}

const ENCODER_CANDIDATES: readonly EncoderCandidate[] = [
  // NVIDIA NVENC
  { ffmpegName: 'h264_nvenc', codec: 'h264', vendor: 'nvidia', hardware: true },
  { ffmpegName: 'hevc_nvenc', codec: 'hevc', vendor: 'nvidia', hardware: true },
  { ffmpegName: 'av1_nvenc', codec: 'av1', vendor: 'nvidia', hardware: true },
  // Intel Quick Sync Video
  { ffmpegName: 'h264_qsv', codec: 'h264', vendor: 'intel', hardware: true },
  { ffmpegName: 'hevc_qsv', codec: 'hevc', vendor: 'intel', hardware: true },
  { ffmpegName: 'av1_qsv', codec: 'av1', vendor: 'intel', hardware: true },
  // AMD AMF
  { ffmpegName: 'h264_amf', codec: 'h264', vendor: 'amd', hardware: true },
  { ffmpegName: 'hevc_amf', codec: 'hevc', vendor: 'amd', hardware: true },
  { ffmpegName: 'av1_amf', codec: 'av1', vendor: 'amd', hardware: true },
  // CPU Software encoders (always present as universal fallback on any PC)
  { ffmpegName: 'libx264', codec: 'h264', vendor: 'cpu', hardware: false },
  { ffmpegName: 'libx265', codec: 'hevc', vendor: 'cpu', hardware: false },
  { ffmpegName: 'libsvtav1', codec: 'av1', vendor: 'cpu', hardware: false },
  { ffmpegName: 'libvpx', codec: 'vp8', vendor: 'cpu', hardware: false },
  { ffmpegName: 'libvpx-vp9', codec: 'vp9', vendor: 'cpu', hardware: false },
  { ffmpegName: 'mpeg2video', codec: 'mpeg2', vendor: 'cpu', hardware: false },
  { ffmpegName: 'prores_ks', codec: 'prores', vendor: 'cpu', hardware: false },
  { ffmpegName: 'dnxhd', codec: 'dnxhd', vendor: 'cpu', hardware: false },
  { ffmpegName: 'dnxhd', codec: 'dnxhr', vendor: 'cpu', hardware: false },
];

function parseFrameRate(raw?: string): number | undefined {
  if (!raw || raw === '0/0') return undefined;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 1000) / 1000;
    }
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export async function probeMediaFile(ffprobePath: string, filePath: string): Promise<MediaProbeResult> {
  const { stdout } = await execFileAsync(
    ffprobePath,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: 30000, maxBuffer: 10 * 1024 * 1024 },
  );

  const raw = JSON.parse(stdout) as {
    format?: { format_name?: string; duration?: string; size?: string; bit_rate?: string };
    streams?: Array<Record<string, unknown>>;
  };

  const streams: ProbeStreamInfo[] = (raw.streams ?? []).map((s, i) => {
    const codecType = String(s.codec_type ?? 'other');
    const normalizedType: ProbeStreamInfo['codecType'] =
      codecType === 'video' || codecType === 'audio' || codecType === 'subtitle' || codecType === 'data'
        ? codecType
        : 'other';
    const tags = (s.tags ?? {}) as Record<string, unknown>;
    return {
      index: typeof s.index === 'number' ? s.index : i,
      codecType: normalizedType,
      codecName: String(s.codec_name ?? 'unknown'),
      width: typeof s.width === 'number' ? s.width : undefined,
      height: typeof s.height === 'number' ? s.height : undefined,
      fps: parseFrameRate(String(s.avg_frame_rate ?? s.r_frame_rate ?? '')),
      bitRate: s.bit_rate ? Number(s.bit_rate) : undefined,
      sampleRate: s.sample_rate ? Number(s.sample_rate) : undefined,
      channels: typeof s.channels === 'number' ? s.channels : undefined,
      sampleFmt: s.sample_fmt ? String(s.sample_fmt) : undefined,
      pixFmt: s.pix_fmt ? String(s.pix_fmt) : undefined,
      language: tags.language ? String(tags.language) : undefined,
    };
  });

  const videoStream = streams.find((s) => s.codecType === 'video' && s.codecName !== 'mjpeg' && s.codecName !== 'png')
    ?? streams.find((s) => s.codecType === 'video');
  const audioStream = streams.find((s) => s.codecType === 'audio');

  return {
    filePath,
    formatName: raw.format?.format_name ?? 'unknown',
    durationSec: Number(raw.format?.duration ?? 0) || 0,
    sizeBytes: Number(raw.format?.size ?? 0) || 0,
    bitRate: Number(raw.format?.bit_rate ?? 0) || 0,
    streams,
    videoStream,
    audioStream,
  };
}

async function getToolVersion(binPath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(binPath, ['-version'], { timeout: 10000 });
    return stdout.split(/\r?\n/)[0]?.trim() ?? 'unknown';
  } catch {
    return 'unavailable';
  }
}

async function detectWindowsGpus(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_VideoController).Name'],
      { timeout: 8000 },
    );
    return stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function testEncoderActuallyWorks(ffmpegPath: string, ffmpegName: string): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'lavfi',
        '-i', 'color=c=black:s=256x144:d=0.08:r=25',
        '-frames:v', '2',
        '-pix_fmt', 'yuv420p',
        '-c:v', ffmpegName,
        '-f', 'null',
        '-',
      ],
      { timeout: 8000 },
    );
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    let friendly = 'Not supported by installed GPU or driver on this PC';
    if (/cannot load|nvcuda|nvencodeapi/i.test(msg)) {
      friendly = 'NVIDIA driver / NVENC runtime not available on this PC';
    } else if (/qsv|mfx|vpl/i.test(msg)) {
      friendly = 'Intel Quick Sync (QSV) hardware not detected on this PC';
    } else if (/amf|amd/i.test(msg)) {
      friendly = 'AMD AMF hardware encoder not detected on this PC';
    } else if (/av1_nvenc/i.test(ffmpegName)) {
      friendly = 'AV1 NVENC requires NVIDIA RTX 40-series or newer GPU';
    }
    return { ok: false, latencyMs: Date.now() - start, error: friendly };
  }
}

export async function probeHardwareCapabilities(
  ffmpegPath: string,
  ffprobePath: string,
): Promise<HardwareProbeReport> {
  const [ffmpegVersion, ffprobeVersion, gpuDevices, encodersOut] = await Promise.all([
    getToolVersion(ffmpegPath),
    getToolVersion(ffprobePath),
    detectWindowsGpus(),
    execFileAsync(ffmpegPath, ['-hide_banner', '-encoders'], { timeout: 10000 })
      .then((r) => r.stdout)
      .catch(() => ''),
  ]);

  const compiledSet = new Set<string>();
  for (const line of encodersOut.split(/\r?\n/)) {
    const match = line.match(/^\s*[VASF.BDX]{6}\s+([a-zA-Z0-9_-]+)\s+/);
    if (match?.[1]) compiledSet.add(match[1]);
  }

  const encoders: EncoderCapability[] = [];
  const availableHardwareCodecs: Partial<Record<VideoCodec, string>> = {};

  for (const cand of ENCODER_CANDIDATES) {
    const compiled = compiledSet.has(cand.ffmpegName);
    if (!compiled) {
      encoders.push({ ...cand, compiled: false, verified: false, error: 'Not compiled in this FFmpeg build' });
      continue;
    }

    if (cand.hardware) {
      // Run an actual tiny encode test so we never falsely report an unsupported GPU encoder as working
      const res = await testEncoderActuallyWorks(ffmpegPath, cand.ffmpegName);
      encoders.push({
        ...cand,
        compiled: true,
        verified: res.ok,
        testLatencyMs: res.latencyMs,
        error: res.error,
      });
      if (res.ok && !availableHardwareCodecs[cand.codec]) {
        availableHardwareCodecs[cand.codec] = cand.ffmpegName;
      }
    } else {
      encoders.push({ ...cand, compiled: true, verified: true });
    }
  }

  // Pick preferred GPU vendor based on actually verified encoders
  let recommendedVendor: GpuVendor = 'cpu';
  for (const vendor of ['nvidia', 'intel', 'amd'] as const) {
    if (encoders.some((e) => e.vendor === vendor && e.verified)) {
      recommendedVendor = vendor;
      break;
    }
  }

  return {
    probedAt: new Date().toISOString(),
    ffmpegVersion,
    ffprobeVersion,
    gpuDevices,
    encoders,
    recommendedVendor,
    availableHardwareCodecs,
  };
}
