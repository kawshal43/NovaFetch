import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, clipboard, Notification, session } from 'electron';
import { APP_BRANDING, validateDownloadUrl } from '@novafetch/shared';
import { NovaFetchDatabase, NovaFetchRepository } from '@novafetch/database';
import { DownloadController, DownloadScheduler, getPlatformEnginesSubdir, resolveEnginePaths } from '@novafetch/download-core';
import { DownloadPopupManager } from './download-popup-manager.js';
import { registerIpcHandlers } from './ipc-handlers.js';
import { RotatingLogger } from './logger.js';
import { registerNativeMessagingHost } from './native-messaging-registry.js';
import { SecureNamedPipeServer } from './pipe-server.js';
import { NovaFetchTray } from './tray.js';

const DEV_SERVER_URL = process.env.NOVAFETCH_DEV_URL || null;
const TEST_USER_DATA_DIR = process.env.NOVAFETCH_TEST_USER_DATA || null;

// Portable mode detection (works on USB or standalone folder on any PC)
const PORTABLE_EXE_DIR = process.env.PORTABLE_EXECUTABLE_DIR || null;
const EXE_DIR = path.dirname(app.getPath('exe'));
const IS_PORTABLE = Boolean(PORTABLE_EXE_DIR || fs.existsSync(path.join(EXE_DIR, 'portable.flag')));

function resolveUserDataDir(): string {
  if (TEST_USER_DATA_DIR) {
    fs.mkdirSync(TEST_USER_DATA_DIR, { recursive: true });
    app.setPath('userData', TEST_USER_DATA_DIR);
    return TEST_USER_DATA_DIR;
  }
  if (IS_PORTABLE) {
    const portableData = path.join(PORTABLE_EXE_DIR || EXE_DIR, 'data');
    fs.mkdirSync(portableData, { recursive: true });
    app.setPath('userData', portableData);
    return portableData;
  }
  const dir = path.join(app.getPath('appData'), APP_BRANDING.name);
  app.setPath('userData', dir);
  return dir;
}

function resolveResourceRoot(): string {
  if (app.isPackaged) {
    return process.resourcesPath;
  }
  // Dev mode: resolve repo root /resources
  return path.resolve(__dirname, '..', '..', '..', 'resources');
}

function loadBundledExtensionIds(resourceRoot: string): string[] {
  const ids = new Set<string>();
  if (/^[a-p]{32}$/.test(APP_BRANDING.devExtensionId)) {
    ids.add(APP_BRANDING.devExtensionId);
  }
  const candidates = [
    path.join(resourceRoot, 'extension-id.txt'),
    path.resolve(__dirname, '..', '..', '..', 'apps', 'browser-extension', 'dev-extension-id.txt'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const id = fs.readFileSync(p, 'utf8').trim().toLowerCase();
      if (/^[a-p]{32}$/.test(id)) ids.add(id);
    }
  }
  return Array.from(ids);
}

let mainWindow: BrowserWindow | null = null;
let popupManager: DownloadPopupManager | null = null;
let tray: NovaFetchTray | null = null;
let isQuitting = false;
let clipboardTimer: NodeJS.Timeout | null = null;
let lastClipboardText = '';

function broadcastToWindows(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}

function handleExternalArgv(argv: string[], controller?: DownloadController): void {
  for (const arg of argv) {
    if (typeof arg !== 'string') continue;
    const trimmed = arg.trim();
    if (trimmed.toLowerCase().startsWith('magnet:?') && popupManager) {
      popupManager.openSinglePopup({ url: trimmed, origin: 'desktop' });
      return;
    }
    if (trimmed.toLowerCase().endsWith('.torrent') && fs.existsSync(trimmed) && controller) {
      void controller.enqueueLocalTorrentFile(trimmed);
      return;
    }
  }
}

// Ensure single instance unless running isolated E2E test profile
const gotLock = TEST_USER_DATA_DIR ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const handledLink = argv.some((a) => a.toLowerCase().startsWith('magnet:?'));
    if (handledLink) {
      handleExternalArgv(argv);
      return;
    }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      if (argv.includes('--show-add-to-chrome')) {
        mainWindow.webContents.send('event:openAddToChrome');
      }
    }
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (url.toLowerCase().startsWith('magnet:?') && popupManager) {
      popupManager.openSinglePopup({ url, origin: 'desktop' });
    }
  });

  app.on('activate', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(async () => {
    if (process.platform === 'win32') {
      app.setAppUserModelId(APP_BRANDING.appId);
    }
    const userDataDir = resolveUserDataDir();
    const resourceRoot = resolveResourceRoot();
    const logger = new RotatingLogger(path.join(userDataDir, 'logs'));
    logger.info('boot', `Starting ${APP_BRANDING.displayName} v${APP_BRANDING.version} (portable=${IS_PORTABLE})`);

    // Configure strict Content Security Policy
    const cspHeader = DEV_SERVER_URL
      ? "default-src 'self' http://127.0.0.1:* http://localhost:*; script-src 'self' 'unsafe-inline' http://127.0.0.1:*; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; connect-src 'self' ws://127.0.0.1:* http://127.0.0.1:*; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none';"
      : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none';";

    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [cspHeader],
        },
      });
    });

    const dbPath = path.join(userDataDir, 'novafetch.sqlite');
    const db = new NovaFetchDatabase(dbPath);
    const repo = new NovaFetchRepository(db);

    const engineSubdir = getPlatformEnginesSubdir();
    const enginePaths = resolveEnginePaths({
      resourcesDir: path.join(resourceRoot, 'engines', engineSubdir),
      userOverrideDir: path.join(userDataDir, 'engines', engineSubdir),
    });

    const defaultDlDir =
      process.env.NOVAFETCH_TEST_DOWNLOAD_DIR || path.join(app.getPath('downloads'), APP_BRANDING.name);
    const runtimeDir = path.join(userDataDir, 'runtime');

    const controller = new DownloadController({
      repo,
      enginePaths,
      runtimeDir,
      defaultDownloadDir: defaultDlDir,
    });
    const initRes = await controller.initialize();
    logger.info('boot', `Initialized download controller`, {
      orphansCleaned: initRes.orphansCleaned,
      recoveredDownloads: initRes.recovery.recoveredDownloads.length,
    });

    const scheduler = new DownloadScheduler(repo, controller);
    scheduler.start();

    const showMainWindow = () => {
      if (!mainWindow) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    };

    const iconPng = path.join(resourceRoot, 'icons', 'icon.png');
    const iconIco = path.join(resourceRoot, 'icons', 'icon.ico');
    const trayIcon = path.join(resourceRoot, 'icons', 'icon-32.png');
    const windowIcon =
      process.platform === 'win32'
        ? (fs.existsSync(iconIco) ? iconIco : fs.existsSync(iconPng) ? iconPng : undefined)
        : (fs.existsSync(iconPng) ? iconPng : undefined);

    popupManager = new DownloadPopupManager({
      preloadPath: path.join(__dirname, 'preload.cjs'),
      devServerUrl: DEV_SERVER_URL,
      prodHtmlPath: path.join(__dirname, '..', 'dist', 'index.html'),
      iconPath: windowIcon,
      controller,
      onShowMainApp: showMainWindow,
    });

    // Standard per-user IPC descriptor location read by static Rust native host
    const defaultIpcDescriptor =
      process.platform === 'win32'
        ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), APP_BRANDING.name, 'runtime', 'ipc.json')
        : process.platform === 'darwin'
          ? path.join(os.homedir(), 'Library', 'Application Support', APP_BRANDING.name, 'runtime', 'ipc.json')
          : path.join(os.homedir(), '.local', 'share', APP_BRANDING.name, 'runtime', 'ipc.json');
    const ipcDescriptorPath = process.env.NOVAFETCH_IPC_DESCRIPTOR || defaultIpcDescriptor;

    const pipeServer = new SecureNamedPipeServer({
      descriptorPath: ipcDescriptorPath,
      desktopExePath: app.getPath('exe'),
      desktopArgs: app.isPackaged ? [] : [path.resolve(__dirname, 'main.cjs')],
      repo,
      controller,
      logger,
      onOpenApp: showMainWindow,
      onOpenDownloadDialog: (item) => popupManager!.openSinglePopup(item),
      onOpenBatchDialog: (items) => popupManager!.openBatchPopup(items),
      onBrowserPing: (extensionId) => {
        mainWindow?.webContents.send('event:browserStatus', {
          connected: true,
          extensionId,
          timestamp: new Date().toISOString(),
        });
      },
    });

    try {
      await pipeServer.start();
    } catch (err) {
      logger.error('boot', `Failed to start Named Pipe server: ${err instanceof Error ? err.message : String(err)}`);
    }

    // Auto-register Native Messaging host across Chrome, Edge, Brave, Vivaldi, Opera & Chromium + magnet: protocol
    const getAllowedExtensionIds = () => loadBundledExtensionIds(resourceRoot);
    if (!IS_PORTABLE && !TEST_USER_DATA_DIR && fs.existsSync(enginePaths.nativeHost)) {
      const ids = getAllowedExtensionIds();
      if (ids.length > 0) {
        try {
          registerNativeMessagingHost({
            manifestDir: path.join(userDataDir, 'native-messaging'),
            hostExePath: enginePaths.nativeHost,
            allowedExtensionIds: ids,
          });
          logger.info('boot', 'Registered Native Messaging Host across installed Chromium browsers');
        } catch (err) {
          logger.warn('boot', `Native host registration skipped: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      try {
        if (app.isPackaged) {
          app.setAsDefaultProtocolClient('magnet');
        } else {
          app.setAsDefaultProtocolClient('magnet', process.execPath, [path.resolve(__dirname, 'main.cjs')]);
        }
      } catch {
        // Ignore protocol registration restrictions
      }
    }

    registerIpcHandlers({
      getWindow: () => mainWindow,
      popupManager,
      db,
      repo,
      controller,
      enginePaths,
      pipeServer,
      logger,
      userDataDir,
      resourceRoot,
      isPortable: IS_PORTABLE,
      allowedDevOrigin: DEV_SERVER_URL,
      getAllowedExtensionIds,
    });

    mainWindow = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 1024,
      minHeight: 640,
      title: APP_BRANDING.displayName,
      icon: windowIcon,
      backgroundColor: '#0f172a',
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        devTools: !app.isPackaged || process.env.NOVAFETCH_ENABLE_DEVTOOLS === '1',
      },
    });

    // Restrict navigation and external popups strictly
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
      if (DEV_SERVER_URL && targetUrl.startsWith(DEV_SERVER_URL)) return;
      if (targetUrl.startsWith('file://')) return;
      event.preventDefault();
    });

    mainWindow.once('ready-to-show', () => {
      mainWindow?.show();
    });

    mainWindow.on('close', (event) => {
      if (isQuitting || TEST_USER_DATA_DIR) return;
      const settings = controller.getSettings();
      if (settings.general.closeToTray) {
        event.preventDefault();
        mainWindow?.hide();
      }
    });

    mainWindow.on('minimize', () => {
      if (TEST_USER_DATA_DIR) return;
      if (controller.getSettings().general.minimizeToTray) {
        mainWindow?.hide();
      }
    });

    if (DEV_SERVER_URL) {
      await mainWindow.loadURL(DEV_SERVER_URL);
    } else {
      await mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
    }

    if (!TEST_USER_DATA_DIR) {
      tray = new NovaFetchTray(fs.existsSync(trayIcon) ? trayIcon : iconPng, {
        getWindow: () => mainWindow,
        onNewDownload: () => {
          showMainWindow();
          mainWindow?.webContents.send('event:openNewDownload');
        },
        onPauseAll: () => { void controller.pauseAll(); },
        onResumeAll: () => { void controller.resumeAll(); },
        onQuit: () => { isQuitting = true; },
      });
      tray.create();
    }

    // Forward real-time engine events to main window AND all open single/batch download popup windows
    controller.on('job:updated', (job) => {
      broadcastToWindows('event:downloadUpdated', job);
    });
    controller.on('job:removed', (jobId) => {
      broadcastToWindows('event:downloadRemoved', jobId);
    });
    controller.on('job:completed', (job) => {
      const settings = controller.getSettings();
      if (settings.general.notificationsEnabled && Notification.isSupported() && !TEST_USER_DATA_DIR) {
        new Notification({
          title: `${APP_BRANDING.name} — Download Complete`,
          body: job.filename,
          silent: !settings.general.completionSoundEnabled,
        }).show();
      }
      broadcastToWindows('event:downloadCompleted', job);
    });
    controller.on('conversion:updated', (cjob) => {
      mainWindow?.webContents.send('event:conversionUpdated', cjob);
    });
    controller.on('stats:tick', (tick) => {
      tray?.rebuildMenu(tick.activeCount);
      mainWindow?.webContents.send('event:statsTick', {
        ...tick,
        browserConnected: pipeServer.getConnectionInfo().connectedRecently,
      });
    });

    // Optional opt-in clipboard URL monitoring (disabled by default!)
    clipboardTimer = setInterval(async () => {
      if (!controller.getSettings().privacy.clipboardMonitoringEnabled) return;
      const text = (await Promise.resolve(clipboard.readText())).trim();
      if (!text || text === lastClipboardText) return;
      lastClipboardText = text;
      const check = validateDownloadUrl(text);
      if (check.valid && check.normalized) {
        mainWindow?.webContents.send('event:clipboardUrlDetected', check.normalized);
      }
    }, 1500);

    handleExternalArgv(process.argv, controller);

    if (process.argv.includes('--show-add-to-chrome')) {
      mainWindow.webContents.once('did-finish-load', () => {
        mainWindow?.webContents.send('event:openAddToChrome');
      });
      mainWindow.webContents.send('event:openAddToChrome');
    }

    app.on('before-quit', async () => {
      isQuitting = true;
      if (clipboardTimer) clearInterval(clipboardTimer);
      scheduler.stop();
      popupManager?.closeAll();
      tray?.destroy();
      await pipeServer.stop();
      await controller.shutdown();
      db.close();
    });
  });

  app.on('window-all-closed', () => {
    if (isQuitting || TEST_USER_DATA_DIR) {
      app.quit();
    }
  });
}
