import crypto from 'node:crypto';
import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { ProcessTracker } from './process-tracker.js';

export interface Aria2Status {
  gid: string;
  status: 'active' | 'waiting' | 'paused' | 'error' | 'complete' | 'removed';
  totalLength: number;
  completedLength: number;
  downloadSpeed: number;
  uploadSpeed: number;
  connections: number;
  errorCode?: string;
  errorMessage?: string;
  followedBy?: string[];
  files: Array<{
    path: string;
    length: number;
    completedLength: number;
  }>;
}

export interface Aria2ManagerOptions {
  aria2Path: string;
  sessionFilePath: string;
  rpcPort?: number; // 0 = pick free ephemeral loopback port
  maxConcurrentDownloads?: number;
  globalSpeedLimitBps?: number;
  seedRatioLimit?: number;
  seedTimeMinutes?: number;
  enableDht?: boolean;
  proxyUrl?: string;
  processTracker?: ProcessTracker;
}

async function findFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export class Aria2Manager {
  private proc: ChildProcess | null = null;
  private rpcPort = 0;
  private rpcSecret = '';
  private rpcIdCounter = 1;
  private started = false;
  private stopping = false;
  private startPromise: Promise<void> | null = null;

  constructor(private readonly opts: Aria2ManagerOptions) {}

  public isRunning(): boolean {
    return this.started && this.proc !== null && this.proc.exitCode === null;
  }

  public getRpcEndpoint(): { port: number; running: boolean } {
    return { port: this.rpcPort, running: this.isRunning() };
  }

  public async start(): Promise<void> {
    if (this.isRunning()) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.startInternal().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async startInternal(): Promise<void> {
    if (this.isRunning()) return;
    if (!fs.existsSync(this.opts.aria2Path)) {
      throw new Error(`aria2c binary not found at ${this.opts.aria2Path}`);
    }

    this.stopping = false;
    this.rpcPort = this.opts.rpcPort && this.opts.rpcPort > 0
      ? this.opts.rpcPort
      : await findFreeLoopbackPort();
    // Unpredictable 256-bit cryptographically random RPC secret
    this.rpcSecret = crypto.randomBytes(32).toString('hex');

    fs.mkdirSync(path.dirname(this.opts.sessionFilePath), { recursive: true });
    if (!fs.existsSync(this.opts.sessionFilePath)) {
      fs.writeFileSync(this.opts.sessionFilePath, '', 'utf8');
    }

    const args: string[] = [
      '--enable-rpc=true',
      '--rpc-listen-all=false',
      `--rpc-listen-port=${this.rpcPort}`,
      `--rpc-secret=${this.rpcSecret}`,
      '--rpc-allow-origin-all=false',
      '--continue=true',
      '--allow-overwrite=true',
      '--auto-file-renaming=false',
      '--file-allocation=none',
      '--check-certificate=true',
      '--max-tries=1',
      '--retry-wait=0',
      '--timeout=30',
      '--connect-timeout=20',
      `--max-concurrent-downloads=${this.opts.maxConcurrentDownloads ?? 3}`,
      `--max-overall-download-limit=${this.opts.globalSpeedLimitBps ?? 0}`,
      `--save-session=${this.opts.sessionFilePath}`,
      '--save-session-interval=30',
      // Safe BitTorrent defaults: never silently open UPnP ports or seed unboundedly
      '--bt-enable-lpd=false',
      `--enable-dht=${this.opts.enableDht ? 'true' : 'false'}`,
      '--enable-peer-exchange=false',
      `--seed-ratio=${this.opts.seedRatioLimit ?? 0}`,
      `--seed-time=${this.opts.seedTimeMinutes ?? 0}`,
      '--console-log-level=warn',
      '--summary-interval=0',
    ];

    if (this.opts.proxyUrl) {
      args.push(`--all-proxy=${this.opts.proxyUrl}`);
    }

    const proc = spawn(this.opts.aria2Path, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.proc = proc;
    this.opts.processTracker?.register(proc, 'aria2c.exe');

    let stderrTail = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
    });
    proc.on('exit', () => {
      this.started = false;
      this.proc = null;
    });

    // Wait for loopback RPC readiness
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (!this.proc) {
        throw new Error(`aria2c exited prematurely: ${stderrTail}`);
      }
      try {
        await this.call('aria2.getVersion', []);
        this.started = true;
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 120));
      }
    }
    throw new Error(`Timed out waiting for aria2c RPC on 127.0.0.1:${this.rpcPort}`);
  }

  public async ensureStarted(): Promise<void> {
    if (!this.isRunning() && !this.stopping) {
      await this.start();
    }
  }

  public async stop(): Promise<void> {
    this.stopping = true;
    if (!this.proc) return;
    try {
      await this.call('aria2.saveSession', []);
      await this.call('aria2.shutdown', []);
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
    if (this.proc && this.proc.exitCode === null) {
      if (this.proc.pid && this.opts.processTracker) {
        this.opts.processTracker.killProcessTree(this.proc.pid);
      } else {
        try {
          this.proc.kill('SIGKILL');
        } catch {}
      }
    }
    this.proc = null;
    this.started = false;
  }

  private async call<T>(method: string, params: unknown[]): Promise<T> {
    const id = String(this.rpcIdCounter++);
    const res = await fetch(`http://127.0.0.1:${this.rpcPort}/jsonrpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        params: [`token:${this.rpcSecret}`, ...params],
      }),
    });
    const json = (await res.json()) as { result?: T; error?: { code: number; message: string } };
    if (json.error) {
      throw new Error(`aria2 RPC error (${json.error.code}): ${json.error.message}`);
    }
    return json.result as T;
  }

  public async addUri(params: {
    url: string;
    dir: string;
    outFilename: string;
    connections: number;
    speedLimitBps?: number;
    headers?: { referer?: string; userAgent?: string };
    allowResume: boolean;
  }): Promise<string> {
    await this.ensureStarted();
    const conn = Math.max(1, Math.min(32, params.connections));
    const rpcOpts: Record<string, string | string[]> = {
      dir: params.dir,
      out: params.outFilename,
      split: String(params.allowResume ? conn : 1),
      'max-connection-per-server': String(Math.min(16, params.allowResume ? conn : 1)),
      'min-split-size': '1M',
      continue: params.allowResume ? 'true' : 'false',
      'max-download-limit': String(params.speedLimitBps ?? 0),
    };
    const headerList: string[] = [];
    const safeReferer = params.headers?.referer?.replace(/[\r\n\0]/g, '').trim();
    const safeUa = params.headers?.userAgent?.replace(/[\r\n\0]/g, '').trim();
    if (safeReferer) headerList.push(`Referer: ${safeReferer}`);
    if (safeUa) rpcOpts['user-agent'] = safeUa;
    if (headerList.length > 0) rpcOpts.header = headerList;

    return this.call<string>('aria2.addUri', [[params.url], rpcOpts]);
  }

  public async addTorrentFile(torrentFilePath: string, dir: string, speedLimitBps = 0): Promise<string> {
    await this.ensureStarted();
    const base64 = fs.readFileSync(torrentFilePath).toString('base64');
    return this.call<string>('aria2.addTorrent', [base64, [], { dir, 'max-download-limit': String(speedLimitBps) }]);
  }

  public async addMetalinkFile(metalinkFilePath: string, dir: string, speedLimitBps = 0): Promise<string[]> {
    await this.ensureStarted();
    const base64 = fs.readFileSync(metalinkFilePath).toString('base64');
    return this.call<string[]>('aria2.addMetalink', [base64, { dir, 'max-download-limit': String(speedLimitBps) }]);
  }

  public async tellStatus(gid: string): Promise<Aria2Status> {
    await this.ensureStarted();
    const raw = await this.call<Record<string, unknown>>('aria2.tellStatus', [
      gid,
      ['gid', 'status', 'totalLength', 'completedLength', 'downloadSpeed', 'uploadSpeed', 'connections', 'errorCode', 'errorMessage', 'followedBy', 'files'],
    ]);
    const rawFiles = Array.isArray(raw.files) ? (raw.files as Array<Record<string, unknown>>) : [];
    const followedBy = Array.isArray(raw.followedBy) ? raw.followedBy.map((g) => String(g)) : undefined;
    return {
      gid: String(raw.gid),
      status: String(raw.status) as Aria2Status['status'],
      totalLength: Number(raw.totalLength ?? 0),
      completedLength: Number(raw.completedLength ?? 0),
      downloadSpeed: Number(raw.downloadSpeed ?? 0),
      uploadSpeed: Number(raw.uploadSpeed ?? 0),
      connections: Number(raw.connections ?? 0),
      errorCode: raw.errorCode ? String(raw.errorCode) : undefined,
      errorMessage: raw.errorMessage ? String(raw.errorMessage) : undefined,
      followedBy: followedBy && followedBy.length > 0 ? followedBy : undefined,
      files: rawFiles.map((f) => ({
        path: String(f.path ?? ''),
        length: Number(f.length ?? 0),
        completedLength: Number(f.completedLength ?? 0),
      })),
    };
  }

  public async pause(gid: string): Promise<void> {
    if (!this.isRunning()) return;
    await this.call('aria2.forcePause', [gid]).catch(() => {});
  }

  public async unpause(gid: string): Promise<void> {
    await this.ensureStarted();
    await this.call('aria2.unpause', [gid]);
  }

  public async remove(gid: string): Promise<void> {
    if (!this.isRunning()) return;
    await this.call('aria2.forceRemove', [gid]).catch(() => {});
    await this.call('aria2.removeDownloadResult', [gid]).catch(() => {});
  }

  public async setGlobalOptions(opts: {
    maxConcurrentDownloads?: number;
    globalSpeedLimitBps?: number;
  }): Promise<void> {
    if (!this.isRunning()) return;
    const payload: Record<string, string> = {};
    if (opts.maxConcurrentDownloads !== undefined) {
      payload['max-concurrent-downloads'] = String(opts.maxConcurrentDownloads);
    }
    if (opts.globalSpeedLimitBps !== undefined) {
      payload['max-overall-download-limit'] = String(Math.max(0, opts.globalSpeedLimitBps));
    }
    if (Object.keys(payload).length > 0) {
      await this.call('aria2.changeGlobalOption', [payload]);
    }
  }

  public async setJobSpeedLimit(gid: string, speedLimitBps: number): Promise<void> {
    if (!this.isRunning()) return;
    await this.call('aria2.changeOption', [gid, { 'max-download-limit': String(Math.max(0, speedLimitBps)) }]);
  }
}
