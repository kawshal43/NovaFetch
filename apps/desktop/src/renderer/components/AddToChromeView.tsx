import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  Globe,
  Info,
  Puzzle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { ExtensionSetupInfoDto, InstalledChromiumBrowserDto } from '../types';

export const AddToChromeView: React.FC = () => {
  const { statsTick, nativeHostStatus, refreshNativeHostStatus, pushToast } = useAppStore();
  const [extInfo, setExtInfo] = useState<ExtensionSetupInfoDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [extraExtId, setExtraExtId] = useState('');

  const loadInfo = async () => {
    setLoading(true);
    try {
      const [info] = await Promise.all([
        window.novafetch.extension.getInfo(),
        refreshNativeHostStatus(),
      ]);
      setExtInfo(info);
    } catch (err) {
      pushToast('error', 'Could not inspect browser setup', err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadInfo();
  }, []);

  const isConnected = statsTick.browserConnected || Boolean(nativeHostStatus?.browserIpc.connectedRecently);
  const hostRegistered = Boolean(nativeHostStatus?.registered);
  const hasStoreUrl = Boolean(extInfo?.chromeWebStoreUrl);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const pasteHint = isMac ? 'Cmd+Shift+G → Cmd+V' : 'Ctrl+V';

  const handlePrimaryAddToChrome = async (browserId?: InstalledChromiumBrowserDto['id']) => {
    setBusyAction(browserId ?? 'chrome');
    try {
      // Ensure Native Messaging Host is registered before opening Chrome
      if (!hostRegistered) {
        await window.novafetch.engines.registerNativeHost();
        await refreshNativeHostStatus();
      }
      // Copy unpacked folder path automatically so the user can just press Ctrl+V in Load unpacked
      if (!hasStoreUrl && extInfo?.extensionDir) {
        await window.novafetch.app.writeClipboard(extInfo.extensionDir);
      }
      const res = await window.novafetch.extension.openExtensionsPage(browserId, !hasStoreUrl);
      if (res.ok) {
        pushToast(
          'success',
          res.openedStore
            ? `Opened Chrome Web Store in ${res.browserName || 'Chrome'}`
            : `Opened Extensions in ${res.browserName || 'Chrome'}`,
          res.openedStore
            ? 'Click "Add to Chrome" in your browser to finish.'
            : `Extension folder path copied! Turn on Developer mode → Load unpacked → ${pasteHint}.`,
        );
      } else {
        pushToast('warning', 'Browser launch notice', res.message || 'Open chrome://extensions manually.');
      }
    } catch (err) {
      pushToast('error', 'Failed to open browser', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyPath = async () => {
    if (!extInfo?.extensionDir) return;
    await window.novafetch.app.writeClipboard(extInfo.extensionDir);
    pushToast('success', 'Extension folder path copied', `Paste it into Chrome "Load unpacked" (${pasteHint}).`);
  };

  const handleOpenFolder = async () => {
    try {
      await window.novafetch.extension.openFolder();
    } catch (err) {
      pushToast('error', 'Could not open extension folder', err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenSetupTab = async () => {
    setBusyAction('guide');
    try {
      const res = await window.novafetch.extension.openSetupTab();
      pushToast('info', `Opened Add to Chrome tab in ${res.browserName || 'browser'}`);
    } catch (err) {
      pushToast('error', 'Could not open setup tab', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegisterHost = async () => {
    setBusyAction('register');
    try {
      const extra = extraExtId.trim() ? [extraExtId.trim().toLowerCase()] : [];
      await window.novafetch.engines.registerNativeHost(extra);
      await refreshNativeHostStatus();
      setExtraExtId('');
      pushToast('success', 'Native Messaging Host registered', 'Chrome, Edge, Brave, Vivaldi & Opera are authorized.');
    } catch (err) {
      pushToast('error', 'Registration failed', err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div data-testid="add-to-chrome-view" className="h-full overflow-y-auto p-6">
      <div className="max-w-3xl mx-auto space-y-5 text-xs">
        {/* Hero Card */}
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xs space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0 flex-1">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                  isConnected
                    ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                    : 'bg-blue-600 text-white shadow-sm'
                }`}
              >
                {isConnected ? <CheckCircle2 className="w-6 h-6" /> : <Puzzle className="w-6 h-6" />}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-base font-semibold text-slate-900 dark:text-white">
                    Add NovaFetch to Chrome
                  </h1>
                  <span
                    data-testid="chrome-connection-badge"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      isConnected
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                        : hostRegistered
                          ? 'bg-blue-500/12 text-blue-700 dark:text-blue-300'
                          : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isConnected ? 'bg-emerald-500' : hostRegistered ? 'bg-blue-500' : 'bg-amber-500'
                      }`}
                    />
                    {isConnected ? 'Extension Connected' : hostRegistered ? 'Ready to Add' : 'Setup Needed'}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  Capture videos with the floating <strong>NovaFetch MP4 ▾</strong> quality menu on YouTube, TikTok,
                  Dailymotion, TED, Magnific, and more — or right-click any file link to download it externally with
                  NovaFetch while keeping Chrome's built-in downloader intact.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void loadInfo()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              title="Refresh connection status"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {/* Primary Action Bar */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              data-testid="btn-add-to-chrome-primary"
              disabled={busyAction !== null}
              onClick={() => void handlePrimaryAddToChrome('chrome')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-semibold shadow-xs disabled:opacity-60 cursor-pointer"
            >
              <Globe className="w-4 h-4" />
              <span>{hasStoreUrl ? 'Add to Chrome (Web Store)' : 'Add to Chrome'}</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-80" />
            </button>

            <button
              type="button"
              data-testid="btn-open-extension-folder"
              disabled={!extInfo?.extensionExists}
              onClick={() => void handleOpenFolder()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-medium disabled:opacity-50 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Open Extension Folder</span>
            </button>

            <button
              type="button"
              data-testid="btn-copy-extension-path"
              disabled={!extInfo?.extensionDir}
              onClick={() => void handleCopyPath()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-medium disabled:opacity-50 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Path</span>
            </button>

            <button
              type="button"
              data-testid="btn-open-chrome-setup-tab"
              disabled={busyAction !== null}
              onClick={() => void handleOpenSetupTab()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-medium disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-blue-500" />
              <span>Open Setup Tab in Chrome</span>
            </button>
          </div>

          {/* Extension Path Readout */}
          {extInfo && (
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Bundled Extension Folder</div>
                <div
                  data-testid="extension-dir-path"
                  className="font-mono text-[11.5px] text-slate-700 dark:text-slate-200 truncate mt-0.5 select-text"
                  title={extInfo.extensionDir}
                >
                  {extInfo.extensionDir}
                </div>
              </div>
              <span
                className={`text-[11px] font-medium shrink-0 px-2 py-0.5 rounded ${
                  extInfo.extensionExists
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                }`}
              >
                {extInfo.extensionExists ? 'Bundled & Ready' : 'Build extension first'}
              </span>
            </div>
          )}
        </div>

        {/* 3-Step Quick Guide */}
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            3-Step Chrome Installation (Full Access, Including YouTube)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                num: '1',
                title: 'Open Extensions in Chrome',
                desc: 'Click "Add to Chrome" above — NovaFetch copies the folder path automatically and opens chrome://extensions.',
              },
              {
                num: '2',
                title: 'Enable Developer Mode',
                desc: 'Turn ON the "Developer mode" switch in the top-right corner of Chrome\'s Extensions page.',
              },
              {
                num: '3',
                title: 'Load Unpacked Folder',
                desc: isMac
                  ? 'Click "Load unpacked", press Cmd+Shift+G, paste with Cmd+V, press Enter, and click "Select". NovaFetch connects instantly!'
                  : 'Click "Load unpacked", press Ctrl+V in the folder bar, and click "Select Folder". NovaFetch connects instantly!',
              },
            ].map((step) => (
              <div
                key={step.num}
                className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 space-y-1.5"
              >
                <div className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-blue-600 text-white text-[11px] font-bold">
                  {step.num}
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">{step.title}</div>
                <p className="text-[11.5px] text-slate-600 dark:text-slate-400 leading-relaxed">{step.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Detected Chromium Browsers */}
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                Detected Browsers on This Computer
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                NovaFetch supports Chrome, Edge, Brave, Vivaldi, and Opera with the same extension.
              </div>
            </div>
          </div>

          {extInfo && extInfo.installedBrowsers.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {extInfo.installedBrowsers.map((b) => (
                <div
                  key={b.id}
                  className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{b.name}</div>
                    <div className="text-[10.5px] font-mono text-slate-400 truncate">{b.extensionsUrl}</div>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handlePrimaryAddToChrome(b.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-blue-600/10 hover:bg-blue-600/20 text-blue-700 dark:text-blue-300 font-medium cursor-pointer shrink-0"
                  >
                    <span>Add</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-slate-500 dark:text-slate-400 flex items-center gap-2 py-2">
              <Info className="w-4 h-4 shrink-0" />
              <span>No Chromium browser path auto-detected yet. You can still load the extension folder manually.</span>
            </div>
          )}
        </div>

        {/* Native Messaging Bridge Status + Advanced Extension ID */}
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5">
              <ShieldCheck
                className={`w-5 h-5 ${hostRegistered ? 'text-emerald-500' : 'text-amber-500'}`}
              />
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  Desktop Native Messaging Bridge
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {hostRegistered
                    ? `Registered (Extension ID: ${extInfo?.extensionId ?? 'bundled'})`
                    : 'Not registered yet — click Register to connect your browser.'}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleRegisterHost()}
              className="px-3 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-medium cursor-pointer"
            >
              {hostRegistered ? 'Re-register Bridge' : 'Register Bridge'}
            </button>
          </div>

          <details className="pt-1 border-t border-slate-100 dark:border-slate-800">
            <summary className="cursor-pointer text-[11.5px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 py-1">
              Advanced: Authorize a custom or Chrome Web Store Extension ID
            </summary>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={extraExtId}
                onChange={(e) => setExtraExtId(e.target.value)}
                placeholder="32-character Chrome extension ID (e.g. fihfdnnodmambpgbhjcnhljleejcddha)"
                className="flex-1 px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-[11px]"
              />
              <button
                type="button"
                disabled={!extraExtId.trim() || busyAction !== null}
                onClick={() => void handleRegisterHost()}
                className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50 cursor-pointer"
              >
                Authorize ID
              </button>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
};
