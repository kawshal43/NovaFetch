import React, { useEffect, useState } from 'react';
import { Copy, ExternalLink, FolderOpen, RefreshCw, RotateCcw, X } from 'lucide-react';
import { formatBytes, formatEta, formatSpeed, type SpeedSample } from '@novafetch/shared';
import { useAppStore } from '../store/useAppStore';
import type { HistoryEntryDto } from '../types';
import { SpeedSparkline } from './SpeedSparkline';

export const DownloadDetailsDrawer: React.FC = () => {
  const { selectedJobId, setSelectedJobId, downloads, pushToast, setPendingExecutableFile } = useAppStore();
  const job = downloads.find((d) => d.id === selectedJobId) ?? null;

  const [history, setHistory] = useState<HistoryEntryDto[]>([]);
  const [speedSamples, setSpeedSamples] = useState<SpeedSample[]>([]);
  const [limitKbps, setLimitKbps] = useState<string>('0');

  useEffect(() => {
    if (!job) return;
    setLimitKbps(String(Math.round((job.speedLimitBps || 0) / 1024)));
  }, [job?.id, job?.speedLimitBps]);

  useEffect(() => {
    if (!job) return;
    const isTerminal =
      job.state === 'completed' ||
      job.state === 'failed' ||
      job.state === 'cancelled' ||
      job.state === 'unsupported';
    let cancelled = false;
    const load = async () => {
      try {
        const [h, s] = await Promise.all([
          window.novafetch.downloads.history(job.id),
          window.novafetch.downloads.speedHistory(job.id),
        ]);
        if (!cancelled) {
          setHistory(h);
          setSpeedSamples(s);
        }
      } catch {}
    };
    void load();
    if (isTerminal) return () => { cancelled = true; };
    const timer = setInterval(() => { void load(); }, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [job?.id, job?.state]);

  if (!job) return null;

  const conversionInfo = (() => {
    if (!job.conversionJson) return null;
    try {
      return JSON.parse(job.conversionJson) as { mode?: string; outputFormat?: string; presetId?: string };
    } catch {
      return null;
    }
  })();

  const applySpeedLimit = async () => {
    const kbps = Math.max(0, Number(limitKbps) || 0);
    await window.novafetch.downloads.setSpeedLimit(job.id, Math.round(kbps * 1024));
    pushToast('info', 'Speed limit updated', kbps > 0 ? `${kbps} KB/s` : 'Unlimited');
  };

  return (
    <aside
      aria-label="Download details"
      data-testid="download-details-drawer"
      className="w-80 lg:w-96 shrink-0 h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate" title={job.filename}>
            {job.filename}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {job.engine.toUpperCase()} · {job.sourceKind} · {job.category}
          </div>
        </div>
        <button
          type="button"
          aria-label="Close details"
          onClick={() => setSelectedJobId(null)}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* Progress & Speed Graph */}
        <div className="space-y-2">
          <div className="flex items-center justify-between tabular-nums">
            <span className="font-medium text-slate-700 dark:text-slate-300 capitalize">{job.state.replace('_', ' ')}</span>
            <span className="text-slate-600 dark:text-slate-400">
              {formatBytes(job.downloadedBytes)} / {formatBytes(job.totalBytes)} ({job.progress.toFixed(1)}%)
            </span>
          </div>
          <div className="relative h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            {job.state === 'connecting' ||
            job.state === 'merging' ||
            job.state === 'verifying' ||
            (job.state === 'downloading' && job.progress <= 0) ? (
              <div
                key="drawer-indeterminate"
                className="nf-indeterminate-bar h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-400 to-blue-600"
              />
            ) : (
              <div
                key="drawer-determinate"
                className={`h-full rounded-full transition-[width] duration-150 ${
                  job.state === 'completed' ? 'bg-emerald-500' : 'bg-blue-600'
                }`}
                style={{ width: `${job.state === 'completed' ? 100 : Math.min(100, job.progress)}%` }}
              />
            )}
          </div>
          <div className="flex justify-between text-[11px] text-slate-500 tabular-nums">
            <span>
              Speed:{' '}
              {job.speedBps > 0
                ? formatSpeed(job.speedBps)
                : job.state === 'connecting'
                  ? 'Connecting...'
                  : job.state === 'merging'
                    ? 'Merging...'
                    : job.state === 'downloading'
                      ? 'Starting...'
                      : '0 B/s'}
            </span>
            <span>ETA: {formatEta(job.etaSec)}</span>
          </div>
          <SpeedSparkline samples={speedSamples} height={58} />
        </div>

        {/* Error Box */}
        {job.errorMessage && (
          <div className="p-2.5 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
            <div className="font-semibold mb-0.5">Error Details</div>
            <div className="break-words">{job.errorMessage}</div>
          </div>
        )}

        {/* Quick Actions */}
        <div className="flex flex-wrap gap-1.5">
          {job.state === 'completed' && job.finalPath && (
            <>
              <button
                type="button"
                onClick={async () => {
                  const res = await window.novafetch.app.openDownloadedFile(job.finalPath!, false);
                  if (res.requiresConfirmation && res.warning) {
                    setPendingExecutableFile({ filePath: job.finalPath!, warning: res.warning });
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open</span>
              </button>
              <button
                type="button"
                onClick={() => void window.novafetch.app.showInFolder(job.finalPath!)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Folder</span>
              </button>
              <button
                type="button"
                onClick={() => void window.novafetch.downloads.redownload(job.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Re-download</span>
              </button>
            </>
          )}
          {(job.state === 'failed' || job.state === 'interrupted' || job.state === 'cancelled' || job.state === 'unsupported') && (
            <button
              type="button"
              onClick={() => void window.novafetch.downloads.retry(job.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void window.novafetch.app.writeClipboard(job.url);
              pushToast('info', 'Copied source URL');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy URL</span>
          </button>
        </div>

        {/* Metadata fields */}
        <dl className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
          <div>
            <dt className="text-slate-400">Source URL</dt>
            <dd className="text-slate-800 dark:text-slate-200 break-all select-text">{job.url}</dd>
          </div>
          <div>
            <dt className="text-slate-400">Save Location</dt>
            <dd className="text-slate-800 dark:text-slate-200 break-all select-text">{job.finalPath || job.saveDir}</dd>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <dt className="text-slate-400">Connections</dt>
              <dd className="text-slate-800 dark:text-slate-200">{job.connections}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Resume Support</dt>
              <dd className="text-slate-800 dark:text-slate-200">{job.supportsResume ? 'Yes (Range)' : 'No'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Retries</dt>
              <dd className="text-slate-800 dark:text-slate-200">{job.retryCount} / {job.maxRetries}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Origin</dt>
              <dd className="text-slate-800 dark:text-slate-200">{job.origin}</dd>
            </div>
          </div>
          {conversionInfo && (
            <div>
              <dt className="text-slate-400">Post-Download Conversion</dt>
              <dd className="text-slate-800 dark:text-slate-200">
                Mode: {conversionInfo.mode} · Format: {conversionInfo.outputFormat?.toUpperCase()}
                {conversionInfo.presetId ? ` (${conversionInfo.presetId})` : ''}
              </dd>
            </div>
          )}
        </dl>

        {/* Per-job speed limit */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-3">
          <label className="block text-slate-500 dark:text-slate-400 mb-1">Per-Download Speed Limit (KB/s, 0 = unlimited)</label>
          <div className="flex gap-1.5">
            <input
              type="number"
              min={0}
              value={limitKbps}
              onChange={(e) => setLimitKbps(e.target.value)}
              className="flex-1 px-2 py-1 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
            />
            <button
              type="button"
              onClick={() => void applySpeedLimit()}
              className="px-2.5 py-1 rounded bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 font-medium cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>

        {/* State Transition History */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-3">
          <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Event History</div>
          <ul className="space-y-1.5 max-h-48 overflow-y-auto">
            {history.map((h) => (
              <li key={h.id} className="text-[11px] text-slate-600 dark:text-slate-400 flex flex-col">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {h.fromState ? `${h.fromState} → ${h.toState}` : h.toState || h.eventType}
                </span>
                {h.detail && <span className="truncate" title={h.detail}>{h.detail}</span>}
                <span className="text-[10px] text-slate-400">{new Date(h.createdAt).toLocaleTimeString()}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </aside>
  );
};
