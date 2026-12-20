import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  LayoutGrid,
  List,
  ListPlus,
  Monitor,
  Moon,
  Pause,
  Play,
  Plus,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { SortField } from '../types';

export const TopToolbar: React.FC = () => {
  const {
    searchQuery,
    setSearchQuery,
    sortBy,
    sortDir,
    setSort,
    viewMode,
    setViewMode,
    openNewDownload,
    setBatchModalOpen,
    settings,
    saveSettings,
    pushToast,
  } = useAppStore();

  const handlePasteUrl = async () => {
    const clipUrl = await window.novafetch.app.readClipboardUrl();
    if (clipUrl) {
      openNewDownload(clipUrl);
    } else {
      pushToast('info', 'No supported URL in clipboard', 'Copy an HTTP, HTTPS, FTP, or magnet link first.');
      openNewDownload('');
    }
  };

  const handlePauseAll = async () => {
    await window.novafetch.downloads.pauseAll();
    pushToast('info', 'Paused active downloads');
  };

  const handleResumeAll = async () => {
    await window.novafetch.downloads.resumeAll();
    pushToast('info', 'Resumed queued and paused downloads');
  };

  const cycleTheme = async () => {
    if (!settings) return;
    const order: Array<'system' | 'light' | 'dark'> = ['system', 'light', 'dark'];
    const nextTheme = order[(order.indexOf(settings.general.theme) + 1) % order.length] ?? 'system';
    await saveSettings({
      ...settings,
      general: { ...settings.general, theme: nextTheme },
    });
  };

  const theme = settings?.general.theme ?? 'system';

  return (
    <header className="h-13 px-4 flex items-center justify-between gap-3 bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 shrink-0">
      {/* Primary download actions */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          data-testid="btn-new-download"
          onClick={() => openNewDownload('')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium shadow-xs transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>New Download</span>
        </button>

        <button
          type="button"
          data-testid="btn-batch-download"
          onClick={() => setBatchModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 text-[13px] font-medium transition-colors cursor-pointer"
          title="Add multiple URLs at once (Ctrl+B)"
        >
          <ListPlus className="w-4 h-4" />
          <span className="hidden xl:inline">Batch</span>
        </button>

        <button
          type="button"
          data-testid="btn-paste-url"
          onClick={handlePasteUrl}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 text-[13px] font-medium transition-colors cursor-pointer"
          title="Paste URL from clipboard"
        >
          <ClipboardPaste className="w-4 h-4" />
          <span className="hidden lg:inline">Paste URL</span>
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-slate-800 mx-1" />

        <button
          type="button"
          data-testid="btn-pause-all"
          onClick={handlePauseAll}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-[13px] font-medium transition-colors cursor-pointer"
          title="Pause all active downloads"
        >
          <Pause className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Pause All</span>
        </button>

        <button
          type="button"
          data-testid="btn-resume-all"
          onClick={handleResumeAll}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-[13px] font-medium transition-colors cursor-pointer"
          title="Resume paused downloads"
        >
          <Play className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Resume All</span>
        </button>
      </div>

      {/* Search, Sort, View, Theme */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="relative w-52 lg:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="novafetch-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search downloads... (Ctrl+K)"
            className="w-full pl-8 pr-7 py-1.5 text-[13px] rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-100 dark:bg-slate-900">
          <select
            aria-label="Sort downloads"
            value={sortBy}
            onChange={(e) => {
              const field = e.target.value as SortField;
              setSort(field, field === 'filename' ? 'asc' : 'desc');
            }}
            className="px-2 py-1.5 text-[12px] bg-transparent text-slate-700 dark:text-slate-300 cursor-pointer focus:outline-none"
          >
            <option value="createdAt">Sort: Date</option>
            <option value="filename">Sort: Name</option>
            <option value="totalBytes">Sort: Size</option>
            <option value="progress">Sort: Progress</option>
            <option value="speedBps">Sort: Speed</option>
          </select>
          <button
            type="button"
            aria-label={`Sort direction: ${sortDir === 'asc' ? 'ascending' : 'descending'}`}
            title={sortDir === 'asc' ? 'Ascending (click to reverse)' : 'Descending (click to reverse)'}
            onClick={() => setSort(sortBy, sortDir === 'asc' ? 'desc' : 'asc')}
            className="px-1.5 py-1.5 border-l border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
          >
            {sortDir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-100 dark:bg-slate-900">
          <button
            type="button"
            aria-label="Compact table view"
            onClick={() => setViewMode('table')}
            className={`p-1.5 cursor-pointer ${
              viewMode === 'table'
                ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Card view"
            onClick={() => setViewMode('cards')}
            className={`p-1.5 cursor-pointer ${
              viewMode === 'cards'
                ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          type="button"
          data-testid="btn-theme-toggle"
          onClick={cycleTheme}
          title={`Theme: ${theme} (click to switch)`}
          aria-label={`Current theme ${theme}`}
          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
        >
          {theme === 'dark' ? (
            <Moon className="w-3.5 h-3.5" />
          ) : theme === 'light' ? (
            <Sun className="w-3.5 h-3.5" />
          ) : (
            <Monitor className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
    </header>
  );
};
