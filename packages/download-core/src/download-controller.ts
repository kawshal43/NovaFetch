import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {
  type AnalyzedSource,
  type AppSettings,
  type ConversionJobRecord,
  type ConversionOptions,
  type DownloadJobRecord,
  type EnqueueDownloadRequest,
  EnqueueDownloadRequestSchema,
  type HardwareProbeReport,
  type SpeedSample,
  type StandaloneConversionRequest,
  StandaloneConversionRequestSchema,
  clampFilenameForDirectory,
  classifyFileCategory,
  inferSourceKindFromUrl,
  isActiveDownloadState,
  renderFilenameTemplate,
  resolveCollisionFilename,
  sanitizeFilename,
  sanitizeTitleForFilename,
  validateDownloadUrl,
  extractSiteLabel,
} from '@novafetch/shared';
import type { NovaFetchRepository } from '@novafetch/database';
import {
  BUILTIN_MEDIA_PRESETS,
  buildStandardH264Mp4Options,
  inspectStandardH264Mp4Compliance,
  probeHardwareCapabilities,
  probeMediaFile,
  runMediaConversion,
} from '@novafetch/media-core';
import { Aria2Manager } from './aria2-manager.js';
import { type ResolvedEnginePaths, verifyFileHash } from './engine-paths.js';
import { ProcessTracker } from './process-tracker.js';
import { canonicalizeFacebookUrl, resolveDownloadSource } from './source-resolver.js';
import { runYtDlpDownload } from './ytdlp-runner.js';

export interface DownloadControllerOptions {
  repo: NovaFetchRepository;
  enginePaths: ResolvedEnginePaths;
  runtimeDir: string;
  defaultDownloadDir?: string;
}

interface ActiveExecution {
  jobId: string;
  engine: 'aria2' | 'yt-dlp';
  abortController: AbortController;
  gid?: string;
  intent: 'running' | 'pausing' | 'cancelling';
}

export class DownloadController extends EventEmitter {
  public readonly processTracker: ProcessTracker;
  public readonly aria2: Aria2Manager;
  private readonly activeDownloads = new Map<string, ActiveExecution>();
  private readonly retryTimers = new Map<string, NodeJS.Timeout>();
  private readonly speedHistory = new Map<string, SpeedSample[]>();
  private readonly globalSpeedHistory: SpeedSample[] = [];
  private readonly activeConversions = new Map<string, AbortController>();
  private readonly conversionQueue: string[] = [];
  private hwProbeCache: HardwareProbeReport | null = null;
  private readonly analysisCache = new Map<string, { data: AnalyzedSource; expiresAt: number }>();
  private readonly inFlightAnalyses = new Map<string, Promise<AnalyzedSource>>();
  private activePrefetches = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private initialized = false;
  private shuttingDown = false;

  constructor(private readonly opts: DownloadControllerOptions) {
    super();
    this.processTracker = new ProcessTracker(opts.runtimeDir);
    const settings = opts.repo.getSettings(opts.defaultDownloadDir);
    this.aria2 = new Aria2Manager({
      aria2Path: opts.enginePaths.aria2,
      sessionFilePath: path.join(opts.runtimeDir, 'aria2.session'),
      rpcPort: settings.advanced.aria2RpcPort,
      maxConcurrentDownloads: settings.downloads.maxConcurrentDownloads,
      globalSpeedLimitBps: settings.downloads.globalSpeedLimitBps,
      seedRatioLimit: settings.downloads.torrentSeedRatioLimit,
      seedTimeMinutes: settings.downloads.torrentSeedTimeMinutes,
      enableDht: settings.downloads.torrentEnableDht,
      proxyUrl: settings.downloads.proxyMode === 'manual' ? settings.downloads.proxyUrl : undefined,
      processTracker: this.processTracker,
    });
  }

  public async initialize(): Promise<{
    orphansCleaned: number;
    recovery: ReturnType<NovaFetchRepository['recoverInterruptedJobs']>;
  }> {
    if (this.initialized) {
      return { orphansCleaned: 0, recovery: { recoveredDownloads: [], autoQueuedDownloads: [], interruptedConversions: [] } };
    }
    this.initialized = true;
    this.shuttingDown = false;

    // Seed built-in media presets
    for (const preset of BUILTIN_MEDIA_PRESETS) {
      this.opts.repo.upsertPreset(preset);
    }

    const orphansCleaned = this.processTracker.cleanupStaleOrphans();
    const settings = this.getSettings();
    const recovery = this.opts.repo.recoverInterruptedJobs(settings.downloads.autoResumeOnStartup);

    // Start polling timer for active aria2 downloads & global telemetry
    this.pollTimer = setInterval(() => {
      void this.tickActiveJobs();
    }, 500);

    // Pump queued downloads on startup
    void this.pumpQueue();
    return { orphansCleaned, recovery };
  }

  public async shutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const timer of this.retryTimers.values()) clearTimeout(timer);
    this.retryTimers.clear();

    for (const exec of this.activeDownloads.values()) {
      exec.intent = 'pausing';
      exec.abortController.abort();
    }
    for (const ac of this.activeConversions.values()) {
      ac.abort();
    }
    await this.aria2.stop();
    this.processTracker.terminateAll();
  }

  public getSettings(): AppSettings {
    return this.opts.repo.getSettings(this.opts.defaultDownloadDir);
  }

  public async applySettings(next: AppSettings): Promise<AppSettings> {
    const saved = this.opts.repo.saveSettings(next);
    await this.aria2.setGlobalOptions({
      maxConcurrentDownloads: saved.downloads.maxConcurrentDownloads,
      globalSpeedLimitBps: saved.downloads.globalSpeedLimitBps,
    });
    void this.pumpQueue();
    return saved;
  }

  public hasActiveJobs(): boolean {
    return this.activeDownloads.size > 0 || this.activeConversions.size > 0;
  }

  public async getHardwareProbe(forceRefresh = false): Promise<HardwareProbeReport> {
    if (!forceRefresh && this.hwProbeCache) return this.hwProbeCache;
    this.hwProbeCache = await probeHardwareCapabilities(this.opts.enginePaths.ffmpeg, this.opts.enginePaths.ffprobe);
    return this.hwProbeCache;
  }

  private isLoopbackUrl(rawUrl: string): boolean {
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    } catch {
      return false;
    }
  }

  public async analyzeUrl(
    rawUrl: string,
    headers?: { referer?: string; userAgent?: string },
    forceEngine?: 'auto' | 'aria2' | 'yt-dlp',
    allowPlaylist = true,
    opts?: { bypassCache?: boolean; isPrefetch?: boolean },
  ): Promise<AnalyzedSource> {
    const settings = this.getSettings();
    const proxyUrl =
      settings.downloads.proxyMode === 'manual' && settings.downloads.proxyUrl
        ? settings.downloads.proxyUrl
        : undefined;
    const engineMode = forceEngine ?? 'auto';
    const canonicalKeyUrl = canonicalizeFacebookUrl(rawUrl.trim());
    const cacheKey = `${canonicalKeyUrl}|${engineMode}|${allowPlaylist ? '1' : '0'}|${proxyUrl ?? ''}`;
    const cacheable = !this.isLoopbackUrl(canonicalKeyUrl);

    if (cacheable && !opts?.bypassCache) {
      const cached = this.analysisCache.get(cacheKey);
      if (cached) {
        if (cached.expiresAt > Date.now()) {
          // Refresh LRU position
          this.analysisCache.delete(cacheKey);
          this.analysisCache.set(cacheKey, cached);
          return cached.data;
        }
        this.analysisCache.delete(cacheKey);
      }

      const existingInFlight = this.inFlightAnalyses.get(cacheKey);
      if (existingInFlight) {
        return existingInFlight;
      }
    }

    // Never allow background prefetches to saturate CPU/network or queue up behind each other
    if (opts?.isPrefetch) {
      if (!settings.browser.prefetchQualities || this.activePrefetches >= 1) {
        throw new Error('PREFETCH_SKIPPED');
      }
      this.activePrefetches += 1;
    }

    const work = resolveDownloadSource(rawUrl, {
      enginePaths: this.opts.enginePaths,
      headers,
      proxyUrl,
      forceEngine: engineMode,
      allowPlaylist,
    })
      .then((result) => {
        if (cacheable && !result.unsupportedReason) {
          if (this.analysisCache.size >= 120) {
            const oldestKey = this.analysisCache.keys().next().value;
            if (oldestKey) this.analysisCache.delete(oldestKey);
          }
          // 8-minute TTL so reopening menus or popups is instant while expiring signed URLs stay fresh
          this.analysisCache.set(cacheKey, { data: result, expiresAt: Date.now() + 8 * 60 * 1000 });
        }
        return result;
      })
      .finally(() => {
        if (this.inFlightAnalyses.get(cacheKey) === work) {
          this.inFlightAnalyses.delete(cacheKey);
        }
        if (opts?.isPrefetch) {
          this.activePrefetches = Math.max(0, this.activePrefetches - 1);
        }
      });

    if (cacheable) {
      this.inFlightAnalyses.set(cacheKey, work);
    }
    return work;
  }

  public checkDiskSpaceBytes(dirPath: string): number | null {
    try {
      let target = dirPath;
      while (!fs.existsSync(target)) {
        const parent = path.dirname(target);
        if (parent === target) break;
        target = parent;
      }
      const stats = fs.statfsSync(target);
      return Number(stats.bavail) * Number(stats.bsize);
    } catch {
      return null;
    }
  }

  private resolveTargetDirectory(saveDir: string | undefined, category: string): string {
    const settings = this.getSettings();
    const base = saveDir && saveDir.trim() ? saveDir.trim() : settings.general.defaultDownloadDir;
    if (!saveDir && settings.downloads.categorizeByFolder && category !== 'other') {
      const folderMap: Record<string, string> = {
        videos: 'Videos',
        audio: 'Audio',
        documents: 'Documents',
        images: 'Images',
        archives: 'Archives',
        applications: 'Applications',
        torrents: 'Torrents',
      };
      const sub = folderMap[category];
      if (sub) return path.join(base, sub);
    }
    return base;
  }

  private isPathInsideDir(filePath: string, dirPath: string): boolean {
    const normFile = process.platform === 'win32' ? path.resolve(filePath).toLowerCase() : path.resolve(filePath);
    const normDir = process.platform === 'win32' ? path.resolve(dirPath).toLowerCase() : path.resolve(dirPath);
    const rel = path.relative(normDir, normFile);
    return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
  }

  private safeRemoveJobTempDir(tempDir: string | null | undefined, jobId: string): void {
    if (!tempDir) return;
    if (path.basename(tempDir) !== jobId && !tempDir.includes('.novafetch-tmp')) return;
    try {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {}
  }

  private applyFilenameTemplateIfConfigured(
    rawTitle: string,
    fallbackFilename: string,
    site: string,
    uploader?: string,
  ): string {
    const template = this.getSettings().downloads.filenameTemplate?.trim();
    if (!template || template === '{title}.{ext}') {
      return sanitizeTitleForFilename(fallbackFilename);
    }
    const ext = path.extname(fallbackFilename).replace(/^\./, '') || 'mp4';
    const stemTitle = rawTitle || path.basename(fallbackFilename, path.extname(fallbackFilename));
    return renderFilenameTemplate(template, {
      title: stemTitle,
      ext,
      site,
      uploader,
    });
  }

  private resolveTempDirForJob(saveDir: string, jobId: string): string {
    const settings = this.getSettings();
    if (settings.downloads.stagingStrategy === 'custom' && settings.downloads.customStagingDir.trim()) {
      return path.join(settings.downloads.customStagingDir.trim(), jobId);
    }
    // Default: same-volume staging so finalization is an instant atomic rename on any drive
    return path.join(saveDir, '.novafetch-tmp', jobId);
  }

  public async enqueueDownload(rawReq: EnqueueDownloadRequest): Promise<DownloadJobRecord> {
    const req = EnqueueDownloadRequestSchema.parse(rawReq);

    // Idempotency protection (essential for Chrome Native Messaging retries)
    if (req.idempotencyKey) {
      const existing = this.opts.repo.findByIdempotencyKey(req.idempotencyKey);
      if (existing) return existing;
    }

    const urlCheck = validateDownloadUrl(req.url);
    if (!urlCheck.valid || !urlCheck.normalized) {
      throw new Error(urlCheck.reason ?? 'Invalid download URL');
    }

    const settings = this.getSettings();

    // Duplicate detection for active downloads
    const activeDup = this.opts.repo.findActiveDuplicateByUrl(urlCheck.normalized);
    if (activeDup && settings.downloads.duplicatePolicy === 'skip') {
      return activeDup;
    }

    // Fast instant-queue path: insert immediately and resolve real title/format/engine in background during 'connecting'
    if (req.deferAnalysis) {
      const inferred = inferSourceKindFromUrl(urlCheck.normalized);
      const site = extractSiteLabel(urlCheck.normalized);
      const isLikelyVideo = inferred === 'media_website' || inferred === 'hls' || inferred === 'dash';
      let derivedName = req.filename?.trim() || '';
      if (!derivedName) {
        try {
          const parsedUrl = new URL(urlCheck.normalized);
          const seg = parsedUrl.pathname.split('/').filter(Boolean).pop();
          if (seg && !isLikelyVideo) {
            derivedName = decodeURIComponent(seg);
          } else if (req.title?.trim()) {
            derivedName = isLikelyVideo ? `${req.title.trim()}.mp4` : req.title.trim();
          } else {
            const vidParam = parsedUrl.searchParams.get('v');
            derivedName = vidParam ? `${site}-${vidParam}.mp4` : isLikelyVideo ? `${site}-video.mp4` : `${site}-download`;
          }
        } catch {
          derivedName = isLikelyVideo ? 'video.mp4' : 'download.bin';
        }
      }

      const jobId = `dl-${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();
      const safeBaseName = sanitizeFilename(derivedName);
      const category =
        req.category ??
        (isLikelyVideo ? 'videos' : classifyFileCategory(safeBaseName, undefined, urlCheck.normalized));
      const saveDir = this.resolveTargetDirectory(req.saveDir, category);
      fs.mkdirSync(saveDir, { recursive: true });
      const clamped = clampFilenameForDirectory(saveDir, safeBaseName);
      const finalName = resolveCollisionFilename(clamped, (cand) => fs.existsSync(path.join(saveDir, cand)));
      const tempDir = this.resolveTempDirForJob(saveDir, jobId);
      const engine: 'aria2' | 'yt-dlp' =
        req.engine === 'aria2' || req.engine === 'yt-dlp' ? req.engine : isLikelyVideo ? 'yt-dlp' : 'aria2';

      const record: DownloadJobRecord = {
        id: jobId,
        idempotencyKey: req.idempotencyKey ?? null,
        url: req.url,
        normalizedUrl: urlCheck.normalized,
        site,
        sourceKind: inferred,
        engine,
        engineGid: null,
        title: req.title?.trim() || finalName,
        filename: finalName,
        saveDir,
        finalPath: null,
        tempDir,
        category,
        mimeType: null,
        state: 'created',
        progress: 0,
        downloadedBytes: 0,
        totalBytes: null,
        speedBps: 0,
        etaSec: null,
        connections: req.connections ?? settings.downloads.defaultConnections,
        priority: req.priority,
        speedLimitBps: req.speedLimitBps ?? settings.downloads.perDownloadSpeedLimitBps,
        supportsResume: true,
        etag: null,
        lastModified: null,
        retryCount: 0,
        maxRetries: settings.downloads.maxRetries,
        errorCode: null,
        errorMessage: null,
        thumbnail: null,
        formatId: req.formatId ?? null,
        audioFormatId: req.audioFormatId ?? null,
        conversionJson: req.conversion ? JSON.stringify(req.conversion) : null,
        headersJson: req.headers ? JSON.stringify(req.headers) : null,
        expectedHashJson: req.expectedHash ? JSON.stringify(req.expectedHash) : null,
        metadataJson: JSON.stringify({
          // Skip redundant yt-dlp JSON analysis when caller already picked a specific format/audio stream
          needsAnalysis: !(req.engine === 'yt-dlp' && (Boolean(req.formatId) || Boolean(req.audioFormatId))),
          requestedEngine: req.engine,
          explicitFilename: Boolean(req.filename?.trim()),
          explicitSaveDir: Boolean(req.saveDir?.trim()),
          audioOnly: req.audioOnly,
          subtitleLanguages: req.subtitleLanguages,
        }),
        origin: req.origin,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      };

      this.opts.repo.insertDownload(record);
      const queued = this.opts.repo.transitionDownloadState(jobId, 'queued');
      const finalRecord = req.startImmediately
        ? queued
        : this.opts.repo.transitionDownloadState(jobId, 'paused', {}, 'Added in paused state');
      this.emit('job:updated', finalRecord);
      if (finalRecord.state === 'queued') {
        void this.pumpQueue();
      }
      return finalRecord;
    }

    // Resolve source metadata quickly unless caller already pinned direct details
    const analyzed = await this.analyzeUrl(
      urlCheck.normalized,
      req.headers,
      req.engine,
      false,
    );

    const jobId = `dl-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const rawName = req.filename
      ? sanitizeFilename(req.filename)
      : this.applyFilenameTemplateIfConfigured(
          req.title || analyzed.title || '',
          analyzed.filename || 'download.bin',
          analyzed.site || extractSiteLabel(req.url),
          analyzed.uploader,
        );
    const safeBaseName = sanitizeFilename(rawName);
    const category = req.category ?? classifyFileCategory(safeBaseName, analyzed.mimeType, urlCheck.normalized);
    const saveDir = this.resolveTargetDirectory(req.saveDir, category);
    fs.mkdirSync(saveDir, { recursive: true });

    const clamped = clampFilenameForDirectory(saveDir, safeBaseName);
    const finalName = resolveCollisionFilename(clamped, (cand) => fs.existsSync(path.join(saveDir, cand)));
    const tempDir = this.resolveTempDirForJob(saveDir, jobId);

    const engine: 'aria2' | 'yt-dlp' =
      req.engine === 'aria2' || req.engine === 'yt-dlp' ? req.engine : analyzed.engine;

    // Pre-check disk space if size is known
    if (analyzed.fileSizeBytes && analyzed.fileSizeBytes > 0) {
      const freeBytes = this.checkDiskSpaceBytes(saveDir);
      const requiredBytes = Math.ceil(analyzed.fileSizeBytes * (req.conversion && req.conversion.mode !== 'original' ? 1.5 : 1.05));
      if (freeBytes !== null && freeBytes < requiredBytes) {
        throw new Error(
          `Insufficient disk space in ${saveDir}: needs ~${Math.ceil(requiredBytes / (1024 * 1024))} MB, only ${Math.floor(freeBytes / (1024 * 1024))} MB available.`,
        );
      }
    }

    const initialState = analyzed.unsupportedReason
      ? 'unsupported'
      : req.startImmediately
        ? 'queued'
        : 'paused';

    const record: DownloadJobRecord = {
      id: jobId,
      idempotencyKey: req.idempotencyKey ?? null,
      url: req.url,
      normalizedUrl: analyzed.normalizedUrl,
      site: analyzed.site || extractSiteLabel(req.url),
      sourceKind: analyzed.sourceKind || inferSourceKindFromUrl(req.url),
      engine,
      engineGid: null,
      title: req.title || analyzed.title || finalName,
      filename: finalName,
      saveDir,
      finalPath: null,
      tempDir,
      category,
      mimeType: analyzed.mimeType ?? null,
      state: 'created',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: analyzed.fileSizeBytes ?? null,
      speedBps: 0,
      etaSec: null,
      connections: req.connections ?? settings.downloads.defaultConnections,
      priority: req.priority,
      speedLimitBps: req.speedLimitBps ?? settings.downloads.perDownloadSpeedLimitBps,
      supportsResume: analyzed.supportsResume,
      etag: analyzed.etag ?? null,
      lastModified: analyzed.lastModified ?? null,
      retryCount: 0,
      maxRetries: settings.downloads.maxRetries,
      errorCode: analyzed.unsupportedReason ? 'UNSUPPORTED_SOURCE' : null,
      errorMessage: analyzed.unsupportedReason ?? null,
      thumbnail: analyzed.thumbnail ?? null,
      formatId: req.formatId ?? null,
      audioFormatId: req.audioFormatId ?? null,
      conversionJson: req.conversion ? JSON.stringify(req.conversion) : null,
      headersJson: req.headers ? JSON.stringify(req.headers) : null,
      expectedHashJson: req.expectedHash ? JSON.stringify(req.expectedHash) : null,
      metadataJson: JSON.stringify({
        durationSec: analyzed.durationSec,
        uploader: analyzed.uploader,
        isLive: analyzed.isLive,
        audioOnly:
          req.audioOnly ||
          (analyzed.engine === 'yt-dlp' &&
            Boolean(
              analyzed.formats &&
                analyzed.formats.length > 0 &&
                analyzed.formats.every((f) => !f.hasVideo && f.hasAudio),
            )),
        subtitleLanguages: req.subtitleLanguages,
      }),
      origin: req.origin,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };

    this.opts.repo.insertDownload(record);
    if (analyzed.formats || analyzed.subtitles || analyzed.thumbnail) {
      this.opts.repo.saveMediaMetadata(jobId, {
        title: record.title,
        uploader: analyzed.uploader,
        durationSec: analyzed.durationSec,
        thumbnail: analyzed.thumbnail,
        isLive: analyzed.isLive,
        isPlaylist: analyzed.isPlaylist,
        formatsJson: analyzed.formats ? JSON.stringify(analyzed.formats) : null,
        subtitlesJson: analyzed.subtitles ? JSON.stringify(analyzed.subtitles) : null,
        audioLanguagesJson: analyzed.audioLanguages ? JSON.stringify(analyzed.audioLanguages) : null,
      });
    }

    const transitioned = this.opts.repo.transitionDownloadState(
      jobId,
      initialState === 'paused' ? 'queued' : initialState,
      { errorMessage: analyzed.unsupportedReason ?? null },
      analyzed.unsupportedReason ?? undefined,
    );
    const finalRecord =
      initialState === 'paused'
        ? this.opts.repo.transitionDownloadState(jobId, 'paused', {}, 'Added in paused state')
        : transitioned;

    this.emit('job:updated', finalRecord);
    if (finalRecord.state === 'queued') {
      void this.pumpQueue();
    }
    return finalRecord;
  }

  public async enqueueLocalTorrentFile(torrentFilePath: string, saveDir?: string): Promise<DownloadJobRecord> {
    if (!fs.existsSync(torrentFilePath)) {
      throw new Error(`Torrent file not found: ${torrentFilePath}`);
    }
    const baseName = sanitizeFilename(path.basename(torrentFilePath, '.torrent'));
    const targetDir = this.resolveTargetDirectory(saveDir, 'torrents');
    fs.mkdirSync(targetDir, { recursive: true });
    const jobId = `dl-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const settings = this.getSettings();

    const record: DownloadJobRecord = {
      id: jobId,
      idempotencyKey: null,
      url: torrentFilePath,
      normalizedUrl: torrentFilePath,
      site: 'local-torrent',
      sourceKind: 'torrent',
      engine: 'aria2',
      engineGid: null,
      title: baseName,
      filename: baseName,
      saveDir: targetDir,
      finalPath: null,
      tempDir: this.resolveTempDirForJob(targetDir, jobId),
      category: 'torrents',
      mimeType: 'application/x-bittorrent',
      state: 'created',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: null,
      speedBps: 0,
      etaSec: null,
      connections: settings.downloads.defaultConnections,
      priority: 5,
      speedLimitBps: settings.downloads.perDownloadSpeedLimitBps,
      supportsResume: true,
      etag: null,
      lastModified: null,
      retryCount: 0,
      maxRetries: settings.downloads.maxRetries,
      errorCode: null,
      errorMessage: null,
      thumbnail: null,
      formatId: null,
      audioFormatId: null,
      conversionJson: null,
      headersJson: null,
      expectedHashJson: null,
      metadataJson: JSON.stringify({ localTorrentPath: torrentFilePath }),
      origin: 'drag-drop',
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    this.opts.repo.insertDownload(record);
    const queued = this.opts.repo.transitionDownloadState(jobId, 'queued');
    this.emit('job:updated', queued);
    void this.pumpQueue();
    return queued;
  }

  public async pumpQueue(): Promise<void> {
    if (this.shuttingDown) return;
    const settings = this.getSettings();
    const slotsAvailable = settings.downloads.maxConcurrentDownloads - this.activeDownloads.size;
    if (slotsAvailable <= 0) return;

    const queued = this.opts.repo.listDownloads({ state: 'queued' });
    // Highest priority first, then oldest createdAt first (FIFO within same priority)
    queued.sort((a, b) => (b.priority - a.priority) || a.createdAt.localeCompare(b.createdAt));

    const toStart = queued.slice(0, slotsAvailable);
    for (const job of toStart) {
      if (this.activeDownloads.has(job.id)) continue;
      void this.startJobExecution(job);
    }
  }

  private async validateRemoteUnchangedBeforeResume(job: DownloadJobRecord): Promise<boolean> {
    if (job.engine !== 'aria2' || job.sourceKind === 'torrent' || job.sourceKind === 'magnet' || job.sourceKind === 'ftp') {
      return true;
    }
    if (!job.tempDir || !fs.existsSync(job.tempDir)) return true;
    const partialFile = path.join(job.tempDir, job.filename);
    if (!fs.existsSync(partialFile) || fs.statSync(partialFile).size === 0) return true;
    if (!job.etag && !job.lastModified) return true;

    try {
      const savedHeaders = job.headersJson
        ? (JSON.parse(job.headersJson) as { referer?: string; userAgent?: string })
        : undefined;
      const reqHeaders: Record<string, string> = {};
      if (savedHeaders?.referer) reqHeaders['Referer'] = savedHeaders.referer;
      if (savedHeaders?.userAgent) reqHeaders['User-Agent'] = savedHeaders.userAgent;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      let res: Response;
      try {
        res = await fetch(job.normalizedUrl, {
          method: 'HEAD',
          headers: reqHeaders,
          redirect: 'follow',
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      // Never wipe a multi-GB partial download because of a transient 403/405/503 error response!
      if (!res.ok) return true;
      const newEtag = res.headers.get('etag');
      const newMod = res.headers.get('last-modified');
      if (job.etag && newEtag && job.etag !== newEtag) return false;
      if (job.lastModified && newMod && job.lastModified !== newMod) return false;
    } catch {
      // Network error will be handled by aria2 / retry logic
    }
    return true;
  }

  private async startJobExecution(job: DownloadJobRecord): Promise<void> {
    const abortController = new AbortController();
    const exec: ActiveExecution = {
      jobId: job.id,
      engine: job.engine,
      abortController,
      intent: 'running',
    };
    this.activeDownloads.set(job.id, exec);

    try {
      let current = this.opts.repo.transitionDownloadState(job.id, 'connecting', {
        errorCode: null,
        errorMessage: null,
      });
      this.emit('job:updated', current);

      // Perform deferred source resolution (instant-queued links & browser extension video links)
      const parsedMeta = current.metadataJson
        ? (JSON.parse(current.metadataJson) as {
            needsAnalysis?: boolean;
            requestedEngine?: 'auto' | 'aria2' | 'yt-dlp';
            explicitFilename?: boolean;
            explicitSaveDir?: boolean;
            audioOnly?: boolean;
            subtitleLanguages?: string[];
            [k: string]: unknown;
          })
        : {};

      if (parsedMeta.needsAnalysis) {
        const headers = current.headersJson
          ? (JSON.parse(current.headersJson) as { referer?: string; userAgent?: string })
          : undefined;
        const analyzed = await this.analyzeUrl(
          current.normalizedUrl,
          headers,
          parsedMeta.requestedEngine ?? 'auto',
          false,
        );
        if (exec.intent !== 'running') return;

        if (analyzed.unsupportedReason) {
          const unsup = this.opts.repo.transitionDownloadState(
            current.id,
            'unsupported',
            {
              errorCode: 'UNSUPPORTED_SOURCE',
              errorMessage: analyzed.unsupportedReason,
            },
            analyzed.unsupportedReason,
          );
          this.emit('job:updated', unsup);
          return;
        }

        const resolvedEngine: 'aria2' | 'yt-dlp' =
          parsedMeta.requestedEngine === 'aria2' || parsedMeta.requestedEngine === 'yt-dlp'
            ? parsedMeta.requestedEngine
            : analyzed.engine;
        const resolvedBaseName = sanitizeFilename(
          parsedMeta.explicitFilename ? current.filename : analyzed.filename || current.filename,
        );
        const resolvedCategory = classifyFileCategory(resolvedBaseName, analyzed.mimeType, analyzed.normalizedUrl);
        const resolvedSaveDir = parsedMeta.explicitSaveDir
          ? current.saveDir
          : this.resolveTargetDirectory(undefined, resolvedCategory);
        fs.mkdirSync(resolvedSaveDir, { recursive: true });
        const clamped = clampFilenameForDirectory(resolvedSaveDir, resolvedBaseName);
        const resolvedFinalName = resolveCollisionFilename(clamped, (cand) =>
          fs.existsSync(path.join(resolvedSaveDir, cand)),
        );

        const detectedAudioOnly =
          Boolean(parsedMeta.audioOnly) ||
          (resolvedEngine === 'yt-dlp' &&
            Boolean(
              analyzed.formats &&
                analyzed.formats.length > 0 &&
                analyzed.formats.every((f) => !f.hasVideo && f.hasAudio),
            ));

        const nextMeta = {
          ...parsedMeta,
          needsAnalysis: false,
          audioOnly: detectedAudioOnly,
          durationSec: analyzed.durationSec,
          uploader: analyzed.uploader,
          isLive: analyzed.isLive,
        };

        current = this.opts.repo.updateDownloadResolvedInfo(current.id, {
          normalizedUrl: analyzed.normalizedUrl,
          site: analyzed.site || current.site,
          sourceKind: analyzed.sourceKind || current.sourceKind,
          engine: resolvedEngine,
          title: analyzed.title || resolvedFinalName,
          filename: resolvedFinalName,
          saveDir: resolvedSaveDir,
          category: resolvedCategory,
          mimeType: analyzed.mimeType ?? null,
          totalBytes: analyzed.fileSizeBytes ?? null,
          supportsResume: analyzed.supportsResume,
          etag: analyzed.etag ?? null,
          lastModified: analyzed.lastModified ?? null,
          thumbnail: analyzed.thumbnail ?? null,
          metadataJson: JSON.stringify(nextMeta),
        });
        exec.engine = current.engine;

        if (analyzed.formats || analyzed.subtitles || analyzed.thumbnail) {
          this.opts.repo.saveMediaMetadata(current.id, {
            title: current.title,
            uploader: analyzed.uploader,
            durationSec: analyzed.durationSec,
            thumbnail: analyzed.thumbnail,
            isLive: analyzed.isLive,
            isPlaylist: analyzed.isPlaylist,
            formatsJson: analyzed.formats ? JSON.stringify(analyzed.formats) : null,
            subtitlesJson: analyzed.subtitles ? JSON.stringify(analyzed.subtitles) : null,
            audioLanguagesJson: analyzed.audioLanguages ? JSON.stringify(analyzed.audioLanguages) : null,
          });
        }
        this.emit('job:updated', current);
      }

      const tempDir = this.resolveTempDirForJob(current.saveDir, current.id);
      fs.mkdirSync(tempDir, { recursive: true });

      // Validate remote ETag / Last-Modified before resuming existing partial file
      const unchanged = await this.validateRemoteUnchangedBeforeResume(current);
      if (exec.intent !== 'running') return;
      if (!unchanged) {
        this.safeRemoveJobTempDir(tempDir, current.id);
        fs.mkdirSync(tempDir, { recursive: true });
        this.opts.repo.appendHistory(
          current.id,
          'remote_changed',
          current.state,
          current.state,
          'Remote file ETag/Last-Modified changed since interruption; discarded incompatible partial file and restarting cleanly.',
        );
      }

      if (current.engine === 'aria2') {
        await this.executeAria2Job(current, tempDir, exec);
      } else {
        await this.executeYtDlpJob(current, tempDir, exec);
      }
    } catch (err) {
      await this.handleJobFailure(job.id, err, exec);
    } finally {
      this.activeDownloads.delete(job.id);
      void this.pumpQueue();
    }
  }

  private async executeAria2Job(job: DownloadJobRecord, tempDir: string, exec: ActiveExecution): Promise<void> {
    const headers = job.headersJson ? (JSON.parse(job.headersJson) as { referer?: string; userAgent?: string }) : undefined;
    const meta = job.metadataJson ? (JSON.parse(job.metadataJson) as { localTorrentPath?: string }) : undefined;

    let currentGid: string;
    if (meta?.localTorrentPath && fs.existsSync(meta.localTorrentPath)) {
      currentGid = await this.aria2.addTorrentFile(meta.localTorrentPath, tempDir, job.speedLimitBps);
    } else {
      currentGid = await this.aria2.addUri({
        url: job.normalizedUrl,
        dir: tempDir,
        outFilename: job.filename,
        connections: job.connections,
        speedLimitBps: job.speedLimitBps,
        headers,
        allowResume: job.supportsResume,
      });
    }

    exec.gid = currentGid;
    // Check if user paused or cancelled while addUri/addTorrentFile was in-flight
    if (exec.intent !== 'running') {
      await this.aria2.remove(currentGid);
      return;
    }

    const active = this.opts.repo.transitionDownloadState(job.id, 'downloading', {
      engineGid: currentGid,
      tempDir,
    });
    this.emit('job:updated', active);

    // Wait until aria2 finishes, follows magnet metadata, pauses, errors, or is cancelled
    await new Promise<void>((resolve, reject) => {
      const check = async () => {
        if (exec.intent === 'pausing') {
          // Pause and remove GID from aria2 RPC (aria2 retains .aria2 control file on disk for clean resume without duplicate GID)
          await this.aria2.pause(currentGid);
          await this.aria2.remove(currentGid);
          resolve();
          return;
        }
        if (exec.intent === 'cancelling') {
          await this.aria2.remove(currentGid);
          resolve();
          return;
        }
        try {
          const st = await this.aria2.tellStatus(currentGid);

          // Magnet links complete metadata first and emit followedBy[0] for the real BitTorrent download GID
          if (st.status === 'complete' && st.followedBy && st.followedBy.length > 0) {
            const nextGid = st.followedBy[0]!;
            await this.aria2.remove(currentGid);
            currentGid = nextGid;
            exec.gid = nextGid;
            const refreshed = this.opts.repo.transitionDownloadState(job.id, 'downloading', {
              engineGid: nextGid,
            });
            this.emit('job:updated', refreshed);
            setTimeout(() => { void check(); }, 350);
            return;
          }

          const total = st.totalLength > 0 ? st.totalLength : (job.totalBytes ?? null);
          const progress = total && total > 0 ? Math.min(99.9, Math.round((st.completedLength / total) * 1000) / 10) : 0;
          const eta = total && st.downloadSpeed > 0 ? Math.ceil((total - st.completedLength) / st.downloadSpeed) : null;

          this.recordSpeedSample(job.id, st.downloadSpeed);
          this.opts.repo.updateDownloadProgress(job.id, {
            progress,
            downloadedBytes: st.completedLength,
            totalBytes: total,
            speedBps: st.downloadSpeed,
            etaSec: eta,
          });
          const refreshed = this.opts.repo.getDownload(job.id);
          if (refreshed) this.emit('job:updated', refreshed);

          if (st.status === 'complete') {
            const existingFiles = st.files
              .map((f) => f.path)
              .filter((p): p is string => Boolean(p && fs.existsSync(p) && fs.statSync(p).isFile()));
            await this.aria2.remove(currentGid);
            if (existingFiles.length > 1) {
              await this.finalizeMultiFileTorrent(job.id, existingFiles, tempDir);
            } else {
              const produced = existingFiles[0] ?? path.join(tempDir, job.filename);
              await this.finalizeDownloadedFile(job.id, produced, tempDir);
            }
            resolve();
            return;
          }
          if (st.status === 'error') {
            await this.aria2.remove(currentGid);
            reject(new Error(st.errorMessage || `aria2 error code ${st.errorCode ?? 'unknown'}`));
            return;
          }
          if (st.status === 'removed') {
            resolve();
            return;
          }
          if (st.status === 'paused' && (exec.intent as ActiveExecution['intent']) === 'pausing') {
            await this.aria2.remove(currentGid);
            resolve();
            return;
          }
        } catch (err) {
          reject(err);
          return;
        }
        setTimeout(() => { void check(); }, 350);
      };
      void check();
    });
  }

  private async finalizeMultiFileTorrent(jobId: string, files: string[], tempDir: string): Promise<void> {
    const job = this.opts.repo.getDownload(jobId);
    if (!job) return;
    const verifying = this.opts.repo.transitionDownloadState(jobId, 'verifying', { speedBps: 0, etaSec: 0 });
    this.emit('job:updated', verifying);

    const folderBase = sanitizeFilename(job.title || job.filename || `torrent-${job.id}`);
    const uniqueFolder = resolveCollisionFilename(folderBase, (c) => fs.existsSync(path.join(job.saveDir, c)));
    const destRoot = path.join(job.saveDir, uniqueFolder);
    fs.mkdirSync(destRoot, { recursive: true });

    let totalSize = 0;
    for (const filePath of files) {
      const rel = this.isPathInsideDir(filePath, tempDir)
        ? path.relative(tempDir, filePath)
        : path.basename(filePath);
      const destPath = path.join(destRoot, rel);
      this.moveFileAtomically(filePath, destPath);
      try {
        totalSize += fs.statSync(destPath).size;
      } catch {}
    }

    this.safeRemoveJobTempDir(tempDir, jobId);

    const completed = this.opts.repo.transitionDownloadState(
      jobId,
      'completed',
      {
        filename: uniqueFolder,
        finalPath: destRoot,
        progress: 100,
        downloadedBytes: totalSize,
        totalBytes: totalSize,
        speedBps: 0,
        etaSec: 0,
        errorCode: null,
        errorMessage: null,
      },
      `Saved ${files.length} files to ${destRoot}`,
    );
    this.emit('job:updated', completed);
    this.emit('job:completed', completed);
  }

  private async executeYtDlpJob(job: DownloadJobRecord, tempDir: string, exec: ActiveExecution): Promise<void> {
    const settings = this.getSettings();
    const headers = job.headersJson ? (JSON.parse(job.headersJson) as { referer?: string; userAgent?: string }) : undefined;
    const meta = job.metadataJson ? (JSON.parse(job.metadataJson) as { audioOnly?: boolean; subtitleLanguages?: string[] }) : undefined;

    let formatHasAudio = false;
    if (job.formatId && !job.audioFormatId) {
      try {
        const mediaMeta = this.opts.repo.getMediaMetadata(job.id);
        if (mediaMeta?.formatsJson) {
          const fmts = JSON.parse(mediaMeta.formatsJson) as Array<{ formatId?: string; hasAudio?: boolean }>;
          const matched = fmts.find((f) => f.formatId === job.formatId);
          formatHasAudio = Boolean(matched?.hasAudio);
        }
      } catch {}
    }

    const active = this.opts.repo.transitionDownloadState(job.id, 'downloading', { tempDir });
    this.emit('job:updated', active);

    const stem = path.basename(job.filename, path.extname(job.filename)) || 'media';
    const result = await runYtDlpDownload({
      enginePaths: this.opts.enginePaths,
      url: job.normalizedUrl,
      tempDir,
      outputBaseName: sanitizeFilename(stem),
      formatId: job.formatId,
      audioFormatId: job.audioFormatId,
      formatHasAudio,
      audioOnly: Boolean(meta?.audioOnly) || job.category === 'audio',
      subtitleLanguages: meta?.subtitleLanguages,
      speedLimitBps: job.speedLimitBps,
      proxyUrl: settings.downloads.proxyMode === 'manual' && settings.downloads.proxyUrl ? settings.downloads.proxyUrl : undefined,
      headers,
      embedThumbnails: settings.media.embedThumbnails,
      preserveChapters: settings.media.preserveChapters,
      processTracker: this.processTracker,
      signal: exec.abortController.signal,
      onProgress: (p) => {
        if (exec.intent !== 'running') return;
        this.recordSpeedSample(job.id, p.speedBps);
        if (p.status === 'merging') {
          const cur = this.opts.repo.getDownload(job.id);
          if (cur && cur.state === 'downloading') {
            const merging = this.opts.repo.transitionDownloadState(job.id, 'merging', {
              progress: 99,
              speedBps: 0,
              etaSec: null,
            });
            this.emit('job:updated', merging);
          }
          return;
        }
        this.opts.repo.updateDownloadProgress(job.id, {
          progress: p.progress,
          downloadedBytes: p.downloadedBytes,
          totalBytes: p.totalBytes,
          speedBps: p.speedBps,
          etaSec: p.etaSec,
        });
        const refreshed = this.opts.repo.getDownload(job.id);
        if (refreshed) this.emit('job:updated', refreshed);
      },
    });

    if (exec.intent !== 'running') return;

    // Copy any downloaded sidecar subtitles next to final output
    for (const subPath of result.subtitleFiles) {
      const subDest = path.join(job.saveDir, path.basename(subPath));
      try {
        fs.copyFileSync(subPath, subDest);
      } catch {}
    }

    await this.finalizeDownloadedFile(job.id, result.outputFilePath, tempDir);
  }

  private moveFileAtomically(src: string, dest: string): void {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try {
      fs.renameSync(src, dest);
    } catch {
      // Cross-device fallback (e.g., if user configured custom staging on another drive)
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
    }
  }

  private async finalizeDownloadedFile(jobId: string, producedPath: string, tempDir: string): Promise<void> {
    let job = this.opts.repo.getDownload(jobId);
    if (!job) return;

    if (!fs.existsSync(producedPath)) {
      throw new Error(`Downloaded file missing at ${producedPath}`);
    }

    // Verify cryptographic hash on the ACTUAL downloaded bytes BEFORE any post-download FFmpeg conversion!
    if (job.expectedHashJson) {
      const expectedHashStr = job.expectedHashJson;
      job = this.opts.repo.transitionDownloadState(jobId, 'verifying', {
        speedBps: 0,
        etaSec: 0,
      });
      this.emit('job:updated', job);
      const expected = JSON.parse(expectedHashStr) as { algorithm: 'sha256' | 'md5' | 'sha1'; value: string };
      const check = await verifyFileHash(producedPath, expected.algorithm, expected.value);
      if (!check.ok) {
        throw new Error(`File integrity verification failed (${expected.algorithm}): expected ${check.expected}, got ${check.actual}`);
      }
    }

    // Optional post-download FFmpeg conversion OR automatic universal H.264/AAC/.mp4/YUV420 8-bit standardization
    let finalProducedPath = producedPath;
    const settings = this.getSettings();
    const activeExec = this.activeDownloads.get(jobId);

    if (job.conversionJson) {
      const convOpts = JSON.parse(job.conversionJson) as ConversionOptions;
      if (convOpts.mode !== 'original') {
        if (job.state !== 'converting') {
          // If we already ran hash verification above, transition directly back via allowed states? Note: verifying -> converting isn't needed if we run hash before converting only when no conversion OR allow verifying -> converting? Let's keep state flow clean!
          job = this.opts.repo.transitionDownloadState(jobId, 'converting', {
            progress: 0,
            speedBps: 0,
            etaSec: null,
          });
          this.emit('job:updated', job);
        }

        const hwReport = await this.getHardwareProbe();
        const convDir = convOpts.outputDir || job.saveDir;
        const convRes = await runMediaConversion({
          jobId: `post-${jobId}`,
          ffmpegPath: this.opts.enginePaths.ffmpeg,
          ffprobePath: this.opts.enginePaths.ffprobe,
          inputPath: producedPath,
          outputDir: convDir,
          outputFilename: convOpts.outputFilename || path.basename(job.filename, path.extname(job.filename)),
          options: convOpts,
          hwReport,
          onSpawned: (proc) => this.processTracker.register(proc, 'ffmpeg'),
          signal: activeExec?.abortController.signal,
          onProgress: (ev) => {
            this.opts.repo.updateDownloadProgress(jobId, {
              progress: ev.progress,
              downloadedBytes: job!.downloadedBytes,
              speedBps: 0,
              etaSec: ev.etaSec,
            });
            const updated = this.opts.repo.getDownload(jobId);
            if (updated) this.emit('job:updated', updated);
          },
        });

        if (convOpts.keepOriginal) {
          const origName = resolveCollisionFilename(
            clampFilenameForDirectory(job.saveDir, path.basename(producedPath)),
            (c) => fs.existsSync(path.join(job!.saveDir, c)),
          );
          this.moveFileAtomically(producedPath, path.join(job.saveDir, origName));
        }

        finalProducedPath = convRes.outputPath;
      }
    } else if (settings.media.standardizeVideoToH264Mp4 && !job.expectedHashJson) {
      const meta = job.metadataJson
        ? (JSON.parse(job.metadataJson) as { audioOnly?: boolean })
        : undefined;
      const isAudioOnlyJob = Boolean(meta?.audioOnly) || job.category === 'audio';
      const isVideoCandidate =
        !isAudioOnlyJob &&
        (job.engine === 'yt-dlp' ||
          job.category === 'videos' ||
          /\.(mp4|webm|mkv|mov|m4v|avi|flv|ogv|ts|mts|m2ts|3gp|wmv)$/i.test(producedPath));

      if (isVideoCandidate) {
        let probed: Awaited<ReturnType<typeof probeMediaFile>> | null = null;
        try {
          probed = await probeMediaFile(this.opts.enginePaths.ffprobe, producedPath);
        } catch {
          // Non-media or unreadable file; leave untouched
        }

        if (probed) {
          const compliance = inspectStandardH264Mp4Compliance(probed, producedPath);
          if (compliance.hasVideo && !compliance.isCompliant) {
            job = this.opts.repo.transitionDownloadState(
              jobId,
              'converting',
              {
                progress: 0,
                speedBps: 0,
                etaSec: null,
              },
              `Standardizing video to H.264 (avc1) / AAC / .mp4 / YUV 4:2:0 8-bit (${compliance.reasons.join(', ')})`,
            );
            this.emit('job:updated', job);

            const hwReport = await this.getHardwareProbe();
            const stdOpts = buildStandardH264Mp4Options({
              compliance,
              hardwareAccel: settings.media.hardwareAccel,
              allowCpuFallback: settings.media.allowCpuFallback,
              outputDir: job.saveDir,
              outputFilename: path.basename(job.filename, path.extname(job.filename)),
            });

            const convRes = await runMediaConversion({
              jobId: `std-${jobId}`,
              ffmpegPath: this.opts.enginePaths.ffmpeg,
              ffprobePath: this.opts.enginePaths.ffprobe,
              inputPath: producedPath,
              outputDir: job.saveDir,
              outputFilename: path.basename(job.filename, path.extname(job.filename)),
              options: stdOpts,
              hwReport,
              onSpawned: (proc) => this.processTracker.register(proc, 'ffmpeg'),
              signal: activeExec?.abortController.signal,
              onProgress: (ev) => {
                this.opts.repo.updateDownloadProgress(jobId, {
                  progress: ev.progress,
                  downloadedBytes: job!.downloadedBytes,
                  speedBps: 0,
                  etaSec: ev.etaSec,
                });
                const updated = this.opts.repo.getDownload(jobId);
                if (updated) this.emit('job:updated', updated);
              },
            });
            finalProducedPath = convRes.outputPath;
          }
        }
      }
    }

    // Final verification stage (existence, non-empty)
    if (job.state !== 'verifying') {
      job = this.opts.repo.transitionDownloadState(jobId, 'verifying', {
        speedBps: 0,
        etaSec: 0,
      });
      this.emit('job:updated', job);
    }

    // Move into final directory if still inside tempDir (case-insensitive check on Windows)
    let finalPath = finalProducedPath;
    if (this.isPathInsideDir(finalProducedPath, tempDir)) {
      const producedExt = path.extname(finalProducedPath);
      const desiredStem = path.basename(job.filename, path.extname(job.filename));
      const candidateName = clampFilenameForDirectory(
        job.saveDir,
        sanitizeFilename(producedExt ? `${desiredStem}${producedExt}` : job.filename),
      );
      const uniqueName = resolveCollisionFilename(candidateName, (c) => fs.existsSync(path.join(job!.saveDir, c)));
      finalPath = path.join(job.saveDir, uniqueName);
      this.moveFileAtomically(finalProducedPath, finalPath);
    }

    const finalSize = fs.statSync(finalPath).size;
    // Clean up verified job-owned temp dir
    this.safeRemoveJobTempDir(tempDir, jobId);

    const completed = this.opts.repo.transitionDownloadState(
      jobId,
      'completed',
      {
        filename: path.basename(finalPath),
        finalPath,
        progress: 100,
        downloadedBytes: finalSize,
        totalBytes: finalSize,
        speedBps: 0,
        etaSec: 0,
        errorCode: null,
        errorMessage: null,
      },
      `Saved to ${finalPath}`,
    );
    this.emit('job:updated', completed);
    this.emit('job:completed', completed);
  }

  private async handleJobFailure(jobId: string, err: unknown, exec: ActiveExecution): Promise<void> {
    const job = this.opts.repo.getDownload(jobId);
    if (!job) return;

    if (exec.intent === 'pausing') {
      if (job.state !== 'paused') {
        const paused = this.opts.repo.transitionDownloadState(jobId, 'paused', { speedBps: 0, etaSec: null });
        this.emit('job:updated', paused);
      }
      return;
    }
    if (exec.intent === 'cancelling') {
      if (job.state !== 'cancelled') {
        const cancelled = this.opts.repo.transitionDownloadState(jobId, 'cancelled', { speedBps: 0, etaSec: null });
        this.emit('job:updated', cancelled);
      }
      return;
    }

    const message = err instanceof Error ? err.message : String(err);
    const settings = this.getSettings();
    const isPermanent =
      /HTTP\s*(400|401|403|404|410|451)|DRM|Unsupported|integrity verification failed|Insufficient disk space/i.test(message);

    if (!isPermanent && job.retryCount < job.maxRetries && !this.shuttingDown) {
      const nextRetry = job.retryCount + 1;
      const delayMs = Math.min(60000, settings.downloads.retryBaseDelayMs * Math.pow(2, nextRetry - 1));
      const retrying = this.opts.repo.transitionDownloadState(
        jobId,
        'retrying',
        {
          retryCount: nextRetry,
          speedBps: 0,
          etaSec: null,
          errorMessage: `Retry ${nextRetry}/${job.maxRetries} in ${Math.round(delayMs / 1000)}s: ${message}`,
        },
        `Scheduled retry ${nextRetry}/${job.maxRetries}`,
      );
      this.emit('job:updated', retrying);

      const timer = setTimeout(() => {
        this.retryTimers.delete(jobId);
        const cur = this.opts.repo.getDownload(jobId);
        if (cur && cur.state === 'retrying') {
          const queued = this.opts.repo.transitionDownloadState(jobId, 'queued');
          this.emit('job:updated', queued);
          void this.pumpQueue();
        }
      }, delayMs);
      this.retryTimers.set(jobId, timer);
      return;
    }

    const failed = this.opts.repo.transitionDownloadState(
      jobId,
      'failed',
      {
        speedBps: 0,
        etaSec: null,
        errorCode: isPermanent ? 'PERMANENT_ERROR' : 'DOWNLOAD_FAILED',
        errorMessage: message,
      },
      message,
    );
    this.emit('job:updated', failed);
    this.emit('job:failed', failed);
  }

  // --- User Controls ---

  public async pauseDownload(jobId: string): Promise<DownloadJobRecord | null> {
    const retryTimer = this.retryTimers.get(jobId);
    if (retryTimer) {
      clearTimeout(retryTimer);
      this.retryTimers.delete(jobId);
    }

    const job = this.opts.repo.getDownload(jobId);
    if (!job) return null;

    // Never attempt to pause during non-pausable post-processing or terminal stages
    const pausableStates = new Set(['queued', 'connecting', 'downloading', 'pausing', 'retrying', 'interrupted']);
    if (!pausableStates.has(job.state)) {
      return job;
    }

    const exec = this.activeDownloads.get(jobId);
    if (exec) {
      exec.intent = 'pausing';
      if (job.state === 'downloading' || job.state === 'connecting' || job.state === 'queued' || job.state === 'retrying') {
        const pausing = this.opts.repo.transitionDownloadState(jobId, 'pausing', { speedBps: 0, etaSec: null });
        this.emit('job:updated', pausing);
      }
      if (exec.gid) {
        await this.aria2.pause(exec.gid);
        await this.aria2.remove(exec.gid);
      }
      exec.abortController.abort();
      // Give active runner a moment, then guarantee paused state
      const after = this.opts.repo.getDownload(jobId);
      if (after && after.state === 'pausing') {
        const paused = this.opts.repo.transitionDownloadState(jobId, 'paused', { engineGid: null, speedBps: 0, etaSec: null });
        this.emit('job:updated', paused);
        return paused;
      }
      return after;
    }

    if (job.state === 'queued' || job.state === 'retrying' || job.state === 'interrupted') {
      const paused = this.opts.repo.transitionDownloadState(jobId, 'paused', { engineGid: null, speedBps: 0, etaSec: null });
      this.emit('job:updated', paused);
      return paused;
    }
    return job;
  }

  public async resumeDownload(jobId: string): Promise<DownloadJobRecord | null> {
    const job = this.opts.repo.getDownload(jobId);
    if (!job) return null;
    if (job.state === 'paused' || job.state === 'interrupted' || job.state === 'failed' || job.state === 'cancelled') {
      const queued = this.opts.repo.transitionDownloadState(jobId, 'queued', {
        engineGid: null,
        retryCount: 0,
        errorCode: null,
        errorMessage: null,
      });
      this.emit('job:updated', queued);
      void this.pumpQueue();
      return queued;
    }
    if (job.state === 'unsupported') {
      // Allow re-analyzing an unsupported job (e.g. after transient extractor or network failure)
      let nextMeta: Record<string, unknown> = { needsAnalysis: true };
      if (job.metadataJson) {
        try {
          nextMeta = { ...(JSON.parse(job.metadataJson) as Record<string, unknown>), needsAnalysis: true };
        } catch {}
      }
      this.opts.repo.updateDownloadMetadataJson(job.id, JSON.stringify(nextMeta));
      this.opts.repo.transitionDownloadState(jobId, 'analyzing', { errorCode: null, errorMessage: null });
      const queued = this.opts.repo.transitionDownloadState(jobId, 'queued', {
        engineGid: null,
        retryCount: 0,
        errorCode: null,
        errorMessage: null,
      });
      this.emit('job:updated', queued);
      void this.pumpQueue();
      return queued;
    }
    return job;
  }

  public async retryDownload(jobId: string): Promise<DownloadJobRecord | null> {
    return this.resumeDownload(jobId);
  }

  public async redownload(jobId: string): Promise<DownloadJobRecord | null> {
    const job = this.opts.repo.getDownload(jobId);
    if (!job) return null;
    if (job.state === 'completed') {
      const queued = this.opts.repo.transitionDownloadState(jobId, 'queued', {
        progress: 0,
        downloadedBytes: 0,
        speedBps: 0,
        etaSec: null,
        retryCount: 0,
        finalPath: null,
        completedAt: null,
        errorCode: null,
        errorMessage: null,
      }, 'User initiated re-download');
      this.emit('job:updated', queued);
      void this.pumpQueue();
      return queued;
    }
    return this.resumeDownload(jobId);
  }

  public async cancelDownload(jobId: string, cleanupTemp = true): Promise<DownloadJobRecord | null> {
    const retryTimer = this.retryTimers.get(jobId);
    if (retryTimer) {
      clearTimeout(retryTimer);
      this.retryTimers.delete(jobId);
    }
    const job = this.opts.repo.getDownload(jobId);
    if (!job) return null;

    const exec = this.activeDownloads.get(jobId);
    if (exec) {
      exec.intent = 'cancelling';
      if (exec.gid) await this.aria2.remove(exec.gid);
      exec.abortController.abort();
    }

    if (job.state !== 'completed' && job.state !== 'cancelled') {
      const cancelled = this.opts.repo.transitionDownloadState(jobId, 'cancelled', {
        speedBps: 0,
        etaSec: null,
      });
      this.emit('job:updated', cancelled);
    }

    if (cleanupTemp) {
      this.safeRemoveJobTempDir(job.tempDir, jobId);
    }
    return this.opts.repo.getDownload(jobId);
  }

  public async removeDownload(jobId: string, deleteDownloadedFile = false): Promise<void> {
    const job = this.opts.repo.getDownload(jobId);
    if (!job) return;
    if (isActiveDownloadState(job.state) || job.state === 'queued') {
      await this.cancelDownload(jobId, true);
    } else {
      // Also clean up any leftover partial temp staging for paused/interrupted/failed/cancelled jobs
      this.safeRemoveJobTempDir(job.tempDir, jobId);
    }
    if (deleteDownloadedFile && job.finalPath && fs.existsSync(job.finalPath)) {
      fs.rmSync(job.finalPath, { recursive: true, force: true });
    }
    this.speedHistory.delete(jobId);
    this.opts.repo.deleteDownloadRecord(jobId);
    this.emit('job:removed', jobId);
  }

  public async pauseAll(): Promise<void> {
    const active = this.opts.repo.listDownloads({ state: ['queued', 'connecting', 'downloading', 'retrying'] });
    for (const j of active) {
      await this.pauseDownload(j.id);
    }
  }

  public async resumeAll(): Promise<void> {
    const paused = this.opts.repo.listDownloads({ state: ['paused', 'interrupted'] });
    for (const j of paused) {
      await this.resumeDownload(j.id);
    }
  }

  public async setJobSpeedLimit(jobId: string, speedLimitBps: number): Promise<void> {
    const job = this.opts.repo.getDownload(jobId);
    if (!job) return;
    this.opts.repo.updateDownloadPriorityAndLimits(jobId, job.priority, speedLimitBps);
    const exec = this.activeDownloads.get(jobId);
    if (exec?.gid) {
      await this.aria2.setJobSpeedLimit(exec.gid, speedLimitBps);
    }
    const updated = this.opts.repo.getDownload(jobId);
    if (updated) this.emit('job:updated', updated);
  }

  // --- Standalone Media Converter Queue ---

  public enqueueStandaloneConversion(rawReq: StandaloneConversionRequest): ConversionJobRecord {
    const req = StandaloneConversionRequestSchema.parse(rawReq);
    if (!fs.existsSync(req.inputPath)) {
      throw new Error(`Input file not found: ${req.inputPath}`);
    }
    const id = `conv-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const record: ConversionJobRecord = {
      id,
      downloadJobId: null,
      inputPath: req.inputPath,
      outputDir: req.outputDir,
      outputPath: null,
      presetId: req.options.presetId ?? null,
      optionsJson: JSON.stringify({ ...req.options, outputFilename: req.outputFilename }),
      state: 'queued',
      progress: 0,
      fps: 0,
      speedRatio: 0,
      etaSec: null,
      encoderUsed: null,
      hardwareAccelerated: false,
      fallbackReason: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    this.opts.repo.insertConversionJob(record);
    this.conversionQueue.push(id);
    this.emit('conversion:updated', record);
    void this.pumpConversionQueue();
    return record;
  }

  public cancelConversion(id: string): void {
    const idx = this.conversionQueue.indexOf(id);
    if (idx >= 0) this.conversionQueue.splice(idx, 1);
    const ac = this.activeConversions.get(id);
    if (ac) ac.abort();
    const updated = this.opts.repo.updateConversionJob(id, { state: 'cancelled', fps: 0, speedRatio: 0, etaSec: null });
    if (updated) this.emit('conversion:updated', updated);
  }

  public deleteConversionJob(id: string): void {
    const idx = this.conversionQueue.indexOf(id);
    if (idx >= 0) this.conversionQueue.splice(idx, 1);
    const ac = this.activeConversions.get(id);
    if (ac) ac.abort();
    this.opts.repo.deleteConversionJob(id);
    this.emit('conversion:removed', id);
  }

  public retryConversion(id: string): ConversionJobRecord | null {
    const job = this.opts.repo.getConversionJob(id);
    if (!job) return null;
    const updated = this.opts.repo.updateConversionJob(id, {
      state: 'queued',
      progress: 0,
      errorMessage: null,
      fallbackReason: null,
      outputPath: null,
      completedAt: null,
    });
    if (updated) {
      this.conversionQueue.push(id);
      this.emit('conversion:updated', updated);
      void this.pumpConversionQueue();
    }
    return updated;
  }

  private async pumpConversionQueue(): Promise<void> {
    if (this.shuttingDown) return;
    const maxConv = this.getSettings().media.maxConcurrentConversions;
    while (this.activeConversions.size < maxConv && this.conversionQueue.length > 0) {
      const id = this.conversionQueue.shift();
      if (!id) break;
      const job = this.opts.repo.getConversionJob(id);
      if (!job || job.state !== 'queued') continue;
      void this.executeStandaloneConversion(job);
    }
  }

  private async executeStandaloneConversion(job: ConversionJobRecord): Promise<void> {
    const ac = new AbortController();
    this.activeConversions.set(job.id, ac);
    try {
      const probing = this.opts.repo.updateConversionJob(job.id, { state: 'probing', progress: 0 });
      if (probing) this.emit('conversion:updated', probing);

      const hwReport = await this.getHardwareProbe();
      const options = JSON.parse(job.optionsJson) as ConversionOptions;

      const running = this.opts.repo.updateConversionJob(job.id, { state: 'converting' });
      if (running) this.emit('conversion:updated', running);

      const res = await runMediaConversion({
        jobId: job.id,
        ffmpegPath: this.opts.enginePaths.ffmpeg,
        ffprobePath: this.opts.enginePaths.ffprobe,
        inputPath: job.inputPath,
        outputDir: job.outputDir,
        outputFilename: options.outputFilename,
        options,
        hwReport,
        signal: ac.signal,
        onSpawned: (proc) => this.processTracker.register(proc, 'ffmpeg.exe'),
        onProgress: (ev) => {
          const updated = this.opts.repo.updateConversionJob(job.id, {
            progress: ev.progress,
            fps: ev.fps,
            speedRatio: ev.speedRatio,
            etaSec: ev.etaSec,
          });
          if (updated) this.emit('conversion:updated', updated);
        },
      });

      const done = this.opts.repo.updateConversionJob(job.id, {
        state: 'completed',
        outputPath: res.outputPath,
        progress: 100,
        fps: 0,
        speedRatio: 0,
        etaSec: 0,
        encoderUsed: res.encoderUsed,
        hardwareAccelerated: res.hardwareAccelerated,
        fallbackReason: res.fallbackReason,
        errorMessage: null,
      });
      if (done) this.emit('conversion:updated', done);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const state = ac.signal.aborted ? 'cancelled' : 'failed';
      const failed = this.opts.repo.updateConversionJob(job.id, {
        state,
        fps: 0,
        speedRatio: 0,
        etaSec: null,
        errorMessage: ac.signal.aborted ? null : msg,
      });
      if (failed) this.emit('conversion:updated', failed);
    } finally {
      this.activeConversions.delete(job.id);
      void this.pumpConversionQueue();
    }
  }

  // --- Speed Telemetry ---

  private recordSpeedSample(jobId: string, speedBps: number): void {
    const arr = this.speedHistory.get(jobId) ?? [];
    arr.push({ timestamp: Date.now(), speedBps });
    if (arr.length > 60) arr.shift();
    this.speedHistory.set(jobId, arr);
  }

  public getJobSpeedHistory(jobId: string): SpeedSample[] {
    return this.speedHistory.get(jobId) ?? [];
  }

  public getGlobalSpeedHistory(): SpeedSample[] {
    return [...this.globalSpeedHistory];
  }

  private async tickActiveJobs(): Promise<void> {
    const activeJobs = this.opts.repo.listDownloads({ state: ['downloading', 'connecting', 'merging', 'converting'] });
    const totalSpeedBps = activeJobs.reduce((sum, j) => sum + (j.speedBps || 0), 0);
    this.globalSpeedHistory.push({ timestamp: Date.now(), speedBps: totalSpeedBps });
    if (this.globalSpeedHistory.length > 60) this.globalSpeedHistory.shift();

    const stats = this.opts.repo.getStatistics();
    const freeDiskBytes = this.checkDiskSpaceBytes(this.getSettings().general.defaultDownloadDir);
    this.emit('stats:tick', {
      globalSpeedBps: totalSpeedBps,
      activeCount: this.activeDownloads.size,
      queuedCount: stats.queuedDownloads,
      activeConversions: this.activeConversions.size,
      freeDiskBytes,
      globalSpeedHistory: this.getGlobalSpeedHistory(),
    });
  }
}
