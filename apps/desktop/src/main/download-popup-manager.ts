import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, nativeImage, screen } from 'electron';
import { APP_BRANDING, classifyFileCategory, sanitizeFilename } from '@novafetch/shared';
import type { DownloadController } from '@novafetch/download-core';

export interface DownloadPopupItem {
  url: string;
  title?: string;
  filename?: string;
  qualityLabel?: string;
  formatId?: string;
  audioFormatId?: string;
  audioOnly?: boolean;
  fileSizeBytes?: number;
  thumbnail?: string;
  headers?: { referer?: string; userAgent?: string };
  idempotencyKey?: string;
  origin?: 'desktop' | 'browser-extension' | 'clipboard' | 'drag-drop' | 'scheduler';
}

export interface DownloadPopupSession {
  id: string;
  mode: 'single' | 'batch';
  items: DownloadPopupItem[];
  defaultSaveDir: string;
  initialJobId?: string;
}

export interface DownloadPopupManagerOptions {
  preloadPath: string;
  devServerUrl: string | null;
  prodHtmlPath: string;
  iconPath?: string;
  appId?: string;
  appIconPath?: string;
  relaunchCommand?: string;
  controller: DownloadController;
  onShowMainApp: () => void;
}

export class DownloadPopupManager {
  private readonly sessions = new Map<string, DownloadPopupSession>();
  private readonly windows = new Map<string, BrowserWindow>();
  private staggerIndex = 0;

  constructor(private readonly opts: DownloadPopupManagerOptions) {}

  private computeDefaultSaveDir(firstItem?: DownloadPopupItem): string {
    const settings = this.opts.controller.getSettings();
    const base = settings.general.defaultDownloadDir;
    if (!firstItem || !settings.downloads.categorizeByFolder) {
      return base;
    }
    const nameHint = firstItem.filename || firstItem.title || '';
    const cat = firstItem.audioOnly
      ? 'audio'
      : classifyFileCategory(sanitizeFilename(nameHint || 'file'), undefined, firstItem.url);
    const folderMap: Record<string, string> = {
      videos: 'Videos',
      audio: 'Audio',
      documents: 'Documents',
      images: 'Images',
      archives: 'Archives',
      applications: 'Applications',
      torrents: 'Torrents',
    };
    const sub = folderMap[cat];
    return sub ? path.join(base, sub) : base;
  }

  public getSession(popupId: string): DownloadPopupSession | null {
    return this.sessions.get(popupId) ?? null;
  }

  public closePopup(popupId: string): void {
    const win = this.windows.get(popupId);
    if (win && !win.isDestroyed()) {
      win.close();
    }
    this.windows.delete(popupId);
    this.sessions.delete(popupId);
  }

  public showMainApp(): void {
    this.opts.onShowMainApp();
  }

  private focusExistingWindow(popupId: string): boolean {
    const win = this.windows.get(popupId);
    if (!win || win.isDestroyed()) return false;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return true;
  }

  private findExistingSinglePopup(item: DownloadPopupItem): string | null {
    const targetSig = `${item.url}|${item.formatId ?? ''}|${item.audioFormatId ?? ''}|${Boolean(item.audioOnly)}`;
    for (const [popupId, session] of this.sessions.entries()) {
      if (session.mode !== 'single') continue;
      const win = this.windows.get(popupId);
      if (!win || win.isDestroyed()) continue;
      const existing = session.items[0];
      if (!existing) continue;
      if (item.idempotencyKey && existing.idempotencyKey && item.idempotencyKey === existing.idempotencyKey) {
        return popupId;
      }
      const existingSig = `${existing.url}|${existing.formatId ?? ''}|${existing.audioFormatId ?? ''}|${Boolean(existing.audioOnly)}`;
      if (existingSig === targetSig) {
        return popupId;
      }
    }
    return null;
  }

  public openSinglePopup(item: DownloadPopupItem): { popupId: string } {
    // Deduplicate concurrent clicks / native-host retries so duplicate popup windows never spawn for the same download
    const existingId = this.findExistingSinglePopup(item);
    if (existingId && this.focusExistingWindow(existingId)) {
      return { popupId: existingId };
    }

    const id = `pop-${crypto.randomUUID().slice(0, 10)}`;
    const session: DownloadPopupSession = {
      id,
      mode: 'single',
      items: [item],
      defaultSaveDir: this.computeDefaultSaveDir(item),
    };
    this.sessions.set(id, session);
    this.spawnWindow(session, 560, 360, `Download — ${item.filename || item.title || APP_BRANDING.name}`);
    return { popupId: id };
  }

  public openBatchPopup(items: DownloadPopupItem[]): { popupId: string } {
    const id = `pop-batch-${crypto.randomUUID().slice(0, 10)}`;
    const session: DownloadPopupSession = {
      id,
      mode: 'batch',
      items,
      defaultSaveDir: this.opts.controller.getSettings().general.defaultDownloadDir,
    };
    this.sessions.set(id, session);
    this.spawnWindow(session, 620, 480, `Batch Download (${items.length} items) — ${APP_BRANDING.name}`);
    return { popupId: id };
  }

  public openJobProgressPopup(jobId: string, filename: string, saveDir: string, url: string): { popupId: string } {
    for (const [popupId, session] of this.sessions.entries()) {
      if (session.initialJobId === jobId && this.focusExistingWindow(popupId)) {
        return { popupId };
      }
    }
    const id = `pop-job-${crypto.randomUUID().slice(0, 10)}`;
    const session: DownloadPopupSession = {
      id,
      mode: 'single',
      items: [{ url, filename, title: filename }],
      defaultSaveDir: saveDir,
      initialJobId: jobId,
    };
    this.sessions.set(id, session);
    this.spawnWindow(session, 560, 330, `${filename} — ${APP_BRANDING.name}`);
    return { popupId: id };
  }

  private isAllowedNavigationTarget(targetUrl: string): boolean {
    try {
      const parsed = new URL(targetUrl);
      if (this.opts.devServerUrl) {
        return parsed.origin === new URL(this.opts.devServerUrl).origin;
      }
      if (parsed.protocol === 'file:') {
        const targetFile = path.resolve(fileURLToPath(parsed));
        const expectedFile = path.resolve(this.opts.prodHtmlPath);
        return process.platform === 'win32'
          ? targetFile.toLowerCase() === expectedFile.toLowerCase()
          : targetFile === expectedFile;
      }
    } catch {}
    return false;
  }

  private spawnWindow(session: DownloadPopupSession, width: number, height: number, title: string): void {
    const offset = (this.staggerIndex % 5) * 28;
    this.staggerIndex++;

    const popupIconImg =
      this.opts.iconPath && fs.existsSync(this.opts.iconPath)
        ? nativeImage.createFromPath(this.opts.iconPath)
        : undefined;
    const resolvedPopupIcon = popupIconImg && !popupIconImg.isEmpty() ? popupIconImg : undefined;

    const win = new BrowserWindow({
      width,
      height,
      minWidth: 460,
      minHeight: 300,
      title,
      icon: resolvedPopupIcon ?? (this.opts.iconPath && fs.existsSync(this.opts.iconPath) ? this.opts.iconPath : undefined),
      backgroundColor: '#0f172a',
      show: false,
      autoHideMenuBar: true,
      maximizable: false,
      webPreferences: {
        preload: this.opts.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        devTools: Boolean(this.opts.devServerUrl) || process.env.NOVAFETCH_ENABLE_DEVTOOLS === '1',
      },
    });

    if (process.platform === 'win32') {
      if (resolvedPopupIcon) {
        win.setIcon(resolvedPopupIcon);
      }
      if (this.opts.appId && this.opts.appIconPath) {
        win.setAppDetails({
          appId: this.opts.appId,
          appIconPath: this.opts.appIconPath,
          appIconIndex: 0,
          relaunchCommand: this.opts.relaunchCommand,
          relaunchDisplayName: APP_BRANDING.name,
        });
      }
    }

    // Stagger concurrent popup windows while clamping strictly inside the primary display workArea
    try {
      const workArea = screen.getPrimaryDisplay().workArea;
      const bounds = win.getBounds();
      const maxX = Math.max(workArea.x, workArea.x + workArea.width - bounds.width);
      const maxY = Math.max(workArea.y, workArea.y + workArea.height - bounds.height);
      const nextX = Math.min(maxX, Math.max(workArea.x, bounds.x + offset));
      const nextY = Math.min(maxY, Math.max(workArea.y, bounds.y + offset));
      win.setPosition(Math.round(nextX), Math.round(nextY));
    } catch {}

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-attach-webview', (event) => event.preventDefault());
    win.webContents.on('will-navigate', (event, targetUrl) => {
      if (this.isAllowedNavigationTarget(targetUrl)) return;
      event.preventDefault();
    });

    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      win.show();
      // Gently bring above Chrome on Windows without staying permanently pinned on top
      win.setAlwaysOnTop(true);
      win.focus();
      setTimeout(() => {
        if (!win.isDestroyed()) win.setAlwaysOnTop(false);
      }, 250);
    });

    win.on('closed', () => {
      this.windows.delete(session.id);
      this.sessions.delete(session.id);
    });

    this.windows.set(session.id, win);

    const loadPromise = this.opts.devServerUrl
      ? win.loadURL(`${this.opts.devServerUrl}${this.opts.devServerUrl.includes('?') ? '&' : '?'}popup=${encodeURIComponent(session.id)}`)
      : win.loadFile(this.opts.prodHtmlPath, { query: { popup: session.id } });

    void loadPromise.catch(() => {
      this.windows.delete(session.id);
      this.sessions.delete(session.id);
      if (!win.isDestroyed()) win.destroy();
    });
  }

  public closeAll(): void {
    for (const win of this.windows.values()) {
      if (!win.isDestroyed()) win.close();
    }
    this.windows.clear();
    this.sessions.clear();
  }
}
