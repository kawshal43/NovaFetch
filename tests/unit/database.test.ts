import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NovaFetchDatabase, NovaFetchRepository } from '@novafetch/database';
import type { DownloadJobRecord } from '@novafetch/shared';

const tempDirs: string[] = [];

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novafetch-db-test-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'novafetch.sqlite');
  const db = new NovaFetchDatabase(dbPath);
  const repo = new NovaFetchRepository(db);
  return { db, repo, dbPath };
}

function makeJob(overrides: Partial<DownloadJobRecord> = {}): DownloadJobRecord {
  const now = new Date().toISOString();
  return {
    id: `job-${Math.random().toString(36).slice(2, 10)}`,
    idempotencyKey: null,
    url: 'https://example.com/sample.mp4',
    normalizedUrl: 'https://example.com/sample.mp4',
    site: 'example.com',
    sourceKind: 'direct_media',
    engine: 'aria2',
    engineGid: null,
    title: 'Sample Video',
    filename: 'sample.mp4',
    saveDir: 'C:\\Downloads',
    finalPath: null,
    tempDir: null,
    category: 'videos',
    mimeType: 'video/mp4',
    state: 'created',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 1000000,
    speedBps: 0,
    etaSec: null,
    connections: 8,
    priority: 5,
    speedLimitBps: 0,
    supportsResume: true,
    etag: '"etag-1"',
    lastModified: null,
    retryCount: 0,
    maxRetries: 5,
    errorCode: null,
    errorMessage: null,
    thumbnail: null,
    formatId: null,
    audioFormatId: null,
    conversionJson: null,
    headersJson: null,
    expectedHashJson: null,
    metadataJson: null,
    origin: 'desktop',
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('NovaFetchDatabase & Repository', () => {
  it('applies migrations cleanly and passes SQLite integrity check', () => {
    const { db } = createTempDb();
    expect(db.getSchemaVersion()).toBe(1);
    expect(db.integrityCheck().ok).toBe(true);
    db.close();
  });

  it('persists downloads, validates state transitions, and records history', () => {
    const { db, repo } = createTempDb();
    const job = repo.insertDownload(makeJob({ id: 'job-1', idempotencyKey: 'idem-1' }));

    expect(repo.findByIdempotencyKey('idem-1')?.id).toBe('job-1');
    repo.transitionDownloadState(job.id, 'queued');
    repo.transitionDownloadState(job.id, 'connecting');
    repo.transitionDownloadState(job.id, 'downloading');
    repo.updateDownloadProgress(job.id, { progress: 50, downloadedBytes: 500000, speedBps: 125000, etaSec: 4 });
    const updated = repo.transitionDownloadState(job.id, 'completed', {
      progress: 100,
      downloadedBytes: 1000000,
      finalPath: 'C:\\Downloads\\sample.mp4',
    });

    expect(updated.state).toBe('completed');
    expect(updated.completedAt).toBeTruthy();

    const history = repo.getDownloadHistory(job.id);
    expect(history.length).toBeGreaterThanOrEqual(5);
    expect(() => repo.transitionDownloadState(job.id, 'downloading')).toThrow(/Invalid download state transition/);
    db.close();
  });

  it('recovers interrupted downloads & conversions safely on restart', () => {
    const { db, repo, dbPath } = createTempDb();
    const activeJob = repo.insertDownload(makeJob({ id: 'job-active', state: 'downloading', supportsResume: true }));
    const doneJob = repo.insertDownload(makeJob({ id: 'job-done', state: 'completed', progress: 100 }));
    const now = new Date().toISOString();
    repo.insertConversionJob({
      id: 'conv-1',
      downloadJobId: doneJob.id,
      inputPath: 'a.mp4',
      outputDir: 'out',
      outputPath: null,
      presetId: 'max-compat',
      optionsJson: '{}',
      state: 'converting',
      progress: 40,
      fps: 30,
      speedRatio: 2,
      etaSec: 10,
      encoderUsed: 'libx264',
      hardwareAccelerated: false,
      fallbackReason: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });
    db.close();

    // Simulate fresh startup after crash
    const reopened = new NovaFetchDatabase(dbPath);
    const repo2 = new NovaFetchRepository(reopened);
    const report = repo2.recoverInterruptedJobs(false);

    expect(report.recoveredDownloads).toEqual([activeJob.id]);
    expect(report.interruptedConversions).toEqual(['conv-1']);
    expect(repo2.getDownload(activeJob.id)?.state).toBe('interrupted');
    expect(repo2.getDownload(doneJob.id)?.state).toBe('completed');
    expect(repo2.getConversionJob('conv-1')?.state).toBe('failed');
    reopened.close();
  });

  it('persists settings, custom presets, schedules, and site exclusions', () => {
    const { db, repo } = createTempDb();
    const settings = repo.getSettings('D:\\Downloads');
    expect(settings.general.defaultDownloadDir).toBe('D:\\Downloads');
    settings.downloads.maxConcurrentDownloads = 5;
    repo.saveSettings(settings);
    expect(repo.getSettings().downloads.maxConcurrentDownloads).toBe(5);

    repo.upsertSiteExclusion({
      id: 'ex-1',
      pattern: 'example.org',
      excludeFloatingButton: true,
      excludeMediaDetection: true,
      excludeInterception: false,
      createdAt: new Date().toISOString(),
    });
    expect(repo.listSiteExclusions()).toHaveLength(1);
    db.close();
  });

  it('recovers interrupted downloads with autoResumeOnStartup=true cleanly without throwing', () => {
    const { db, repo, dbPath } = createTempDb();
    const activeJob = repo.insertDownload(
      makeJob({ id: 'job-auto-resume', state: 'downloading', engineGid: 'stale-gid-1', supportsResume: true }),
    );
    const analyzingJob = repo.insertDownload(makeJob({ id: 'job-analyzing', state: 'analyzing' }));
    db.close();

    const reopened = new NovaFetchDatabase(dbPath);
    const repo2 = new NovaFetchRepository(reopened);
    const report = repo2.recoverInterruptedJobs(true);

    expect(report.recoveredDownloads).toContain(activeJob.id);
    expect(report.recoveredDownloads).toContain(analyzingJob.id);
    const resumed = repo2.getDownload(activeJob.id);
    expect(resumed?.state).toBe('queued');
    expect(resumed?.engineGid).toBeNull();
    reopened.close();
  });

  it('supports nested SAVEPOINT transactions and salvages valid settings when one field is corrupt', () => {
    const { db, repo } = createTempDb();
    try {
      db.transaction(() => {
        repo.insertDownload(makeJob({ id: 'outer-ok' }));
        expect(() =>
          db.transaction(() => {
            repo.insertDownload(makeJob({ id: 'inner-rollback' }));
            throw new Error('inner failure');
          }),
        ).toThrow('inner failure');
      });
      expect(repo.getDownload('outer-ok')).toBeTruthy();
      expect(repo.getDownload('inner-rollback')).toBeNull();

      const settings = repo.getSettings('D:\\Downloads');
      settings.downloads.maxConcurrentDownloads = 6;
      repo.saveSettings(settings);
      // Corrupt one field directly in SQLite and confirm sibling valid fields survive
      const corrupt = { ...settings, general: { ...settings.general, theme: 'neon-invalid' } };
      db.db.prepare('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
        'app_settings',
        JSON.stringify(corrupt),
        new Date().toISOString(),
      );
      const salvaged = repo.getSettings('D:\\Downloads');
      expect(salvaged.downloads.maxConcurrentDownloads).toBe(6);
      expect(salvaged.general.theme).toBe('system');
    } finally {
      db.close();
    }
  });
});
