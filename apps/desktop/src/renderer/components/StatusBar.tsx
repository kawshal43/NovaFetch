import React from 'react';
import { ArrowDownToLine, Cpu, Globe, HardDrive, Layers, Loader2 } from 'lucide-react';
import { formatBytes, formatSpeed } from '@novafetch/shared';
import { useAppStore } from '../store/useAppStore';

export const StatusBar: React.FC = () => {
  const { statsTick, engines, setSection, nativeHostStatus } = useAppStore();

  const healthyCount = engines.filter((e) => e.healthy).length;
  const totalCount = engines.length;
  const allHealthy = totalCount > 0 && healthyCount === totalCount;

  const browserLabel = statsTick.browserConnected
    ? 'Browser: Connected'
    : nativeHostStatus?.registered
      ? 'Browser: Ready'
      : 'Browser: Not Registered';

  return (
    <footer
      data-testid="status-bar"
      className="h-7 px-3 flex items-center justify-between gap-4 text-[11px] bg-slate-100 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 shrink-0 tabular-nums"
    >
      <div className="flex items-center gap-4 min-w-0">
        <span
          className={`inline-flex items-center gap-1.5 font-medium ${
            statsTick.globalSpeedBps > 0
              ? 'text-blue-600 dark:text-blue-400 font-semibold'
              : 'text-slate-800 dark:text-slate-200'
          }`}
        >
          <ArrowDownToLine className="w-3 h-3 text-blue-600 dark:text-blue-400" />
          <span>{formatSpeed(statsTick.globalSpeedBps)}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          {statsTick.activeCount > 0 ? (
            <Loader2 className="w-3 h-3 text-blue-500 animate-spin" />
          ) : (
            <Layers className="w-3 h-3" />
          )}
          <span>Active: {statsTick.activeCount}</span>
          <span className="mx-1 text-slate-400">·</span>
          <span>Queue: {statsTick.queuedCount}</span>
        </span>
        {statsTick.activeConversions > 0 && (
          <span className="text-blue-600 dark:text-blue-400 font-medium">
            Converting: {statsTick.activeConversions}
          </span>
        )}
      </div>

      <div className="flex items-center gap-4 min-w-0">
        <button
          type="button"
          onClick={() => setSection('chrome')}
          className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              statsTick.browserConnected
                ? 'bg-emerald-500'
                : nativeHostStatus?.registered
                  ? 'bg-blue-500'
                  : 'bg-amber-500'
            }`}
          />
          <Globe className="w-3 h-3" />
          <span>{browserLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => setSection('diagnostics')}
          className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${allHealthy ? 'bg-emerald-500' : totalCount === 0 ? 'bg-slate-400' : 'bg-amber-500'}`} />
          <Cpu className="w-3 h-3" />
          <span>
            {totalCount === 0 ? 'Checking engines...' : `Engines: ${healthyCount}/${totalCount}`}
          </span>
        </button>

        <span className="inline-flex items-center gap-1">
          <HardDrive className="w-3 h-3" />
          <span>Free: {formatBytes(statsTick.freeDiskBytes)}</span>
        </span>
      </div>
    </footer>
  );
};
