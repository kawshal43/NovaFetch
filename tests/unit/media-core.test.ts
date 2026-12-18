import { describe, expect, it } from 'vitest';
import {
  BUILTIN_MEDIA_PRESETS,
  CONTAINER_COMPATIBILITY_MATRIX,
  buildFfmpegArgs,
  canRemuxLosslessly,
  validateConversionOptions,
} from '@novafetch/media-core';
import type { ConversionOptions, HardwareProbeReport, MediaProbeResult } from '@novafetch/shared';

const sampleProbe: MediaProbeResult = {
  filePath: 'C:\\in.mp4',
  formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
  durationSec: 12.5,
  sizeBytes: 5_000_000,
  bitRate: 3_200_000,
  streams: [
    { index: 0, codecType: 'video', codecName: 'h264', width: 1280, height: 720, fps: 30, pixFmt: 'yuv420p' },
    { index: 1, codecType: 'audio', codecName: 'aac', sampleRate: 48000, channels: 2 },
  ],
  videoStream: { index: 0, codecType: 'video', codecName: 'h264', width: 1280, height: 720, fps: 30, pixFmt: 'yuv420p' },
  audioStream: { index: 1, codecType: 'audio', codecName: 'aac', sampleRate: 48000, channels: 2 },
};

const fakeHwReport: HardwareProbeReport = {
  probedAt: new Date().toISOString(),
  ffmpegVersion: '7.1',
  ffprobeVersion: '7.1',
  gpuDevices: ['NVIDIA GeForce RTX 3060 Ti'],
  encoders: [
    { ffmpegName: 'h264_nvenc', codec: 'h264', vendor: 'nvidia', hardware: true, compiled: true, verified: true },
    { ffmpegName: 'libx264', codec: 'h264', vendor: 'cpu', hardware: false, compiled: true, verified: true },
  ],
  recommendedVendor: 'nvidia',
  availableHardwareCodecs: { h264: 'h264_nvenc' },
};

describe('Media compatibility matrix & presets', () => {
  it('provides all 8 required media production presets', () => {
    expect(BUILTIN_MEDIA_PRESETS).toHaveLength(8);
    const ids = BUILTIN_MEDIA_PRESETS.map((p) => p.id);
    expect(ids).toEqual([
      'max-compatibility',
      'premiere-pro-ready',
      'professional-editing',
      'tv-broadcast',
      'studio-audio',
      'social-media',
      'small-file-size',
      'original-quality',
    ]);
  });

  it('rejects incompatible container/codec pairs', () => {
    const opts: ConversionOptions = {
      mode: 'custom',
      outputFormat: 'webm',
      videoCodec: 'h264',
      audioCodec: 'aac',
      hardwareAccel: 'auto',
      allowCpuFallback: true,
      keepOriginal: false,
    };
    const res = validateConversionOptions(opts, sampleProbe, fakeHwReport);
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.code === 'INCOMPATIBLE_VIDEO_CODEC')).toBe(true);
    expect(res.issues.some((i) => i.code === 'INCOMPATIBLE_AUDIO_CODEC')).toBe(true);
  });

  it('enforces MXF 48 kHz and DNxHD SMPTE resolution rules', () => {
    const badMxf = validateConversionOptions({
      mode: 'custom',
      outputFormat: 'mxf',
      videoCodec: 'mpeg2',
      audioCodec: 'pcm_s24le',
      sampleRate: 44100,
      hardwareAccel: 'software',
      allowCpuFallback: true,
      keepOriginal: true,
    }, sampleProbe, fakeHwReport);
    expect(badMxf.valid).toBe(false);
    expect(badMxf.issues.some((i) => i.code === 'MXF_SAMPLE_RATE')).toBe(true);

    const badDnxhd = validateConversionOptions({
      mode: 'custom',
      outputFormat: 'mov',
      videoCodec: 'dnxhd',
      audioCodec: 'pcm_s24le',
      resolution: '854x480',
      hardwareAccel: 'software',
      allowCpuFallback: true,
      keepOriginal: true,
    }, sampleProbe, fakeHwReport);
    expect(badDnxhd.valid).toBe(false);
    expect(badDnxhd.issues.some((i) => i.code === 'DNXHD_RESOLUTION')).toBe(true);
  });

  it('emits honest warnings for upscaling and lossy-to-24bit-PCM audio conversion', () => {
    const res = validateConversionOptions({
      mode: 'custom',
      outputFormat: 'mov',
      videoCodec: 'prores',
      audioCodec: 'pcm_s24le',
      resolution: '3840x2160',
      bitDepth: 24,
      hardwareAccel: 'software',
      allowCpuFallback: true,
      keepOriginal: true,
    }, sampleProbe, fakeHwReport);
    expect(res.valid).toBe(true);
    expect(res.issues.some((i) => i.code === 'UPSCALE_NOTICE')).toBe(true);
    expect(res.issues.some((i) => i.code === 'AUDIO_UPSAMPLE_NOTICE')).toBe(true);
  });

  it('detects lossless remux compatibility accurately', () => {
    expect(canRemuxLosslessly(sampleProbe, 'mkv').fullyRemuxable).toBe(true);
    expect(canRemuxLosslessly(sampleProbe, 'webm').fullyRemuxable).toBe(false);
    expect(CONTAINER_COMPATIBILITY_MATRIX.mp4.supportsFastStart).toBe(true);
  });

  it('builds safe validated FFmpeg argument arrays without shell strings', () => {
    const args = buildFfmpegArgs({
      inputPath: 'C:\\in file; rm -rf.mp4',
      tempOutputPath: 'C:\\out.mp4',
      options: {
        mode: 'custom',
        outputFormat: 'mp4',
        videoCodec: 'h264',
        audioCodec: 'aac',
        fastStart: true,
        hardwareAccel: 'auto',
        allowCpuFallback: true,
        keepOriginal: false,
      },
      probe: sampleProbe,
      videoEncoder: 'h264_nvenc',
      hardwareAccelerated: true,
      audioEncoder: 'aac',
    });
    expect(args).toContain('-c:v');
    expect(args).toContain('h264_nvenc');
    expect(args).toContain('-movflags');
    expect(args).toContain('+faststart');
    expect(args[args.length - 1]).toBe('C:\\out.mp4');
  });

  it('builds Apple VideoToolbox hardware encoder arguments cleanly for macOS', () => {
    const args = buildFfmpegArgs({
      inputPath: '/Users/demo/input.mp4',
      tempOutputPath: '/Users/demo/out.mp4',
      options: {
        mode: 'custom',
        outputFormat: 'mp4',
        videoCodec: 'hevc',
        audioCodec: 'aac',
        crf: 22,
        fastStart: true,
        hardwareAccel: 'hardware',
        allowCpuFallback: true,
        keepOriginal: false,
      },
      probe: sampleProbe,
      videoEncoder: 'hevc_videotoolbox',
      hardwareAccelerated: true,
      audioEncoder: 'aac',
    });
    expect(args).toContain('-c:v');
    expect(args).toContain('hevc_videotoolbox');
    expect(args).toContain('-q:v');
    expect(args).toContain('-tag:v');
    expect(args).toContain('hvc1');
  });
});
