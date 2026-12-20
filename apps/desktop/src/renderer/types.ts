import type {
  AnalyzedSource,
  AppSettings,
  ConversionJobRecord,
  DownloadJobRecord,
  EngineHealthItem,
  HardwareProbeReport,
  MediaPreset,
  MediaProbeResult,
  ScheduledJob,
  SpeedSample,
} from '@novafetch/shared';

export interface HistoryEntryDto {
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

export interface SiteExclusionDto {
  id: string;
  pattern: string;
  excludeFloatingButton: boolean;
  excludeMediaDetection: boolean;
  excludeInterception: boolean;
  createdAt: string;
}

export interface StatsTickDto {
  globalSpeedBps: number;
  activeCount: number;
  queuedCount: number;
  activeConversions: number;
  freeDiskBytes: number | null;
  globalSpeedHistory: SpeedSample[];
  browserConnected: boolean;
}

export interface NativeHostStatusDto {
  registered: boolean;
  manifestPath: string | null;
  hostExePath: string;
  hostExeExists: boolean;
  allowedOrigins: string[];
  registryKey: string;
  browserIpc: {
    pipeName: string;
    listening: boolean;
    lastBrowserContactAt: string | null;
    connectedRecently: boolean;
    extensionId: string | null;
  };
}

export interface InstalledChromiumBrowserDto {
  id: 'chrome' | 'edge' | 'brave' | 'vivaldi' | 'opera';
  name: string;
  exePath: string;
  extensionsUrl: string;
}

export interface ExtensionSetupInfoDto {
  extensionDir: string;
  extensionExists: boolean;
  extensionId: string;
  chromeWebStoreUrl: string;
  setupGuidePath: string;
  setupGuideExists: boolean;
  installedBrowsers: InstalledChromiumBrowserDto[];
}

export interface AppInfoDto {
  branding: {
    name: string;
    displayName: string;
    version: string;
    releaseChannel: string;
    publisher: string;
    license: string;
    appId: string;
    nativeHostName: string;
  };
  version: string;
  electronVersion: string;
  nodeVersion: string;
  chromeVersion: string;
  platform: string;
  arch: string;
  isPortable: boolean;
  userDataDir: string;
  logPath: string;
  browserIpc: NativeHostStatusDto['browserIpc'];
}

export interface NovaFetchBridge {
  app: {
    getInfo: () => Promise<AppInfoDto>;
    openExternalUrl: (url: string) => Promise<{ ok: boolean }>;
    openDownloadedFile: (filePath: string, confirmedExecutable?: boolean) => Promise<{ opened: boolean; requiresConfirmation: boolean; warning?: string }>;
    showInFolder: (filePath: string) => Promise<{ ok: boolean }>;
    selectDirectory: (defaultPath?: string) => Promise<string | null>;
    selectFiles: (filters?: Array<{ name: string; extensions: string[] }>) => Promise<string[]>;
    exportLogs: () => Promise<string | null>;
    readClipboardUrl: () => Promise<string | null>;
    writeClipboard: (text: string) => Promise<{ ok: boolean }>;
    getPathForFile: (file: File) => string;
    consumePendingAction: () => Promise<string | null>;
  };
  downloads: {
    list: (filter?: { category?: string; search?: string }) => Promise<DownloadJobRecord[]>;
    get: (id: string) => Promise<DownloadJobRecord | null>;
    history: (id: string) => Promise<HistoryEntryDto[]>;
    speedHistory: (id?: string) => Promise<SpeedSample[]>;
    stats: () => Promise<{
      totalDownloads: number;
      completedDownloads: number;
      failedDownloads: number;
      activeDownloads: number;
      queuedDownloads: number;
      pausedDownloads: number;
      totalBytesDownloaded: number;
      totalConversions: number;
      completedConversions: number;
      freeDiskBytes: number | null;
      browserIpc: NativeHostStatusDto['browserIpc'];
    }>;
    analyze: (url: string, engine?: 'auto' | 'aria2' | 'yt-dlp') => Promise<AnalyzedSource>;
    enqueue: (payload: Record<string, unknown>) => Promise<DownloadJobRecord>;
    enqueueBatch: (items: Array<Record<string, unknown>>) => Promise<DownloadJobRecord[]>;
    enqueueTorrent: (filePath: string, saveDir?: string) => Promise<DownloadJobRecord>;
    pause: (id: string) => Promise<DownloadJobRecord | null>;
    resume: (id: string) => Promise<DownloadJobRecord | null>;
    retry: (id: string) => Promise<DownloadJobRecord | null>;
    redownload: (id: string) => Promise<DownloadJobRecord | null>;
    cancel: (id: string) => Promise<DownloadJobRecord | null>;
    remove: (id: string, deleteFile?: boolean) => Promise<{ ok: boolean }>;
    pauseAll: () => Promise<{ ok: boolean }>;
    resumeAll: () => Promise<{ ok: boolean }>;
    setSpeedLimit: (id: string, speedLimitBps: number) => Promise<{ ok: boolean }>;
    clearHistory: () => Promise<{ removed: number }>;
    exportHistory: () => Promise<string | null>;
  };
  converter: {
    list: () => Promise<ConversionJobRecord[]>;
    probeFile: (filePath: string) => Promise<MediaProbeResult>;
    enqueue: (payload: Record<string, unknown>) => Promise<ConversionJobRecord>;
    cancel: (id: string) => Promise<{ ok: boolean }>;
    retry: (id: string) => Promise<ConversionJobRecord | null>;
    remove: (id: string) => Promise<{ ok: boolean }>;
    getHwReport: () => Promise<HardwareProbeReport>;
    refreshHwReport: () => Promise<HardwareProbeReport>;
    listPresets: () => Promise<MediaPreset[]>;
    savePreset: (preset: Record<string, unknown>) => Promise<MediaPreset>;
    deletePreset: (id: string) => Promise<{ deleted: boolean }>;
    exportPresets: () => Promise<string | null>;
    importPresets: () => Promise<MediaPreset[]>;
  };
  scheduler: {
    list: () => Promise<ScheduledJob[]>;
    save: (job: ScheduledJob) => Promise<ScheduledJob>;
    delete: (id: string) => Promise<{ ok: boolean }>;
  };
  settings: {
    get: () => Promise<AppSettings>;
    save: (settings: AppSettings) => Promise<AppSettings>;
    export: () => Promise<string | null>;
    import: () => Promise<AppSettings | null>;
    getExclusions: () => Promise<SiteExclusionDto[]>;
    saveExclusion: (excl: Partial<SiteExclusionDto> & { pattern: string }) => Promise<SiteExclusionDto>;
    deleteExclusion: (id: string) => Promise<{ ok: boolean }>;
    dbMaintenance: () => Promise<{ integrity: { ok: boolean; details: string }; pruned: number }>;
  };
  engines: {
    health: () => Promise<EngineHealthItem[]>;
    nativeHostStatus: () => Promise<NativeHostStatusDto>;
    registerNativeHost: (extraIds?: string[]) => Promise<NativeHostStatusDto>;
    unregisterNativeHost: () => Promise<NativeHostStatusDto>;
  };
  extension: {
    getInfo: () => Promise<ExtensionSetupInfoDto>;
    openExtensionsPage: (
      browserId?: 'chrome' | 'edge' | 'brave' | 'vivaldi' | 'opera',
      alsoOpenGuide?: boolean,
    ) => Promise<{ ok: boolean; browserName?: string; openedStore?: boolean; message?: string }>;
    openFolder: () => Promise<{ ok: boolean; path: string }>;
    openSetupTab: () => Promise<{ ok: boolean; browserName?: string }>;
  };
  popup: {
    getSession: (popupId: string) => Promise<unknown>;
    close: (popupId: string) => Promise<{ ok: boolean }>;
    showMainApp: () => Promise<{ ok: boolean }>;
    openJobProgress: (jobId: string) => Promise<{ popupId: string }>;
  };
  events: {
    onDownloadUpdated: (cb: (job: DownloadJobRecord) => void) => () => void;
    onDownloadRemoved: (cb: (jobId: string) => void) => () => void;
    onDownloadCompleted: (cb: (job: DownloadJobRecord) => void) => () => void;
    onConversionUpdated: (cb: (job: ConversionJobRecord) => void) => () => void;
    onConversionRemoved: (cb: (id: string) => void) => () => void;
    onStatsTick: (cb: (tick: StatsTickDto) => void) => () => void;
    onBrowserStatus: (cb: (status: { connected: boolean; extensionId: string; timestamp: string }) => void) => () => void;
    onClipboardUrlDetected: (cb: (url: string) => void) => () => void;
    onOpenNewDownload: (cb: () => void) => () => void;
    onOpenAddToChrome: (cb: () => void) => () => void;
  };
}

declare global {
  interface Window {
    novafetch: NovaFetchBridge;
  }
}

export type SidebarSection =
  | 'overview'
  | 'all'
  | 'active'
  | 'queued'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'videos'
  | 'audio'
  | 'documents'
  | 'images'
  | 'archives'
  | 'applications'
  | 'torrents'
  | 'converter'
  | 'scheduler'
  | 'chrome'
  | 'settings'
  | 'diagnostics';

export type SortField = 'createdAt' | 'filename' | 'totalBytes' | 'progress' | 'speedBps';
export type ViewMode = 'table' | 'cards';

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
}
