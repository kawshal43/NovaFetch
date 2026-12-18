import React from 'react';
import {
  Activity,
  AlertCircle,
  AppWindow,
  Archive,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  LayoutDashboard,
  Magnet,
  Music,
  PauseCircle,
  Puzzle,
  Settings,
  Sliders,
  Stethoscope,
} from 'lucide-react';
import { isActiveDownloadState } from '@novafetch/shared';
import { useAppStore } from '../store/useAppStore';
import type { SidebarSection } from '../types';

interface NavItem {
  id: SidebarSection;
  label: string;
  icon: React.FC<{ className?: string }>;
  badge?: number;
  pillText?: string;
  pillTone?: 'success' | 'info';
}

export const Sidebar: React.FC = () => {
  const { activeSection, setSection, downloads, conversions, statsTick, nativeHostStatus } = useAppStore();
  const browserConnected = statsTick.browserConnected || Boolean(nativeHostStatus?.browserIpc.connectedRecently);

  const counts = {
    all: downloads.length,
    active: downloads.filter((d) => isActiveDownloadState(d.state)).length,
    queued: downloads.filter((d) => d.state === 'queued').length,
    paused: downloads.filter((d) => d.state === 'paused' || d.state === 'interrupted').length,
    completed: downloads.filter((d) => d.state === 'completed').length,
    failed: downloads.filter((d) => d.state === 'failed' || d.state === 'unsupported').length,
    activeConv: conversions.filter((c) => c.state === 'converting' || c.state === 'queued' || c.state === 'probing').length,
  };

  const groups: Array<{ title: string; items: NavItem[] }> = [
    {
      title: 'Downloads',
      items: [
        { id: 'overview', label: 'Overview', icon: LayoutDashboard },
        { id: 'all', label: 'All Downloads', icon: Download, badge: counts.all },
        { id: 'active', label: 'Active Downloads', icon: Activity, badge: counts.active },
        { id: 'queued', label: 'Queue', icon: Clock, badge: counts.queued },
        { id: 'paused', label: 'Paused', icon: PauseCircle, badge: counts.paused },
        { id: 'completed', label: 'Completed', icon: CheckCircle2, badge: counts.completed },
        { id: 'failed', label: 'Failed', icon: AlertCircle, badge: counts.failed },
      ],
    },
    {
      title: 'Categories',
      items: [
        { id: 'videos', label: 'Videos', icon: Film },
        { id: 'audio', label: 'Audio', icon: Music },
        { id: 'documents', label: 'Documents', icon: FileText },
        { id: 'images', label: 'Images', icon: ImageIcon },
        { id: 'archives', label: 'Archives', icon: Archive },
        { id: 'applications', label: 'Applications', icon: AppWindow },
        { id: 'torrents', label: 'Torrents', icon: Magnet },
      ],
    },
    {
      title: 'Workspace',
      items: [
        {
          id: 'chrome',
          label: 'Add to Chrome',
          icon: Puzzle,
          pillText: browserConnected ? 'On' : 'Add',
          pillTone: browserConnected ? 'success' : 'info',
        },
        { id: 'converter', label: 'Media Converter', icon: Sliders, badge: counts.activeConv },
        { id: 'scheduler', label: 'Scheduler', icon: CalendarClock },
        { id: 'settings', label: 'Settings', icon: Settings },
        { id: 'diagnostics', label: 'Help & Diagnostics', icon: Stethoscope },
      ],
    },
  ];

  return (
    <aside
      aria-label="Primary navigation"
      className="w-56 shrink-0 h-full flex flex-col bg-slate-100/90 dark:bg-slate-900/95 border-r border-slate-200 dark:border-slate-800"
    >
      {/* Brand header */}
      <div className="h-13 px-4 flex items-center gap-2.5 border-b border-slate-200/80 dark:border-slate-800/80 shrink-0">
        <div className="w-7 h-7 rounded-lg bg-blue-600 flex items-center justify-center shadow-xs shrink-0">
          <Download className="w-4 h-4 text-white stroke-[2.5]" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white leading-tight truncate">
            NovaFetch
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight truncate">
            Download &amp; Media Studio
          </div>
        </div>
      </div>

      {/* Scrollable navigation list */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-2 space-y-4">
        {groups.map((group) => (
          <div key={group.title}>
            <div className="px-2.5 mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              {group.title}
            </div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      data-testid={`nav-${item.id}`}
                      onClick={() => setSection(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-[13px] font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-600/10 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'}`} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.pillText && (
                        <span
                          className={`text-[10px] px-1.5 py-0.25 rounded-full font-semibold ${
                            item.pillTone === 'success'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-blue-600 text-white'
                          }`}
                        >
                          {item.pillText}
                        </span>
                      )}
                      {item.badge !== undefined && item.badge > 0 && (
                        <span
                          className={`text-[11px] px-1.5 py-0.25 rounded-full tabular-nums font-semibold ${
                            active
                              ? 'bg-blue-600 text-white dark:bg-blue-500'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
};
