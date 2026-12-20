import { ChildProcess, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

interface TrackedPidEntry {
  pid: number;
  name: string;
  ownerPid: number;
  startedAt: string;
}

/**
 * Tracks all child engine processes owned by this NovaFetch instance and ensures
 * clean termination on exit plus orphan cleanup after unexpected crashes.
 */
export class ProcessTracker {
  private readonly children = new Map<number, { proc: ChildProcess; name: string }>();
  private readonly pidFilePath: string | null;

  constructor(runtimeDir?: string) {
    if (runtimeDir) {
      fs.mkdirSync(runtimeDir, { recursive: true });
      this.pidFilePath = path.join(runtimeDir, 'owned-engines.json');
    } else {
      this.pidFilePath = null;
    }
  }

  public register(proc: ChildProcess, name: string): void {
    const pid = proc.pid;
    if (!pid) return;
    this.children.set(pid, { proc, name });
    this.flushPidFile();
    proc.once('exit', () => {
      this.children.delete(pid);
      this.flushPidFile();
    });
  }

  public killProcessTree(pid: number): void {
    try {
      if (process.platform === 'win32') {
        execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          timeout: 5000,
          windowsHide: true,
        });
      } else {
        process.kill(pid, 'SIGKILL');
      }
    } catch {
      // Already exited
    }
  }

  public terminateAll(): void {
    for (const [pid, { proc }] of this.children.entries()) {
      // On Windows, call killProcessTree FIRST while parent PID is still alive so taskkill /T terminates child ffmpeg/deno too
      if (process.platform === 'win32') {
        this.killProcessTree(pid);
      } else {
        try {
          proc.kill('SIGTERM');
        } catch {}
        this.killProcessTree(pid);
      }
    }
    this.children.clear();
    this.flushPidFile();
  }

  /**
   * Cleans up orphaned NovaFetch-owned engine processes left behind by a previous hard crash.
   * Only kills PIDs whose recorded ownerPid is no longer alive AND whose process image matches an engine name.
   * Preserves entries belonging to other live sibling NovaFetch instances.
   */
  public cleanupStaleOrphans(): number {
    if (!this.pidFilePath || !fs.existsSync(this.pidFilePath)) return 0;
    let killed = 0;
    const retainedOtherInstances: TrackedPidEntry[] = [];
    try {
      const entries = JSON.parse(fs.readFileSync(this.pidFilePath, 'utf8')) as TrackedPidEntry[];
      const allowedNames = new Set([
        'aria2c.exe',
        'yt-dlp.exe',
        'ffmpeg.exe',
        'ffprobe.exe',
        'deno.exe',
        'aria2c',
        'yt-dlp',
        'ffmpeg',
        'ffprobe',
        'deno',
      ]);
      for (const entry of entries) {
        if (entry.ownerPid === process.pid) continue;
        if (this.isPidAlive(entry.ownerPid)) {
          retainedOtherInstances.push(entry); // Another live NovaFetch instance owns it — preserve!
          continue;
        }
        if (!this.isPidAlive(entry.pid)) continue;
        const image = process.platform === 'win32'
          ? this.getWindowsProcessImageName(entry.pid)
          : this.getUnixProcessImageName(entry.pid);
        if (image && allowedNames.has(path.basename(image).toLowerCase())) {
          this.killProcessTree(entry.pid);
          killed++;
        }
      }
    } catch {
      // Ignore corrupt tracking file
    }
    this.flushPidFile(retainedOtherInstances);
    return killed;
  }

  private isPidAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  private getWindowsProcessImageName(pid: number): string | null {
    try {
      const out = execFileSync(
        'tasklist.exe',
        ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
        { encoding: 'utf8', timeout: 4000, windowsHide: true },
      );
      const match = out.match(/^"([^"]+)"/);
      return match?.[1] ?? null;
    } catch {
      return null;
    }
  }

  private getUnixProcessImageName(pid: number): string | null {
    try {
      const out = execFileSync('ps', ['-p', String(pid), '-o', 'comm='], {
        encoding: 'utf8',
        timeout: 4000,
      });
      const trimmed = out.trim();
      return trimmed.length > 0 ? trimmed : null;
    } catch {
      return null;
    }
  }

  private flushPidFile(extraRetained?: TrackedPidEntry[]): void {
    if (!this.pidFilePath) return;
    let siblingEntries: TrackedPidEntry[] = extraRetained ?? [];
    if (!extraRetained && fs.existsSync(this.pidFilePath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(this.pidFilePath, 'utf8')) as TrackedPidEntry[];
        siblingEntries = existing.filter((e) => e.ownerPid !== process.pid && this.isPidAlive(e.ownerPid));
      } catch {
        siblingEntries = [];
      }
    }
    const ownEntries: TrackedPidEntry[] = Array.from(this.children.entries()).map(([pid, info]) => ({
      pid,
      name: info.name,
      ownerPid: process.pid,
      startedAt: new Date().toISOString(),
    }));
    try {
      fs.writeFileSync(this.pidFilePath, JSON.stringify([...siblingEntries, ...ownEntries], null, 2), 'utf8');
    } catch {}
  }
}
