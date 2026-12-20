import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Database,
  Download,
  FolderOpen,
  Info,
  Plus,
  RefreshCw,
  Shield,
  Sliders,
  Trash2,
  Upload,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  AUDIO_FORMATS,
  CONNECTION_PRESETS,
  VIDEO_CONTAINERS,
  type AppSettings,
} from '@novafetch/shared';
import { useAppStore } from '../store/useAppStore';

type SettingsTab = 'general' | 'downloads' | 'media' | 'browser' | 'privacy' | 'advanced' | 'about';

export const SettingsView: React.FC = () => {
  const {
    settings,
    saveSettings,
    presets,
    exclusions,
    refreshExclusions,
    engines,
    nativeHostStatus,
    refreshEnginesAndHardware,
    refreshNativeHostStatus,
    appInfo,
    pushToast,
  } = useAppStore();

  const [tab, setTab] = useState<SettingsTab>('general');
  const [newExclusion, setNewExclusion] = useState('');
  const [extraExtId, setExtraExtId] = useState('');
  const [draft, setDraft] = useState<AppSettings | null>(settings);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  if (!draft) return null;

  const commitSettings = async (next: AppSettings) => {
    try {
      await saveSettings(next);
      pushToast('success', 'Settings saved');
    } catch (err) {
      pushToast('error', 'Failed to save settings', err instanceof Error ? err.message : String(err));
      setDraft(settings);
    }
  };

  // Immediate save for checkboxes/selects/folder browse; debounced save for typed text/number inputs so fast typing never drops characters
  const update = (mutator: (d: AppSettings) => AppSettings, debounceMs = 0) => {
    const next = mutator(structuredClone(draft));
    setDraft(next);
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (debounceMs > 0) {
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        void commitSettings(next);
      }, debounceMs);
    } else {
      void commitSettings(next);
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'general', label: 'General', icon: Sliders },
    { id: 'downloads', label: 'Downloads', icon: Download },
    { id: 'media', label: 'Media & GPU', icon: Wrench },
    { id: 'browser', label: 'Browser Integration', icon: Globe },
    { id: 'privacy', label: 'Privacy & Security', icon: Shield },
    { id: 'advanced', label: 'Engines & Advanced', icon: Database },
    { id: 'about', label: 'About', icon: Info },
  ];

  return (
    <div data-testid="settings-view" className="h-full flex overflow-hidden">
      {/* Settings Vertical Tabs */}
      <div className="w-48 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-1">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              data-testid={`settings-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-xs font-medium cursor-pointer ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Settings Content */}
      <div className="flex-1 overflow-y-auto p-6 max-w-3xl space-y-5 text-xs">
        {tab === 'general' && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">General Settings</h2>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Default Download Folder</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={draft.general.defaultDownloadDir}
                  onChange={(e) => update((d) => { d.general.defaultDownloadDir = e.target.value; return d; }, 450)}
                  className="flex-1 px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.novafetch.app.selectDirectory(draft.general.defaultDownloadDir);
                    if (picked) update((d) => { d.general.defaultDownloadDir = picked; return d; });
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Browse</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Appearance Theme</label>
                <select
                  data-testid="select-theme"
                  value={draft.general.theme}
                  onChange={(e) => update((d) => { d.general.theme = e.target.value as 'system' | 'light' | 'dark'; return d; })}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                >
                  <option value="system">Sync with Windows</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Language</label>
                <select
                  value={draft.general.language}
                  onChange={(e) => update((d) => { d.general.language = e.target.value; return d; })}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                >
                  <option value="en">English (Primary)</option>
                </select>
              </div>
            </div>

            <div className="space-y-2.5 pt-2">
              {[
                { key: 'launchAtStartup' as const, label: 'Start NovaFetch automatically when Windows signs in' },
                { key: 'minimizeToTray' as const, label: 'Minimize window to system tray' },
                { key: 'closeToTray' as const, label: 'Keep downloading in background tray when closing window' },
                { key: 'notificationsEnabled' as const, label: 'Show Windows notifications when downloads complete' },
                { key: 'completionSoundEnabled' as const, label: 'Play completion sound on notifications' },
                { key: 'rememberLastDialogOptions' as const, label: 'Remember previous New Download selections' },
              ].map((item) => (
                <label key={item.key} className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.general[item.key]}
                    onChange={(e) => update((d) => { d.general[item.key] = e.target.checked; return d; })}
                  />
                  <span className="text-slate-700 dark:text-slate-300">{item.label}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {tab === 'downloads' && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Download Engine Settings</h2>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block font-medium mb-1">Max Concurrent Downloads</label>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={draft.downloads.maxConcurrentDownloads}
                  onChange={(e) => update((d) => { d.downloads.maxConcurrentDownloads = Math.max(1, Math.min(16, Math.round(Number(e.target.value) || 1))); return d; }, 400)}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Default Connections per File</label>
                <select
                  value={draft.downloads.defaultConnections}
                  onChange={(e) => update((d) => { d.downloads.defaultConnections = Number(e.target.value) as 1 | 4 | 8 | 16 | 32; return d; })}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                >
                  {CONNECTION_PRESETS.map((c) => <option key={c} value={c}>{c} connections</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Global Speed Limit (KB/s, 0 = unlimited)</label>
                <input
                  type="number"
                  min={0}
                  value={Math.round(draft.downloads.globalSpeedLimitBps / 1024)}
                  onChange={(e) => update((d) => { d.downloads.globalSpeedLimitBps = Math.max(0, Math.round(Number(e.target.value) || 0)) * 1024; return d; }, 450)}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Maximum Retries</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={draft.downloads.maxRetries}
                  onChange={(e) => update((d) => { d.downloads.maxRetries = Math.max(0, Math.min(20, Math.round(Number(e.target.value) || 0))); return d; }, 400)}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Duplicate Handling</label>
                <select
                  value={draft.downloads.duplicatePolicy}
                  onChange={(e) => update((d) => { d.downloads.duplicatePolicy = e.target.value as 'rename' | 'ask' | 'skip'; return d; })}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                >
                  <option value="rename">Auto-rename colliding filenames</option>
                  <option value="skip">Skip active duplicate URLs</option>
                  <option value="ask">Allow manual selection</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Filename Template</label>
                <input
                  type="text"
                  value={draft.downloads.filenameTemplate}
                  onChange={(e) => update((d) => { d.downloads.filenameTemplate = e.target.value; return d; }, 500)}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.downloads.categorizeByFolder}
                  onChange={(e) => update((d) => { d.downloads.categorizeByFolder = e.target.checked; return d; })}
                />
                <span>Organize downloads automatically into category subfolders (Videos, Audio, Archives, etc.)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.downloads.autoResumeOnStartup}
                  onChange={(e) => update((d) => { d.downloads.autoResumeOnStartup = e.target.checked; return d; })}
                />
                <span>Automatically resume interrupted Range-capable downloads on startup</span>
              </label>
            </div>

            {/* Proxy & Torrent Transparency */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-4">
              <div>
                <label className="block font-medium mb-1">Network Proxy Mode</label>
                <select
                  value={draft.downloads.proxyMode}
                  onChange={(e) => update((d) => { d.downloads.proxyMode = e.target.value as 'system' | 'none' | 'manual'; return d; })}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                >
                  <option value="system">System Proxy</option>
                  <option value="none">Direct (No Proxy)</option>
                  <option value="manual">Manual HTTP/SOCKS5 Proxy</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Manual Proxy URL</label>
                <input
                  type="text"
                  disabled={draft.downloads.proxyMode !== 'manual'}
                  value={draft.downloads.proxyUrl}
                  placeholder="http://127.0.0.1:8080"
                  onChange={(e) => update((d) => { d.downloads.proxyUrl = e.target.value; return d; }, 500)}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">BitTorrent Seed Ratio Limit (0 = stop seeding immediately)</label>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  max={10}
                  value={draft.downloads.torrentSeedRatioLimit}
                  onChange={(e) => update((d) => { d.downloads.torrentSeedRatioLimit = Math.max(0, Math.min(10, Number(e.target.value) || 0)); return d; }, 450)}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.downloads.torrentEnableDht}
                    onChange={(e) => update((d) => { d.downloads.torrentEnableDht = e.target.checked; return d; })}
                  />
                  <span>Enable BitTorrent DHT (UPnP port forwarding is never opened automatically)</span>
                </label>
              </div>
            </div>
          </div>
        )}

        {tab === 'media' && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Media &amp; Hardware Encoding</h2>

            {/* Recommended Universal / NLE Video Download Output Standard */}
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={draft.media.standardizeVideoToH264Mp4}
                  onChange={(e) => update((d) => { d.media.standardizeVideoToH264Mp4 = e.target.checked; return d; })}
                />
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    Standardize downloaded videos to universal H.264 MP4 (Recommended)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Prefers native H.264 + AAC streams with zero re-encoding; automatically converts VP9, AV1, HEVC,
                    10-bit HDR, or Opus downloads using GPU acceleration (or CPU fallback) to match the specs below.
                  </div>
                </div>
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                {[
                  ['Video codec', 'H.264 (AVC / avc1)'],
                  ['Audio codec', 'AAC'],
                  ['File extension', '.mp4'],
                  ['Pixel format', 'YUV 4:2:0'],
                  ['Bit depth', '8-bit'],
                  ['Frame rate', 'Same as original'],
                ].map(([label, val]) => (
                  <div
                    key={label}
                    className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800"
                  >
                    <div className="text-[10px] text-slate-400">{label}</div>
                    <div className="font-semibold text-slate-800 dark:text-slate-100">{val}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block font-medium mb-1">Default Video Format</label>
                <select
                  value={draft.media.defaultVideoFormat}
                  onChange={(e) => update((d) => { d.media.defaultVideoFormat = e.target.value as AppSettings['media']['defaultVideoFormat']; return d; })}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                >
                  {VIDEO_CONTAINERS.map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Default Audio Format</label>
                <select
                  value={draft.media.defaultAudioFormat}
                  onChange={(e) => update((d) => { d.media.defaultAudioFormat = e.target.value as AppSettings['media']['defaultAudioFormat']; return d; })}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                >
                  {AUDIO_FORMATS.map((a) => <option key={a} value={a}>{a.toUpperCase()}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Default Conversion Preset</label>
                <select
                  value={draft.media.defaultPresetId}
                  onChange={(e) => update((d) => { d.media.defaultPresetId = e.target.value; return d; })}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                >
                  {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Hardware Acceleration Mode</label>
                <select
                  value={draft.media.hardwareAccel}
                  onChange={(e) => update((d) => { d.media.hardwareAccel = e.target.value as 'auto' | 'hardware' | 'software'; return d; })}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                >
                  <option value="auto">Automatic (use verified GPU encoder)</option>
                  <option value="hardware">Hardware GPU preferred</option>
                  <option value="software">CPU Software encoding only</option>
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Max Concurrent Conversions</label>
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={draft.media.maxConcurrentConversions}
                  onChange={(e) => update((d) => { d.media.maxConcurrentConversions = Math.max(1, Math.min(4, Math.round(Number(e.target.value) || 1))); return d; }, 400)}
                  className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.media.allowCpuFallback}
                  onChange={(e) => update((d) => { d.media.allowCpuFallback = e.target.checked; return d; })}
                />
                <span>Fall back to CPU software encoding automatically if GPU encoding fails</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.media.keepOriginalMedia}
                  onChange={(e) => update((d) => { d.media.keepOriginalMedia = e.target.checked; return d; })}
                />
                <span>Keep original file after post-download conversion</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.media.preserveChapters}
                  onChange={(e) => update((d) => { d.media.preserveChapters = e.target.checked; return d; })}
                />
                <span>Preserve media chapters and metadata when supported</span>
              </label>
            </div>
          </div>
        )}

        {tab === 'browser' && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Chrome Browser Integration</h2>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-semibold">
                  Native Messaging Host: {nativeHostStatus?.registered ? 'Registered (HKCU)' : 'Not Registered'}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const extra = extraExtId.trim() ? [extraExtId.trim()] : [];
                        await window.novafetch.engines.registerNativeHost(extra);
                        await refreshNativeHostStatus();
                        setExtraExtId('');
                        pushToast('success', 'Native Messaging host registered for current user');
                      } catch (err) {
                        pushToast('error', 'Native host registration failed', err instanceof Error ? err.message : String(err));
                      }
                    }}
                    className="px-2.5 py-1 rounded bg-blue-600 text-white font-medium cursor-pointer"
                  >
                    Register Host
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await window.novafetch.engines.unregisterNativeHost();
                        await refreshNativeHostStatus();
                        pushToast('info', 'Native Messaging host unregistered');
                      } catch (err) {
                        pushToast('error', 'Failed to unregister host', err instanceof Error ? err.message : String(err));
                      }
                    }}
                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                  >
                    Unregister
                  </button>
                </div>
              </div>
              <div className="text-[11px] text-slate-500 break-all">
                Host binary: {nativeHostStatus?.hostExePath} ({nativeHostStatus?.hostExeExists ? 'found' : 'missing'})
              </div>
              <div className="text-[11px] text-slate-500">
                IPC Named Pipe: {nativeHostStatus?.browserIpc.listening ? 'Listening securely' : 'Offline'} · Extension status:{' '}
                {nativeHostStatus?.browserIpc.connectedRecently ? 'Connected' : 'Standby'}
              </div>
              <div className="pt-1 flex gap-2">
                <input
                  type="text"
                  value={extraExtId}
                  onChange={(e) => setExtraExtId(e.target.value)}
                  placeholder="Optional custom Chrome Extension ID (32 chars a-p)"
                  className="flex-1 px-2 py-1 rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-[11px]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.browser.mediaDetectionEnabled}
                  onChange={(e) => update((d) => { d.browser.mediaDetectionEnabled = e.target.checked; return d; })}
                />
                <span>Enable automatic media resource detection on user-permitted sites</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.browser.floatingButtonEnabled}
                  onChange={(e) => update((d) => { d.browser.floatingButtonEnabled = e.target.checked; return d; })}
                />
                <span>Show floating download button near HTML5 video/audio players</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.browser.prefetchQualities}
                  onChange={(e) => update((d) => { d.browser.prefetchQualities = e.target.checked; return d; })}
                />
                <span>Smart Prefetch: quietly pre-analyze playing or hovered video qualities (max 1 at a time, rate-limit safe)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.browser.downloadInterceptionEnabled}
                  onChange={(e) => update((d) => { d.browser.downloadInterceptionEnabled = e.target.checked; return d; })}
                />
                <span>Optional: automatically intercept Chrome downloads (off by default — NovaFetch acts as an external downloader via the floating button, popup, or right-click menu)</span>
              </label>
            </div>

            {/* Excluded Sites */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-semibold">Excluded Websites</div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newExclusion}
                  onChange={(e) => setNewExclusion(e.target.value)}
                  placeholder="example.com"
                  className="flex-1 px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newExclusion.trim()) return;
                    try {
                      await window.novafetch.settings.saveExclusion({ pattern: newExclusion.trim() });
                      setNewExclusion('');
                      await refreshExclusions();
                      pushToast('success', 'Site exclusion added');
                    } catch (err) {
                      pushToast('error', 'Failed to add site exclusion', err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-blue-600 text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
              {exclusions.length > 0 && (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded">
                  {exclusions.map((ex) => (
                    <li key={ex.id} className="px-3 py-2 flex items-center justify-between">
                      <span>{ex.pattern}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await window.novafetch.settings.deleteExclusion(ex.id);
                          await refreshExclusions();
                        }}
                        className="text-red-600 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {tab === 'privacy' && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Privacy &amp; Security</h2>
            <div className="space-y-2.5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.privacy.clipboardMonitoringEnabled}
                  onChange={(e) => update((d) => { d.privacy.clipboardMonitoringEnabled = e.target.checked; return d; })}
                />
                <span>Opt-in clipboard URL monitoring (disabled by default for privacy)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.privacy.warnBeforeOpeningExecutables}
                  onChange={(e) => update((d) => { d.privacy.warnBeforeOpeningExecutables = e.target.checked; return d; })}
                />
                <span>Show security warning before opening downloaded executables or scripts</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.privacy.redactLogsOnExport}
                  onChange={(e) => update((d) => { d.privacy.redactLogsOnExport = e.target.checked; return d; })}
                />
                <span>Automatically redact tokens, credentials, and sensitive URL params when exporting logs</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                onClick={async () => {
                  const res = await window.novafetch.downloads.clearHistory();
                  await useAppStore.getState().refreshDownloads();
                  pushToast('info', `Cleared ${res.removed} completed/cancelled history entries`, 'Downloaded files on disk were preserved.');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Completed History</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const path = await window.novafetch.downloads.exportHistory();
                  if (path) pushToast('success', 'History exported', path);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export History JSON</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const path = await window.novafetch.app.exportLogs();
                  if (path) pushToast('success', 'Sanitized logs exported', path);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Export Sanitized Logs</span>
              </button>
            </div>
          </div>
        )}

        {tab === 'advanced' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">Engine Manager &amp; Maintenance</h2>
              <button
                type="button"
                onClick={async () => {
                  await refreshEnginesAndHardware(true);
                  pushToast('info', 'Re-verified all engines and GPU encoders');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Verify All Engines</span>
              </button>
            </div>

            <div className="space-y-2">
              {engines.map((e) => (
                <div key={e.name} className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 uppercase">{e.name}</span>
                    <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${e.healthy ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                      {e.healthy ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                      {e.healthy ? 'Healthy' : 'Unavailable'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 truncate">{e.version || e.error}</div>
                  <div className="text-[10px] text-slate-400 font-mono truncate">{e.path}</div>
                  {e.sha256 && <div className="text-[10px] text-slate-400 font-mono">SHA-256: {e.sha256.slice(0, 32)}...</div>}
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  const res = await window.novafetch.settings.dbMaintenance();
                  pushToast('success', `SQLite Integrity: ${res.integrity.details}`, `Vacuum complete · Pruned ${res.pruned} old entries`);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                <span>Run Database Integrity Check &amp; VACUUM</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const p = await window.novafetch.settings.export();
                  if (p) pushToast('success', 'Settings exported', p);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Settings</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const imported = await window.novafetch.settings.import();
                  if (imported) {
                    useAppStore.setState({ settings: imported });
                    pushToast('success', 'Settings imported');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import Settings</span>
              </button>
            </div>
          </div>
        )}

        {tab === 'about' && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">About NovaFetch</h2>
            <div className="p-4 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-sm font-semibold">
                {appInfo?.branding.displayName} v{appInfo?.version}-{appInfo?.branding.releaseChannel}
              </div>
              <div className="text-slate-500">
                Mode: {appInfo?.isPortable ? 'Portable' : 'Per-User Installation'} · License: {appInfo?.branding.license}
              </div>
              <div className="text-[11px] text-slate-500 font-mono">
                Electron {appInfo?.electronVersion} · Chromium {appInfo?.chromeVersion} · Node {appInfo?.nodeVersion} ({appInfo?.arch})
              </div>
              <div className="text-[11px] text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800">
                Bundled open-source components invoked as external isolated CLI processes: aria2 (GPL-2.0-or-later), yt-dlp (Unlicense), Deno (MIT), FFmpeg &amp; FFprobe (GPL-3.0-or-later), Electron (MIT), React (MIT), Lucide Icons (ISC). See THIRD_PARTY_NOTICES.md and the licenses directory for full attribution and source availability.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
