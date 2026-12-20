import {
  AUDIO_FORMATS,
  type AudioCodec,
  type AudioFormat,
  type ConversionOptions,
  type HardwareProbeReport,
  type MediaProbeResult,
  type OutputFormat,
  type VideoCodec,
  type VideoContainer,
} from '@novafetch/shared';

export interface ContainerRule {
  format: OutputFormat;
  audioOnly: boolean;
  allowedVideoCodecs: readonly VideoCodec[];
  allowedAudioCodecs: readonly AudioCodec[];
  defaultVideoCodec?: VideoCodec;
  defaultAudioCodec: AudioCodec;
  supportsFastStart: boolean;
  remuxableVideoCodecs: readonly string[];
  remuxableAudioCodecs: readonly string[];
}

export const CONTAINER_COMPATIBILITY_MATRIX: Record<OutputFormat, ContainerRule> = {
  mp4: {
    format: 'mp4',
    audioOnly: false,
    allowedVideoCodecs: ['copy', 'h264', 'hevc', 'av1', 'vp9', 'mpeg2'],
    allowedAudioCodecs: ['copy', 'aac', 'mp3', 'opus', 'flac'],
    defaultVideoCodec: 'h264',
    defaultAudioCodec: 'aac',
    supportsFastStart: true,
    remuxableVideoCodecs: ['h264', 'hevc', 'av1', 'vp9', 'mpeg4', 'mpeg2video'],
    remuxableAudioCodecs: ['aac', 'mp3', 'opus', 'alac', 'ac3', 'eac3'],
  },
  mkv: {
    format: 'mkv',
    audioOnly: false,
    allowedVideoCodecs: ['copy', 'h264', 'hevc', 'av1', 'vp8', 'vp9', 'mpeg2', 'prores', 'dnxhd', 'dnxhr'],
    allowedAudioCodecs: ['copy', 'aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le'],
    defaultVideoCodec: 'h264',
    defaultAudioCodec: 'aac',
    supportsFastStart: false,
    remuxableVideoCodecs: ['h264', 'hevc', 'av1', 'vp8', 'vp9', 'mpeg2video', 'mpeg4', 'prores', 'dnxhd'],
    remuxableAudioCodecs: ['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'ac3', 'eac3', 'dts'],
  },
  mov: {
    format: 'mov',
    audioOnly: false,
    allowedVideoCodecs: ['copy', 'h264', 'hevc', 'prores', 'dnxhd', 'dnxhr', 'mpeg2'],
    allowedAudioCodecs: ['copy', 'aac', 'mp3', 'pcm_s16le', 'pcm_s24le'],
    defaultVideoCodec: 'prores',
    defaultAudioCodec: 'pcm_s24le',
    supportsFastStart: true,
    remuxableVideoCodecs: ['h264', 'hevc', 'prores', 'dnxhd', 'mpeg2video'],
    remuxableAudioCodecs: ['aac', 'mp3', 'pcm_s16le', 'pcm_s24le', 'alac'],
  },
  webm: {
    format: 'webm',
    audioOnly: false,
    allowedVideoCodecs: ['copy', 'vp8', 'vp9', 'av1'],
    allowedAudioCodecs: ['copy', 'opus', 'vorbis'],
    defaultVideoCodec: 'vp9',
    defaultAudioCodec: 'opus',
    supportsFastStart: false,
    remuxableVideoCodecs: ['vp8', 'vp9', 'av1'],
    remuxableAudioCodecs: ['opus', 'vorbis'],
  },
  avi: {
    format: 'avi',
    audioOnly: false,
    allowedVideoCodecs: ['copy', 'h264', 'mpeg2'],
    allowedAudioCodecs: ['copy', 'mp3', 'pcm_s16le', 'aac'],
    defaultVideoCodec: 'mpeg2',
    defaultAudioCodec: 'mp3',
    supportsFastStart: false,
    remuxableVideoCodecs: ['h264', 'mpeg2video', 'mpeg4', 'mjpeg'],
    remuxableAudioCodecs: ['mp3', 'pcm_s16le', 'ac3'],
  },
  m4v: {
    format: 'm4v',
    audioOnly: false,
    allowedVideoCodecs: ['copy', 'h264', 'hevc'],
    allowedAudioCodecs: ['copy', 'aac'],
    defaultVideoCodec: 'h264',
    defaultAudioCodec: 'aac',
    supportsFastStart: true,
    remuxableVideoCodecs: ['h264', 'hevc'],
    remuxableAudioCodecs: ['aac', 'ac3'],
  },
  mxf: {
    format: 'mxf',
    audioOnly: false,
    allowedVideoCodecs: ['mpeg2', 'dnxhd', 'dnxhr'],
    allowedAudioCodecs: ['pcm_s16le', 'pcm_s24le'],
    defaultVideoCodec: 'mpeg2',
    defaultAudioCodec: 'pcm_s24le',
    supportsFastStart: false,
    remuxableVideoCodecs: ['mpeg2video', 'dnxhd'],
    remuxableAudioCodecs: ['pcm_s16le', 'pcm_s24le'],
  },
  ts: {
    format: 'ts',
    audioOnly: false,
    allowedVideoCodecs: ['copy', 'h264', 'hevc', 'mpeg2'],
    allowedAudioCodecs: ['copy', 'aac', 'mp3'],
    defaultVideoCodec: 'h264',
    defaultAudioCodec: 'aac',
    supportsFastStart: false,
    remuxableVideoCodecs: ['h264', 'hevc', 'mpeg2video'],
    remuxableAudioCodecs: ['aac', 'mp3', 'ac3'],
  },
  mp3: {
    format: 'mp3',
    audioOnly: true,
    allowedVideoCodecs: [],
    allowedAudioCodecs: ['copy', 'mp3'],
    defaultAudioCodec: 'mp3',
    supportsFastStart: false,
    remuxableVideoCodecs: [],
    remuxableAudioCodecs: ['mp3'],
  },
  wav: {
    format: 'wav',
    audioOnly: true,
    allowedVideoCodecs: [],
    allowedAudioCodecs: ['pcm_s16le', 'pcm_s24le'],
    defaultAudioCodec: 'pcm_s24le',
    supportsFastStart: false,
    remuxableVideoCodecs: [],
    remuxableAudioCodecs: ['pcm_s16le', 'pcm_s24le'],
  },
  aac: {
    format: 'aac',
    audioOnly: true,
    allowedVideoCodecs: [],
    allowedAudioCodecs: ['copy', 'aac'],
    defaultAudioCodec: 'aac',
    supportsFastStart: false,
    remuxableVideoCodecs: [],
    remuxableAudioCodecs: ['aac'],
  },
  m4a: {
    format: 'm4a',
    audioOnly: true,
    allowedVideoCodecs: [],
    allowedAudioCodecs: ['copy', 'aac'],
    defaultAudioCodec: 'aac',
    supportsFastStart: true,
    remuxableVideoCodecs: [],
    remuxableAudioCodecs: ['aac', 'alac'],
  },
  flac: {
    format: 'flac',
    audioOnly: true,
    allowedVideoCodecs: [],
    allowedAudioCodecs: ['copy', 'flac'],
    defaultAudioCodec: 'flac',
    supportsFastStart: false,
    remuxableVideoCodecs: [],
    remuxableAudioCodecs: ['flac'],
  },
  ogg: {
    format: 'ogg',
    audioOnly: true,
    allowedVideoCodecs: [],
    allowedAudioCodecs: ['copy', 'vorbis', 'opus'],
    defaultAudioCodec: 'vorbis',
    supportsFastStart: false,
    remuxableVideoCodecs: [],
    remuxableAudioCodecs: ['vorbis', 'opus'],
  },
  opus: {
    format: 'opus',
    audioOnly: true,
    allowedVideoCodecs: [],
    allowedAudioCodecs: ['copy', 'opus'],
    defaultAudioCodec: 'opus',
    supportsFastStart: false,
    remuxableVideoCodecs: [],
    remuxableAudioCodecs: ['opus'],
  },
  aiff: {
    format: 'aiff',
    audioOnly: true,
    allowedVideoCodecs: [],
    allowedAudioCodecs: ['pcm_s24be', 'pcm_s16le'],
    defaultAudioCodec: 'pcm_s24be',
    supportsFastStart: false,
    remuxableVideoCodecs: [],
    remuxableAudioCodecs: ['pcm_s16be', 'pcm_s24be'],
  },
};

export function isAudioOnlyFormat(format: OutputFormat): format is AudioFormat {
  return (AUDIO_FORMATS as readonly string[]).includes(format);
}

export function getCompatibleCodecsForFormat(format: OutputFormat): {
  videoCodecs: readonly VideoCodec[];
  audioCodecs: readonly AudioCodec[];
} {
  const rule = CONTAINER_COMPATIBILITY_MATRIX[format];
  return {
    videoCodecs: rule.allowedVideoCodecs,
    audioCodecs: rule.allowedAudioCodecs,
  };
}

export function canRemuxLosslessly(probe: MediaProbeResult, targetFormat: OutputFormat): {
  canRemuxVideo: boolean;
  canRemuxAudio: boolean;
  fullyRemuxable: boolean;
} {
  const rule = CONTAINER_COMPATIBILITY_MATRIX[targetFormat];
  const vCodec = probe.videoStream?.codecName.toLowerCase();
  const aCodec = probe.audioStream?.codecName.toLowerCase();

  if (rule.audioOnly) {
    const canRemuxAudio = Boolean(aCodec && rule.remuxableAudioCodecs.includes(aCodec));
    return { canRemuxVideo: false, canRemuxAudio, fullyRemuxable: canRemuxAudio };
  }

  const canRemuxVideo = !vCodec || rule.remuxableVideoCodecs.includes(vCodec);
  const canRemuxAudio = !aCodec || rule.remuxableAudioCodecs.includes(aCodec);
  return {
    canRemuxVideo,
    canRemuxAudio,
    fullyRemuxable: canRemuxVideo && canRemuxAudio,
  };
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export function validateConversionOptions(
  options: ConversionOptions,
  probe?: MediaProbeResult,
  hwReport?: HardwareProbeReport,
): { valid: boolean; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  const rule = CONTAINER_COMPATIBILITY_MATRIX[options.outputFormat];
  const isAudioOut = rule.audioOnly || Boolean(options.audioOnly);

  if (!isAudioOut && options.videoCodec && !rule.allowedVideoCodecs.includes(options.videoCodec)) {
    issues.push({
      severity: 'error',
      code: 'INCOMPATIBLE_VIDEO_CODEC',
      message: `Video codec "${options.videoCodec}" is not compatible with container "${options.outputFormat.toUpperCase()}". Allowed: ${rule.allowedVideoCodecs.join(', ')}.`,
    });
  }

  if (options.audioCodec && !rule.allowedAudioCodecs.includes(options.audioCodec)) {
    issues.push({
      severity: 'error',
      code: 'INCOMPATIBLE_AUDIO_CODEC',
      message: `Audio codec "${options.audioCodec}" is not compatible with "${options.outputFormat.toUpperCase()}". Allowed: ${rule.allowedAudioCodecs.join(', ')}.`,
    });
  }

  // Strict MXF broadcast rules
  if (options.outputFormat === 'mxf') {
    if (options.sampleRate && options.sampleRate !== 48000) {
      issues.push({
        severity: 'error',
        code: 'MXF_SAMPLE_RATE',
        message: 'MXF OP1a requires 48000 Hz PCM audio.',
      });
    }
  }

  // Strict DNxHD profile awareness
  if (!isAudioOut && options.videoCodec === 'dnxhd') {
    const res = options.resolution && options.resolution !== 'original'
      ? options.resolution
      : probe?.videoStream
        ? `${probe.videoStream.width}x${probe.videoStream.height}`
        : '1920x1080';
    if (res !== '1920x1080' && res !== '1280x720') {
      issues.push({
        severity: 'error',
        code: 'DNXHD_RESOLUTION',
        message: `DNxHD only supports strict 1920x1080 or 1280x720 SMPTE profiles (detected ${res}). Use DNxHR for arbitrary resolutions.`,
      });
    }
  }

  // Hardware-only mode check
  if (
    !isAudioOut &&
    options.hardwareAccel === 'hardware' &&
    !options.allowCpuFallback &&
    options.videoCodec &&
    options.videoCodec !== 'copy' &&
    hwReport
  ) {
    if (!hwReport.availableHardwareCodecs[options.videoCodec]) {
      issues.push({
        severity: 'error',
        code: 'HW_ENCODER_UNAVAILABLE',
        message: `Hardware acceleration is forced, CPU fallback is disabled, and no verified GPU encoder is available for ${options.videoCodec.toUpperCase()} on this PC.`,
      });
    }
  }

  // Honest quality advisories (upscaling / bitrate inflation)
  if (probe?.videoStream && options.resolution && options.resolution !== 'original') {
    const match = options.resolution.match(/^(\d+)x(\d+)$/);
    if (match && probe.videoStream.height && Number(match[2]) > probe.videoStream.height) {
      issues.push({
        severity: 'warning',
        code: 'UPSCALE_NOTICE',
        message: `Target resolution (${options.resolution}) exceeds source (${probe.videoStream.width}x${probe.videoStream.height}). Upscaling increases file size without restoring lost detail.`,
      });
    }
  }

  // Reject audio-only inputs targeted at video containers
  if (!isAudioOut && probe && !probe.videoStream) {
    issues.push({
      severity: 'error',
      code: 'NO_VIDEO_STREAM',
      message: `Input file contains no video stream and cannot be converted to video format "${options.outputFormat.toUpperCase()}". Choose an audio format instead.`,
    });
  }

  // Reject embedded subtitles on containers that do not support them in FFmpeg
  if (!isAudioOut && options.subtitleMode === 'embed' && (options.outputFormat === 'mxf' || options.outputFormat === 'avi')) {
    issues.push({
      severity: 'error',
      code: 'SUBTITLES_UNSUPPORTED',
      message: `Container "${options.outputFormat.toUpperCase()}" does not support embedded text subtitles. Set subtitle mode to None or Sidecar.`,
    });
  }

  const effectiveAudioCodec = options.audioCodec ?? rule.defaultAudioCodec;
  const is24BitPcmTarget =
    effectiveAudioCodec === 'pcm_s24le' ||
    effectiveAudioCodec === 'pcm_s24be' ||
    ((options.outputFormat === 'wav' || options.outputFormat === 'aiff') && options.bitDepth === 24);
  if (is24BitPcmTarget && probe?.audioStream) {
    const lossyAudio = ['aac', 'mp3', 'opus', 'vorbis', 'ac3', 'eac3'].includes(probe.audioStream.codecName.toLowerCase());
    if (lossyAudio) {
      issues.push({
        severity: 'warning',
        code: 'AUDIO_UPSAMPLE_NOTICE',
        message: `Source audio is lossy (${probe.audioStream.codecName.toUpperCase()}). Exporting 24-bit PCM improves editor compatibility but does not restore lost audio detail.`,
      });
    }
  }

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    issues,
  };
}

export interface StandardVideoComplianceReport {
  hasVideo: boolean;
  isCompliant: boolean;
  needsVideoEncode: boolean;
  needsAudioEncode: boolean;
  needsContainerRemux: boolean;
  reasons: string[];
}

/**
 * Checks whether a probed video file strictly matches the recommended universal/NLE profile:
 *   - Video codec: H.264 (AVC / avc1)
 *   - Audio codec: AAC (if audio stream present)
 *   - Container / extension: .mp4
 *   - Pixel format & bit depth: YUV 4:2:0 8-bit (yuv420p / yuvj420p)
 *   - Frame rate: Same as original (preserved untouched)
 */
export function inspectStandardH264Mp4Compliance(
  probe: MediaProbeResult,
  filePath: string,
): StandardVideoComplianceReport {
  const video = probe.videoStream;
  if (!video) {
    return {
      hasVideo: false,
      isCompliant: true,
      needsVideoEncode: false,
      needsAudioEncode: false,
      needsContainerRemux: false,
      reasons: [],
    };
  }

  const reasons: string[] = [];
  const vCodec = video.codecName.toLowerCase();
  const pixFmt = (video.pixFmt ?? '').toLowerCase();
  const isH264 = vCodec === 'h264';
  const isYuv420p8Bit = pixFmt === 'yuv420p' || pixFmt === 'yuvj420p';

  if (!isH264) {
    reasons.push(`video codec is ${vCodec || 'unknown'} (target: H.264/avc1)`);
  }
  if (!isYuv420p8Bit) {
    reasons.push(`pixel format is ${pixFmt || 'unknown'} (target: yuv420p 8-bit)`);
  }

  const audio = probe.audioStream;
  const aCodec = (audio?.codecName ?? '').toLowerCase();
  const needsAudioEncode = Boolean(audio && aCodec !== 'aac');
  if (needsAudioEncode) {
    reasons.push(`audio codec is ${aCodec || 'unknown'} (target: AAC)`);
  }

  const isMp4Ext = filePath.toLowerCase().endsWith('.mp4');
  const formatTokens = probe.formatName.toLowerCase().split(',').map((s) => s.trim());
  const isMp4Format = formatTokens.includes('mp4');
  const needsContainerRemux = !isMp4Ext || !isMp4Format;
  if (needsContainerRemux) {
    reasons.push(`container/extension is not .mp4`);
  }

  const needsVideoEncode = !isH264 || !isYuv420p8Bit;
  return {
    hasVideo: true,
    isCompliant: !needsVideoEncode && !needsAudioEncode && !needsContainerRemux,
    needsVideoEncode,
    needsAudioEncode,
    needsContainerRemux,
    reasons,
  };
}

export function getVideoContainers(): readonly VideoContainer[] {
  return ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v', 'mxf', 'ts'];
}
