import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APP_BRANDING } from '@novafetch/shared';

const CHROME_REG_KEY = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${APP_BRANDING.nativeHostName}`;
const EDGE_REG_KEY = `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${APP_BRANDING.nativeHostName}`;

export interface NativeHostRegistrationStatus {
  registered: boolean;
  manifestPath: string | null;
  hostExePath: string;
  hostExeExists: boolean;
  allowedOrigins: string[];
  registryKey: string;
}

export function writeNativeHostManifest(params: {
  manifestDir: string;
  hostExePath: string;
  allowedExtensionIds: string[];
}): string {
  fs.mkdirSync(params.manifestDir, { recursive: true });
  const manifestPath = path.join(params.manifestDir, `${APP_BRANDING.nativeHostName}.json`);
  const allowedOrigins = Array.from(
    new Set(
      params.allowedExtensionIds
        .map((id) => id.trim().toLowerCase())
        .filter((id) => /^[a-p]{32}$/.test(id))
        .map((id) => `chrome-extension://${id}/`),
    ),
  );

  const manifest = {
    name: APP_BRANDING.nativeHostName,
    description: 'NovaFetch Download Manager Native Messaging Host',
    path: path.resolve(params.hostExePath),
    type: 'stdio',
    allowed_origins: allowedOrigins,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  // Also write a copy next to hostExePath if writable so native-host can read allowed_origins locally
  try {
    const siblingPath = path.join(path.dirname(params.hostExePath), `${APP_BRANDING.nativeHostName}.json`);
    if (path.resolve(siblingPath) !== path.resolve(manifestPath)) {
      fs.writeFileSync(siblingPath, JSON.stringify(manifest, null, 2), 'utf8');
    }
  } catch {
    // Ignore if exe directory is read-only
  }

  return manifestPath;
}

export function registerNativeMessagingHost(params: {
  manifestDir: string;
  hostExePath: string;
  allowedExtensionIds: string[];
}): NativeHostRegistrationStatus {
  const manifestPath = writeNativeHostManifest(params);
  if (process.platform === 'win32') {
    for (const key of [CHROME_REG_KEY, EDGE_REG_KEY]) {
      execFileSync('reg.exe', ['add', key, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    }
  }
  return getNativeMessagingRegistrationStatus(params.hostExePath);
}

export function unregisterNativeMessagingHost(): void {
  if (process.platform !== 'win32') return;
  for (const key of [CHROME_REG_KEY, EDGE_REG_KEY]) {
    try {
      execFileSync('reg.exe', ['delete', key, '/f'], { stdio: 'ignore', windowsHide: true });
    } catch {
      // Key already absent
    }
  }
}

export function getNativeMessagingRegistrationStatus(hostExePath: string): NativeHostRegistrationStatus {
  const hostExeExists = fs.existsSync(hostExePath);
  if (process.platform !== 'win32') {
    return {
      registered: false,
      manifestPath: null,
      hostExePath,
      hostExeExists,
      allowedOrigins: [],
      registryKey: CHROME_REG_KEY,
    };
  }

  try {
    const out = execFileSync('reg.exe', ['query', CHROME_REG_KEY, '/ve'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const match = out.match(/REG_SZ\s+(.+)$/m);
    const manifestPath = match?.[1]?.trim() ?? null;
    let allowedOrigins: string[] = [];
    if (manifestPath && fs.existsSync(manifestPath)) {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { allowed_origins?: string[] };
      allowedOrigins = parsed.allowed_origins ?? [];
    }
    return {
      registered: Boolean(manifestPath && fs.existsSync(manifestPath)),
      manifestPath,
      hostExePath,
      hostExeExists,
      allowedOrigins,
      registryKey: CHROME_REG_KEY,
    };
  } catch {
    return {
      registered: false,
      manifestPath: null,
      hostExePath,
      hostExeExists,
      allowedOrigins: [],
      registryKey: CHROME_REG_KEY,
    };
  }
}
