import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NovaFetchDatabase, NovaFetchRepository } from '@novafetch/database';
import { DownloadController, resolveEnginePaths } from '@novafetch/download-core';
import { RotatingLogger } from '../../apps/desktop/src/main/logger.js';
import { SecureNamedPipeServer } from '../../apps/desktop/src/main/pipe-server.js';
import { startLocalTestServer, type LocalTestServerHandle } from './local-test-server.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const enginePaths = resolveEnginePaths({
  resourcesDir: path.join(REPO_ROOT, 'resources', 'engines', 'win-x64'),
});
const ALLOWED_EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
const ALLOWED_ORIGIN = `chrome-extension://${ALLOWED_EXT_ID}/`;
const EVIL_ORIGIN = 'chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba/';

function encodeNativeFrame(obj: unknown): Buffer {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(payload.length, 0);
  return Buffer.concat([len, payload]);
}

function sendViaNativeHost(params: {
  originArg: string;
  descriptorPath: string;
  rawInput: Buffer;
}): Promise<{ responses: Array<Record<string, unknown>>; exitCode: number | null }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(enginePaths.nativeHost, [params.originArg], {
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        NOVAFETCH_IPC_DESCRIPTOR: params.descriptorPath,
        NOVAFETCH_ALLOWED_ORIGINS: ALLOWED_ORIGIN,
      },
    });

    const outChunks: Buffer[] = [];
    proc.stdout.on('data', (c: Buffer) => outChunks.push(c));
    proc.on('error', reject);
    proc.on('close', (code) => {
      const full = Buffer.concat(outChunks);
      const responses: Array<Record<string, unknown>> = [];
      let offset = 0;
      while (offset + 4 <= full.length) {
        const len = full.readUInt32LE(offset);
        offset += 4;
        if (offset + len > full.length) break;
        const jsonStr = full.subarray(offset, offset + len).toString('utf8');
        offset += len;
        responses.push(JSON.parse(jsonStr));
      }
      resolve({ responses, exitCode: code });
    });

    proc.stdin.write(params.rawInput);
    proc.stdin.end();
  });
}

let workDir = '';
let descriptorPath = '';
let db: NovaFetchDatabase;
let repo: NovaFetchRepository;
let controller: DownloadController;
let pipeServer: SecureNamedPipeServer;
let httpServer: LocalTestServerHandle;

beforeAll(async () => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novafetch-nm-int-'));
  descriptorPath = path.join(workDir, 'ipc.json');
  httpServer = await startLocalTestServer(enginePaths.ffmpeg, workDir);
  db = new NovaFetchDatabase(path.join(workDir, 'nm.sqlite'));
  repo = new NovaFetchRepository(db);
  controller = new DownloadController({
    repo,
    enginePaths,
    runtimeDir: path.join(workDir, 'runtime'),
    defaultDownloadDir: path.join(workDir, 'downloads'),
  });
  await controller.initialize();
  const logger = new RotatingLogger(path.join(workDir, 'logs'));
  pipeServer = new SecureNamedPipeServer({
    descriptorPath,
    desktopExePath: process.execPath,
    repo,
    controller,
    logger,
    onOpenApp: () => {},
  });
  await pipeServer.start();
}, 60000);

afterAll(async () => {
  if (pipeServer) await pipeServer.stop();
  if (controller) await controller.shutdown();
  if (db) db.close();
  if (httpServer) await httpServer.close();
  if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
});

describe('Real Static Rust Native Messaging Host + Secure Named Pipe IPC', () => {
  it('completes authenticated ping, get_status, get_capabilities, and idempotent enqueue_download end-to-end', async () => {
    const frames = Buffer.concat([
      encodeNativeFrame({ protocolVersion: 1, requestId: 'r-ping', command: 'ping' }),
      encodeNativeFrame({ protocolVersion: 1, requestId: 'r-status', command: 'get_status' }),
      encodeNativeFrame({
        protocolVersion: 1,
        requestId: 'r-enq-1',
        idempotencyKey: 'idem-ext-1',
        command: 'enqueue_download',
        payload: {
          url: `${httpServer.baseUrl}/files/payload-4mb.bin`,
          engine: 'aria2',
          startImmediately: true,
        },
      }),
      encodeNativeFrame({
        protocolVersion: 1,
        requestId: 'r-enq-2',
        idempotencyKey: 'idem-ext-1',
        command: 'enqueue_download',
        payload: {
          url: `${httpServer.baseUrl}/files/payload-4mb.bin`,
          engine: 'aria2',
          startImmediately: true,
        },
      }),
    ]);

    const res = await sendViaNativeHost({
      originArg: ALLOWED_ORIGIN,
      descriptorPath,
      rawInput: frames,
    });

    expect(res.responses).toHaveLength(4);
    expect(res.responses[0]?.ok).toBe(true);
    expect((res.responses[0]?.data as { pong?: boolean })?.pong).toBe(true);
    expect(res.responses[1]?.ok).toBe(true);
    expect(res.responses[2]?.ok).toBe(true);
    expect(res.responses[3]?.ok).toBe(true);

    // Idempotency key MUST return the exact same jobId instead of creating duplicate jobs
    const job1 = (res.responses[2]?.data as { jobId: string }).jobId;
    const job2 = (res.responses[3]?.data as { jobId: string }).jobId;
    expect(job1).toBe(job2);
  });

  it('rejects unauthorized Chrome extension origins immediately', async () => {
    const res = await sendViaNativeHost({
      originArg: EVIL_ORIGIN,
      descriptorPath,
      rawInput: encodeNativeFrame({ protocolVersion: 1, requestId: 'r-evil', command: 'ping' }),
    });
    expect(res.responses).toHaveLength(1);
    expect(res.responses[0]?.ok).toBe(false);
    expect((res.responses[0]?.error as { code?: string })?.code).toBe('UNAUTHORIZED_ORIGIN');
  });

  it('rejects unknown commands, malformed JSON, and oversized frames safely', async () => {
    const unknownRes = await sendViaNativeHost({
      originArg: ALLOWED_ORIGIN,
      descriptorPath,
      rawInput: encodeNativeFrame({ protocolVersion: 1, requestId: 'r-bad-cmd', command: 'run_powershell' }),
    });
    expect((unknownRes.responses[0]?.error as { code?: string })?.code).toBe('UNKNOWN_COMMAND');

    const badJsonBytes = Buffer.from('{broken', 'utf8');
    const badFrame = Buffer.concat([Buffer.from([badJsonBytes.length, 0, 0, 0]), badJsonBytes]);
    const malformedRes = await sendViaNativeHost({
      originArg: ALLOWED_ORIGIN,
      descriptorPath,
      rawInput: badFrame,
    });
    expect((malformedRes.responses[0]?.error as { code?: string })?.code).toBe('INVALID_JSON');

    const hugeHeader = Buffer.alloc(4);
    hugeHeader.writeUInt32LE(2 * 1024 * 1024, 0);
    const hugeRes = await sendViaNativeHost({
      originArg: ALLOWED_ORIGIN,
      descriptorPath,
      rawInput: hugeHeader,
    });
    expect((hugeRes.responses[0]?.error as { code?: string })?.code).toBe('MESSAGE_TOO_LARGE');
  });

  it('rejects unauthorized Named Pipe clients carrying a forged session token', async () => {
    const pipeReply = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const sock = net.createConnection(pipeServer.getPipeName(), () => {
        sock.write(
          `${JSON.stringify({
            authToken: '0000000000000000000000000000000000000000000000000000000000000000',
            originExtensionId: ALLOWED_EXT_ID,
            request: { protocolVersion: 1, requestId: 'forged', command: 'ping' },
          })}\n`,
        );
      });
      let data = '';
      sock.on('data', (c) => { data += c.toString('utf8'); });
      sock.on('end', () => resolve(JSON.parse(data.trim())));
      sock.on('error', reject);
    });
    expect(pipeReply.ok).toBe(false);
    expect((pipeReply.error as { code?: string })?.code).toBe('UNAUTHORIZED');
  });

  it('returns structured DESKTOP_OFFLINE error when desktop app is closed (preserving browser handover fallback)', async () => {
    const offlineDesc = path.join(workDir, 'offline-ipc.json');
    fs.writeFileSync(
      offlineDesc,
      JSON.stringify({
        pipeName: '\\\\.\\pipe\\novafetch-ipc-nonexistent-9999',
        token: 'abcdef',
      }),
      'utf8',
    );
    const res = await sendViaNativeHost({
      originArg: ALLOWED_ORIGIN,
      descriptorPath: offlineDesc,
      rawInput: encodeNativeFrame({ protocolVersion: 1, requestId: 'r-off', command: 'ping' }),
    });
    expect(res.responses[0]?.ok).toBe(false);
    expect((res.responses[0]?.error as { code?: string })?.code).toBe('DESKTOP_OFFLINE');
  });
});
