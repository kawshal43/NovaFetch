import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { EngineHealthItem } from '@novafetch/shared';

const execFileAsync = promisify(execFile);

export interface ResolvedEnginePaths {
  enginesDir: string;
  aria2: string;
  ytDlp: string;
  deno: string;
  ffmpeg: string;
  ffprobe: string;
  nativeHost: string;
}

export function getPlatformEnginesSubdir(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  if (platform === 'win32') return 'win-x64';
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  return `${platform}-${arch}`;
}

export function getPlatformExecutableName(
  baseName: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') {
    return baseName.toLowerCase().endsWith('.exe') ? baseName : `${baseName}.exe`;
  }
  return baseName.replace(/\.exe$/i, '');
}

export function resolveEnginePaths(options: {
  resourcesDir?: string;
  userOverrideDir?: string;
  nativeHostDir?: string;
}): ResolvedEnginePaths {
  const defaultResources = options.resourcesDir
    ?? path.resolve(process.cwd(), 'resources', 'engines', getPlatformEnginesSubdir());

  const pick = (baseName: string, fallbackDir?: string): string => {
    const filename = getPlatformExecutableName(baseName);
    if (options.userOverrideDir) {
      const overridePath = path.join(options.userOverrideDir, filename);
      if (fs.existsSync(overridePath)) return overridePath;
    }
    const primary = path.join(defaultResources, filename);
    if (fs.existsSync(primary)) return primary;
    if (fallbackDir) {
      const alt = path.join(fallbackDir, filename);
      if (fs.existsSync(alt)) return alt;
    }
    return primary;
  };

  return {
    enginesDir: defaultResources,
    aria2: pick('aria2c'),
    ytDlp: pick('yt-dlp'),
    deno: pick('deno'),
    ffmpeg: pick('ffmpeg'),
    ffprobe: pick('ffprobe'),
    nativeHost: pick('novafetch-native-host', options.nativeHostDir),
  };
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  try {
    let n: number;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

export async function verifyFileHash(
  filePath: string,
  algorithm: 'sha256' | 'md5' | 'sha1',
  expectedHex: string,
): Promise<{ ok: boolean; actual: string; expected: string }> {
  const hash = crypto.createHash(algorithm);
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve());
    stream.on('error', reject);
  });
  const actual = hash.digest('hex').toLowerCase();
  const expected = expectedHex.trim().toLowerCase();
  return { ok: actual === expected, actual, expected };
}

async function probeBinary(
  name: EngineHealthItem['name'],
  binPath: string,
  versionArgs: string[],
  capabilities: string[],
): Promise<EngineHealthItem> {
  const now = new Date().toISOString();
  if (!fs.existsSync(binPath)) {
    return {
      name,
      installed: false,
      version: null,
      path: binPath,
      sha256: null,
      healthy: false,
      capabilities: [],
      lastVerifiedAt: now,
      error: `Binary not found at ${binPath}`,
    };
  }
  try {
    const { stdout } = await execFileAsync(binPath, versionArgs, { timeout: 10000, windowsHide: true });
    const firstLine = stdout.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? 'unknown';
    return {
      name,
      installed: true,
      version: firstLine,
      path: binPath,
      sha256: computeFileSha256(binPath),
      healthy: true,
      capabilities,
      lastVerifiedAt: now,
      error: null,
    };
  } catch (err) {
    return {
      name,
      installed: true,
      version: null,
      path: binPath,
      sha256: null,
      healthy: false,
      capabilities: [],
      lastVerifiedAt: now,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function checkAllEnginesHealth(paths: ResolvedEnginePaths): Promise<EngineHealthItem[]> {
  return Promise.all([
    probeBinary('aria2', paths.aria2, ['--version'], ['http', 'https', 'ftp', 'multi-connection', 'bittorrent', 'metalink']),
    probeBinary('yt-dlp', paths.ytDlp, ['--version'], ['media-analysis', 'hls', 'dash', 'playlists', 'subtitles', 'live']),
    probeBinary('deno', paths.deno, ['--version'], ['yt-dlp-ejs-runtime']),
    probeBinary('ffmpeg', paths.ffmpeg, ['-version'], ['transcode', 'remux', 'hw-accel-probe']),
    probeBinary('ffprobe', paths.ffprobe, ['-version'], ['stream-inspection', 'output-verification']),
    probeBinary('native-host', paths.nativeHost, ['--version'], ['chrome-native-messaging', 'named-pipe-ipc']),
  ]);
}

/**
 * Atomically replaces an engine binary in userOverrideDir after verifying it runs and matches SHA-256.
 * Retains previous version as .prev.exe for rollback if retainPrevious is true.
 */
export async function atomicReplaceEngineBinary(params: {
  binaryName: string;
  newTempPath: string;
  expectedSha256: string;
  userOverrideDir: string;
  versionArgs: string[];
  retainPrevious: boolean;
  hasActiveJobs: boolean;
}): Promise<{ newPath: string; backupPath: string | null; version: string; sha256: string }> {
  if (params.hasActiveJobs) {
    throw new Error('Cannot replace engine while active jobs are running. Pause or complete active jobs first.');
  }
  const actualSha = computeFileSha256(params.newTempPath);
  if (actualSha !== params.expectedSha256.toLowerCase()) {
    throw new Error(`Engine SHA-256 verification failed: expected ${params.expectedSha256}, got ${actualSha}`);
  }
  if (process.platform !== 'win32') {
    fs.chmodSync(params.newTempPath, 0o755);
  }
  const { stdout } = await execFileAsync(params.newTempPath, params.versionArgs, { timeout: 10000, windowsHide: true });
  const version = stdout.split(/\r?\n/)[0]?.trim() ?? 'unknown';

  fs.mkdirSync(params.userOverrideDir, { recursive: true });
  const targetPath = path.join(params.userOverrideDir, params.binaryName);
  const backupPath = path.join(params.userOverrideDir, `${params.binaryName}.prev`);

  if (fs.existsSync(targetPath)) {
    if (params.retainPrevious) {
      fs.rmSync(backupPath, { force: true });
      fs.renameSync(targetPath, backupPath);
    } else {
      fs.rmSync(targetPath, { force: true });
    }
  }
  fs.renameSync(params.newTempPath, targetPath);
  if (process.platform !== 'win32') {
    fs.chmodSync(targetPath, 0o755);
  }

  return {
    newPath: targetPath,
    backupPath: params.retainPrevious && fs.existsSync(backupPath) ? backupPath : null,
    version,
    sha256: actualSha,
  };
}

export function rollbackEngineBinary(binaryName: string, userOverrideDir: string, hasActiveJobs: boolean): boolean {
  if (hasActiveJobs) {
    throw new Error('Cannot roll back engine while active jobs are running.');
  }
  const targetPath = path.join(userOverrideDir, binaryName);
  const backupPath = path.join(userOverrideDir, `${binaryName}.prev`);
  if (!fs.existsSync(backupPath)) return false;
  fs.rmSync(targetPath, { force: true });
  fs.renameSync(backupPath, targetPath);
  return true;
}
