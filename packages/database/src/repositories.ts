import os from 'node:os';
import path from 'node:path';
import {
  AppSettings,
  AppSettingsSchema,
  ConversionJobRecord,
  ConversionState,
  DownloadJobRecord,
  DownloadState,
  EngineHealthItem,
  MediaPreset,
  ScheduledJob,
  assertDownloadTransition,
  isRecoverableOnRestart,
} from '@novafetch/shared';
import { NovaFetchDatabase } from './database.js';

export interface HistoryEntry {
  id: number;
  downloadJobId: string;
  eventType: string;
  fromState: string | null;
  toState: string | null;
  detail: string | null;
  bytesTransferred: number | null;
  speedBps: number | null;
  createdAt: string;
}

export interface SiteExclusionRecord {
  id: string;
  pattern: string;
  excludeFloatingButton: boolean;
  excludeMediaDetection: boolean;
  excludeInterception: boolean;
  createdAt: string;
}

export interface CrashRecoveryReport {
  recoveredDownloads: string[];
  autoQueuedDownloads: string[];
  interruptedConversions: string[];
}

export function buildAdaptiveDefaultSettings(defaultDownloadDir?: string): AppSettings {
  const cpuCount = os.cpus().length || 4;
  const totalMemGb = os.totalmem() / (1024 ** 3);
  const maxConcurrentConversions = cpuCount >= 12 && totalMemGb >= 16 ? 2 : 1;
  const maxConcurrentDownloads = totalMemGb >= 8 ? 3 : 2;
  const dlDir = defaultDownloadDir || path.join(os.homedir(), 'Downloads', 'NovaFetch');

  return AppSettingsSchema.parse({
    general: {
      defaultDownloadDir: dlDir,
      language: 'en',
      theme: 'system',
      launchAtStartup: false,
      minimizeToTray: true,
      closeToTray: true,
      notificationsEnabled: true,
      completionSoundEnabled: true,
      rememberLastDialogOptions: true,
    },
    downloads: {
      maxConcurrentDownloads,
      defaultConnections: 8,
      maxRetries: 5,
      retryBaseDelayMs: 2000,
      globalSpeedLimitBps: 0,
      perDownloadSpeedLimitBps: 0,
      autoResumeOnStartup: false,
      categorizeByFolder: true,
      duplicatePolicy: 'rename',
      filenameTemplate: '{title}.{ext}',
      stagingStrategy: 'same-volume',
      customStagingDir: '',
      torrentSeedRatioLimit: 0,
      torrentSeedTimeMinutes: 0,
      torrentEnableDht: false,
      proxyMode: 'system',
      proxyUrl: '',
    },
    media: {
      defaultSourceQuality: 'best',
      defaultVideoFormat: 'mp4',
      defaultAudioFormat: 'mp3',
      defaultPresetId: 'max-compatibility',
      standardizeVideoToH264Mp4: true,
      hardwareAccel: 'auto',
      allowCpuFallback: true,
      keepOriginalMedia: false,
      maxConcurrentConversions,
      embedThumbnails: true,
      preserveChapters: true,
    },
    browser: {
      mediaDetectionEnabled: true,
      floatingButtonEnabled: true,
      downloadInterceptionEnabled: false,
      interceptionMinSizeBytes: 0,
      excludedSites: [],
    },
    privacy: {
      clipboardMonitoringEnabled: false,
      historyRetentionDays: 180,
      redactLogsOnExport: true,
      warnBeforeOpeningExecutables: true,
    },
    advanced: {
      aria2RpcPort: 0,
      logLevel: 'info',
      retainPreviousEngineVersion: true,
    },
  });
}

function mapDownloadRow(row: Record<string, unknown>): DownloadJobRecord {
  return {
    id: String(row.id),
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
    url: String(row.url),
    normalizedUrl: String(row.normalized_url),
    site: String(row.site),
    sourceKind: String(row.source_kind),
    engine: row.engine === 'yt-dlp' ? 'yt-dlp' : 'aria2',
    engineGid: row.engine_gid ? String(row.engine_gid) : null,
    title: String(row.title),
    filename: String(row.filename),
    saveDir: String(row.save_dir),
    finalPath: row.final_path ? String(row.final_path) : null,
    tempDir: row.temp_dir ? String(row.temp_dir) : null,
    category: String(row.category),
    mimeType: row.mime_type ? String(row.mime_type) : null,
    state: String(row.state) as DownloadState,
    progress: Number(row.progress ?? 0),
    downloadedBytes: Number(row.downloaded_bytes ?? 0),
    totalBytes: row.total_bytes !== null && row.total_bytes !== undefined ? Number(row.total_bytes) : null,
    speedBps: Number(row.speed_bps ?? 0),
    etaSec: row.eta_sec !== null && row.eta_sec !== undefined ? Number(row.eta_sec) : null,
    connections: Number(row.connections ?? 8),
    priority: Number(row.priority ?? 5),
    speedLimitBps: Number(row.speed_limit_bps ?? 0),
    supportsResume: Boolean(row.supports_resume),
    etag: row.etag ? String(row.etag) : null,
    lastModified: row.last_modified ? String(row.last_modified) : null,
    retryCount: Number(row.retry_count ?? 0),
    maxRetries: Number(row.max_retries ?? 5),
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    thumbnail: row.thumbnail ? String(row.thumbnail) : null,
    formatId: row.format_id ? String(row.format_id) : null,
    audioFormatId: row.audio_format_id ? String(row.audio_format_id) : null,
    conversionJson: row.conversion_json ? String(row.conversion_json) : null,
    headersJson: row.headers_json ? String(row.headers_json) : null,
    expectedHashJson: row.expected_hash_json ? String(row.expected_hash_json) : null,
    metadataJson: row.metadata_json ? String(row.metadata_json) : null,
    origin: String(row.origin ?? 'desktop'),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
  };
}

function mapConversionRow(row: Record<string, unknown>): ConversionJobRecord {
  return {
    id: String(row.id),
    downloadJobId: row.download_job_id ? String(row.download_job_id) : null,
    inputPath: String(row.input_path),
    outputDir: String(row.output_dir),
    outputPath: row.output_path ? String(row.output_path) : null,
    presetId: row.preset_id ? String(row.preset_id) : null,
    optionsJson: String(row.options_json),
    state: String(row.state) as ConversionState,
    progress: Number(row.progress ?? 0),
    fps: Number(row.fps ?? 0),
    speedRatio: Number(row.speed_ratio ?? 0),
    etaSec: row.eta_sec !== null && row.eta_sec !== undefined ? Number(row.eta_sec) : null,
    encoderUsed: row.encoder_used ? String(row.encoder_used) : null,
    hardwareAccelerated: Boolean(row.hardware_accelerated),
    fallbackReason: row.fallback_reason ? String(row.fallback_reason) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
  };
}

export class NovaFetchRepository {
  constructor(private readonly database: NovaFetchDatabase) {}

  // --- Downloads ---

  public insertDownload(job: DownloadJobRecord): DownloadJobRecord {
    this.database.transaction(() => {
      this.database.db
        .prepare(`
          INSERT INTO download_jobs (
            id, idempotency_key, url, normalized_url, site, source_kind, engine, engine_gid,
            title, filename, save_dir, final_path, temp_dir, category, mime_type,
            state, progress, downloaded_bytes, total_bytes, speed_bps, eta_sec,
            connections, priority, speed_limit_bps, supports_resume, etag, last_modified,
            retry_count, max_retries, error_code, error_message, thumbnail,
            format_id, audio_format_id, conversion_json, headers_json, expected_hash_json,
            metadata_json, origin, created_at, updated_at, completed_at
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?
          )
        `)
        .run(
          job.id, job.idempotencyKey, job.url, job.normalizedUrl, job.site, job.sourceKind, job.engine, job.engineGid,
          job.title, job.filename, job.saveDir, job.finalPath, job.tempDir, job.category, job.mimeType,
          job.state, job.progress, job.downloadedBytes, job.totalBytes, job.speedBps, job.etaSec,
          job.connections, job.priority, job.speedLimitBps, job.supportsResume ? 1 : 0, job.etag, job.lastModified,
          job.retryCount, job.maxRetries, job.errorCode, job.errorMessage, job.thumbnail,
          job.formatId, job.audioFormatId, job.conversionJson, job.headersJson, job.expectedHashJson,
          job.metadataJson, job.origin, job.createdAt, job.updatedAt, job.completedAt,
        );

      this.database.db
        .prepare(`
          INSERT INTO download_sources (
            id, download_job_id, url, source_kind, mime_type, file_size_bytes,
            supports_resume, etag, last_modified, headers_json, analyzed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          `src-${job.id}`, job.id, job.url, job.sourceKind, job.mimeType, job.totalBytes,
          job.supportsResume ? 1 : 0, job.etag, job.lastModified, job.headersJson, job.createdAt,
        );

      this.appendHistory(job.id, 'created', null, job.state, `Created via ${job.origin}`, 0, 0);
    });
    return job;
  }

  public getDownload(id: string): DownloadJobRecord | null {
    const row = this.database.db
      .prepare('SELECT * FROM download_jobs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapDownloadRow(row) : null;
  }

  public findByIdempotencyKey(key: string): DownloadJobRecord | null {
    const row = this.database.db
      .prepare('SELECT * FROM download_jobs WHERE idempotency_key = ?')
      .get(key) as Record<string, unknown> | undefined;
    return row ? mapDownloadRow(row) : null;
  }

  public findActiveDuplicateByUrl(normalizedUrl: string): DownloadJobRecord | null {
    const row = this.database.db
      .prepare(`
        SELECT * FROM download_jobs
        WHERE normalized_url = ? AND state NOT IN ('completed', 'failed', 'cancelled', 'unsupported')
        ORDER BY created_at DESC LIMIT 1
      `)
      .get(normalizedUrl) as Record<string, unknown> | undefined;
    return row ? mapDownloadRow(row) : null;
  }

  public listDownloads(filter?: {
    state?: DownloadState | DownloadState[];
    category?: string;
    search?: string;
    limit?: number;
  }): DownloadJobRecord[] {
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (filter?.state) {
      const states = Array.isArray(filter.state) ? filter.state : [filter.state];
      if (states.length > 0) {
        conditions.push(`state IN (${states.map(() => '?').join(', ')})`);
        params.push(...states);
      }
    }
    if (filter?.category && filter.category !== 'all') {
      conditions.push('category = ?');
      params.push(filter.category);
    }
    if (filter?.search && filter.search.trim()) {
      const q = `%${filter.search.trim()}%`;
      conditions.push('(title LIKE ? OR filename LIKE ? OR url LIKE ? OR site LIKE ?)');
      params.push(q, q, q, q);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limitClause = filter?.limit ? `LIMIT ${Math.max(1, Math.min(2000, filter.limit))}` : '';
    const rows = this.database.db
      .prepare(`SELECT * FROM download_jobs ${where} ORDER BY priority DESC, created_at DESC ${limitClause}`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(mapDownloadRow);
  }

  public transitionDownloadState(
    id: string,
    toState: DownloadState,
    patch: Partial<{
      engineGid: string | null;
      filename: string;
      finalPath: string | null;
      tempDir: string | null;
      mimeType: string | null;
      progress: number;
      downloadedBytes: number;
      totalBytes: number | null;
      speedBps: number;
      etaSec: number | null;
      supportsResume: boolean;
      etag: string | null;
      lastModified: string | null;
      retryCount: number;
      errorCode: string | null;
      errorMessage: string | null;
      completedAt: string | null;
      metadataJson: string | null;
    }> = {},
    historyDetail?: string,
  ): DownloadJobRecord {
    return this.database.transaction(() => {
      const current = this.getDownload(id);
      if (!current) throw new Error(`Download job not found: ${id}`);
      assertDownloadTransition(current.state, toState);

      const now = new Date().toISOString();
      const updated: DownloadJobRecord = {
        ...current,
        ...patch,
        state: toState,
        updatedAt: now,
        completedAt:
          toState === 'completed'
            ? (patch.completedAt ?? now)
            : patch.completedAt !== undefined
              ? patch.completedAt
              : current.completedAt,
      };

      this.database.db
        .prepare(`
          UPDATE download_jobs SET
            engine_gid = ?, filename = ?, final_path = ?, temp_dir = ?, mime_type = ?,
            state = ?, progress = ?, downloaded_bytes = ?, total_bytes = ?,
            speed_bps = ?, eta_sec = ?, supports_resume = ?, etag = ?, last_modified = ?,
            retry_count = ?, error_code = ?, error_message = ?, metadata_json = ?,
            updated_at = ?, completed_at = ?
          WHERE id = ?
        `)
        .run(
          updated.engineGid, updated.filename, updated.finalPath, updated.tempDir, updated.mimeType,
          updated.state, updated.progress, updated.downloadedBytes, updated.totalBytes,
          updated.speedBps, updated.etaSec, updated.supportsResume ? 1 : 0, updated.etag, updated.lastModified,
          updated.retryCount, updated.errorCode, updated.errorMessage, updated.metadataJson,
          updated.updatedAt, updated.completedAt, id,
        );

      if (current.state !== toState || historyDetail) {
        this.appendHistory(
          id,
          'state_change',
          current.state,
          toState,
          historyDetail ?? null,
          updated.downloadedBytes,
          updated.speedBps,
        );
      }

      return updated;
    });
  }

  public updateDownloadResolvedInfo(
    id: string,
    info: {
      normalizedUrl: string;
      site: string;
      sourceKind: string;
      engine: 'aria2' | 'yt-dlp';
      title: string;
      filename: string;
      saveDir: string;
      category: string;
      mimeType: string | null;
      totalBytes: number | null;
      supportsResume: boolean;
      etag: string | null;
      lastModified: string | null;
      thumbnail: string | null;
      metadataJson: string | null;
    },
  ): DownloadJobRecord {
    const now = new Date().toISOString();
    this.database.db
      .prepare(`
        UPDATE download_jobs SET
          normalized_url = ?, site = ?, source_kind = ?, engine = ?,
          title = ?, filename = ?, save_dir = ?, category = ?, mime_type = ?,
          total_bytes = ?, supports_resume = ?, etag = ?, last_modified = ?,
          thumbnail = ?, metadata_json = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        info.normalizedUrl, info.site, info.sourceKind, info.engine,
        info.title, info.filename, info.saveDir, info.category, info.mimeType,
        info.totalBytes, info.supportsResume ? 1 : 0, info.etag, info.lastModified,
        info.thumbnail, info.metadataJson, now, id,
      );
    const updated = this.getDownload(id);
    if (!updated) throw new Error(`Download job not found: ${id}`);
    return updated;
  }

  public updateDownloadProgress(
    id: string,
    stats: {
      progress: number;
      downloadedBytes: number;
      totalBytes?: number | null;
      speedBps: number;
      etaSec: number | null;
      filename?: string;
      engineGid?: string | null;
    },
  ): void {
    const now = new Date().toISOString();
    this.database.db
      .prepare(`
        UPDATE download_jobs SET
          progress = ?,
          downloaded_bytes = ?,
          total_bytes = COALESCE(?, total_bytes),
          speed_bps = ?,
          eta_sec = ?,
          filename = COALESCE(?, filename),
          engine_gid = COALESCE(?, engine_gid),
          updated_at = ?
        WHERE id = ?
      `)
      .run(
        stats.progress,
        stats.downloadedBytes,
        stats.totalBytes ?? null,
        stats.speedBps,
        stats.etaSec,
        stats.filename ?? null,
        stats.engineGid ?? null,
        now,
        id,
      );
  }

  public updateDownloadPriorityAndLimits(id: string, priority: number, speedLimitBps: number): void {
    this.database.db
      .prepare('UPDATE download_jobs SET priority = ?, speed_limit_bps = ?, updated_at = ? WHERE id = ?')
      .run(priority, speedLimitBps, new Date().toISOString(), id);
  }

  public updateDownloadMetadataJson(id: string, metadataJson: string | null): void {
    this.database.db
      .prepare('UPDATE download_jobs SET metadata_json = ?, updated_at = ? WHERE id = ?')
      .run(metadataJson, new Date().toISOString(), id);
  }

  public deleteDownloadRecord(id: string): void {
    this.database.db.prepare('DELETE FROM download_jobs WHERE id = ?').run(id);
  }

  public appendHistory(
    downloadJobId: string,
    eventType: string,
    fromState: string | null,
    toState: string | null,
    detail: string | null,
    bytesTransferred: number | null = null,
    speedBps: number | null = null,
  ): void {
    this.database.db
      .prepare(`
        INSERT INTO download_history (
          download_job_id, event_type, from_state, to_state, detail,
          bytes_transferred, speed_bps, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        downloadJobId,
        eventType,
        fromState,
        toState,
        detail,
        bytesTransferred,
        speedBps,
        new Date().toISOString(),
      );
  }

  public getDownloadHistory(downloadJobId: string, limit = 100): HistoryEntry[] {
    const rows = this.database.db
      .prepare(`
        SELECT * FROM download_history
        WHERE download_job_id = ?
        ORDER BY id DESC LIMIT ?
      `)
      .all(downloadJobId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      downloadJobId: String(r.download_job_id),
      eventType: String(r.event_type),
      fromState: r.from_state ? String(r.from_state) : null,
      toState: r.to_state ? String(r.to_state) : null,
      detail: r.detail ? String(r.detail) : null,
      bytesTransferred: r.bytes_transferred !== null ? Number(r.bytes_transferred) : null,
      speedBps: r.speed_bps !== null ? Number(r.speed_bps) : null,
      createdAt: String(r.created_at),
    }));
  }

  public saveMediaMetadata(
    downloadJobId: string,
    meta: {
      title: string;
      uploader?: string | null;
      durationSec?: number | null;
      thumbnail?: string | null;
      isLive?: boolean;
      isPlaylist?: boolean;
      formatsJson?: string | null;
      subtitlesJson?: string | null;
      audioLanguagesJson?: string | null;
      rawSummaryJson?: string | null;
    },
  ): void {
    this.database.db
      .prepare(`
        INSERT INTO media_metadata (
          id, download_job_id, title, uploader, duration_sec, thumbnail,
          is_live, is_playlist, formats_json, subtitles_json, audio_languages_json,
          raw_summary_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(download_job_id) DO UPDATE SET
          title = excluded.title,
          uploader = excluded.uploader,
          duration_sec = excluded.duration_sec,
          thumbnail = excluded.thumbnail,
          formats_json = excluded.formats_json,
          subtitles_json = excluded.subtitles_json,
          audio_languages_json = excluded.audio_languages_json,
          raw_summary_json = excluded.raw_summary_json
      `)
      .run(
        `meta-${downloadJobId}`,
        downloadJobId,
        meta.title,
        meta.uploader ?? null,
        meta.durationSec ?? null,
        meta.thumbnail ?? null,
        meta.isLive ? 1 : 0,
        meta.isPlaylist ? 1 : 0,
        meta.formatsJson ?? null,
        meta.subtitlesJson ?? null,
        meta.audioLanguagesJson ?? null,
        meta.rawSummaryJson ?? null,
        new Date().toISOString(),
      );
  }

  public getMediaMetadata(downloadJobId: string): {
    formatsJson: string | null;
    subtitlesJson: string | null;
    audioLanguagesJson: string | null;
  } | null {
    const row = this.database.db
      .prepare('SELECT formats_json, subtitles_json, audio_languages_json FROM media_metadata WHERE download_job_id = ?')
      .get(downloadJobId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      formatsJson: row.formats_json ? String(row.formats_json) : null,
      subtitlesJson: row.subtitles_json ? String(row.subtitles_json) : null,
      audioLanguagesJson: row.audio_languages_json ? String(row.audio_languages_json) : null,
    };
  }

  // --- Conversion Jobs ---

  public insertConversionJob(job: ConversionJobRecord): ConversionJobRecord {
    this.database.db
      .prepare(`
        INSERT INTO conversion_jobs (
          id, download_job_id, input_path, output_dir, output_path, preset_id,
          options_json, state, progress, fps, speed_ratio, eta_sec,
          encoder_used, hardware_accelerated, fallback_reason, error_message,
          created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        job.id, job.downloadJobId, job.inputPath, job.outputDir, job.outputPath, job.presetId,
        job.optionsJson, job.state, job.progress, job.fps, job.speedRatio, job.etaSec,
        job.encoderUsed, job.hardwareAccelerated ? 1 : 0, job.fallbackReason, job.errorMessage,
        job.createdAt, job.updatedAt, job.completedAt,
      );
    return job;
  }

  public getConversionJob(id: string): ConversionJobRecord | null {
    const row = this.database.db
      .prepare('SELECT * FROM conversion_jobs WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapConversionRow(row) : null;
  }

  public listConversionJobs(limit = 200): ConversionJobRecord[] {
    const rows = this.database.db
      .prepare('SELECT * FROM conversion_jobs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map(mapConversionRow);
  }

  public updateConversionJob(
    id: string,
    patch: Partial<{
      state: ConversionState;
      outputPath: string | null;
      progress: number;
      fps: number;
      speedRatio: number;
      etaSec: number | null;
      encoderUsed: string | null;
      hardwareAccelerated: boolean;
      fallbackReason: string | null;
      errorMessage: string | null;
      completedAt: string | null;
    }>,
  ): ConversionJobRecord | null {
    const cur = this.getConversionJob(id);
    if (!cur) return null;
    const now = new Date().toISOString();
    const next: ConversionJobRecord = {
      ...cur,
      ...patch,
      updatedAt: now,
      completedAt:
        'completedAt' in patch
          ? (patch.completedAt ?? null)
          : patch.state === 'completed'
            ? now
            : cur.completedAt,
    };
    this.database.db
      .prepare(`
        UPDATE conversion_jobs SET
          state = ?, output_path = ?, progress = ?, fps = ?, speed_ratio = ?, eta_sec = ?,
          encoder_used = ?, hardware_accelerated = ?, fallback_reason = ?, error_message = ?,
          updated_at = ?, completed_at = ?
        WHERE id = ?
      `)
      .run(
        next.state, next.outputPath, next.progress, next.fps, next.speedRatio, next.etaSec,
        next.encoderUsed, next.hardwareAccelerated ? 1 : 0, next.fallbackReason, next.errorMessage,
        next.updatedAt, next.completedAt, id,
      );
    return next;
  }

  public deleteConversionJob(id: string): void {
    this.database.db.prepare('DELETE FROM conversion_jobs WHERE id = ?').run(id);
  }

  // --- Settings ---

  public getSettings(defaultDownloadDir?: string): AppSettings {
    const defaults = buildAdaptiveDefaultSettings(defaultDownloadDir);
    const row = this.database.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('app_settings') as { value_json: string } | undefined;
    if (!row) {
      this.saveSettings(defaults);
      return defaults;
    }
    try {
      const parsed = JSON.parse(row.value_json) as Record<string, unknown>;
      // Validate each section independently so one malformed key never wipes all user settings
      const safeSection = <K extends keyof AppSettings>(key: K): AppSettings[K] => {
        const merged = { ...defaults[key], ...(parsed[key] as object | undefined) };
        const res = AppSettingsSchema.shape[key].safeParse(merged);
        if (res.success) return res.data as AppSettings[K];
        // Salvage valid individual fields inside the section
        const out = { ...defaults[key] } as Record<string, unknown>;
        const rawSec = (parsed[key] ?? {}) as Record<string, unknown>;
        const shape = AppSettingsSchema.shape[key].shape as Record<string, { safeParse: (v: unknown) => { success: boolean; data?: unknown } }>;
        for (const fieldKey of Object.keys(shape)) {
          if (fieldKey in rawSec) {
            const fieldRes = shape[fieldKey]!.safeParse(rawSec[fieldKey]);
            if (fieldRes.success) out[fieldKey] = fieldRes.data;
          }
        }
        return out as AppSettings[K];
      };
      return {
        general: safeSection('general'),
        downloads: safeSection('downloads'),
        media: safeSection('media'),
        browser: safeSection('browser'),
        privacy: safeSection('privacy'),
        advanced: safeSection('advanced'),
      };
    } catch {
      return defaults;
    }
  }

  public saveSettings(settings: AppSettings): AppSettings {
    const validated = AppSettingsSchema.parse(settings);
    this.database.db
      .prepare(`
        INSERT INTO settings (key, value_json, updated_at)
        VALUES ('app_settings', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
      `)
      .run(JSON.stringify(validated), new Date().toISOString());
    return validated;
  }

  // --- Presets ---

  public upsertPreset(preset: MediaPreset): void {
    const now = new Date().toISOString();
    this.database.db
      .prepare(`
        INSERT INTO presets (id, name, description, category, built_in, options_json, honest_notice, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          category = excluded.category,
          options_json = excluded.options_json,
          honest_notice = excluded.honest_notice,
          updated_at = excluded.updated_at
      `)
      .run(
        preset.id,
        preset.name,
        preset.description,
        preset.category,
        preset.builtIn ? 1 : 0,
        JSON.stringify(preset.options),
        preset.honestNotice ?? null,
        now,
        now,
      );
  }

  public listPresets(): MediaPreset[] {
    const rows = this.database.db
      .prepare('SELECT * FROM presets ORDER BY built_in DESC, name ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: String(r.description),
      category: String(r.category) as MediaPreset['category'],
      builtIn: Boolean(r.built_in),
      options: JSON.parse(String(r.options_json)),
      honestNotice: r.honest_notice ? String(r.honest_notice) : undefined,
    }));
  }

  public deleteCustomPreset(id: string): boolean {
    const res = this.database.db
      .prepare('DELETE FROM presets WHERE id = ? AND built_in = 0')
      .run(id);
    return Number(res.changes) > 0;
  }

  // --- Engine Versions ---

  public saveEngineHealth(item: EngineHealthItem, previousVersion?: string | null, previousPath?: string | null): void {
    this.database.db
      .prepare(`
        INSERT INTO engine_versions (
          name, version, binary_path, sha256, previous_version, previous_binary_path,
          capabilities_json, healthy, last_verified_at, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET
          version = excluded.version,
          binary_path = excluded.binary_path,
          sha256 = excluded.sha256,
          previous_version = COALESCE(excluded.previous_version, engine_versions.previous_version),
          previous_binary_path = COALESCE(excluded.previous_binary_path, engine_versions.previous_binary_path),
          capabilities_json = excluded.capabilities_json,
          healthy = excluded.healthy,
          last_verified_at = excluded.last_verified_at,
          error_message = excluded.error_message
      `)
      .run(
        item.name,
        item.version,
        item.path,
        item.sha256,
        previousVersion ?? null,
        previousPath ?? null,
        JSON.stringify(item.capabilities),
        item.healthy ? 1 : 0,
        item.lastVerifiedAt,
        item.error,
      );
  }

  public listEngineVersions(): EngineHealthItem[] {
    const rows = this.database.db
      .prepare('SELECT * FROM engine_versions ORDER BY name ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      name: String(r.name) as EngineHealthItem['name'],
      installed: Boolean(r.binary_path),
      version: r.version ? String(r.version) : null,
      path: r.binary_path ? String(r.binary_path) : null,
      sha256: r.sha256 ? String(r.sha256) : null,
      healthy: Boolean(r.healthy),
      capabilities: r.capabilities_json ? JSON.parse(String(r.capabilities_json)) : [],
      lastVerifiedAt: r.last_verified_at ? String(r.last_verified_at) : null,
      error: r.error_message ? String(r.error_message) : null,
    }));
  }

  // --- Scheduled Jobs ---

  public upsertScheduledJob(job: ScheduledJob): void {
    const now = new Date().toISOString();
    this.database.db
      .prepare(`
        INSERT INTO scheduled_jobs (
          id, name, enabled, action, cron_or_time, days_of_week_json,
          target_url, last_run_at, next_run_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          enabled = excluded.enabled,
          action = excluded.action,
          cron_or_time = excluded.cron_or_time,
          days_of_week_json = excluded.days_of_week_json,
          target_url = excluded.target_url,
          last_run_at = excluded.last_run_at,
          next_run_at = excluded.next_run_at,
          updated_at = excluded.updated_at
      `)
      .run(
        job.id, job.name, job.enabled ? 1 : 0, job.action, job.cronOrTime,
        JSON.stringify(job.daysOfWeek), job.targetUrl ?? null,
        job.lastRunAt ?? null, job.nextRunAt ?? null, now, now,
      );
  }

  public listScheduledJobs(): ScheduledJob[] {
    const rows = this.database.db
      .prepare('SELECT * FROM scheduled_jobs ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      enabled: Boolean(r.enabled),
      action: String(r.action) as ScheduledJob['action'],
      cronOrTime: String(r.cron_or_time),
      daysOfWeek: JSON.parse(String(r.days_of_week_json)),
      targetUrl: r.target_url ? String(r.target_url) : undefined,
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      nextRunAt: r.next_run_at ? String(r.next_run_at) : null,
    }));
  }

  public deleteScheduledJob(id: string): void {
    this.database.db.prepare('DELETE FROM scheduled_jobs WHERE id = ?').run(id);
  }

  // --- Site Exclusions ---

  public upsertSiteExclusion(excl: SiteExclusionRecord): void {
    this.database.db
      .prepare(`
        INSERT INTO site_exclusions (id, pattern, exclude_floating_button, exclude_media_detection, exclude_interception, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(pattern) DO UPDATE SET
          exclude_floating_button = excluded.exclude_floating_button,
          exclude_media_detection = excluded.exclude_media_detection,
          exclude_interception = excluded.exclude_interception
      `)
      .run(
        excl.id,
        excl.pattern.trim().toLowerCase(),
        excl.excludeFloatingButton ? 1 : 0,
        excl.excludeMediaDetection ? 1 : 0,
        excl.excludeInterception ? 1 : 0,
        excl.createdAt,
      );
  }

  public listSiteExclusions(): SiteExclusionRecord[] {
    const rows = this.database.db
      .prepare('SELECT * FROM site_exclusions ORDER BY pattern ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      pattern: String(r.pattern),
      excludeFloatingButton: Boolean(r.exclude_floating_button),
      excludeMediaDetection: Boolean(r.exclude_media_detection),
      excludeInterception: Boolean(r.exclude_interception),
      createdAt: String(r.created_at),
    }));
  }

  public deleteSiteExclusion(id: string): void {
    this.database.db.prepare('DELETE FROM site_exclusions WHERE id = ?').run(id);
  }

  // --- Crash Recovery & Maintenance ---

  public recoverInterruptedJobs(autoResumeOnStartup: boolean): CrashRecoveryReport {
    const report: CrashRecoveryReport = {
      recoveredDownloads: [],
      autoQueuedDownloads: [],
      interruptedConversions: [],
    };

    this.database.transaction(() => {
      const downloads = this.listDownloads();
      for (const job of downloads) {
        if (!isRecoverableOnRestart(job.state)) continue;
        // Always transition active/crashed states to 'interrupted' first (clearing stale engineGid),
        // then optionally to 'queued' so we respect ALLOWED_DOWNLOAD_TRANSITIONS without crashing startup.
        this.transitionDownloadState(
          job.id,
          'interrupted',
          { engineGid: null, speedBps: 0, etaSec: null },
          'Interrupted by unexpected shutdown; ready to resume',
        );
        report.recoveredDownloads.push(job.id);
        if (autoResumeOnStartup && job.supportsResume) {
          this.transitionDownloadState(
            job.id,
            'queued',
            { engineGid: null, speedBps: 0, etaSec: null },
            'Recovered on startup and re-queued automatically',
          );
          report.autoQueuedDownloads.push(job.id);
        }
      }

      const conversions = this.listConversionJobs(500);
      for (const cjob of conversions) {
        if (cjob.state === 'probing' || cjob.state === 'converting' || cjob.state === 'verifying') {
          this.updateConversionJob(cjob.id, {
            state: 'failed',
            fps: 0,
            speedRatio: 0,
            etaSec: null,
            errorMessage: 'Conversion was interrupted by application shutdown. Retry to convert again.',
          });
          report.interruptedConversions.push(cjob.id);
        }
      }
    });

    return report;
  }

  public clearCompletedHistory(): number {
    const res = this.database.db
      .prepare("DELETE FROM download_jobs WHERE state IN ('completed', 'cancelled', 'failed', 'unsupported')")
      .run();
    return Number(res.changes);
  }

  public pruneOldHistory(retentionDays: number): number {
    if (retentionDays <= 0) return 0;
    const cutoff = new Date(Date.now() - retentionDays * 86400 * 1000).toISOString();
    const res = this.database.db
      .prepare("DELETE FROM download_jobs WHERE state IN ('completed', 'cancelled', 'failed', 'unsupported') AND updated_at < ?")
      .run(cutoff);
    return Number(res.changes);
  }

  public getStatistics(): {
    totalDownloads: number;
    completedDownloads: number;
    failedDownloads: number;
    activeDownloads: number;
    queuedDownloads: number;
    pausedDownloads: number;
    totalBytesDownloaded: number;
    totalConversions: number;
    completedConversions: number;
  } {
    const dlRows = this.database.db
      .prepare('SELECT state, COUNT(*) as cnt, COALESCE(SUM(downloaded_bytes), 0) as bytes FROM download_jobs GROUP BY state')
      .all() as Array<{ state: string; cnt: number; bytes: number }>;

    let totalDownloads = 0;
    let completedDownloads = 0;
    let failedDownloads = 0;
    let activeDownloads = 0;
    let queuedDownloads = 0;
    let pausedDownloads = 0;
    let totalBytesDownloaded = 0;

    for (const r of dlRows) {
      const cnt = Number(r.cnt);
      totalDownloads += cnt;
      totalBytesDownloaded += Number(r.bytes);
      if (r.state === 'completed') completedDownloads += cnt;
      else if (r.state === 'failed' || r.state === 'unsupported') failedDownloads += cnt;
      else if (r.state === 'queued') queuedDownloads += cnt;
      else if (r.state === 'paused' || r.state === 'interrupted') pausedDownloads += cnt;
      else if (r.state !== 'cancelled') activeDownloads += cnt;
    }

    const convRow = this.database.db
      .prepare("SELECT COUNT(*) as total, SUM(CASE WHEN state = 'completed' THEN 1 ELSE 0 END) as completed FROM conversion_jobs")
      .get() as { total: number; completed: number | null } | undefined;

    return {
      totalDownloads,
      completedDownloads,
      failedDownloads,
      activeDownloads,
      queuedDownloads,
      pausedDownloads,
      totalBytesDownloaded,
      totalConversions: Number(convRow?.total ?? 0),
      completedConversions: Number(convRow?.completed ?? 0),
    };
  }
}
