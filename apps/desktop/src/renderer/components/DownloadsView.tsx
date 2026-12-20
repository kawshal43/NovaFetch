import React, { useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  Archive,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  File,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Info,
  ListPlus,
  Loader2,
  Magnet,
  Music,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  type DownloadJobRecord,
  formatBytes,
  formatEta,
  formatSpeed,
  isActiveDownloadState,
  validateDownloadUrl,
} from '@novafetch/shared';
import { useAppStore } from '../store/useAppStore';
import type { SidebarSection } from '../types';

function CategoryIcon({ category }: { category: string }) {
  const cls = 'w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0';
  switch (category) {
    case 'videos': return <Film className="w-4 h-4 text-blue-500 shrink-0" />;
    case 'audio': return <Music className="w-4 h-4 text-violet-500 shrink-0" />;
    case 'documents': return <FileText className="w-4 h-4 text-amber-500 shrink-0" />;
    case 'images': return <ImageIcon className="w-4 h-4 text-emerald-500 shrink-0" />;
    case 'archives': return <Archive className="w-4 h-4 text-orange-500 shrink-0" />;
    case 'applications': return <AppWindow className="w-4 h-4 text-cyan-500 shrink-0" />;
    case 'torrents': return <Magnet className="w-4 h-4 text-rose-500 shrink-0" />;
    default: return <File className={cls} />;
  }
}

function StateBadge({ state }: { state: DownloadJobRecord['state'] }) {
  const map: Record<string, string> = {
    completed: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
    downloading: 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/20',
    connecting: 'bg-blue-500/10 text-blue-600 dark:text-blue-300 border-blue-500/20',
    merging: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/20',
    converting: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/20',
    verifying: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 border-cyan-500/20',
    queued: 'bg-slate-500/12 text-slate-700 dark:text-slate-300 border-slate-500/20',
    paused: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/20',
    interrupted: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/20',
    retrying: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/20',
    failed: 'bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/20',
    unsupported: 'bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/20',
    cancelled: 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/20',
  };
  const cls = map[state] ?? 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20';
  const spinning =
    state === 'connecting' ||
    state === 'downloading' ||
    state === 'merging' ||
    state === 'verifying' ||
    state === 'converting';
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border capitalize ${cls}`}>
      {spinning && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
      <span>{state.replace('_', ' ')}</span>
    </span>
  );
}

function isRowIndeterminate(job: DownloadJobRecord): boolean {
  return (
    job.state === 'connecting' ||
    job.state === 'merging' ||
    job.state === 'verifying' ||
    (job.state === 'converting' && job.progress <= 0) ||
    (job.state === 'downloading' && job.progress <= 0)
  );
}

function getRowSpeedLabel(job: DownloadJobRecord): string {
  if (job.speedBps > 0) return formatSpeed(job.speedBps);
  if (job.state === 'connecting') return 'Connecting...';
  if (job.state === 'downloading') return 'Starting...';
  if (job.state === 'merging') return 'Merging...';
  if (job.state === 'verifying') return 'Finalizing...';
  if (job.state === 'converting') return 'H.264 MP4...';
  if (job.state === 'retrying') return 'Retrying...';
  return '—';
}

function filterBySection(downloads: DownloadJobRecord[], section: SidebarSection): DownloadJobRecord[] {
  switch (section) {
    case 'active':
      return downloads.filter((d) => isActiveDownloadState(d.state));
    case 'queued':
      return downloads.filter((d) => d.state === 'queued');
    case 'paused':
      return downloads.filter((d) => d.state === 'paused' || d.state === 'interrupted');
    case 'completed':
      return downloads.filter((d) => d.state === 'completed');
    case 'failed':
      return downloads.filter((d) => d.state === 'failed' || d.state === 'unsupported');
    case 'videos':
    case 'audio':
    case 'documents':
    case 'images':
    case 'archives':
    case 'applications':
    case 'torrents':
      return downloads.filter((d) => d.category === section);
    default:
      return downloads;
  }
}

export const DownloadsView: React.FC = () => {
  const {
    downloads,
    activeSection,
    searchQuery,
    sortBy,
    sortDir,
    viewMode,
    selectedJobId,
    setSelectedJobId,
    openNewDownload,
    setPendingExecutableFile,
    setPendingDeleteJob,
    pushToast,
  } = useAppStore();

  const [quickLinks, setQuickLinks] = useState('');
  const [quickSubmitting, setQuickSubmitting] = useState(false);
  const quickInputRef = useRef<HTMLTextAreaElement | null>(null);

  const parsedQuickLinks = useMemo(() => {
    const lines = quickLinks
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const valid: string[] = [];
    const seen = new Set<string>();
    let invalid = 0;
    for (const line of lines) {
      const check = validateDownloadUrl(line);
      if (check.valid && check.normalized) {
        if (!seen.has(check.normalized)) {
          seen.add(check.normalized);
          valid.push(check.normalized);
        }
      } else {
        invalid++;
      }
    }
    return { valid, invalid };
  }, [quickLinks]);

  const quickLineCount = Math.min(5, Math.max(1, quickLinks.split(/\r?\n/).length));

  const handleQuickPaste = async () => {
    const clip = await window.novafetch.app.readClipboardUrl();
    if (!clip) {
      pushToast('info', 'No supported link in clipboard', 'Copy an HTTP, HTTPS, FTP, or magnet link first.');
      return;
    }
    setQuickLinks((prev) => {
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed}\n${clip}\n` : `${clip}\n`;
    });
    requestAnimationFrame(() => quickInputRef.current?.focus());
  };

  const handleQuickAddToQueue = async () => {
    if (parsedQuickLinks.valid.length === 0 || quickSubmitting) return;
    setQuickSubmitting(true);
    try {
      if (parsedQuickLinks.valid.length === 1) {
        await window.novafetch.downloads.enqueue({
          url: parsedQuickLinks.valid[0]!,
          engine: 'auto',
          startImmediately: true,
          deferAnalysis: true,
          origin: 'desktop',
        });
        pushToast('success', 'Added to download queue', 'Videos auto-save as MP4 · Other files as original');
      } else {
        await window.novafetch.downloads.enqueueBatch(
          parsedQuickLinks.valid.map((url) => ({
            url,
            engine: 'auto',
            startImmediately: true,
            deferAnalysis: true,
            origin: 'desktop',
          })),
        );
        pushToast(
          'success',
          `Added ${parsedQuickLinks.valid.length} links to queue`,
          'Videos auto-save as MP4 · Other files as original',
        );
      }
      setQuickLinks('');
    } catch (err) {
      pushToast('error', 'Failed to add to queue', err instanceof Error ? err.message : String(err));
    } finally {
      setQuickSubmitting(false);
    }
  };

  const filtered = useMemo(() => {
    let list = filterBySection(downloads, activeSection);
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (d) =>
          d.filename.toLowerCase().includes(q) ||
          d.title.toLowerCase().includes(q) ||
          d.site.toLowerCase().includes(q) ||
          d.url.toLowerCase().includes(q),
      );
    }
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'filename':
          return a.filename.localeCompare(b.filename) * mult;
        case 'totalBytes':
          return ((a.totalBytes ?? 0) - (b.totalBytes ?? 0)) * mult;
        case 'progress':
          return (a.progress - b.progress) * mult;
        case 'speedBps':
          return (a.speedBps - b.speedBps) * mult;
        default:
          return a.createdAt.localeCompare(b.createdAt) * mult;
      }
    });
  }, [downloads, activeSection, searchQuery, sortBy, sortDir]);

  const handleOpenFile = async (job: DownloadJobRecord) => {
    if (!job.finalPath) return;
    try {
      const res = await window.novafetch.app.openDownloadedFile(job.finalPath, false);
      if (res.requiresConfirmation && res.warning) {
        setPendingExecutableFile({ filePath: job.finalPath, warning: res.warning });
      }
    } catch (err) {
      pushToast('error', 'Could not open file', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    let handledTorrent = false;
    for (const f of files) {
      const filePath = window.novafetch.app.getPathForFile(f) || (f as File & { path?: string }).path || '';
      if (filePath && filePath.toLowerCase().endsWith('.torrent')) {
        handledTorrent = true;
        try {
          await window.novafetch.downloads.enqueueTorrent(filePath);
          pushToast('success', 'Torrent added', f.name);
        } catch (err) {
          pushToast('error', 'Failed to add torrent', err instanceof Error ? err.message : String(err));
        }
      }
    }
    if (handledTorrent) return;
    const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (text) {
      const firstLine = text.split(/\r?\n/).find((l) => !l.startsWith('#') && l.trim().length > 0);
      if (firstLine && validateDownloadUrl(firstLine).valid) {
        openNewDownload(firstLine.trim());
      }
    }
  };

  const renderActions = (job: DownloadJobRecord) => {
    const canPause =
      job.state === 'queued' ||
      job.state === 'connecting' ||
      job.state === 'downloading' ||
      job.state === 'retrying';
    const canResume = job.state === 'paused' || job.state === 'interrupted';
    const canRetry = job.state === 'failed' || job.state === 'cancelled' || job.state === 'unsupported';

    return (
      <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        {canPause && (
          <button
            type="button"
            title="Pause"
            aria-label={`Pause ${job.filename}`}
            onClick={() => void window.novafetch.downloads.pause(job.id)}
            className="p-1.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <Pause className="w-3.5 h-3.5" />
          </button>
        )}
        {canResume && (
          <button
            type="button"
            title="Resume"
            aria-label={`Resume ${job.filename}`}
            onClick={() => void window.novafetch.downloads.resume(job.id)}
            className="p-1.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-blue-600 dark:text-blue-400 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
          </button>
        )}
        {canRetry && (
          <button
            type="button"
            title="Retry"
            aria-label={`Retry ${job.filename}`}
            onClick={() => void window.novafetch.downloads.retry(job.id)}
            className="p-1.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-blue-600 dark:text-blue-400 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
        {job.state === 'completed' && job.finalPath && (
          <>
            <button
              type="button"
              title="Open file"
              aria-label={`Open ${job.filename}`}
              onClick={() => void handleOpenFile(job)}
              className="p-1.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Show in Explorer"
              aria-label={`Show ${job.filename} in folder`}
              onClick={() => void window.novafetch.app.showInFolder(job.finalPath!)}
              className="p-1.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          </>
        )}
        <button
          type="button"
          title="Copy source URL"
          aria-label={`Copy URL for ${job.filename}`}
          onClick={() => {
            void window.novafetch.app.writeClipboard(job.url);
            pushToast('info', 'Source URL copied');
          }}
          className="p-1.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title="Details"
          aria-label={`Details for ${job.filename}`}
          onClick={() => setSelectedJobId(selectedJobId === job.id ? null : job.id)}
          className="p-1.5 rounded hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-pointer"
        >
          <Info className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title="Remove"
          aria-label={`Remove ${job.filename}`}
          onClick={() => setPendingDeleteJob(job)}
          className="p-1.5 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  return (
    <div
      className="h-full flex flex-col overflow-hidden"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => void handleDrop(e)}
    >
      {/* Inline Quick-Add Links Bar: paste 1 or unlimited links (Enter = next link) -> Add to Queue */}
      <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <textarea
              ref={quickInputRef}
              data-testid="quick-add-links"
              rows={quickLineCount}
              value={quickLinks}
              onChange={(e) => setQuickLinks(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && parsedQuickLinks.valid.length > 0) {
                  e.preventDefault();
                  void handleQuickAddToQueue();
                }
              }}
              placeholder="Paste link(s) — Enter for next link (videos auto-save as MP4)"
              className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-[12.5px] font-mono leading-snug resize-none overflow-y-auto"
            />
            {quickLinks.trim().length > 0 && (
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-0.5">
                <span>
                  {parsedQuickLinks.valid.length > 0 ? (
                    <>
                      <strong className="text-blue-600 dark:text-blue-400">
                        {parsedQuickLinks.valid.length} link{parsedQuickLinks.valid.length === 1 ? '' : 's'} ready
                      </strong>
                      <span> · Videos save as MP4, other files as normal</span>
                    </>
                  ) : (
                    <span className="text-amber-600 dark:text-amber-400">Paste full http://, https://, ftp://, or magnet: links</span>
                  )}
                  {parsedQuickLinks.invalid > 0 && parsedQuickLinks.valid.length > 0 && (
                    <span className="text-amber-600 dark:text-amber-400"> · {parsedQuickLinks.invalid} invalid ignored</span>
                  )}
                </span>
                <span className="hidden sm:inline text-slate-400">Enter = next link · Ctrl+Enter = add</span>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleQuickPaste()}
            title="Paste link(s) from clipboard on a new line"
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer shrink-0"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Paste</span>
          </button>

          <button
            type="button"
            data-testid="btn-quick-add-queue"
            disabled={quickSubmitting || parsedQuickLinks.valid.length === 0}
            onClick={() => void handleQuickAddToQueue()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs disabled:opacity-45 transition-colors cursor-pointer shrink-0"
          >
            {quickSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ListPlus className="w-3.5 h-3.5" />}
            <span>
              {parsedQuickLinks.valid.length > 1 ? `Add ${parsedQuickLinks.valid.length} to Queue` : 'Add to Queue'}
            </span>
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div
          data-testid="empty-downloads-state"
          className="flex-1 flex flex-col items-center justify-center p-8 text-center"
        >
          <div className="w-12 h-12 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3">
            <Download className="w-6 h-6" />
          </div>
          <h2 className="text-base font-semibold text-slate-800 dark:text-slate-200">
            {searchQuery ? 'No matching downloads' : 'Ready to download'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
            {searchQuery
              ? 'Try clearing your search filter or switching categories.'
              : 'Click New Download, paste a URL, or drag and drop a link or .torrent file anywhere here.'}
          </p>
          {!searchQuery && (
            <button
              type="button"
              onClick={() => openNewDownload('')}
              className="mt-4 px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium cursor-pointer"
            >
              Add New Download
            </button>
          )}
        </div>
      ) : viewMode === 'table' ? (
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[740px] text-left border-collapse table-fixed">
            <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2 pl-4 pr-2">File</th>
                <th className="py-2 px-2 w-[96px]">Size</th>
                <th className="py-2 px-2 w-[144px]">Progress</th>
                <th className="py-2 px-2 w-[104px]">Speed / ETA</th>
                <th className="py-2 px-2 w-[116px]">Status</th>
                <th className="py-2 pl-2 pr-4 w-[156px] text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-[13px]">
              {filtered.map((job) => {
                const selected = selectedJobId === job.id;
                return (
                  <tr
                    key={job.id}
                    data-testid={`download-row-${job.id}`}
                    onClick={() => setSelectedJobId(job.id)}
                    onDoubleClick={() => void window.novafetch.popup.openJobProgress(job.id)}
                    className={`transition-colors cursor-pointer ${
                      selected
                        ? 'bg-blue-50/80 dark:bg-blue-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <td className="py-2.5 pl-4 pr-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {job.thumbnail ? (
                          <img
                            src={job.thumbnail}
                            alt=""
                            className="w-9 h-6 rounded object-cover shrink-0 bg-slate-200 dark:bg-slate-800"
                          />
                        ) : (
                          <CategoryIcon category={job.category} />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate" title={job.filename}>
                            {job.filename}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {job.site} · {job.engine}
                            {job.errorMessage && (job.state === 'failed' || job.state === 'unsupported')
                              ? ` — ${job.errorMessage}`
                              : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums truncate">
                      {job.state === 'downloading' && job.downloadedBytes > 0 && job.totalBytes ? (
                        <div>
                          <div className="font-medium text-slate-800 dark:text-slate-100">{formatBytes(job.downloadedBytes)}</div>
                          <div className="text-[10.5px] text-slate-400">/ {formatBytes(job.totalBytes)}</div>
                        </div>
                      ) : job.totalBytes ? (
                        formatBytes(job.totalBytes)
                      ) : job.downloadedBytes > 0 ? (
                        formatBytes(job.downloadedBytes)
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2">
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          {isRowIndeterminate(job) ? (
                            <div
                              key="row-indeterminate"
                              className="nf-indeterminate-bar h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-400 to-blue-600"
                            />
                          ) : (
                            <div
                              key="row-determinate"
                              className={`h-full rounded-full transition-[width] duration-150 ${
                                job.state === 'completed'
                                  ? 'bg-emerald-500'
                                  : job.state === 'failed' || job.state === 'unsupported'
                                    ? 'bg-red-500'
                                    : job.state === 'paused' || job.state === 'interrupted'
                                      ? 'bg-amber-500'
                                      : 'bg-blue-600'
                              }`}
                              style={{ width: `${job.state === 'completed' ? 100 : Math.min(100, Math.max(0, job.progress))}%` }}
                            />
                          )}
                        </div>
                        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 tabular-nums w-11 text-right">
                          {job.state === 'completed'
                            ? '100%'
                            : job.state === 'downloading' || job.state === 'merging' || job.state === 'converting'
                              ? `${job.progress.toFixed(1)}%`
                              : `${job.progress.toFixed(0)}%`}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-xs tabular-nums">
                      <div
                        className={
                          job.speedBps > 0
                            ? 'font-semibold text-blue-600 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400 text-[11px]'
                        }
                      >
                        {getRowSpeedLabel(job)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {job.etaSec !== null && job.state === 'downloading' ? formatEta(job.etaSec) : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-2">
                      <StateBadge state={job.state} />
                    </td>
                    <td className="py-2.5 pl-2 pr-4">{renderActions(job)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex-1 overflow-auto p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 content-start">
          {filtered.map((job) => (
            <div
              key={job.id}
              onClick={() => setSelectedJobId(job.id)}
              onDoubleClick={() => void window.novafetch.popup.openJobProgress(job.id)}
              className={`p-3.5 rounded-lg border transition-colors cursor-pointer bg-white dark:bg-slate-900 ${
                selectedJobId === job.id
                  ? 'border-blue-500 ring-1 ring-blue-500/30'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {job.thumbnail ? (
                    <img
                      src={job.thumbnail}
                      alt=""
                      className="w-9 h-6 rounded object-cover shrink-0 bg-slate-200 dark:bg-slate-800"
                    />
                  ) : (
                    <CategoryIcon category={job.category} />
                  )}
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100 truncate" title={job.filename}>
                      {job.filename}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {job.site} · {job.engine}
                    </div>
                  </div>
                </div>
                <StateBadge state={job.state} />
              </div>

              {job.errorMessage && (job.state === 'failed' || job.state === 'unsupported') && (
                <div className="mt-2 text-[11px] text-red-600 dark:text-red-400 truncate" title={job.errorMessage}>
                  {job.errorMessage}
                </div>
              )}

              <div className="relative mt-3 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                {isRowIndeterminate(job) ? (
                  <div
                    key="card-indeterminate"
                    className="nf-indeterminate-bar h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-400 to-blue-600"
                  />
                ) : (
                  <div
                    key="card-determinate"
                    className={`h-full rounded-full transition-[width] duration-150 ${
                      job.state === 'completed'
                        ? 'bg-emerald-500'
                        : job.state === 'failed' || job.state === 'unsupported'
                          ? 'bg-red-500'
                          : 'bg-blue-600'
                    }`}
                    style={{ width: `${job.state === 'completed' ? 100 : Math.min(100, Math.max(0, job.progress))}%` }}
                  />
                )}
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                <span>
                  {formatBytes(job.downloadedBytes)} / {formatBytes(job.totalBytes)} ({job.progress.toFixed(1)}%)
                </span>
                <span className={job.speedBps > 0 ? 'font-semibold text-blue-600 dark:text-blue-400' : ''}>
                  {getRowSpeedLabel(job)}
                  {job.etaSec !== null && job.state === 'downloading' ? ` · ${formatEta(job.etaSec)}` : ''}
                </span>
              </div>

              <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                {renderActions(job)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
