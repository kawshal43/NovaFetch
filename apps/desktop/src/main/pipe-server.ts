import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  APP_BRANDING,
  EnqueueBatchRequestSchema,
  EnqueueDownloadRequestSchema,
  NativeMessageRequestSchema,
  type NativeMessageResponse,
} from '@novafetch/shared';
import type { NovaFetchRepository } from '@novafetch/database';
import type { DownloadController } from '@novafetch/download-core';
import type { RotatingLogger } from './logger.js';

export interface PipeServerOptions {
  descriptorPath: string;
  desktopExePath: string;
  desktopArgs?: string[];
  repo: NovaFetchRepository;
  controller: DownloadController;
  logger: RotatingLogger;
  onOpenApp: () => void;
  onBrowserPing?: (extensionId: string) => void;
}

interface IncomingEnvelope {
  authToken?: string;
  originExtensionId?: string;
  request?: unknown;
}

const MAX_LINE_BYTES = 1024 * 1024;

export class SecureNamedPipeServer {
  private server: net.Server | null = null;
  private readonly pipeName: string;
  private readonly sessionToken: string;
  private lastBrowserContactAt: number | null = null;
  private lastExtensionId: string | null = null;

  constructor(private readonly opts: PipeServerOptions) {
    const userHash = crypto
      .createHash('sha256')
      .update(`${os.userInfo().username}:${process.pid}:${Date.now()}`)
      .digest('hex')
      .slice(0, 12);
    this.pipeName = `\\\\.\\pipe\\${APP_BRANDING.pipePrefix}-${userHash}`;
    this.sessionToken = crypto.randomBytes(32).toString('hex');
  }

  public getConnectionInfo(): {
    pipeName: string;
    listening: boolean;
    lastBrowserContactAt: string | null;
    connectedRecently: boolean;
    extensionId: string | null;
  } {
    const recent = this.lastBrowserContactAt !== null && Date.now() - this.lastBrowserContactAt < 65000;
    return {
      pipeName: this.pipeName,
      listening: Boolean(this.server?.listening),
      lastBrowserContactAt: this.lastBrowserContactAt ? new Date(this.lastBrowserContactAt).toISOString() : null,
      connectedRecently: recent,
      extensionId: this.lastExtensionId,
    };
  }

  public getPipeName(): string {
    return this.pipeName;
  }

  public getSessionToken(): string {
    return this.sessionToken;
  }

  public async start(): Promise<void> {
    if (this.server) return;

    fs.mkdirSync(path.dirname(this.opts.descriptorPath), { recursive: true });

    this.server = net.createServer((socket) => {
      this.handleConnection(socket);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.pipeName, () => {
        this.server!.off('error', reject);
        resolve();
      });
    });

    const descriptor = {
      pipeName: this.pipeName,
      token: this.sessionToken,
      desktopExePath: this.opts.desktopExePath,
      desktopArgs: this.opts.desktopArgs ?? [],
      pid: process.pid,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(this.opts.descriptorPath, JSON.stringify(descriptor, null, 2), { mode: 0o600 });
    this.opts.logger.info('pipe-server', `Listening on ${this.pipeName}`);
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  private verifyToken(candidate: string | undefined): boolean {
    if (!candidate || candidate.length !== this.sessionToken.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(candidate, 'utf8'), Buffer.from(this.sessionToken, 'utf8'));
    } catch {
      return false;
    }
  }

  private handleConnection(socket: net.Socket): void {
    let buffer = '';
    socket.setTimeout(30000);
    socket.on('timeout', () => socket.destroy());
    socket.on('error', () => {});

    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      if (Buffer.byteLength(buffer, 'utf8') > MAX_LINE_BYTES) {
        this.writeResponse(socket, {
          protocolVersion: 1,
          requestId: 'unknown',
          ok: false,
          error: { code: 'PAYLOAD_TOO_LARGE', message: 'IPC message exceeds 1 MiB limit' },
        });
        socket.end();
        return;
      }

      const newlineIdx = buffer.indexOf('\n');
      if (newlineIdx >= 0) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        void this.processEnvelope(socket, line);
      }
    });
  }

  private writeResponse(socket: net.Socket, resp: NativeMessageResponse): void {
    if (socket.destroyed) return;
    socket.write(`${JSON.stringify(resp)}\n`);
  }

  private async processEnvelope(socket: net.Socket, rawLine: string): Promise<void> {
    let envelope: IncomingEnvelope;
    try {
      envelope = JSON.parse(rawLine) as IncomingEnvelope;
    } catch {
      this.writeResponse(socket, {
        protocolVersion: 1,
        requestId: 'unknown',
        ok: false,
        error: { code: 'INVALID_JSON', message: 'Malformed IPC envelope' },
      });
      socket.end();
      return;
    }

    if (!this.verifyToken(envelope.authToken)) {
      this.opts.logger.warn('pipe-server', 'Rejected unauthorized named-pipe connection (invalid session token)');
      this.writeResponse(socket, {
        protocolVersion: 1,
        requestId: 'unknown',
        ok: false,
        error: { code: 'UNAUTHORIZED', message: 'Invalid IPC authentication token' },
      });
      socket.end();
      return;
    }

    const parsed = NativeMessageRequestSchema.safeParse(envelope.request);
    if (!parsed.success) {
      this.writeResponse(socket, {
        protocolVersion: 1,
        requestId: 'unknown',
        ok: false,
        error: { code: 'INVALID_REQUEST', message: parsed.error.issues.map((i) => i.message).join('; ') },
      });
      socket.end();
      return;
    }

    const req = parsed.data;
    const extId = envelope.originExtensionId ?? req.originExtensionId ?? 'unknown';
    this.lastBrowserContactAt = Date.now();
    this.lastExtensionId = extId;
    this.opts.onBrowserPing?.(extId);

    try {
      const data = await this.dispatchCommand(req.command, req.payload, req.idempotencyKey);
      this.writeResponse(socket, {
        protocolVersion: 1,
        requestId: req.requestId,
        ok: true,
        data,
      });
    } catch (err) {
      this.writeResponse(socket, {
        protocolVersion: 1,
        requestId: req.requestId,
        ok: false,
        error: {
          code: 'COMMAND_FAILED',
          message: err instanceof Error ? err.message : String(err),
        },
      });
    } finally {
      socket.end();
    }
  }

  private async dispatchCommand(
    command: string,
    payload: Record<string, unknown> | undefined,
    idempotencyKey?: string,
  ): Promise<unknown> {
    switch (command) {
      case 'ping':
        return {
          pong: true,
          app: APP_BRANDING.name,
          version: APP_BRANDING.version,
          timestamp: new Date().toISOString(),
        };

      case 'get_status': {
        const stats = this.opts.repo.getStatistics();
        const settings = this.opts.controller.getSettings();
        return {
          running: true,
          version: APP_BRANDING.version,
          activeDownloads: stats.activeDownloads,
          queuedDownloads: stats.queuedDownloads,
          completedDownloads: stats.completedDownloads,
          browserSettings: settings.browser,
          excludedSites: this.opts.repo.listSiteExclusions().map((s) => s.pattern),
        };
      }

      case 'get_capabilities': {
        const hw = await this.opts.controller.getHardwareProbe();
        return {
          protocolVersion: APP_BRANDING.protocolVersion,
          engines: ['aria2', 'yt-dlp', 'ffmpeg', 'ffprobe'],
          hardwareVendor: hw.recommendedVendor,
          hardwareCodecs: hw.availableHardwareCodecs,
          supportsBatch: true,
          supportsMediaAnalysis: true,
          supportsHandover: true,
        };
      }

      case 'open_app':
        this.opts.onOpenApp();
        return { opened: true };

      case 'analyze_url': {
        const url = typeof payload?.url === 'string' ? payload.url : '';
        if (!url) throw new Error('Missing url in analyze_url payload');
        const headers = payload?.headers as { referer?: string; userAgent?: string } | undefined;
        return this.opts.controller.analyzeUrl(url, headers);
      }

      case 'enqueue_download': {
        const parsedReq = EnqueueDownloadRequestSchema.parse({
          ...(payload ?? {}),
          idempotencyKey: idempotencyKey ?? (typeof payload?.idempotencyKey === 'string' ? payload.idempotencyKey : undefined),
          origin: 'browser-extension',
        });
        const job = await this.opts.controller.enqueueDownload(parsedReq);
        if (job.state === 'unsupported') {
          throw new Error(job.errorMessage || 'Source cannot be handled by NovaFetch');
        }
        return { accepted: true, jobId: job.id, state: job.state, filename: job.filename };
      }

      case 'enqueue_batch': {
        const batch = EnqueueBatchRequestSchema.parse(payload ?? {});
        const results = [];
        for (const item of batch.items) {
          const job = await this.opts.controller.enqueueDownload({ ...item, origin: 'browser-extension' });
          results.push({ jobId: job.id, state: job.state, filename: job.filename, url: job.url });
        }
        return { accepted: true, count: results.length, jobs: results };
      }

      case 'get_job_status': {
        const jobId = typeof payload?.jobId === 'string' ? payload.jobId : '';
        if (!jobId) throw new Error('Missing jobId');
        const job = this.opts.repo.getDownload(jobId);
        if (!job) throw new Error(`Job not found: ${jobId}`);
        return {
          jobId: job.id,
          state: job.state,
          progress: job.progress,
          downloadedBytes: job.downloadedBytes,
          totalBytes: job.totalBytes,
          speedBps: job.speedBps,
          filename: job.filename,
          finalPath: job.finalPath,
          errorMessage: job.errorMessage,
        };
      }

      default:
        throw new Error(`Unsupported command: ${command}`);
    }
  }
}
