import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  Sliders,
} from 'lucide-react';
import { formatBytes, formatSpeed, isActiveDownloadState } from '@novafetch/shared';
import { useAppStore } from '../store/useAppStore';
import { SpeedSparkline } from './SpeedSparkline';

export const OverviewView: React.FC = () => {
  const { downloads, conversions, statsTick, hwReport, openNewDownload, setSection, setSelectedJobId } = useAppStore();
  const [quickUrl, setQuickUrl] = useState('');

  const active = downloads.filter((d) => isActiveDownloadState(d.state));
  const completed = downloads.filter((d) => d.state === 'completed');
  const totalDownloaded = downloads.reduce((sum, d) => sum + (d.downloadedBytes || 0), 0);
  const verifiedHw = hwReport ? Object.values(hwReport.availableHardwareCodecs) : [];

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickUrl.trim()) return;
    openNewDownload(quickUrl.trim());
    setQuickUrl('');
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      {/* Quick URL Bar */}
      <form
        onSubmit={handleQuickSubmit}
        className="flex items-center gap-2 p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs"
      >
        <input
          type="text"
          value={quickUrl}
          onChange={(e) => setQuickUrl(e.target.value)}
          placeholder="Paste a direct file URL, video/audio link, HLS/DASH stream, or magnet link..."
          className="flex-1 px-3 py-1.5 text-[13px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium transition-colors cursor-pointer shrink-0"
        >
          <span>Analyze &amp; Download</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </form>

      {/* Compact Real Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Global Speed</span>
            <Activity className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-1.5 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
            {formatSpeed(statsTick.globalSpeedBps)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {active.length} active · {statsTick.queuedCount} queued
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Completed</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-1.5 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
            {completed.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {formatBytes(totalDownloaded)} transferred
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Hardware Encoding</span>
            <Cpu className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-white truncate">
            {!hwReport
              ? 'Probing...'
              : verifiedHw.length > 0
                ? `${hwReport.recommendedVendor.toUpperCase()} (${verifiedHw.join(', ')})`
                : 'CPU Software Encoding'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {hwReport?.gpuDevices[0] || 'Automatic CPU fallback ready'}
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Storage &amp; Conversions</span>
            <HardDrive className="w-3.5 h-3.5 text-slate-500" />
          </div>
          <div className="mt-1.5 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
            {formatBytes(statsTick.freeDiskBytes)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            free · {conversions.filter((c) => c.state === 'completed').length} converted
          </div>
        </div>
      </div>

      {/* Live Speed Chart */}
      <div className="p-4 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <SpeedSparkline samples={statsTick.globalSpeedHistory} height={76} />
      </div>

      {/* Recent Activity / Clean Empty State */}
      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">Recent Downloads</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSection('converter')}
              className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Open Media Converter</span>
            </button>
            <button
              type="button"
              onClick={() => setSection('all')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              View all ({downloads.length})
            </button>
          </div>
        </div>

        {downloads.length === 0 ? (
          <div className="p-8 text-center">
            <Download className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700 mb-2" />
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">No downloads yet</div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
              Paste a URL above, drag and drop links or `.torrent` files onto NovaFetch, or convert local media files offline in the Media Converter.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {downloads.slice(0, 8).map((job) => (
              <div
                key={job.id}
                onClick={() => {
                  setSelectedJobId(job.id);
                  setSection('all');
                }}
                className="px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100 truncate">
                    {job.filename}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {job.site} · {job.engine} · {job.state}
                  </div>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {job.state === 'completed' ? formatBytes(job.totalBytes ?? job.downloadedBytes) : `${job.progress.toFixed(1)}%`}
                  </div>
                  {job.finalPath && job.state === 'completed' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void window.novafetch.app.showInFolder(job.finalPath!);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      <FolderOpen className="w-3 h-3" />
                      <span>Folder</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
