import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  ListPlus,
  Loader2,
  Music,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  type DownloadJobRecord,
  formatBytes,
  formatEta,
  formatSpeed,
  isActiveDownloadState,
} from '@novafetch/shared';

interface PopupItem {
  url: string;
  title?: string;
  filename?: string;
  qualityLabel?: string;
  formatId?: string;
  audioFormatId?: string;
  audioOnly?: boolean;
  fileSizeBytes?: number;
  thumbnail?: string;
  headers?: { referer?: string; userAgent?: string };
  idempotencyKey?: string;
  origin?: string;
}

interface PopupSession {
  id: string;
  mode: 'single' | 'batch';
  items: PopupItem[];
  defaultSaveDir: string;
  initialJobId?: string;
}

export const DownloadPopupView: React.FC<{ popupId: string }> = ({ popupId }) => {
  const [session, setSession] = useState<PopupSession | null>(null);
  const [saveDir, setSaveDir] = useState('');
  const [filename, setFilename] = useState('');
  const [selectedUrls, setSelectedUrls] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queuedNotice, setQueuedNotice] = useState<string | null>(null);
  const [execWarning, setExecWarning] = useState<{ filePath: string; warning: string } | null>(null);

  // Live tracked job(s) after clicking Download Now
  const [trackedJobIds, setTrackedJobIds] = useState<string[]>([]);
  const [jobsById, setJobsById] = useState<Record<string, DownloadJobRecord>>({});
  const trackedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    trackedIdsRef.current = new Set(trackedJobIds);
  }, [trackedJobIds]);

  // Sync theme with NovaFetch settings (cleanup-safe against unmount during async fetch + live refresh on focus)
  useEffect(() => {
    let unmounted = false;
    let cleanupMq: (() => void) | null = null;
    const syncTheme = async () => {
      try {
        const settings = await window.novafetch.settings.get();
        if (unmounted) return;
        const pref = settings?.general?.theme ?? 'system';
        const root = document.documentElement;
        const apply = () => {
          const dark =
            pref === 'dark' ||
            (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
          root.classList.toggle('dark', dark);
        };
        apply();
        cleanupMq?.();
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        mq.addEventListener('change', apply);
        cleanupMq = () => mq.removeEventListener('change', apply);
      } catch {
        if (!unmounted) document.documentElement.classList.add('dark');
      }
    };
    void syncTheme();
    const onFocus = () => { void syncTheme(); };
    window.addEventListener('focus', onFocus);
    return () => {
      unmounted = true;
      window.removeEventListener('focus', onFocus);
      cleanupMq?.();
    };
  }, []);

  // Load popup session payload
  useEffect(() => {
    void (async () => {
      const s = (await window.novafetch.popup.getSession(popupId)) as PopupSession | null;
      if (!s) {
        setError('Download dialog session expired.');
        return;
      }
      setSession(s);
      setSaveDir(s.defaultSaveDir);
      if (s.mode === 'single' && s.items[0]) {
        setFilename(s.items[0].filename || s.items[0].title || '');
      }
      if (s.mode === 'batch') {
        const sel: Record<string, boolean> = {};
        for (const it of s.items) sel[it.url] = true;
        setSelectedUrls(sel);
      }
      if (s.initialJobId) {
        trackedIdsRef.current = new Set([s.initialJobId]);
        setTrackedJobIds([s.initialJobId]);
        const existing = await window.novafetch.downloads.get(s.initialJobId);
        if (existing) {
          setJobsById({ [existing.id]: existing });
        }
      }
    })();
  }, [popupId]);

  // Subscribe immediately on mount so fast transitions right after enqueue are NEVER missed
  useEffect(() => {
    const onUpdate = (job: DownloadJobRecord) => {
      if (!trackedIdsRef.current.has(job.id)) return;
      setJobsById((prev) => ({ ...prev, [job.id]: job }));
    };
    const onRemoved = (jobId: string) => {
      if (!trackedIdsRef.current.has(jobId)) return;
      setTrackedJobIds((prev) => prev.filter((id) => id !== jobId));
      setJobsById((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
      if (trackedIdsRef.current.size <= 1) {
        void window.novafetch.popup.close(popupId);
      }
    };
    const u1 = window.novafetch.events.onDownloadUpdated(onUpdate);
    const u2 = window.novafetch.events.onDownloadCompleted(onUpdate);
    const u3 = window.novafetch.events.onDownloadRemoved(onRemoved);
    return () => {
      u1();
      u2();
      u3();
    };
  }, [popupId]);

  // Also sync immediately + poll gently while any tracked job is still active so UI never goes stale
  useEffect(() => {
    if (trackedJobIds.length === 0) return;
    let cancelled = false;

    const syncLatest = async () => {
      try {
        const updates: Record<string, DownloadJobRecord> = {};
        let anyActive = false;
        for (const id of trackedJobIds) {
          const latest = await window.novafetch.downloads.get(id);
          if (latest) {
            updates[id] = latest;
            if (!['completed', 'failed', 'cancelled', 'unsupported'].includes(latest.state)) {
              anyActive = true;
            }
          }
        }
        if (!cancelled && Object.keys(updates).length > 0) {
          setJobsById((prev) => ({ ...prev, ...updates }));
        }
        return anyActive;
      } catch {
        return false;
      }
    };

    void syncLatest();
    const timer = setInterval(() => {
      void syncLatest().then((stillActive) => {
        if (!stillActive) clearInterval(timer);
      });
    }, 500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [trackedJobIds]);

  const activeJobs = useMemo(
    () => trackedJobIds.map((id) => jobsById[id]).filter((j): j is DownloadJobRecord => Boolean(j)),
    [trackedJobIds, jobsById],
  );
  const singleJob = activeJobs[0] ?? null;

  // Update popup window title dynamically with clean human-readable labels
  useEffect(() => {
    const TITLE_LABELS: Record<string, string> = {
      completed: 'Completed',
      paused: 'Paused',
      interrupted: 'Interrupted',
      failed: 'Download Failed',
      unsupported: 'Unsupported Source',
      cancelled: 'Cancelled',
      merging: 'Merging',
      converting: 'Converting',
      verifying: 'Finalizing',
      connecting: 'Connecting',
      queued: 'Queued',
      retrying: 'Retrying',
      analyzing: 'Analyzing',
      pausing: 'Pausing',
    };
    if (session?.mode === 'single' && singleJob) {
      if (singleJob.state === 'downloading') {
        document.title = `${singleJob.progress.toFixed(0)}% — ${singleJob.filename} — NovaFetch`;
      } else {
        const label = TITLE_LABELS[singleJob.state] ?? singleJob.state;
        document.title = `${label} — ${singleJob.filename} — NovaFetch`;
      }
    } else if (session?.mode === 'batch' && activeJobs.length > 0) {
      const done = activeJobs.filter((j) => j.state === 'completed').length;
      document.title = `Batch (${done}/${activeJobs.length}) — NovaFetch`;
    }
  }, [session?.mode, singleJob, activeJobs]);

  const handleBrowseDir = async () => {
    const picked = await window.novafetch.app.selectDirectory(saveDir);
    if (picked) setSaveDir(picked);
  };

  const handleSingleAction = async (startImmediately: boolean) => {
    const item = session?.items[0];
    if (!item || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const job = await window.novafetch.downloads.enqueue({
        url: item.url,
        title: item.title,
        filename: filename.trim() || item.filename || undefined,
        saveDir: saveDir.trim() || undefined,
        engine: item.formatId || item.audioOnly ? 'yt-dlp' : 'auto',
        formatId: item.formatId,
        audioFormatId: item.audioFormatId,
        audioOnly: item.audioOnly,
        headers: item.headers,
        idempotencyKey: item.idempotencyKey,
        startImmediately,
        deferAnalysis: true,
        origin: item.origin || 'browser-extension',
      });

      if (!startImmediately) {
        setQueuedNotice('Added to queue!');
        setTimeout(() => void window.novafetch.popup.close(popupId), 650);
      } else {
        trackedIdsRef.current = new Set([job.id]);
        setJobsById({ [job.id]: job });
        setTrackedJobIds([job.id]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleBatchAction = async (startImmediately: boolean) => {
    if (!session || submitting) return;
    const chosen = session.items.filter((it) => selectedUrls[it.url]);
    if (chosen.length === 0) {
      setError('Select at least one link to download.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await window.novafetch.downloads.enqueueBatch(
        chosen.map((item) => ({
          url: item.url,
          title: item.title,
          filename: item.filename,
          saveDir: saveDir.trim() || undefined,
          engine: item.formatId || item.audioOnly ? 'yt-dlp' : 'auto',
          formatId: item.formatId,
          audioFormatId: item.audioFormatId,
          audioOnly: item.audioOnly,
          headers: item.headers,
          startImmediately,
          deferAnalysis: true,
          origin: item.origin || 'browser-extension',
        })),
      );

      if (!startImmediately) {
        setQueuedNotice(`Added ${created.length} downloads to queue!`);
        setTimeout(() => void window.novafetch.popup.close(popupId), 750);
      } else {
        const ids = created.map((j) => j.id);
        trackedIdsRef.current = new Set(ids);
        const map: Record<string, DownloadJobRecord> = {};
        for (const j of created) map[j.id] = j;
        setJobsById(map);
        setTrackedJobIds(ids);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenFile = async (filePath: string) => {
    try {
      const res = await window.novafetch.app.openDownloadedFile(filePath, false);
      if (res.requiresConfirmation && res.warning) {
        setExecWarning({ filePath, warning: res.warning });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!session) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-2.5 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 text-xs">
        {!error && <Loader2 className="w-5 h-5 text-blue-500 animate-spin" />}
        <span>{error || 'Loading download dialog...'}</span>
      </div>
    );
  }

  // ==================== SINGLE DOWNLOAD POPUP ====================
  if (session.mode === 'single') {
    const item = session.items[0]!;

    // PHASE 2: LIVE DOWNLOADING PROGRESS VIEW (IDM-style)
    if (trackedJobIds.length > 0 && singleJob) {
      const active = isActiveDownloadState(singleJob.state) || singleJob.state === 'queued';
      const canPause =
        singleJob.state === 'queued' ||
        singleJob.state === 'connecting' ||
        singleJob.state === 'downloading' ||
        singleJob.state === 'retrying';
      const canResume = singleJob.state === 'paused' || singleJob.state === 'interrupted';
      const canRetry = singleJob.state === 'failed' || singleJob.state === 'cancelled' || singleJob.state === 'unsupported';
      const isErrorState = singleJob.state === 'failed' || singleJob.state === 'unsupported';
      const completed = singleJob.state === 'completed';
      const isIndeterminate =
        !completed &&
        !canRetry &&
        !canResume &&
        (singleJob.state === 'queued' ||
          singleJob.state === 'connecting' ||
          singleJob.state === 'analyzing' ||
          singleJob.state === 'merging' ||
          singleJob.state === 'verifying' ||
          (singleJob.state === 'converting' && singleJob.progress <= 0) ||
          (singleJob.state === 'downloading' && singleJob.progress <= 0));
      const displayPct = completed ? 100 : Math.min(100, Math.max(0, singleJob.progress));
      const stageLabel = completed
        ? 'Download Complete'
        : singleJob.state === 'queued'
          ? 'Starting download...'
          : singleJob.state === 'analyzing'
            ? 'Analyzing media source...'
            : singleJob.state === 'connecting'
              ? 'Connecting & preparing stream...'
              : singleJob.state === 'merging'
                ? 'Merging video & audio into MP4...'
                : singleJob.state === 'verifying'
                  ? 'Finalizing file...'
                  : singleJob.state === 'converting'
                    ? 'Converting to H.264 MP4...'
                    : singleJob.state === 'pausing'
                      ? 'Pausing...'
                      : singleJob.state === 'paused'
                        ? 'Paused'
                        : singleJob.state === 'interrupted'
                          ? 'Interrupted — ready to resume'
                          : singleJob.state === 'cancelled'
                            ? 'Cancelled'
                            : singleJob.state === 'retrying'
                              ? 'Retrying connection...'
                              : singleJob.state === 'unsupported'
                                ? 'Unsupported source'
                                : singleJob.state === 'failed'
                                  ? 'Download failed'
                                  : singleJob.progress <= 0 && singleJob.downloadedBytes <= 0
                                    ? 'Starting transfer...'
                                    : 'Downloading...';
      const speedLabel = completed
        ? 'Done'
        : singleJob.speedBps > 0
          ? formatSpeed(singleJob.speedBps)
          : singleJob.state === 'connecting' || singleJob.state === 'queued'
            ? 'Connecting...'
            : singleJob.state === 'merging'
              ? 'Merging...'
              : singleJob.state === 'converting'
                ? 'Converting...'
                : singleJob.state === 'verifying'
                  ? 'Verifying...'
                  : singleJob.state === 'downloading'
                    ? 'Measuring...'
                    : '—';

      return (
        <div className="h-screen w-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 select-none">
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-blue-600/12 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                {completed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                ) : active ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : item.audioOnly ? (
                  <Music className="w-4 h-4" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold truncate" title={singleJob.filename}>
                  {singleJob.filename}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <span
                    className={`font-medium ${
                      completed
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : isErrorState
                          ? 'text-red-600 dark:text-red-400'
                          : canResume
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    {stageLabel}
                  </span>
                  {item.qualityLabel && <span>· {item.qualityLabel}</span>}
                  <span>· {singleJob.site}</span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void window.novafetch.popup.showMainApp()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              title="Open main NovaFetch window"
            >
              <AppWindow className="w-3.5 h-3.5" />
              <span>Main App</span>
            </button>
          </div>

          {/* Live Progress Body */}
          <div className="flex-1 p-4 space-y-3.5 overflow-y-auto text-xs">
            {/* Progress Bar + Big Live Percentage & Speed Header */}
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 tabular-nums">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    data-testid="popup-progress-pct"
                    className={`text-lg font-bold tracking-tight ${
                      completed ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {displayPct.toFixed(1)}%
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {stageLabel}
                  </span>
                </div>
                <span
                  data-testid="popup-speed"
                  className="text-[12px] font-semibold text-blue-600 dark:text-blue-400 shrink-0"
                >
                  {speedLabel}
                </span>
              </div>
              <div className="relative w-full h-3 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                {isIndeterminate ? (
                  <div
                    key="indeterminate"
                    className="nf-indeterminate-bar h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-400 to-blue-600"
                  />
                ) : (
                  <div
                    key="determinate"
                    className={`h-full rounded-full transition-[width] duration-150 ${
                      completed
                        ? 'bg-emerald-500'
                        : canRetry
                          ? 'bg-red-500'
                          : canResume
                            ? 'bg-amber-500'
                            : 'bg-blue-600'
                    }`}
                    style={{ width: `${displayPct}%` }}
                  />
                )}
              </div>
            </div>

            {/* IDM-style Live Stats Grid */}
            <div className="grid grid-cols-3 gap-x-3 gap-y-2 p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 tabular-nums">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Speed</div>
                <div className="font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                  {speedLabel}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Downloaded</div>
                <div className="font-medium text-slate-800 dark:text-slate-100 mt-0.5 truncate">
                  {formatBytes(singleJob.downloadedBytes)}
                  {singleJob.totalBytes ? ` / ${formatBytes(singleJob.totalBytes)}` : ''}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Time Left</div>
                <div className="font-medium text-slate-800 dark:text-slate-100 mt-0.5">
                  {completed
                    ? 'Done'
                    : singleJob.etaSec !== null && singleJob.state === 'downloading'
                      ? formatEta(singleJob.etaSec)
                      : active
                        ? 'Calculating...'
                        : '—'}
                </div>
              </div>
              <div className="col-span-3 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Save Path</div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5" title={singleJob.finalPath || singleJob.saveDir}>
                  {singleJob.finalPath || singleJob.saveDir}
                </div>
              </div>
            </div>

            {singleJob.errorMessage && (
              <div className="p-2.5 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words">{singleJob.errorMessage}</span>
              </div>
            )}

            {execWarning && (
              <div className="p-2.5 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{execWarning.warning}</span>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setExecWarning(null)}
                    className="px-2.5 py-1 rounded border border-amber-300 dark:border-amber-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const fp = execWarning.filePath;
                      setExecWarning(null);
                      await window.novafetch.app.openDownloadedFile(fp, true);
                    }}
                    className="px-2.5 py-1 rounded bg-amber-600 text-white font-medium cursor-pointer"
                  >
                    Open Anyway
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Footer Controls */}
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              {canPause && (
                <button
                  type="button"
                  onClick={() => void window.novafetch.downloads.pause(singleJob.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause</span>
                </button>
              )}
              {canResume && (
                <button
                  type="button"
                  onClick={() => void window.novafetch.downloads.resume(singleJob.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Resume</span>
                </button>
              )}
              {canRetry && (
                <button
                  type="button"
                  onClick={() => void window.novafetch.downloads.retry(singleJob.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              )}
              {(active || canResume) && (
                <button
                  type="button"
                  onClick={async () => {
                    await window.novafetch.downloads.cancel(singleJob.id);
                    await window.novafetch.popup.close(popupId);
                  }}
                  className="px-3 py-1.5 rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  Cancel
                </button>
              )}
              {completed && singleJob.finalPath && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleOpenFile(singleJob.finalPath!)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open File</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.novafetch.app.showInFolder(singleJob.finalPath!)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Open Folder</span>
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => void window.novafetch.popup.close(popupId)}
              className="px-3.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {completed ? 'Close' : 'Hide'}
            </button>
          </div>
        </div>
      );
    }

    // PHASE 1: DOWNLOAD CONFIRMATION VIEW
    return (
      <div className="h-screen w-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 select-none">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              {item.audioOnly ? <Music className="w-4 h-4" /> : <Film className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold truncate">Download File Info</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                {item.qualityLabel && (
                  <span className="px-1.5 py-0.2 rounded bg-blue-500/12 text-blue-600 dark:text-blue-400 font-medium">
                    {item.qualityLabel}
                  </span>
                )}
                {item.fileSizeBytes ? <span>{formatBytes(item.fileSizeBytes)}</span> : <span>MP4 / Auto</span>}
              </div>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => void window.novafetch.popup.close(popupId)}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 p-4 space-y-3 overflow-y-auto text-xs">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">URL</label>
            <div
              className="px-2.5 py-1.5 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate"
              title={item.url}
            >
              {item.url}
            </div>
          </div>

          <div>
            <label htmlFor="nf-pop-filename" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              File Name
            </label>
            <input
              id="nf-pop-filename"
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder="Auto-detected from source"
              className="w-full px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="nf-pop-savedir" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Save To (default path ready — change if needed)
            </label>
            <div className="flex gap-2">
              <input
                id="nf-pop-savedir"
                type="text"
                value={saveDir}
                onChange={(e) => setSaveDir(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={() => void handleBrowseDir()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Browse</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="p-2.5 rounded bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {queuedNotice && (
            <div className="p-2.5 rounded bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{queuedNotice}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void window.novafetch.popup.close(popupId)}
            className="px-3.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSingleAction(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Add to Queue</span>
            </button>
            <button
              type="button"
              autoFocus
              disabled={submitting}
              onClick={() => void handleSingleAction(true)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Download Now</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== BATCH DOWNLOAD POPUP (SINGLE POPUP FOR ALL ITEMS) ====================
  const selectedCount = session.items.filter((it) => selectedUrls[it.url]).length;
  const allSelected = selectedCount === session.items.length;

  // PHASE 2: LIVE BATCH PROGRESS VIEW
  if (trackedJobIds.length > 0) {
    const completedCount = activeJobs.filter((j) => j.state === 'completed').length;
    const failedCount = activeJobs.filter((j) => j.state === 'failed' || j.state === 'unsupported' || j.state === 'cancelled').length;
    const totalSpeed = activeJobs.reduce((sum, j) => sum + (j.speedBps || 0), 0);
    const avgProgress =
      activeJobs.length > 0
        ? activeJobs.reduce((sum, j) => sum + (j.state === 'completed' ? 100 : j.progress), 0) / activeJobs.length
        : 0;
    const allFinished = activeJobs.length > 0 && completedCount + failedCount === activeJobs.length;
    const allSucceeded = allFinished && failedCount === 0;

    return (
      <div className="h-screen w-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 select-none">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-blue-600/12 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              {allSucceeded ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              ) : allFinished ? (
                <AlertTriangle className="w-4 h-4 text-amber-500" />
              ) : (
                <Loader2 className="w-4 h-4 animate-spin" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold">
                Batch Download ({completedCount} / {activeJobs.length} completed{failedCount > 0 ? `, ${failedCount} failed` : ''})
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {allSucceeded
                  ? 'All files finished!'
                  : allFinished
                    ? `Finished with ${failedCount} error${failedCount === 1 ? '' : 's'}`
                    : totalSpeed > 0
                      ? `Combined speed: ${formatSpeed(totalSpeed)}`
                      : 'Connecting & downloading...'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void window.novafetch.popup.showMainApp()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] cursor-pointer"
          >
            <AppWindow className="w-3.5 h-3.5" />
            <span>Main App</span>
          </button>
        </div>

        <div className="px-4 pt-3 pb-2 shrink-0 space-y-1.5">
          <div className="flex items-center justify-between text-[12px] font-semibold tabular-nums">
            <span>{avgProgress.toFixed(1)}% overall</span>
            <span className={allFinished && failedCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-blue-600 dark:text-blue-400'}>
              {allSucceeded ? 'Complete' : allFinished ? 'Finished' : totalSpeed > 0 ? formatSpeed(totalSpeed) : 'Connecting...'}
            </span>
          </div>
          <div className="relative w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            {!allFinished && avgProgress <= 0 ? (
              <div
                key="batch-indeterminate"
                className="nf-indeterminate-bar h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-400 to-blue-600"
              />
            ) : (
              <div
                key="batch-determinate"
                className={`h-full rounded-full transition-[width] duration-150 ${
                  allSucceeded ? 'bg-emerald-500' : allFinished ? 'bg-amber-500' : 'bg-blue-600'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, avgProgress))}%` }}
              />
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 pb-3 space-y-2 text-xs">
          {activeJobs.map((j) => {
            const itemIndeterminate =
              j.state === 'connecting' ||
              j.state === 'queued' ||
              j.state === 'merging' ||
              j.state === 'verifying' ||
              (j.state === 'converting' && j.progress <= 0) ||
              (j.state === 'downloading' && j.progress <= 0);
            return (
              <div
                key={j.id}
                className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium truncate" title={j.filename}>{j.filename}</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                    {j.state === 'completed'
                      ? `100% · ${formatBytes(j.totalBytes ?? j.downloadedBytes)}`
                      : j.state === 'downloading'
                        ? `${j.progress.toFixed(1)}% · ${j.speedBps > 0 ? formatSpeed(j.speedBps) : 'Measuring...'}`
                        : j.state === 'converting'
                          ? `${j.progress.toFixed(1)}% · H.264 MP4...`
                          : j.state === 'connecting'
                            ? 'Connecting...'
                            : j.state === 'merging'
                              ? '99% · Merging...'
                              : j.state}
                  </span>
                </div>
                <div className="relative w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  {itemIndeterminate ? (
                    <div className="nf-indeterminate-bar h-full rounded-full bg-blue-500" />
                  ) : (
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${
                        j.state === 'completed' ? 'bg-emerald-500' : j.state === 'failed' || j.state === 'unsupported' ? 'bg-red-500' : 'bg-blue-600'
                      }`}
                      style={{ width: `${j.state === 'completed' ? 100 : Math.min(100, Math.max(0, j.progress))}%` }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => void window.novafetch.app.showInFolder(saveDir)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Open Folder</span>
          </button>
          <button
            type="button"
            onClick={() => void window.novafetch.popup.close(popupId)}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
          >
            {allFinished ? 'Close' : 'Hide'}
          </button>
        </div>
      </div>
    );
  }

  // PHASE 1: BATCH CONFIRMATION VIEW (ONE POPUP FOR ALL ITEMS)
  return (
    <div className="h-screen w-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 select-none">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <ListPlus className="w-4 h-4 text-blue-600" />
          <div>
            <div className="text-[13px] font-semibold">Batch Download ({session.items.length} links)</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              All selected videos auto-save as MP4 · Other files keep original format
            </div>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={() => void window.novafetch.popup.close(popupId)}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-medium text-slate-700 dark:text-slate-300">
            Selected: {selectedCount} of {session.items.length}
          </span>
          <button
            type="button"
            onClick={() => {
              const next: Record<string, boolean> = {};
              for (const it of session.items) next[it.url] = !allSelected;
              setSelectedUrls(next);
            }}
            className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            {allSelected ? 'Unselect All' : 'Select All'}
          </button>
        </div>

        <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          {session.items.map((it) => (
            <label
              key={it.url}
              className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              <input
                type="checkbox"
                checked={Boolean(selectedUrls[it.url])}
                onChange={(e) => setSelectedUrls((prev) => ({ ...prev, [it.url]: e.target.checked }))}
              />
              <div className="min-w-0 flex-1">
                <div className="font-medium truncate">{it.filename || it.title || it.url}</div>
                <div className="text-[11px] text-slate-400 truncate font-mono">{it.url}</div>
              </div>
              {it.fileSizeBytes && (
                <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">{formatBytes(it.fileSizeBytes)}</span>
              )}
            </label>
          ))}
        </div>

        <div>
          <label htmlFor="nf-batch-savedir" className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Save All To
          </label>
          <div className="flex gap-2">
            <input
              id="nf-batch-savedir"
              type="text"
              value={saveDir}
              onChange={(e) => setSaveDir(e.target.value)}
              className="flex-1 px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono text-[11px]"
            />
            <button
              type="button"
              onClick={() => void handleBrowseDir()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-medium cursor-pointer shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Browse</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="p-2.5 rounded bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {queuedNotice && (
          <div className="p-2.5 rounded bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300">
            {queuedNotice}
          </div>
        )}
      </div>

      <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => void window.novafetch.popup.close(popupId)}
          className="px-3.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
        >
          Cancel
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={submitting || selectedCount === 0}
            onClick={() => void handleBatchAction(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium disabled:opacity-50 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Add {selectedCount} to Queue</span>
          </button>
          <button
            type="button"
            autoFocus
            disabled={submitting || selectedCount === 0}
            onClick={() => void handleBatchAction(true)}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>Download All ({selectedCount})</span>
          </button>
        </div>
      </div>
    </div>
  );
};
