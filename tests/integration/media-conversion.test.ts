import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BUILTIN_MEDIA_PRESETS,
  buildStandardH264Mp4Options,
  inspectStandardH264Mp4Compliance,
  probeHardwareCapabilities,
  probeMediaFile,
  runMediaConversion,
} from '@novafetch/media-core';
import { resolveEnginePaths } from '@novafetch/download-core';
import type { HardwareProbeReport } from '@novafetch/shared';
import { startLocalTestServer, type LocalTestServerHandle } from './local-test-server.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const enginePaths = resolveEnginePaths({
  resourcesDir: path.join(REPO_ROOT, 'resources', 'engines', 'win-x64'),
});

let workDir = '';
let server: LocalTestServerHandle;
let hwReport: HardwareProbeReport;

beforeAll(async () => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novafetch-media-int-'));
  server = await startLocalTestServer(enginePaths.ffmpeg, workDir);
  hwReport = await probeHardwareCapabilities(enginePaths.ffmpeg, enginePaths.ffprobe);
}, 60000);

afterAll(async () => {
  if (server) await server.close();
  if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

describe('Real FFmpeg / FFprobe / GPU Conversion Engine', () => {
  it('probes actual GPU and CPU encoders on this PC accurately', () => {
    expect(hwReport.ffmpegVersion).toContain('ffmpeg');
    expect(hwReport.ffprobeVersion).toContain('ffprobe');
    expect(hwReport.encoders.some((e) => e.ffmpegName === 'libx264' && e.verified)).toBe(true);
    expect(hwReport.encoders.some((e) => e.ffmpegName === 'libx265' && e.verified)).toBe(true);
    console.log('Detected GPUs:', hwReport.gpuDevices);
    console.log('Verified HW codecs:', hwReport.availableHardwareCodecs, 'Recommended:', hwReport.recommendedVendor);
  });

  it('performs smart lossless remux from MP4 to MKV without re-encoding', async () => {
    const outDir = path.join(workDir, 'out-remux');
    const res = await runMediaConversion({
      jobId: 'test-remux',
      ffmpegPath: enginePaths.ffmpeg,
      ffprobePath: enginePaths.ffprobe,
      inputPath: server.files.videoMp4Path,
      outputDir: outDir,
      options: {
        mode: 'smart',
        outputFormat: 'mkv',
        hardwareAccel: 'auto',
        allowCpuFallback: true,
        keepOriginal: true,
      },
      hwReport,
    });

    expect(res.wasRemuxed).toBe(true);
    expect(res.encoderUsed).toBe('copy');
    expect(res.hardwareAccelerated).toBe(false);
    expect(res.probe.videoStream?.codecName).toBe('h264');
    expect(res.probe.audioStream?.codecName).toBe('aac');
    expect(res.probe.durationSec).toBeGreaterThan(2.5);
  });

  it('encodes H.264 MP4 using verified hardware GPU when available (or CPU otherwise)', async () => {
    const outDir = path.join(workDir, 'out-hw');
    let sawProgress = false;
    const res = await runMediaConversion({
      jobId: 'test-hw-h264',
      ffmpegPath: enginePaths.ffmpeg,
      ffprobePath: enginePaths.ffprobe,
      inputPath: server.files.videoMp4Path,
      outputDir: outDir,
      options: {
        mode: 'custom',
        outputFormat: 'mp4',
        videoCodec: 'h264',
        audioCodec: 'aac',
        resolution: '854x480',
        fastStart: true,
        hardwareAccel: 'auto',
        allowCpuFallback: true,
        keepOriginal: true,
      },
      hwReport,
      onProgress: () => { sawProgress = true; },
    });

    expect(sawProgress).toBe(true);
    expect(res.probe.videoStream?.codecName).toBe('h264');
    expect(res.probe.videoStream?.height).toBe(480);
    if (hwReport.availableHardwareCodecs.h264) {
      expect(res.hardwareAccelerated).toBe(true);
      expect(res.encoderUsed).toBe(hwReport.availableHardwareCodecs.h264);
    } else {
      expect(res.hardwareAccelerated).toBe(false);
      expect(res.encoderUsed).toBe('libx264');
    }
  });

  it('falls back cleanly to CPU software encoding when forced hardware encoder fails', async () => {
    const outDir = path.join(workDir, 'out-fallback');
    // Simulate a broken HW encoder entry to verify automatic CPU fallback works on any PC
    const brokenHwReport: HardwareProbeReport = {
      ...hwReport,
      availableHardwareCodecs: { h264: 'h264_qsv' }, // QSV unavailable on non-Intel GPU
    };
    const res = await runMediaConversion({
      jobId: 'test-fallback',
      ffmpegPath: enginePaths.ffmpeg,
      ffprobePath: enginePaths.ffprobe,
      inputPath: server.files.videoMp4Path,
      outputDir: outDir,
      options: {
        mode: 'custom',
        outputFormat: 'mp4',
        videoCodec: 'h264',
        audioCodec: 'aac',
        hardwareAccel: 'auto',
        allowCpuFallback: true,
        keepOriginal: true,
      },
      hwReport: brokenHwReport,
    });

    expect(res.hardwareAccelerated).toBe(false);
    expect(res.encoderUsed).toBe('libx264');
    expect(res.fallbackReason).toContain('h264_qsv');
    expect(res.probe.videoStream?.codecName).toBe('h264');
  });

  it('produces verified Studio Audio (WAV 48 kHz 24-bit PCM) and ProRes 422 MOV and TV Broadcast MXF', async () => {
    const studioPreset = BUILTIN_MEDIA_PRESETS.find((p) => p.id === 'studio-audio')!;
    const studioRes = await runMediaConversion({
      jobId: 'test-studio-wav',
      ffmpegPath: enginePaths.ffmpeg,
      ffprobePath: enginePaths.ffprobe,
      inputPath: server.files.videoMp4Path,
      outputDir: path.join(workDir, 'out-presets'),
      options: studioPreset.options,
      hwReport,
    });
    expect(studioRes.probe.videoStream).toBeUndefined();
    expect(studioRes.probe.audioStream?.codecName).toBe('pcm_s24le');
    expect(studioRes.probe.audioStream?.sampleRate).toBe(48000);

    const proresPreset = BUILTIN_MEDIA_PRESETS.find((p) => p.id === 'professional-editing')!;
    const proresRes = await runMediaConversion({
      jobId: 'test-prores',
      ffmpegPath: enginePaths.ffmpeg,
      ffprobePath: enginePaths.ffprobe,
      inputPath: server.files.videoMp4Path,
      outputDir: path.join(workDir, 'out-presets'),
      options: proresPreset.options,
      hwReport,
    });
    expect(proresRes.probe.videoStream?.codecName).toBe('prores');
    expect(proresRes.probe.audioStream?.codecName).toBe('pcm_s24le');

    const broadcastPreset = BUILTIN_MEDIA_PRESETS.find((p) => p.id === 'tv-broadcast')!;
    const mxfRes = await runMediaConversion({
      jobId: 'test-broadcast-mxf',
      ffmpegPath: enginePaths.ffmpeg,
      ffprobePath: enginePaths.ffprobe,
      inputPath: server.files.videoMp4Path,
      outputDir: path.join(workDir, 'out-presets'),
      options: broadcastPreset.options,
      hwReport,
    });
    const mxfProbe = await probeMediaFile(enginePaths.ffprobe, mxfRes.outputPath);
    expect(mxfProbe.formatName).toContain('mxf');
    expect(mxfProbe.videoStream?.width).toBe(1920);
    expect(mxfProbe.videoStream?.height).toBe(1080);
    expect(mxfProbe.videoStream?.fps).toBe(25);
    expect(mxfProbe.audioStream?.sampleRate).toBe(48000);
  });

  it('cancels an in-flight conversion cleanly and removes partial temp file', async () => {
    const outDir = path.join(workDir, 'out-cancel');
    const ac = new AbortController();
    const promise = runMediaConversion({
      jobId: 'test-cancel',
      ffmpegPath: enginePaths.ffmpeg,
      ffprobePath: enginePaths.ffprobe,
      inputPath: server.files.videoMp4Path,
      outputDir: outDir,
      options: {
        mode: 'custom',
        outputFormat: 'mkv',
        videoCodec: 'hevc',
        audioCodec: 'aac',
        encoderPreset: 'veryslow',
        hardwareAccel: 'software',
        allowCpuFallback: true,
        keepOriginal: true,
      },
      hwReport,
      signal: ac.signal,
    });
    setTimeout(() => ac.abort(), 150);
    await expect(promise).rejects.toThrow(/cancelled/i);
    const leftovers = fs.existsSync(outDir) ? fs.readdirSync(outDir) : [];
    expect(leftovers).toHaveLength(0);
  });

  it('standardizes non-compliant 10-bit VP9/Opus WebM to H.264 (avc1) + AAC + .mp4 + YUV 4:2:0 8-bit preserving original FPS', async () => {
    const srcWebm = path.join(workDir, 'source-10bit-vp9-24fps.webm');
    execFileSync(
      enginePaths.ffmpeg,
      [
        '-hide_banner', '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'testsrc=duration=1.5:size=640x360:rate=24',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1.5',
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p10le', '-deadline', 'realtime', '-cpu-used', '8',
        '-c:a', 'libopus', '-b:a', '96k',
        srcWebm,
      ],
      { timeout: 30000 },
    );

    const srcProbe = await probeMediaFile(enginePaths.ffprobe, srcWebm);
    const before = inspectStandardH264Mp4Compliance(srcProbe, srcWebm);
    expect(before.isCompliant).toBe(false);
    expect(before.needsVideoEncode).toBe(true);
    expect(before.needsAudioEncode).toBe(true);
    expect(before.needsContainerRemux).toBe(true);

    const outDir = path.join(workDir, 'out-std-h264');
    const opts = buildStandardH264Mp4Options({
      compliance: before,
      hardwareAccel: 'auto',
      allowCpuFallback: true,
      outputDir: outDir,
      outputFilename: 'standardized',
    });
    const res = await runMediaConversion({
      jobId: 'test-std-h264',
      ffmpegPath: enginePaths.ffmpeg,
      ffprobePath: enginePaths.ffprobe,
      inputPath: srcWebm,
      outputDir: outDir,
      outputFilename: 'standardized',
      options: opts,
      hwReport,
    });

    expect(res.outputPath.endsWith('.mp4')).toBe(true);
    expect(res.probe.videoStream?.codecName).toBe('h264');
    expect(res.probe.videoStream?.pixFmt).toBe('yuv420p');
    expect(res.probe.videoStream?.fps).toBe(24);
    expect(res.probe.audioStream?.codecName).toBe('aac');
    const after = inspectStandardH264Mp4Compliance(res.probe, res.outputPath);
    expect(after.isCompliant).toBe(true);
  });
});
