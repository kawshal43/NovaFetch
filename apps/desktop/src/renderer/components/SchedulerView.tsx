import React, { useState } from 'react';
import { CalendarClock, Plus, Trash2 } from 'lucide-react';
import { type ScheduledJob, validateDownloadUrl } from '@novafetch/shared';
import { useAppStore } from '../store/useAppStore';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const SchedulerView: React.FC = () => {
  const { schedules, refreshSchedules, pushToast } = useAppStore();
  const [name, setName] = useState('Nightly Download Queue');
  const [action, setAction] = useState<ScheduledJob['action']>('start_queue');
  const [time, setTime] = useState('01:00');
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [targetUrl, setTargetUrl] = useState('');

  const toggleDay = (d: number) => {
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      pushToast('warning', 'Enter a schedule name');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(time)) {
      pushToast('warning', 'Enter a valid 24-hour time (HH:MM)');
      return;
    }
    if (action === 'enqueue_url') {
      const check = validateDownloadUrl(targetUrl);
      if (!check.valid) {
        pushToast('error', 'Invalid schedule URL', check.reason ?? 'Enter a valid HTTP, HTTPS, FTP, or magnet URL.');
        return;
      }
    }
    try {
      await window.novafetch.scheduler.save({
        id: `sched-${Date.now()}`,
        name: name.trim(),
        enabled: true,
        action,
        cronOrTime: time,
        daysOfWeek: days.length > 0 ? days : [0, 1, 2, 3, 4, 5, 6],
        targetUrl: action === 'enqueue_url' ? targetUrl.trim() : undefined,
        lastRunAt: null,
        nextRunAt: null,
      });
      await refreshSchedules();
      if (action === 'enqueue_url') setTargetUrl('');
      pushToast('success', 'Schedule created', `${name.trim()} at ${time}`);
    } catch (err) {
      pushToast('error', 'Could not save schedule', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      <div className="p-4 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2 mb-3">
          <CalendarClock className="w-4 h-4 text-blue-600" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Download Scheduler</h2>
        </div>

        <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-slate-500 mb-1">Schedule Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Action</label>
            <select
              value={action}
              onChange={(e) => setAction(e.target.value as ScheduledJob['action'])}
              className="w-full px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            >
              <option value="start_queue">Start / Resume Queue</option>
              <option value="pause_all">Pause All Downloads</option>
              <option value="enqueue_url">Enqueue Specific URL</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Time (24h)</label>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Schedule</span>
            </button>
          </div>

          {action === 'enqueue_url' && (
            <div className="md:col-span-4">
              <label className="block text-slate-500 mb-1">URL to download at scheduled time</label>
              <input
                type="text"
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://example.com/archive.zip"
                className="w-full px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              />
            </div>
          )}

          <div className="md:col-span-4 flex items-center gap-1.5 flex-wrap">
            <span className="text-slate-500 mr-1">Days:</span>
            {DAY_LABELS.map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                onClick={() => toggleDay(idx)}
                className={`px-2 py-0.5 rounded border text-[11px] font-medium cursor-pointer ${
                  days.includes(idx)
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </form>
      </div>

      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-[13px] font-semibold">
          Active Schedules ({schedules.length})
        </div>
        {schedules.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">No schedules configured yet.</div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {schedules.map((s) => (
              <div key={s.id} className="p-3.5 flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">{s.name}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {s.action.replace('_', ' ')} at {s.cronOrTime} · {s.daysOfWeek.map((d) => DAY_LABELS[d]).join(', ')}
                    {s.lastRunAt ? ` · Last run: ${new Date(s.lastRunAt).toLocaleString()}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={s.enabled}
                      onChange={async (e) => {
                        await window.novafetch.scheduler.save({ ...s, enabled: e.target.checked });
                        await refreshSchedules();
                      }}
                    />
                    <span>Enabled</span>
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      await window.novafetch.scheduler.delete(s.id);
                      await refreshSchedules();
                    }}
                    className="p-1.5 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
