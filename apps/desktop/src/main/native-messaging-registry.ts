import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_BRANDING } from '@novafetch/shared';

const WIN_BROWSER_REG_KEYS = [
  `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${APP_BRANDING.nativeHostName}`,
  `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${APP_BRANDING.nativeHostName}`,
  `HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts\\${APP_BRANDING.nativeHostName}`,
  `HKCU\\Software\\Vivaldi\\NativeMessagingHosts\\${APP_BRANDING.nativeHostName}`,
  `HKCU\\Software\\Chromium\\NativeMessagingHosts\\${APP_BRANDING.nativeHostName}`,
  `HKCU\\Software\\Opera Software\\Opera Stable\\NativeMessagingHosts\\${APP_BRANDING.nativeHostName}`,
];
const WIN_CHROME_REG_KEY = WIN_BROWSER_REG_KEYS[0]!;

function getMacNativeMessagingDirs(): string[] {
  const appSupport = path.join(os.homedir(), 'Library', 'Application Support');
  return [
    path.join(appSupport, 'Google', 'Chrome', 'NativeMessagingHosts'),
    path.join(appSupport, 'Microsoft Edge', 'NativeMessagingHosts'),
    path.join(appSupport, 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts'),
    path.join(appSupport, 'Vivaldi', 'NativeMessagingHosts'),
    path.join(appSupport, 'Chromium', 'NativeMessagingHosts'),
    path.join(appSupport, 'com.operasoftware.Opera', 'NativeMessagingHosts'),
  ];
}

export interface NativeHostRegistrationStatus {
  registered: boolean;
  manifestPath: string | null;
  hostExePath: string;
  hostExeExists: boolean;
  allowedOrigins: string[];
  registryKey: string;
}

export function getDefaultNativeManifestDir(fallbackDir?: string): string {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, APP_BRANDING.name, 'native-messaging');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', APP_BRANDING.name, 'native-messaging');
  }
  return fallbackDir ?? path.join(os.homedir(), '.local', 'share', APP_BRANDING.name, 'native-messaging');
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
  const json = JSON.stringify(manifest, null, 2);
  fs.writeFileSync(manifestPath, json, 'utf8');

  // Also write a copy next to hostExePath if writable so native-host can read allowed_origins locally
  try {
    const siblingPath = path.join(path.dirname(params.hostExePath), `${APP_BRANDING.nativeHostName}.json`);
    if (path.resolve(siblingPath) !== path.resolve(manifestPath)) {
      fs.writeFileSync(siblingPath, json, 'utf8');
    }
  } catch {
    // Ignore if exe directory is read-only (e.g. signed macOS .app bundle)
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
    for (const key of WIN_BROWSER_REG_KEYS) {
      try {
        execFileSync('reg.exe', ['add', key, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } catch {
        // Ignore individual browser registry write errors
      }
    }
  } else if (process.platform === 'darwin') {
    const manifestContent = fs.readFileSync(manifestPath, 'utf8');
    for (const dir of getMacNativeMessagingDirs()) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${APP_BRANDING.nativeHostName}.json`), manifestContent, 'utf8');
      } catch {
        // Ignore individual browser directory errors
      }
    }
  }
  return getNativeMessagingRegistrationStatus(params.hostExePath);
}

export function unregisterNativeMessagingHost(): void {
  if (process.platform === 'win32') {
    for (const key of WIN_BROWSER_REG_KEYS) {
      try {
        execFileSync('reg.exe', ['delete', key, '/f'], { stdio: 'ignore', windowsHide: true });
      } catch {
        // Key already absent
      }
    }
  } else if (process.platform === 'darwin') {
    for (const dir of getMacNativeMessagingDirs()) {
      try {
        fs.rmSync(path.join(dir, `${APP_BRANDING.nativeHostName}.json`), { force: true });
      } catch {
        // File already absent
      }
    }
  }
}

export function getNativeMessagingRegistrationStatus(hostExePath: string): NativeHostRegistrationStatus {
  const hostExeExists = fs.existsSync(hostExePath);

  if (process.platform === 'darwin') {
    const macDirs = getMacNativeMessagingDirs();
    const chromeManifest = path.join(macDirs[0]!, `${APP_BRANDING.nativeHostName}.json`);
    const found = macDirs
      .map((d) => path.join(d, `${APP_BRANDING.nativeHostName}.json`))
      .find((p) => fs.existsSync(p));
    let allowedOrigins: string[] = [];
    if (found) {
      try {
        const parsed = JSON.parse(fs.readFileSync(found, 'utf8')) as { allowed_origins?: string[] };
        allowedOrigins = parsed.allowed_origins ?? [];
      } catch {}
    }
    return {
      registered: Boolean(found),
      manifestPath: found ?? null,
      hostExePath,
      hostExeExists,
      allowedOrigins,
      registryKey: chromeManifest,
    };
  }

  if (process.platform !== 'win32') {
    return {
      registered: false,
      manifestPath: null,
      hostExePath,
      hostExeExists,
      allowedOrigins: [],
      registryKey: WIN_CHROME_REG_KEY,
    };
  }

  try {
    const out = execFileSync('reg.exe', ['query', WIN_CHROME_REG_KEY, '/ve'], {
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
      registryKey: WIN_CHROME_REG_KEY,
    };
  } catch {
    return {
      registered: false,
      manifestPath: null,
      hostExePath,
      hostExeExists,
      allowedOrigins: [],
      registryKey: WIN_CHROME_REG_KEY,
    };
  }
}
