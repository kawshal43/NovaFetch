import type { ScheduledJob } from '@novafetch/shared';
import type { NovaFetchRepository } from '@novafetch/database';
import type { DownloadController } from './download-controller.js';

export class DownloadScheduler {
  private timer: NodeJS.Timeout | null = null;
  private readonly executedMinuteKeys = new Set<string>();

  constructor(
    private readonly repo: NovaFetchRepository,
    private readonly controller: DownloadController,
  ) {}

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.evaluate();
    }, 15000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public async evaluate(nowDate = new Date()): Promise<string[]> {
    const jobs = this.repo.listScheduledJobs().filter((j) => j.enabled);
    const triggered: string[] = [];

    const day = nowDate.getDay();
    const hh = String(nowDate.getHours()).padStart(2, '0');
    const mm = String(nowDate.getMinutes()).padStart(2, '0');
    const hhmm = `${hh}:${mm}`;
    const minuteStamp = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}T${hhmm}`;

    for (const job of jobs) {
      const execKey = `${job.id}:${minuteStamp}`;
      if (this.executedMinuteKeys.has(execKey)) continue;

      // Prevent re-firing within the same local minute even across app restarts
      if (job.lastRunAt) {
        const prev = new Date(job.lastRunAt);
        if (
          Number.isFinite(prev.getTime()) &&
          Math.abs(nowDate.getTime() - prev.getTime()) < 65000 &&
          prev.getHours() === nowDate.getHours() &&
          prev.getMinutes() === nowDate.getMinutes()
        ) {
          continue;
        }
      }

      let shouldTrigger = false;
      if (/^\d{2}:\d{2}$/.test(job.cronOrTime)) {
        if (job.cronOrTime === hhmm && job.daysOfWeek.includes(day)) {
          shouldTrigger = true;
        }
      } else {
        const targetTime = Date.parse(job.cronOrTime);
        if (Number.isFinite(targetTime) && targetTime <= nowDate.getTime() && !job.lastRunAt) {
          shouldTrigger = true;
        }
      }

      if (!shouldTrigger) continue;

      this.executedMinuteKeys.add(execKey);
      if (this.executedMinuteKeys.size > 500) this.executedMinuteKeys.clear();

      try {
        await this.runJob(job, nowDate);
        triggered.push(job.id);
      } catch {
        // Isolate failing scheduled jobs so remaining jobs and future ticks continue cleanly
      }
    }

    return triggered;
  }

  private async runJob(job: ScheduledJob, nowDate: Date): Promise<void> {
    // Stamp lastRunAt first so slow or failing enqueue calls don't double-trigger on the next 15s tick
    this.repo.upsertScheduledJob({
      ...job,
      lastRunAt: nowDate.toISOString(),
    });

    if (job.action === 'start_queue') {
      await this.controller.resumeAll();
    } else if (job.action === 'pause_all') {
      await this.controller.pauseAll();
    } else if (job.action === 'enqueue_url' && job.targetUrl?.trim()) {
      await this.controller.enqueueDownload({
        url: job.targetUrl.trim(),
        engine: 'auto',
        priority: 5,
        startImmediately: true,
        origin: 'scheduler',
      });
    }
  }
}
