import { create } from 'zustand';
import type {
  AppSettings,
  ConversionJobRecord,
  DownloadJobRecord,
  EngineHealthItem,
  HardwareProbeReport,
  MediaPreset,
  ScheduledJob,
} from '@novafetch/shared';
import type {
  AppInfoDto,
  NativeHostStatusDto,
  SidebarSection,
  SiteExclusionDto,
  SortField,
  StatsTickDto,
  ToastMessage,
  ViewMode,
} from '../types';

interface AppState {
  ready: boolean;
  bootstrapError: string | null;
  appInfo: AppInfoDto | null;
  settings: AppSettings | null;
  downloads: DownloadJobRecord[];
  conversions: ConversionJobRecord[];
  presets: MediaPreset[];
  schedules: ScheduledJob[];
  exclusions: SiteExclusionDto[];
  engines: EngineHealthItem[];
  hwReport: HardwareProbeReport | null;
  nativeHostStatus: NativeHostStatusDto | null;
  statsTick: StatsTickDto;

  activeSection: SidebarSection;
  selectedJobId: string | null;
  searchQuery: string;
  sortBy: SortField;
  sortDir: 'asc' | 'desc';
  viewMode: ViewMode;

  newDownloadOpen: boolean;
  newDownloadInitialUrl: string;
  batchModalOpen: boolean;
  pendingExecutableFile: { filePath: string; warning: string } | null;
  pendingDeleteJob: DownloadJobRecord | null;
  toasts: ToastMessage[];

  bootstrap: () => Promise<void>;
  refreshEnginesAndHardware: (forceHw?: boolean) => Promise<void>;
  refreshNativeHostStatus: () => Promise<void>;
  saveSettings: (next: AppSettings) => Promise<void>;

  setSection: (section: SidebarSection) => void;
  setSelectedJobId: (id: string | null) => void;
  setSearchQuery: (q: string) => void;
  setSort: (by: SortField, dir?: 'asc' | 'desc') => void;
  setViewMode: (mode: ViewMode) => void;

  openNewDownload: (initialUrl?: string) => void;
  closeNewDownload: () => void;
  setBatchModalOpen: (open: boolean) => void;
  setPendingExecutableFile: (v: { filePath: string; warning: string } | null) => void;
  setPendingDeleteJob: (job: DownloadJobRecord | null) => void;

  upsertDownload: (job: DownloadJobRecord) => void;
  removeDownloadLocal: (jobId: string) => void;
  upsertConversion: (cjob: ConversionJobRecord) => void;
  removeConversionLocal: (id: string) => void;
  setStatsTick: (tick: StatsTickDto) => void;
  setBrowserConnected: (connected: boolean) => void;
  refreshSchedules: () => Promise<void>;
  refreshPresets: () => Promise<void>;
  refreshExclusions: () => Promise<void>;
  refreshDownloads: () => Promise<void>;

  pushToast: (tone: ToastMessage['tone'], title: string, detail?: string) => void;
  dismissToast: (id: string) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  bootstrapError: null,
  appInfo: null,
  settings: null,
  downloads: [],
  conversions: [],
  presets: [],
  schedules: [],
  exclusions: [],
  engines: [],
  hwReport: null,
  nativeHostStatus: null,
  statsTick: {
    globalSpeedBps: 0,
    activeCount: 0,
    queuedCount: 0,
    activeConversions: 0,
    freeDiskBytes: null,
    globalSpeedHistory: [],
    browserConnected: false,
  },

  activeSection: 'all',
  selectedJobId: null,
  searchQuery: '',
  sortBy: 'createdAt',
  sortDir: 'desc',
  viewMode: 'table',

  newDownloadOpen: false,
  newDownloadInitialUrl: '',
  batchModalOpen: false,
  pendingExecutableFile: null,
  pendingDeleteJob: null,
  toasts: [],

  bootstrap: async () => {
    set({ bootstrapError: null });
    try {
      const api = window.novafetch;
      const [appInfo, settings, downloads, conversions, presets, schedules, exclusions, nativeHostStatus, stats] =
        await Promise.all([
          api.app.getInfo(),
          api.settings.get(),
          api.downloads.list(),
          api.converter.list(),
          api.converter.listPresets(),
          api.scheduler.list(),
          api.settings.getExclusions(),
          api.engines.nativeHostStatus(),
          api.downloads.stats(),
        ]);

      set((prev) => {
        // Merge live events that arrived while bootstrap IPC calls were in flight (keep newer updatedAt)
        const mergedDlMap = new Map<string, DownloadJobRecord>();
        for (const d of downloads) mergedDlMap.set(d.id, d);
        for (const live of prev.downloads) {
          const snap = mergedDlMap.get(live.id);
          if (!snap || live.updatedAt >= snap.updatedAt) {
            mergedDlMap.set(live.id, live);
          }
        }
        const mergedConvMap = new Map<string, ConversionJobRecord>();
        for (const c of conversions) mergedConvMap.set(c.id, c);
        for (const live of prev.conversions) {
          const snap = mergedConvMap.get(live.id);
          if (!snap || live.updatedAt >= snap.updatedAt) {
            mergedConvMap.set(live.id, live);
          }
        }

        return {
          ready: true,
          bootstrapError: null,
          appInfo,
          settings,
          downloads: Array.from(mergedDlMap.values()),
          conversions: Array.from(mergedConvMap.values()),
          presets,
          schedules,
          exclusions,
          nativeHostStatus,
          statsTick: {
            ...prev.statsTick,
            activeCount: stats.activeDownloads,
            queuedCount: stats.queuedDownloads,
            freeDiskBytes: stats.freeDiskBytes,
            browserConnected: stats.browserIpc.connectedRecently,
          },
        };
      });

      const pendingAction = await api.app.consumePendingAction().catch(() => null);
      if (pendingAction === 'add-to-chrome') {
        set({ activeSection: 'chrome' });
      }

      // Probe engine health and hardware encoders asynchronously so initial render is instantaneous
      void get().refreshEnginesAndHardware(false);
    } catch (err) {
      set({
        bootstrapError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  refreshEnginesAndHardware: async (forceHw = false) => {
    try {
      const [engines, hwReport] = await Promise.all([
        window.novafetch.engines.health(),
        forceHw ? window.novafetch.converter.refreshHwReport() : window.novafetch.converter.getHwReport(),
      ]);
      set({ engines, hwReport });
    } catch (err) {
      get().pushToast('warning', 'Diagnostics check incomplete', err instanceof Error ? err.message : String(err));
    }
  },

  refreshNativeHostStatus: async () => {
    const status = await window.novafetch.engines.nativeHostStatus();
    set({ nativeHostStatus: status });
  },

  saveSettings: async (next) => {
    const saved = await window.novafetch.settings.save(next);
    set({ settings: saved });
  },

  setSection: (activeSection) => set({ activeSection }),
  setSelectedJobId: (selectedJobId) => set({ selectedJobId }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSort: (sortBy, dir) =>
    set((s) => ({
      sortBy,
      sortDir: dir ?? (s.sortBy === sortBy && s.sortDir === 'desc' ? 'asc' : 'desc'),
    })),
  setViewMode: (viewMode) => set({ viewMode }),

  openNewDownload: (initialUrl = '') =>
    set({ newDownloadOpen: true, newDownloadInitialUrl: initialUrl }),
  closeNewDownload: () => set({ newDownloadOpen: false, newDownloadInitialUrl: '' }),
  setBatchModalOpen: (batchModalOpen) => set({ batchModalOpen }),
  setPendingExecutableFile: (pendingExecutableFile) => set({ pendingExecutableFile }),
  setPendingDeleteJob: (pendingDeleteJob) => set({ pendingDeleteJob }),

  upsertDownload: (job) =>
    set((state) => {
      const idx = state.downloads.findIndex((d) => d.id === job.id);
      if (idx >= 0) {
        const next = state.downloads.slice();
        next[idx] = job;
        return { downloads: next };
      }
      return { downloads: [job, ...state.downloads] };
    }),

  removeDownloadLocal: (jobId) =>
    set((state) => ({
      downloads: state.downloads.filter((d) => d.id !== jobId),
      selectedJobId: state.selectedJobId === jobId ? null : state.selectedJobId,
    })),

  upsertConversion: (cjob) =>
    set((state) => {
      const idx = state.conversions.findIndex((c) => c.id === cjob.id);
      if (idx >= 0) {
        const next = state.conversions.slice();
        next[idx] = cjob;
        return { conversions: next };
      }
      return { conversions: [cjob, ...state.conversions] };
    }),

  removeConversionLocal: (id) =>
    set((state) => ({
      conversions: state.conversions.filter((c) => c.id !== id),
    })),

  setStatsTick: (statsTick) => set({ statsTick }),
  setBrowserConnected: (connected) =>
    set((state) => ({
      statsTick: { ...state.statsTick, browserConnected: connected },
    })),

  refreshSchedules: async () => set({ schedules: await window.novafetch.scheduler.list() }),
  refreshPresets: async () => set({ presets: await window.novafetch.converter.listPresets() }),
  refreshExclusions: async () => set({ exclusions: await window.novafetch.settings.getExclusions() }),
  refreshDownloads: async () => set({ downloads: await window.novafetch.downloads.list() }),

  pushToast: (tone, title, detail) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => {
      const deduped = s.toasts.filter((t) => !(t.title === title && t.detail === detail));
      return { toasts: [...deduped.slice(-1), { id, tone, title, detail }] };
    });
    setTimeout(() => {
      get().dismissToast(id);
    }, 3000);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
