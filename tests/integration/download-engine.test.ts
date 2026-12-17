import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NovaFetchDatabase, NovaFetchRepository } from '@novafetch/database';
import {
  DownloadController,
  checkAllEnginesHealth,
  resolveEnginePaths,
  verifyFileHash,
} from '@novafetch/download-core';
import { probeMediaFile } from '@novafetch/media-core';
import { startLocalTestServer, type LocalTestServerHandle } from './local-test-server.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const enginePaths = resolveEnginePaths({
  resourcesDir: path.join(REPO_ROOT, 'resources', 'engines', 'win-x64'),
});

let workDir = '';
let server: LocalTestServerHandle;
let db: NovaFetchDatabase;
let repo: NovaFetchRepository;
let controller: DownloadController;

function waitForJobState(jobId: string, targetStates: string[], timeoutMs = 45000): Promise<void> {
  return new Promise((resolve, reject) => {
    const checkExisting = repo.getDownload(jobId);
    if (checkExisting && targetStates.includes(checkExisting.state)) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      controller.off('job:updated', onUpdate);
      const cur = repo.getDownload(jobId);
      reject(new Error(`Timed out waiting for job ${jobId} to enter [${targetStates.join(',')}], currently: ${cur?.state} (${cur?.errorMessage ?? ''})`));
    }, timeoutMs);

    const onUpdate = (job: { id: string; state: string }) => {
      if (job.id === jobId && targetStates.includes(job.state)) {
        clearTimeout(timer);
        controller.off('job:updated', onUpdate);
        resolve();
      }
    };
    controller.on('job:updated', onUpdate);
  });
}

beforeAll(async () => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novafetch-dl-int-'));
  server = await startLocalTestServer(enginePaths.ffmpeg, workDir);
  db = new NovaFetchDatabase(path.join(workDir, 'test.sqlite'));
  repo = new NovaFetchRepository(db);
  const settings = repo.getSettings(path.join(workDir, 'downloads'));
  settings.downloads.retryBaseDelayMs = 500;
  settings.downloads.maxConcurrentDownloads = 3;
  repo.saveSettings(settings);

  controller = new DownloadController({
    repo,
    enginePaths,
    runtimeDir: path.join(workDir, 'runtime'),
    defaultDownloadDir: path.join(workDir, 'downloads'),
  });
  await controller.initialize();
}, 60000);

afterAll(async () => {
  if (controller) await controller.shutdown();
  if (db) db.close();
  if (server) await server.close();
  if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

describe('Real Download Controller (aria2 + yt-dlp + FFmpeg)', () => {
  it('verifies all bundled engines are healthy', async () => {
    const health = await checkAllEnginesHealth(enginePaths);
    for (const name of ['aria2', 'yt-dlp', 'deno', 'ffmpeg', 'ffprobe'] as const) {
      const item = health.find((h) => h.name === name);
      expect(item?.installed).toBe(true);
      expect(item?.healthy).toBe(true);
      expect(item?.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('downloads multi-connection HTTP Range file, verifies SHA-256, and handles duplicate filename collisions', async () => {
    const saveDir = path.join(workDir, 'dl-basic');
    const job1 = await controller.enqueueDownload({
      url: `${server.baseUrl}/files/payload-4mb.bin`,
      saveDir,
      connections: 8,
      engine: 'aria2',
      priority: 5,
      startImmediately: true,
      expectedHash: { algorithm: 'sha256', value: server.files.binarySha256 },
      origin: 'desktop',
    });
    await waitForJobState(job1.id, ['completed']);
    const done1 = repo.getDownload(job1.id)!;
    expect(done1.finalPath).toBeTruthy();
    expect(fs.existsSync(done1.finalPath!)).toBe(true);
    const h1 = await verifyFileHash(done1.finalPath!, 'sha256', server.files.binarySha256);
    expect(h1.ok).toBe(true);

    // Enqueue second copy -> must auto-rename collision safely
    const job2 = await controller.enqueueDownload({
      url: `${server.baseUrl}/files/payload-4mb.bin`,
      saveDir,
      connections: 4,
      engine: 'aria2',
      priority: 5,
      startImmediately: true,
      origin: 'desktop',
    });
    await waitForJobState(job2.id, ['completed']);
    const done2 = repo.getDownload(job2.id)!;
    expect(done2.filename).toBe('payload-4mb (1).bin');
  });

  it('handles HTTP redirects, servers without Range support, and missing Content-Length', async () => {
    const saveDir = path.join(workDir, 'dl-edge');
    const jRedir = await controller.enqueueDownload({
      url: `${server.baseUrl}/files/redirect-to-payload`,
      saveDir,
      engine: 'aria2',
      priority: 5,
      startImmediately: true,
      origin: 'desktop',
    });
    const jNoRange = await controller.enqueueDownload({
      url: `${server.baseUrl}/files/no-range.bin`,
      saveDir,
      engine: 'aria2',
      priority: 5,
      startImmediately: true,
      origin: 'desktop',
    });
    const jNoLen = await controller.enqueueDownload({
      url: `${server.baseUrl}/files/no-length.bin`,
      saveDir,
      engine: 'aria2',
      priority: 5,
      startImmediately: true,
      origin: 'desktop',
    });

    await Promise.all([
      waitForJobState(jRedir.id, ['completed']),
      waitForJobState(jNoRange.id, ['completed']),
      waitForJobState(jNoLen.id, ['completed']),
    ]);

    for (const id of [jRedir.id, jNoRange.id, jNoLen.id]) {
      const done = repo.getDownload(id)!;
      const check = await verifyFileHash(done.finalPath!, 'sha256', server.files.binarySha256);
      expect(check.ok).toBe(true);
    }
  });

  it('preserves Sinhala UTF-8 filenames via RFC 5987 Content-Disposition', async () => {
    const saveDir = path.join(workDir, 'dl-sinhala');
    const job = await controller.enqueueDownload({
      url: `${server.baseUrl}/files/sinhala-video`,
      saveDir,
      engine: 'aria2',
      priority: 5,
      startImmediately: true,
      origin: 'desktop',
    });
    await waitForJobState(job.id, ['completed']);
    const done = repo.getDownload(job.id)!;
    expect(done.filename).toContain('සිංහල');
    expect(fs.existsSync(done.finalPath!)).toBe(true);
    const check = await verifyFileHash(done.finalPath!, 'sha256', server.files.videoMp4Sha256);
    expect(check.ok).toBe(true);
  });

  it('supports pause, resume, speed limits, and automatic retry on transient 503 error', async () => {
    const saveDir = path.join(workDir, 'dl-pause-retry');
    const slowJob = await controller.enqueueDownload({
      url: `${server.baseUrl}/files/slow-4mb.bin`,
      saveDir,
      engine: 'aria2',
      connections: 1,
      speedLimitBps: 400 * 1024,
      priority: 5,
      startImmediately: true,
      origin: 'desktop',
    });

    await waitForJobState(slowJob.id, ['downloading']);
    await new Promise((r) => setTimeout(r, 700));
    await controller.pauseDownload(slowJob.id);
    expect(repo.getDownload(slowJob.id)?.state).toBe('paused');

    await controller.resumeDownload(slowJob.id);
    await waitForJobState(slowJob.id, ['completed']);
    const slowDone = repo.getDownload(slowJob.id)!;
    expect((await verifyFileHash(slowDone.finalPath!, 'sha256', server.files.binarySha256)).ok).toBe(true);

    // Flaky endpoint returns 503 first, then 200 on retry
    server.resetFlakyCounter();
    const flakyJob = await controller.enqueueDownload({
      url: `${server.baseUrl}/files/flaky.bin`,
      saveDir,
      engine: 'aria2',
      priority: 5,
      startImmediately: true,
      origin: 'desktop',
    });
    await waitForJobState(flakyJob.id, ['completed']);
    expect(repo.getDownload(flakyJob.id)?.retryCount).toBeGreaterThanOrEqual(1);
  });

  it('handles permanent HTTP 404 and invalid URLs gracefully without crashing', async () => {
    await expect(
      controller.enqueueDownload({
        url: 'javascript:alert(1)',
        engine: 'auto',
        priority: 5,
        startImmediately: true,
        origin: 'desktop',
      }),
    ).rejects.toThrow(/blocked|unsupported/i);

    const notFound = await controller.enqueueDownload({
      url: `${server.baseUrl}/files/not-found.bin`,
      saveDir: path.join(workDir, 'dl-err'),
      engine: 'aria2',
      priority: 5,
      startImmediately: true,
      origin: 'desktop',
    });
    expect(notFound.state).toBe('unsupported');
    expect(notFound.errorMessage).toContain('404');
  });

  it('downloads local HLS VOD (.m3u8) and MPEG-DASH (.mpd) via real yt-dlp + FFmpeg and converts post-download', async () => {
    const saveDir = path.join(workDir, 'dl-streams');
    const hlsJob = await controller.enqueueDownload({
      url: server.files.hlsMasterUrl,
      saveDir,
      engine: 'yt-dlp',
      priority: 5,
      startImmediately: true,
      origin: 'desktop',
    });
    await waitForJobState(hlsJob.id, ['completed'], 60000);
    const hlsDone = repo.getDownload(hlsJob.id)!;
    const hlsProbe = await probeMediaFile(enginePaths.ffprobe, hlsDone.finalPath!);
    expect(hlsProbe.videoStream?.codecName).toBe('h264');
    expect(hlsProbe.durationSec).toBeGreaterThan(2.0);

    // MPEG-DASH + post-download conversion to MP3 audio
    const dashJob = await controller.enqueueDownload({
      url: server.files.dashMpdUrl,
      saveDir,
      engine: 'yt-dlp',
      priority: 5,
      startImmediately: true,
      conversion: {
        mode: 'custom',
        outputFormat: 'mp3',
        audioOnly: true,
        audioCodec: 'mp3',
        audioBitrateKbps: 192,
        hardwareAccel: 'software',
        allowCpuFallback: true,
        keepOriginal: false,
      },
      origin: 'desktop',
    });
    await waitForJobState(dashJob.id, ['completed'], 60000);
    const dashDone = repo.getDownload(dashJob.id)!;
    expect(dashDone.finalPath!.endsWith('.mp3')).toBe(true);
    const mp3Probe = await probeMediaFile(enginePaths.ffprobe, dashDone.finalPath!);
    expect(mp3Probe.videoStream).toBeUndefined();
    expect(mp3Probe.audioStream?.codecName).toBe('mp3');
  });
});
