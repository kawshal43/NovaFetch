import React, { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useAppStore } from './store/useAppStore';
import { Sidebar } from './components/Sidebar';
import { TopToolbar } from './components/TopToolbar';
import { StatusBar } from './components/StatusBar';
import { OverviewView } from './components/OverviewView';
import { DownloadsView } from './components/DownloadsView';
import { DownloadDetailsDrawer } from './components/DownloadDetailsDrawer';
import { NewDownloadModal } from './components/NewDownloadModal';
import { BatchDownloadModal } from './components/BatchDownloadModal';
import { AddToChromeView } from './components/AddToChromeView';
import { ConverterView } from './components/ConverterView';
import { SchedulerView } from './components/SchedulerView';
import { SettingsView } from './components/SettingsView';
import { HelpDiagnosticsView } from './components/HelpDiagnosticsView';

export const App: React.FC = () => {
  const {
    ready,
    bootstrapError,
    settings,
    activeSection,
    selectedJobId,
    bootstrap,
    upsertDownload,
    removeDownloadLocal,
    upsertConversion,
    removeConversionLocal,
    setStatsTick,
    setBrowserConnected,
    setSection,
    openNewDownload,
    setBatchModalOpen,
    setSelectedJobId,
    closeNewDownload,
    pendingExecutableFile,
    setPendingExecutableFile,
    pendingDeleteJob,
    setPendingDeleteJob,
    toasts,
    dismissToast,
    pushToast,
  } = useAppStore();

  useEffect(() => {
    void bootstrap();

    const unsubs = [
      window.novafetch.events.onDownloadUpdated((job) => upsertDownload(job)),
      window.novafetch.events.onDownloadRemoved((id) => removeDownloadLocal(id)),
      window.novafetch.events.onDownloadCompleted((job) => {
        upsertDownload(job);
        pushToast('success', 'Download completed', job.filename);
      }),
      window.novafetch.events.onConversionUpdated((cjob) => upsertConversion(cjob)),
      window.novafetch.events.onConversionRemoved((id) => removeConversionLocal(id)),
      window.novafetch.events.onStatsTick((tick) => setStatsTick(tick)),
      window.novafetch.events.onBrowserStatus((st) => setBrowserConnected(Boolean(st.connected))),
      window.novafetch.events.onOpenNewDownload(() => openNewDownload('')),
      window.novafetch.events.onOpenAddToChrome(() => setSection('chrome')),
      window.novafetch.events.onClipboardUrlDetected((url) => {
        pushToast('info', 'Downloadable URL detected on clipboard', url);
      }),
    ];

    return () => {
      for (const u of unsubs) u();
    };
  }, []);

  // Theme synchronization (system / light / dark)
  useEffect(() => {
    const pref = settings?.general.theme ?? 'system';
    const root = document.documentElement;
    const apply = () => {
      const dark =
        pref === 'dark' ||
        (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      root.classList.toggle('dark', dark);
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [settings?.general.theme]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openNewDownload('');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setBatchModalOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        document.getElementById('novafetch-search-input')?.focus();
      } else if (e.key === 'Escape') {
        // Close topmost overlay first without dismissing background drawer prematurely
        const st = useAppStore.getState();
        if (st.pendingExecutableFile) {
          setPendingExecutableFile(null);
        } else if (st.pendingDeleteJob) {
          setPendingDeleteJob(null);
        } else if (st.newDownloadOpen) {
          closeNewDownload();
        } else if (st.batchModalOpen) {
          setBatchModalOpen(false);
        } else if (st.selectedJobId) {
          setSelectedJobId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const renderMainContent = () => {
    switch (activeSection) {
      case 'overview':
        return <OverviewView />;
      case 'chrome':
        return <AddToChromeView />;
      case 'converter':
        return <ConverterView />;
      case 'scheduler':
        return <SchedulerView />;
      case 'settings':
        return <SettingsView />;
      case 'diagnostics':
        return <HelpDiagnosticsView />;
      default:
        return <DownloadsView />;
    }
  };

  if (!ready) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-3 bg-slate-50 dark:bg-slate-950 text-slate-500 text-sm p-6 text-center">
        {bootstrapError ? (
          <>
            <AlertTriangle className="w-6 h-6 text-amber-500" />
            <div className="font-semibold text-slate-800 dark:text-slate-100">Failed to initialize NovaFetch</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 max-w-md break-words">{bootstrapError}</div>
            <button
              type="button"
              onClick={() => void bootstrap()}
              className="px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
            >
              Retry
            </button>
          </>
        ) : (
          <span>Initializing NovaFetch...</span>
        )}
      </div>
    );
  }

  const showDetailsDrawer =
    selectedJobId !== null &&
    activeSection !== 'overview' &&
    activeSection !== 'chrome' &&
    activeSection !== 'converter' &&
    activeSection !== 'scheduler' &&
    activeSection !== 'settings' &&
    activeSection !== 'diagnostics';

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar />
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <TopToolbar />
          <main className="flex-1 flex min-h-0 overflow-hidden">
            <div className="flex-1 min-w-0 h-full overflow-hidden">
              {renderMainContent()}
            </div>
            {showDetailsDrawer && <DownloadDetailsDrawer />}
          </main>
        </div>
      </div>

      <StatusBar />

      {/* Modals */}
      <NewDownloadModal />
      <BatchDownloadModal />

      {/* Executable Safety Warning Dialog */}
      {pendingExecutableFile && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Security Warning — Executable File</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{pendingExecutableFile.warning}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingExecutableFile(null)}
                className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const p = pendingExecutableFile.filePath;
                  setPendingExecutableFile(null);
                  await window.novafetch.app.openDownloadedFile(p, true);
                }}
                className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium cursor-pointer"
              >
                Open Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog (Distinguishes History Removal vs Disk Deletion) */}
      {pendingDeleteJob && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Remove Download</h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 break-all">
                Choose whether to remove <strong>{pendingDeleteJob.filename}</strong> from NovaFetch only, or also delete the file from disk.
              </p>
            </div>
            <div className="flex justify-end gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setPendingDeleteJob(null)}
                className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = pendingDeleteJob.id;
                  setPendingDeleteJob(null);
                  await window.novafetch.downloads.remove(id, false);
                  pushToast('info', 'Removed from download list', 'File on disk was preserved.');
                }}
                className="px-3 py-1.5 rounded bg-slate-800 dark:bg-slate-700 text-white text-xs font-medium cursor-pointer"
              >
                Remove Entry Only
              </button>
              {pendingDeleteJob.finalPath && (
                <button
                  type="button"
                  onClick={async () => {
                    const id = pendingDeleteJob.id;
                    setPendingDeleteJob(null);
                    await window.novafetch.downloads.remove(id, true);
                    pushToast('warning', 'Removed entry and deleted file from disk');
                  }}
                  className="px-3 py-1.5 rounded bg-red-600 hover:bg-red-700 text-white text-xs font-medium cursor-pointer"
                >
                  Delete File from Disk
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Toast Notifications */}
      <div className="fixed bottom-9 right-3 z-50 space-y-1.5 w-72 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto px-3 py-2 rounded-lg bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-slate-200 dark:border-slate-700 shadow-lg flex items-start gap-2 text-xs"
          >
            {t.tone === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />}
            {t.tone === 'error' && <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />}
            {t.tone === 'warning' && <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />}
            {t.tone === 'info' && <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />}
            <div className="min-w-0 flex-1">
              <div className="font-medium text-slate-900 dark:text-slate-100">{t.title}</div>
              {t.detail && <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">{t.detail}</div>}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
