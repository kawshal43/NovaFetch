import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, shell } from 'electron';
import { APP_BRANDING } from '@novafetch/shared';

export type SupportedChromiumId = 'chrome' | 'edge' | 'brave' | 'vivaldi' | 'opera';

export interface InstalledChromiumBrowser {
  id: SupportedChromiumId;
  name: string;
  exePath: string;
  extensionsUrl: string;
}

export interface ExtensionSetupInfo {
  extensionDir: string;
  extensionExists: boolean;
  extensionId: string;
  chromeWebStoreUrl: string;
  setupGuidePath: string;
  setupGuideExists: boolean;
  installedBrowsers: InstalledChromiumBrowser[];
}

function expandWinEnvVars(raw: string): string {
  return raw.replace(/%([^%]+)%/g, (m, name: string) => process.env[name] ?? m);
}

function queryAppPathExe(exeName: string): string | null {
  if (process.platform !== 'win32') return null;
  const hives = ['HKCU', 'HKLM'];
  for (const hive of hives) {
    try {
      const out = execFileSync(
        'reg.exe',
        ['query', `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`, '/ve'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
      );
      const match = out.match(/REG_(?:EXPAND_)?SZ\s+(.+)$/m);
      const raw = match?.[1]?.trim().replace(/^"|"$/g, '');
      const expanded = raw ? expandWinEnvVars(raw) : '';
      if (expanded && fs.existsSync(expanded)) return expanded;
    } catch {
      // Key absent
    }
  }
  return null;
}

function firstExisting(candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

export function detectInstalledChromiumBrowsers(): InstalledChromiumBrowser[] {
  if (process.platform === 'darwin') {
    const homeApps = path.join(os.homedir(), 'Applications');
    const macSpecs: Array<{
      id: SupportedChromiumId;
      name: string;
      extensionsUrl: string;
      appBundles: string[];
    }> = [
      {
        id: 'chrome',
        name: 'Google Chrome',
        extensionsUrl: 'chrome://extensions',
        appBundles: ['/Applications/Google Chrome.app', path.join(homeApps, 'Google Chrome.app')],
      },
      {
        id: 'edge',
        name: 'Microsoft Edge',
        extensionsUrl: 'edge://extensions',
        appBundles: ['/Applications/Microsoft Edge.app', path.join(homeApps, 'Microsoft Edge.app')],
      },
      {
        id: 'brave',
        name: 'Brave',
        extensionsUrl: 'brave://extensions',
        appBundles: ['/Applications/Brave Browser.app', path.join(homeApps, 'Brave Browser.app')],
      },
      {
        id: 'vivaldi',
        name: 'Vivaldi',
        extensionsUrl: 'vivaldi://extensions',
        appBundles: ['/Applications/Vivaldi.app', path.join(homeApps, 'Vivaldi.app')],
      },
      {
        id: 'opera',
        name: 'Opera',
        extensionsUrl: 'opera://extensions',
        appBundles: ['/Applications/Opera.app', path.join(homeApps, 'Opera.app')],
      },
    ];
    const macFound: InstalledChromiumBrowser[] = [];
    for (const spec of macSpecs) {
      const appPath = firstExisting(spec.appBundles);
      if (appPath) {
        macFound.push({
          id: spec.id,
          name: spec.name,
          exePath: appPath,
          extensionsUrl: spec.extensionsUrl,
        });
      }
    }
    return macFound;
  }

  if (process.platform !== 'win32') return [];
  const pf = process.env.ProgramFiles || '';
  const pf86 = process.env['ProgramFiles(x86)'] || '';
  const localApp = process.env.LOCALAPPDATA || '';

  const specs: Array<{
    id: SupportedChromiumId;
    name: string;
    extensionsUrl: string;
    regExe: string;
    paths: string[];
  }> = [
    {
      id: 'chrome',
      name: 'Google Chrome',
      extensionsUrl: 'chrome://extensions',
      regExe: 'chrome.exe',
      paths: [
        path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ],
    },
    {
      id: 'edge',
      name: 'Microsoft Edge',
      extensionsUrl: 'edge://extensions',
      regExe: 'msedge.exe',
      paths: [
        path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ],
    },
    {
      id: 'brave',
      name: 'Brave',
      extensionsUrl: 'brave://extensions',
      regExe: 'brave.exe',
      paths: [
        path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        path.join(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      ],
    },
    {
      id: 'vivaldi',
      name: 'Vivaldi',
      extensionsUrl: 'vivaldi://extensions',
      regExe: 'vivaldi.exe',
      paths: [
        path.join(localApp, 'Vivaldi', 'Application', 'vivaldi.exe'),
        path.join(pf, 'Vivaldi', 'Application', 'vivaldi.exe'),
      ],
    },
    {
      id: 'opera',
      name: 'Opera',
      extensionsUrl: 'opera://extensions',
      regExe: 'opera.exe',
      paths: [
        path.join(localApp, 'Programs', 'Opera', 'opera.exe'),
        path.join(pf, 'Opera', 'opera.exe'),
      ],
    },
  ];

  const found: InstalledChromiumBrowser[] = [];
  for (const spec of specs) {
    const exePath = firstExisting([queryAppPathExe(spec.regExe), ...spec.paths]);
    if (exePath) {
      found.push({
        id: spec.id,
        name: spec.name,
        exePath,
        extensionsUrl: spec.extensionsUrl,
      });
    }
  }
  return found;
}

export function resolveExtensionPaths(resourceRoot: string): {
  extensionDir: string;
  setupGuidePath: string;
} {
  const packagedExt = path.join(resourceRoot, 'chrome-extension');
  const devReleaseExt = path.resolve(resourceRoot, '..', 'release', 'chrome-extension-unpacked');
  const extensionDir = app.isPackaged
    ? packagedExt
    : fs.existsSync(devReleaseExt)
      ? devReleaseExt
      : packagedExt;

  const setupGuidePath = path.join(resourceRoot, 'chrome-setup', 'add-to-chrome.html');
  return { extensionDir, setupGuidePath };
}

export function getExtensionSetupInfo(resourceRoot: string, extensionId: string): ExtensionSetupInfo {
  const { extensionDir, setupGuidePath } = resolveExtensionPaths(resourceRoot);
  return {
    extensionDir,
    extensionExists: fs.existsSync(path.join(extensionDir, 'manifest.json')),
    extensionId,
    chromeWebStoreUrl: APP_BRANDING.chromeWebStoreUrl,
    setupGuidePath,
    setupGuideExists: fs.existsSync(setupGuidePath),
    installedBrowsers: detectInstalledChromiumBrowsers(),
  };
}

function resolveMacAppBinary(appBundlePath: string): string | null {
  try {
    const macOsDir = path.join(appBundlePath, 'Contents', 'MacOS');
    if (!fs.existsSync(macOsDir)) return null;
    const plistPath = path.join(appBundlePath, 'Contents', 'Info.plist');
    if (fs.existsSync(plistPath)) {
      const plist = fs.readFileSync(plistPath, 'utf8');
      const m = plist.match(/<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/i);
      if (m?.[1]) {
        const candidate = path.join(macOsDir, m[1].trim());
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    const entries = fs.readdirSync(macOsDir);
    if (entries[0]) return path.join(macOsDir, entries[0]);
  } catch {}
  return null;
}

function launchBrowserUrls(exePath: string, urls: string[]): boolean {
  try {
    if (process.platform === 'darwin' && exePath.endsWith('.app')) {
      const hasInternalScheme = urls.some((u) => /^(chrome|edge|brave|vivaldi|opera):\/\//i.test(u));
      if (hasInternalScheme) {
        // macOS `open -a` rejects internal chrome:// / edge:// URLs — invoke the app bundle executable directly!
        const binPath = resolveMacAppBinary(exePath);
        if (binPath) {
          const child = spawn(binPath, urls, {
            detached: true,
            stdio: 'ignore',
            shell: false,
          });
          child.on('error', () => {});
          child.unref();
          return true;
        }
      }
      const child = spawn('open', ['-a', exePath, ...urls], {
        detached: true,
        stdio: 'ignore',
        shell: false,
      });
      child.on('error', () => {});
      child.unref();
      return true;
    }
    const child = spawn(exePath, urls, {
      detached: true,
      stdio: 'ignore',
      shell: false,
      windowsHide: false,
    });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

export async function openBrowserExtensionsPage(
  resourceRoot: string,
  browserId?: SupportedChromiumId,
  alsoOpenGuide = false,
): Promise<{ ok: boolean; browserName?: string; openedStore?: boolean; message?: string }> {
  const { extensionDir, setupGuidePath } = resolveExtensionPaths(resourceRoot);

  // If Chrome Web Store URL is configured and user clicked Chrome (or auto-picked default Chromium), open the official store listing
  if (APP_BRANDING.chromeWebStoreUrl && (!browserId || browserId === 'chrome')) {
    const browsers = detectInstalledChromiumBrowsers();
    const targetBrowser = browsers.find((b) => b.id === 'chrome') ?? browsers[0];
    if (targetBrowser && launchBrowserUrls(targetBrowser.exePath, [APP_BRANDING.chromeWebStoreUrl])) {
      return { ok: true, browserName: targetBrowser.name, openedStore: true };
    }
    await shell.openExternal(APP_BRANDING.chromeWebStoreUrl);
    return { ok: true, openedStore: true };
  }

  const browsers = detectInstalledChromiumBrowsers();
  const target = browserId
    ? browsers.find((b) => b.id === browserId)
    : browsers.find((b) => b.id === 'chrome') ?? browsers[0];

  if (!target) {
    if (fs.existsSync(setupGuidePath)) {
      const guideUrl = `${pathToFileURL(setupGuidePath).toString()}?extPath=${encodeURIComponent(extensionDir)}`;
      await shell.openExternal(guideUrl);
      return { ok: true, message: 'Opened setup guide in default browser' };
    }
    return { ok: false, message: 'No supported Chromium browser (Chrome, Edge, Brave, Vivaldi, Opera) was detected.' };
  }

  const urlsToOpen: string[] = [];
  if (alsoOpenGuide && fs.existsSync(setupGuidePath)) {
    urlsToOpen.push(`${pathToFileURL(setupGuidePath).toString()}?extPath=${encodeURIComponent(extensionDir)}`);
  }
  urlsToOpen.push(target.extensionsUrl);

  const launched = launchBrowserUrls(target.exePath, urlsToOpen);
  return launched
    ? { ok: true, browserName: target.name }
    : { ok: false, message: `Could not launch ${target.name}.` };
}

export async function openExtensionFolderInExplorer(resourceRoot: string): Promise<{ ok: boolean; path: string }> {
  const { extensionDir } = resolveExtensionPaths(resourceRoot);
  if (!fs.existsSync(extensionDir)) {
    throw new Error(`Extension folder not found at ${extensionDir}`);
  }
  const err = await shell.openPath(extensionDir);
  if (err) throw new Error(err);
  return { ok: true, path: extensionDir };
}

export async function openChromeSetupGuideTab(resourceRoot: string): Promise<{ ok: boolean; browserName?: string }> {
  const { extensionDir, setupGuidePath } = resolveExtensionPaths(resourceRoot);

  if (APP_BRANDING.chromeWebStoreUrl) {
    const chrome = detectInstalledChromiumBrowsers().find((b) => b.id === 'chrome');
    if (chrome && launchBrowserUrls(chrome.exePath, [APP_BRANDING.chromeWebStoreUrl])) {
      return { ok: true, browserName: chrome.name };
    }
    await shell.openExternal(APP_BRANDING.chromeWebStoreUrl);
    return { ok: true };
  }

  if (!fs.existsSync(setupGuidePath)) {
    throw new Error(`Setup guide page missing at ${setupGuidePath}`);
  }

  const guideUrl = `${pathToFileURL(setupGuidePath).toString()}?extPath=${encodeURIComponent(extensionDir)}`;
  const browsers = detectInstalledChromiumBrowsers();
  const target = browsers.find((b) => b.id === 'chrome') ?? browsers[0];
  if (target && launchBrowserUrls(target.exePath, [guideUrl, target.extensionsUrl])) {
    return { ok: true, browserName: target.name };
  }
  await shell.openExternal(guideUrl);
  return { ok: true };
}
