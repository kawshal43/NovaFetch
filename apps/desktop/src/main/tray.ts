import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron';
import fs from 'node:fs';
import { APP_BRANDING } from '@novafetch/shared';

export interface TrayActions {
  getWindow: () => BrowserWindow | null;
  onNewDownload: () => void;
  onPauseAll: () => void;
  onResumeAll: () => void;
  onQuit: () => void;
}

export class NovaFetchTray {
  private tray: Tray | null = null;
  private lastActiveCount = -1;

  constructor(private readonly iconPath: string, private readonly actions: TrayActions) {}

  public create(): void {
    if (this.tray) return;
    let icon = fs.existsSync(this.iconPath)
      ? nativeImage.createFromPath(this.iconPath)
      : nativeImage.createEmpty();
    if (process.platform === 'darwin' && !icon.isEmpty()) {
      icon = icon.resize({ width: 18, height: 18 });
    }

    this.tray = new Tray(icon);
    this.tray.setToolTip(APP_BRANDING.displayName);
    this.tray.on('click', () => {
      const win = this.actions.getWindow();
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    });
    this.rebuildMenu(0);
  }

  public rebuildMenu(activeCount: number): void {
    if (!this.tray) return;
    if (activeCount === this.lastActiveCount) return;
    this.lastActiveCount = activeCount;
    this.tray.setToolTip(
      activeCount > 0
        ? `${APP_BRANDING.displayName} (${activeCount} active)`
        : APP_BRANDING.displayName,
    );
    const menu = Menu.buildFromTemplate([
      {
        label: `Open ${APP_BRANDING.name}`,
        click: () => {
          const win = this.actions.getWindow();
          if (win && !win.isDestroyed()) {
            if (win.isMinimized()) win.restore();
            win.show();
            win.focus();
          }
        },
      },
      { label: 'New Download...', click: () => this.actions.onNewDownload() },
      { type: 'separator' },
      { label: 'Pause All Downloads', click: () => this.actions.onPauseAll() },
      { label: 'Resume All Downloads', click: () => this.actions.onResumeAll() },
      { type: 'separator' },
      {
        label: `Quit ${APP_BRANDING.name}`,
        click: () => {
          this.actions.onQuit();
          app.quit();
        },
      },
    ]);
    this.tray.setContextMenu(menu);
  }

  public destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
