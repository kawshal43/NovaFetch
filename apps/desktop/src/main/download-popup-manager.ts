import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow } from 'electron';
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

  public openSinglePopup(item: DownloadPopupItem): { popupId: string } {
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

  private spawnWindow(session: DownloadPopupSession, width: number, height: number, title: string): void {
    const offset = (this.staggerIndex % 5) * 28;
    this.staggerIndex++;

    const win = new BrowserWindow({
      width,
      height,
      minWidth: 460,
      minHeight: 300,
      title,
      icon: this.opts.iconPath && fs.existsSync(this.opts.iconPath) ? this.opts.iconPath : undefined,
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

    // Stagger concurrent single-download popup windows slightly so each is visible
    const bounds = win.getBounds();
    win.setPosition(bounds.x + offset, bounds.y + offset);

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, targetUrl) => {
      if (this.opts.devServerUrl && targetUrl.startsWith(this.opts.devServerUrl)) return;
      if (targetUrl.startsWith('file://')) return;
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

    if (this.opts.devServerUrl) {
      const sep = this.opts.devServerUrl.includes('?') ? '&' : '?';
      void win.loadURL(`${this.opts.devServerUrl}${sep}popup=${encodeURIComponent(session.id)}`);
    } else {
      void win.loadFile(this.opts.prodHtmlPath, { query: { popup: session.id } });
    }
  }

  public closeAll(): void {
    for (const win of this.windows.values()) {
      if (!win.isDestroyed()) win.close();
    }
    this.windows.clear();
    this.sessions.clear();
  }
}
