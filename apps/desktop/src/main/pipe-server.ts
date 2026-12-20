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
  validateDownloadUrl,
  type NativeMessageResponse,
} from '@novafetch/shared';
import type { DownloadJobRecord } from '@novafetch/shared';
import type { NovaFetchRepository } from '@novafetch/database';
import type { DownloadController } from '@novafetch/download-core';
import type { DownloadPopupItem } from './download-popup-manager.js';
import type { RotatingLogger } from './logger.js';

export interface PipeServerOptions {
  descriptorPath: string;
  desktopExePath: string;
  desktopArgs?: string[];
  repo: NovaFetchRepository;
  controller: DownloadController;
  logger: RotatingLogger;
  onOpenApp: () => void;
  onOpenDownloadDialog?: (item: DownloadPopupItem) => { popupId: string };
  onOpenBatchDialog?: (items: DownloadPopupItem[]) => { popupId: string };
  onShowJobPopup?: (job: DownloadJobRecord) => void;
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
  private readonly activeSockets = new Set<net.Socket>();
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
    // On Unix/macOS, place the domain socket in os.tmpdir() so sun_path stays well under the 104-byte macOS limit
    this.pipeName =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\${APP_BRANDING.pipePrefix}-${userHash}`
        : path.join(os.tmpdir(), `${APP_BRANDING.pipePrefix}-${userHash}.sock`);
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
    if (process.platform !== 'win32' && fs.existsSync(this.pipeName)) {
      try {
        fs.unlinkSync(this.pipeName);
      } catch {}
    }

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

    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(this.pipeName, 0o600);
      } catch {}
    }

    const descriptor = {
      pipeName: this.pipeName,
      token: this.sessionToken,
      desktopExePath: this.opts.desktopExePath,
      desktopArgs: this.opts.desktopArgs ?? [],
      pid: process.pid,
      updatedAt: new Date().toISOString(),
    };
    // Write ipc.json atomically via tmp+rename so the Rust native host never reads a partial file
    const tmpDescPath = `${this.opts.descriptorPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpDescPath, JSON.stringify(descriptor, null, 2), { mode: 0o600 });
    fs.renameSync(tmpDescPath, this.opts.descriptorPath);
    this.opts.logger.info('pipe-server', `Listening on ${this.pipeName}`);
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    for (const sock of this.activeSockets) {
      try {
        sock.destroy();
      } catch {}
    }
    this.activeSockets.clear();
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    if (process.platform !== 'win32' && fs.existsSync(this.pipeName)) {
      try {
        fs.unlinkSync(this.pipeName);
      } catch {}
    }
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
    this.activeSockets.add(socket);
    socket.once('close', () => {
      this.activeSockets.delete(socket);
    });
    // Buffer raw bytes rather than per-chunk UTF-8 strings so multi-byte Sinhala/Unicode sequences never split mid-codepoint
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let handled = false;
    socket.setTimeout(45000);
    socket.on('timeout', () => socket.destroy());
    socket.on('error', () => {});

    socket.on('data', (chunk: Buffer) => {
      if (handled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_LINE_BYTES) {
        handled = true;
        this.writeResponse(socket, {
          protocolVersion: 1,
          requestId: 'unknown',
          ok: false,
          error: { code: 'PAYLOAD_TOO_LARGE', message: 'IPC message exceeds 1 MiB limit' },
        });
        socket.end();
        return;
      }

      chunks.push(chunk);
      const newlineIdx = chunk.indexOf(0x0a); // '\n'
      if (newlineIdx >= 0) {
        handled = true;
        const fullBuf = Buffer.concat(chunks, totalBytes);
        const fullNewline = fullBuf.indexOf(0x0a);
        const line = fullBuf.subarray(0, fullNewline >= 0 ? fullNewline : fullBuf.length).toString('utf8').trim();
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
        const isPrefetch = payload?.prefetch === true;
        try {
          // Analyze single video/file quickly (never scrape infinite YouTube Mix playlists from the floating button)
          return await this.opts.controller.analyzeUrl(url, headers, 'auto', false, { isPrefetch });
        } catch (err) {
          if (isPrefetch && err instanceof Error && err.message === 'PREFETCH_SKIPPED') {
            return { skipped: true };
          }
          throw err;
        }
      }

      case 'open_download_dialog': {
        const rawUrl = typeof payload?.url === 'string' ? payload.url : '';
        const check = validateDownloadUrl(rawUrl);
        if (!check.valid || !check.normalized) {
          throw new Error(check.reason ?? 'Invalid download URL');
        }
        const item: DownloadPopupItem = {
          url: check.normalized,
          title: typeof payload?.title === 'string' ? payload.title : undefined,
          filename: typeof payload?.filename === 'string' ? payload.filename : undefined,
          qualityLabel: typeof payload?.qualityLabel === 'string' ? payload.qualityLabel : undefined,
          formatId: typeof payload?.formatId === 'string' ? payload.formatId : undefined,
          audioFormatId: typeof payload?.audioFormatId === 'string' ? payload.audioFormatId : undefined,
          audioOnly: typeof payload?.audioOnly === 'boolean' ? payload.audioOnly : undefined,
          fileSizeBytes: typeof payload?.fileSizeBytes === 'number' && Number.isFinite(payload.fileSizeBytes) ? payload.fileSizeBytes : undefined,
          thumbnail: typeof payload?.thumbnail === 'string' ? payload.thumbnail : undefined,
          headers: payload?.headers as { referer?: string; userAgent?: string } | undefined,
          idempotencyKey: idempotencyKey ?? (typeof payload?.idempotencyKey === 'string' ? payload.idempotencyKey : undefined),
          origin: 'browser-extension',
        };
        if (this.opts.onOpenDownloadDialog) {
          const { popupId } = this.opts.onOpenDownloadDialog(item);
          return { accepted: true, popupId };
        }
        // Headless fallback (e.g. integration test without popup manager)
        const job = await this.opts.controller.enqueueDownload({
          url: item.url,
          title: item.title,
          filename: item.filename,
          formatId: item.formatId,
          audioFormatId: item.audioFormatId,
          audioOnly: item.audioOnly,
          headers: item.headers,
          idempotencyKey: item.idempotencyKey,
          engine: 'auto',
          priority: 5,
          startImmediately: true,
          deferAnalysis: true,
          origin: 'browser-extension',
        });
        return { accepted: true, jobId: job.id };
      }

      case 'open_batch_dialog': {
        const rawItems = Array.isArray(payload?.items) ? (payload.items as Array<Record<string, unknown>>) : [];
        const validItems: DownloadPopupItem[] = [];
        for (const raw of rawItems.slice(0, 200)) {
          const rawUrl = typeof raw.url === 'string' ? raw.url : '';
          const check = validateDownloadUrl(rawUrl);
          if (!check.valid || !check.normalized) continue;
          validItems.push({
            url: check.normalized,
            title: typeof raw.title === 'string' ? raw.title : undefined,
            filename: typeof raw.filename === 'string' ? raw.filename : undefined,
            qualityLabel: typeof raw.qualityLabel === 'string' ? raw.qualityLabel : undefined,
            fileSizeBytes: typeof raw.fileSizeBytes === 'number' && Number.isFinite(raw.fileSizeBytes) ? raw.fileSizeBytes : undefined,
            headers: raw.headers as { referer?: string; userAgent?: string } | undefined,
            origin: 'browser-extension',
          });
        }
        if (validItems.length === 0) {
          throw new Error('No valid download URLs in batch request');
        }
        if (this.opts.onOpenBatchDialog) {
          const { popupId } = this.opts.onOpenBatchDialog(validItems);
          return { accepted: true, popupId, count: validItems.length };
        }
        return { accepted: true, count: validItems.length };
      }

      case 'enqueue_download': {
        // Security: never allow external browser messages to dictate arbitrary host filesystem saveDir
        const safePayload = { ...(payload ?? {}) };
        delete safePayload.saveDir;
        const parsedReq = EnqueueDownloadRequestSchema.parse({
          ...safePayload,
          idempotencyKey: idempotencyKey ?? (typeof payload?.idempotencyKey === 'string' ? payload.idempotencyKey : undefined),
          origin: 'browser-extension',
        });
        const job = await this.opts.controller.enqueueDownload(parsedReq);
        if (job.state === 'unsupported') {
          throw new Error(job.errorMessage || 'Source cannot be handled by NovaFetch');
        }
        if (parsedReq.showPopup) {
          this.opts.onShowJobPopup?.(job);
        }
        return { accepted: true, jobId: job.id, state: job.state, filename: job.filename };
      }

      case 'enqueue_batch': {
        const rawItems = Array.isArray(payload?.items) ? (payload.items as Array<Record<string, unknown>>) : [];
        const sanitizedItems = rawItems.map((it) => {
          const copy = { ...it };
          delete copy.saveDir;
          return copy;
        });
        const batch = EnqueueBatchRequestSchema.parse({ items: sanitizedItems });
        const results = [];
        for (const item of batch.items) {
          const job = await this.opts.controller.enqueueDownload({
            ...item,
            deferAnalysis: item.deferAnalysis ?? true,
            origin: 'browser-extension',
          });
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
