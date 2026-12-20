import { z } from 'zod';
import { DOWNLOAD_STATES, CONVERSION_STATES } from './states.js';
import { AUDIO_FORMATS, VIDEO_CODECS, VIDEO_CONTAINERS, AUDIO_CODECS } from './media.js';

export const DownloadStateSchema = z.enum(DOWNLOAD_STATES);
export const ConversionStateSchema = z.enum(CONVERSION_STATES);
export const OutputFormatSchema = z.enum([...VIDEO_CONTAINERS, ...AUDIO_FORMATS]);
export const VideoCodecSchema = z.enum(VIDEO_CODECS);
export const AudioCodecSchema = z.enum(AUDIO_CODECS);

export const ConversionOptionsSchema = z.object({
  mode: z.enum(['original', 'smart', 'custom']).default('original'),
  presetId: z.string().max(128).optional(),
  outputFormat: OutputFormatSchema.default('mp4'),
  audioOnly: z.boolean().optional(),
  videoCodec: VideoCodecSchema.optional(),
  audioCodec: AudioCodecSchema.optional(),
  resolution: z.string().max(32).optional(),
  aspectRatio: z.string().max(16).optional(),
  fps: z.union([z.number().min(1).max(240), z.literal('original')]).optional(),
  constantFrameRate: z.boolean().optional(),
  videoBitrateKbps: z.number().int().min(64).max(500000).optional(),
  crf: z.number().int().min(0).max(51).optional(),
  audioBitrateKbps: z.number().int().min(32).max(2048).optional(),
  sampleRate: z.number().int().min(8000).max(192000).optional(),
  channels: z.number().int().min(1).max(8).optional(),
  bitDepth: z.union([z.literal(16), z.literal(24)]).optional(),
  encoderPreset: z.string().max(32).optional(),
  proresProfile: z.enum(['proxy', 'lt', 'standard', 'hq']).optional(),
  dnxhdProfile: z.string().max(32).optional(),
  mxfBroadcastProfile: z.enum(['xdcamhd422', 'dnxhd_1080p25', 'dnxhd_1080p2997']).optional(),
  fastStart: z.boolean().optional(),
  hardwareAccel: z.enum(['auto', 'hardware', 'software']).default('auto'),
  allowCpuFallback: z.boolean().default(true),
  audioLanguage: z.string().max(32).optional(),
  subtitleMode: z.enum(['none', 'embed', 'sidecar']).optional(),
  subtitleLanguage: z.string().max(32).optional(),
  keepOriginal: z.boolean().default(false),
  outputDir: z.string().max(512).optional(),
  outputFilename: z.string().max(255).optional(),
});

export const EnqueueDownloadRequestSchema = z.object({
  url: z.string().min(1).max(8192),
  title: z.string().max(512).optional(),
  filename: z.string().max(255).optional(),
  saveDir: z.string().max(512).optional(),
  category: z.enum(['videos', 'audio', 'documents', 'images', 'archives', 'applications', 'torrents', 'other']).optional(),
  engine: z.enum(['auto', 'aria2', 'yt-dlp']).default('auto'),
  connections: z.number().int().min(1).max(32).optional(),
  priority: z.number().int().min(0).max(10).default(5),
  speedLimitBps: z.number().int().min(0).optional(),
  startImmediately: z.boolean().default(true),
  formatId: z.string().max(128).optional(),
  audioFormatId: z.string().max(128).optional(),
  audioOnly: z.boolean().optional(),
  subtitleLanguages: z.array(z.string().max(32)).max(10).optional(),
  conversion: ConversionOptionsSchema.optional(),
  expectedHash: z.object({
    algorithm: z.enum(['sha256', 'md5', 'sha1']),
    value: z.string().min(32).max(128),
  }).optional(),
  headers: z.object({
    referer: z.string().max(4096).refine((v) => !/[\r\n\0]/.test(v), 'Header contains illegal control characters').optional(),
    userAgent: z.string().max(512).refine((v) => !/[\r\n\0]/.test(v), 'Header contains illegal control characters').optional(),
  }).optional(),
  idempotencyKey: z.string().max(128).transform((v) => (v.trim() === '' ? undefined : v.trim())).optional(),
  deferAnalysis: z.boolean().optional(),
  showPopup: z.boolean().optional(),
  origin: z.enum(['desktop', 'browser-extension', 'clipboard', 'drag-drop', 'scheduler']).default('desktop'),
});

export type EnqueueDownloadRequest = z.infer<typeof EnqueueDownloadRequestSchema>;

export const EnqueueBatchRequestSchema = z.object({
  items: z.array(EnqueueDownloadRequestSchema).min(1).max(200),
});

export const StandaloneConversionRequestSchema = z.object({
  inputPath: z.string().min(1).max(1024),
  outputDir: z.string().min(1).max(1024),
  outputFilename: z.string().max(255).optional(),
  options: ConversionOptionsSchema,
});
export type StandaloneConversionRequest = z.infer<typeof StandaloneConversionRequestSchema>;

export const AppSettingsSchema = z.object({
  general: z.object({
    defaultDownloadDir: z.string(),
    language: z.string().default('en'),
    theme: z.enum(['system', 'light', 'dark']).default('system'),
    launchAtStartup: z.boolean().default(false),
    minimizeToTray: z.boolean().default(true),
    closeToTray: z.boolean().default(true),
    notificationsEnabled: z.boolean().default(true),
    completionSoundEnabled: z.boolean().default(true),
    rememberLastDialogOptions: z.boolean().default(true),
  }),
  downloads: z.object({
    maxConcurrentDownloads: z.number().int().min(1).max(16).default(3),
    defaultConnections: z.union([z.literal(1), z.literal(4), z.literal(8), z.literal(16), z.literal(32)]).default(8),
    maxRetries: z.number().int().min(0).max(20).default(5),
    retryBaseDelayMs: z.number().int().min(500).max(60000).default(2000),
    globalSpeedLimitBps: z.number().int().min(0).default(0),
    perDownloadSpeedLimitBps: z.number().int().min(0).default(0),
    autoResumeOnStartup: z.boolean().default(false),
    categorizeByFolder: z.boolean().default(true),
    duplicatePolicy: z.enum(['rename', 'ask', 'skip']).default('rename'),
    filenameTemplate: z.string().default('{title}.{ext}'),
    stagingStrategy: z.enum(['same-volume', 'custom']).default('same-volume'),
    customStagingDir: z.string().default(''),
    torrentSeedRatioLimit: z.number().min(0).max(10).default(0),
    torrentSeedTimeMinutes: z.number().int().min(0).max(1440).default(0),
    torrentEnableDht: z.boolean().default(false),
    proxyMode: z.enum(['system', 'none', 'manual']).default('system'),
    proxyUrl: z.string().default(''),
  }),
  media: z.object({
    defaultSourceQuality: z.enum(['best', '2160p', '1440p', '1080p', '720p', '480p', 'audio-only']).default('best'),
    defaultVideoFormat: z.enum(VIDEO_CONTAINERS).default('mp4'),
    defaultAudioFormat: z.enum(AUDIO_FORMATS).default('mp3'),
    defaultPresetId: z.string().default('max-compatibility'),
    standardizeVideoToH264Mp4: z.boolean().default(true),
    hardwareAccel: z.enum(['auto', 'hardware', 'software']).default('auto'),
    allowCpuFallback: z.boolean().default(true),
    keepOriginalMedia: z.boolean().default(false),
    maxConcurrentConversions: z.number().int().min(1).max(4).default(1),
    embedThumbnails: z.boolean().default(true),
    preserveChapters: z.boolean().default(true),
  }),
  browser: z.object({
    mediaDetectionEnabled: z.boolean().default(true),
    floatingButtonEnabled: z.boolean().default(true),
    prefetchQualities: z.boolean().default(true),
    downloadInterceptionEnabled: z.boolean().default(false),
    interceptionMinSizeBytes: z.number().int().min(0).default(0),
    excludedSites: z.array(z.string()).default([]),
  }),
  privacy: z.object({
    clipboardMonitoringEnabled: z.boolean().default(false),
    historyRetentionDays: z.number().int().min(0).max(3650).default(180),
    redactLogsOnExport: z.boolean().default(true),
    warnBeforeOpeningExecutables: z.boolean().default(true),
  }),
  advanced: z.object({
    aria2RpcPort: z.number().int().min(0).max(65535).default(0), // 0 = auto ephemeral loopback port
    logLevel: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
    retainPreviousEngineVersion: z.boolean().default(true),
  }),
});

export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const ScheduledJobSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  enabled: z.boolean(),
  action: z.enum(['start_queue', 'pause_all', 'enqueue_url']),
  cronOrTime: z.string().min(1).max(64), // "HH:MM" daily or ISO datetime
  daysOfWeek: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]),
  targetUrl: z.string().max(8192).optional(),
  lastRunAt: z.string().nullable().optional(),
  nextRunAt: z.string().nullable().optional(),
});
export type ScheduledJob = z.infer<typeof ScheduledJobSchema>;

// --- Versioned Chrome Native Messaging Protocol v1 ---
export const NativeMessageCommandSchema = z.enum([
  'ping',
  'get_status',
  'analyze_url',
  'enqueue_download',
  'enqueue_batch',
  'open_download_dialog',
  'open_batch_dialog',
  'get_job_status',
  'open_app',
  'get_capabilities',
]);

export const NativeMessageRequestSchema = z.object({
  protocolVersion: z.literal(1),
  requestId: z.string().min(1).max(128),
  idempotencyKey: z.string().max(128).optional(),
  command: NativeMessageCommandSchema,
  originExtensionId: z.string().max(64).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});
export type NativeMessageRequest = z.infer<typeof NativeMessageRequestSchema>;

export const NativeMessageResponseSchema = z.object({
  protocolVersion: z.literal(1),
  requestId: z.string(),
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z.object({
    code: z.string(),
    message: z.string(),
  }).optional(),
});
export type NativeMessageResponse = z.infer<typeof NativeMessageResponseSchema>;

export interface DownloadJobRecord {
  id: string;
  idempotencyKey: string | null;
  url: string;
  normalizedUrl: string;
  site: string;
  sourceKind: string;
  engine: 'aria2' | 'yt-dlp';
  engineGid: string | null;
  title: string;
  filename: string;
  saveDir: string;
  finalPath: string | null;
  tempDir: string | null;
  category: string;
  mimeType: string | null;
  state: z.infer<typeof DownloadStateSchema>;
  progress: number; // 0..100
  downloadedBytes: number;
  totalBytes: number | null;
  speedBps: number;
  etaSec: number | null;
  connections: number;
  priority: number;
  speedLimitBps: number;
  supportsResume: boolean;
  etag: string | null;
  lastModified: string | null;
  retryCount: number;
  maxRetries: number;
  errorCode: string | null;
  errorMessage: string | null;
  thumbnail: string | null;
  formatId: string | null;
  audioFormatId: string | null;
  conversionJson: string | null;
  headersJson: string | null;
  expectedHashJson: string | null;
  metadataJson: string | null;
  origin: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface ConversionJobRecord {
  id: string;
  downloadJobId: string | null;
  inputPath: string;
  outputDir: string;
  outputPath: string | null;
  presetId: string | null;
  optionsJson: string;
  state: z.infer<typeof ConversionStateSchema>;
  progress: number;
  fps: number;
  speedRatio: number;
  etaSec: number | null;
  encoderUsed: string | null;
  hardwareAccelerated: boolean;
  fallbackReason: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface SpeedSample {
  timestamp: number;
  speedBps: number;
}

export interface EngineHealthItem {
  name: 'aria2' | 'yt-dlp' | 'deno' | 'ffmpeg' | 'ffprobe' | 'native-host';
  installed: boolean;
  version: string | null;
  path: string | null;
  sha256: string | null;
  healthy: boolean;
  capabilities: string[];
  lastVerifiedAt: string | null;
  error: string | null;
}
