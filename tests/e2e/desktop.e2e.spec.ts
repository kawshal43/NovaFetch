import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { startLocalTestServer, type LocalTestServerHandle } from '../integration/local-test-server.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const MAIN_CJS = path.join(REPO_ROOT, 'apps', 'desktop', 'dist-electron', 'main.cjs');
const FFMPEG_PATH = path.join(REPO_ROOT, 'resources', 'engines', 'win-x64', 'ffmpeg.exe');
const SCREENSHOTS_DIR = path.join(REPO_ROOT, 'release', 'screenshots');
const EXT_POPUP_HTML = path.join(REPO_ROOT, 'release', 'chrome-extension-unpacked', 'popup.html');

fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

async function launchApp(userDataDir: string, downloadDir: string, extraArgs: string[] = []): Promise<{ app: ElectronApplication; page: Page }> {
  const launchEnv: Record<string, string | undefined> = {
    ...process.env,
    NOVAFETCH_TEST_USER_DATA: userDataDir,
    NOVAFETCH_TEST_DOWNLOAD_DIR: downloadDir,
    NOVAFETCH_IPC_DESCRIPTOR: path.join(userDataDir, 'ipc.json'),
  };
  delete launchEnv.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [MAIN_CJS, ...extraArgs],
    env: launchEnv as Record<string, string>,
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="status-bar"]', { timeout: 25000 });
  return { app, page };
}

test.describe('NovaFetch Desktop Electron E2E & Visual QA', () => {
  let workDir = '';
  let userDataDir = '';
  let downloadDir = '';
  let server: LocalTestServerHandle;

  test.beforeAll(async () => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novafetch-e2e-'));
    userDataDir = path.join(workDir, 'userdata');
    downloadDir = path.join(workDir, 'downloads');
    server = await startLocalTestServer(FFMPEG_PATH, workDir);
  });

  test.afterAll(async () => {
    if (server) await server.close();
    if (workDir) {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {}
    }
  });

  test('verifies Electron security sandbox, themes, real download, details, converter, settings persistence, scaling & screenshots', async () => {
    const consoleErrors: string[] = [];
    let activeApp: ElectronApplication | null = null;
    try {
    const { app, page } = await launchApp(userDataDir, downloadDir);
    activeApp = app;
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // 1. Security checks inside renderer sandbox
    const secCheck = await page.evaluate(() => ({
      hasRequire: typeof (window as unknown as Record<string, unknown>).require !== 'undefined',
      hasProcess: typeof (window as unknown as Record<string, unknown>).process !== 'undefined',
      hasBridge: typeof window.novafetch === 'object',
    }));
    expect(secCheck.hasRequire).toBe(false);
    expect(secCheck.hasProcess).toBe(false);
    expect(secCheck.hasBridge).toBe(true);

    // Wait for async engine health & hardware probe to populate
    await expect(page.getByTestId('status-bar')).toContainText(/Engines:\s*6\/6/, { timeout: 30000 });

    // 2. Capture Light theme empty state
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('select-theme').selectOption('light');
    await page.getByTestId('nav-all').click();
    await expect(page.getByTestId('empty-downloads-state')).toBeVisible();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '01-empty-state-light.png') });

    // 3. Switch to Dark theme & capture empty state
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('select-theme').selectOption('dark');
    await page.getByTestId('nav-all').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '02-empty-state-dark.png') });

    // 4. Test New Download dialog — error state first (404)
    await page.getByTestId('btn-new-download').click();
    await expect(page.getByTestId('new-download-modal')).toBeVisible();
    await page.getByTestId('input-new-download-url').fill(`${server.baseUrl}/files/not-found.bin`);
    await page.getByTestId('btn-analyze-url').click();
    await expect(page.getByTestId('new-download-modal')).toContainText('404', { timeout: 15000 });

    // 5. Analyze real downloadable media file and capture modal screenshot
    await page.getByTestId('input-new-download-url').fill(`${server.baseUrl}/files/video.mp4`);
    await page.getByTestId('btn-analyze-url').click();
    await expect(page.getByTestId('new-download-modal')).toContainText('video.mp4', { timeout: 15000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '03-new-download-dialog.png') });

    // Confirm download and wait for real aria2 completion
    await page.getByTestId('btn-confirm-download').click();
    await expect(page.getByTestId('new-download-modal')).toBeHidden();
    await expect(page.locator('tbody tr').first()).toContainText(/completed/i, { timeout: 30000 });

    // Also download Sinhala filename payload to verify Unicode UI rendering
    await page.getByTestId('btn-new-download').click();
    await page.getByTestId('input-new-download-url').fill(`${server.baseUrl}/files/sinhala-video`);
    await page.getByTestId('btn-analyze-url').click();
    await expect(page.getByTestId('new-download-modal')).toContainText('සිංහල', { timeout: 15000 });
    await page.getByTestId('btn-confirm-download').click();
    await expect(page.locator('tbody tr')).toHaveCount(2, { timeout: 15000 });
    await expect(page.locator('tbody')).toContainText('සිංහල', { timeout: 25000 });
    await expect(page.locator('tbody tr').first()).toContainText(/completed/i, { timeout: 30000 });

    // Open Details Drawer on first row, verify Status badge does NOT overlap Actions icons, and capture screenshot
    await page.locator('tbody tr').first().click();
    await expect(page.getByTestId('download-details-drawer')).toBeVisible();
    await page.waitForTimeout(300);
    const noOverlap = await page.evaluate(() => {
      const row = document.querySelector('tbody tr');
      if (!row) return false;
      const cells = row.querySelectorAll('td');
      const statusBadge = cells[4]?.querySelector('span')?.getBoundingClientRect();
      const firstBtn = cells[5]?.querySelector('button')?.getBoundingClientRect();
      if (!statusBadge || !firstBtn) return false;
      return statusBadge.right <= firstBtn.left + 1;
    });
    expect(noOverlap).toBe(true);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '04-downloads-and-details.png') });

    // 6. Overview screen screenshot
    await page.getByTestId('nav-overview').click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '05-overview-dashboard.png') });

    // 7. Standalone Media Converter real conversion test & screenshot
    await page.getByTestId('nav-converter').click();
    await expect(page.getByTestId('converter-view')).toBeVisible();
    const convOutDir = path.join(workDir, 'converted-out');
    await page.evaluate(
      async ({ inputPath, outputDir }) => {
        await window.novafetch.converter.enqueue({
          inputPath,
          outputDir,
          options: {
            mode: 'custom',
            presetId: 'max-compatibility',
            outputFormat: 'mp4',
            videoCodec: 'h264',
            audioCodec: 'aac',
            fastStart: true,
            hardwareAccel: 'auto',
            allowCpuFallback: true,
            keepOriginal: true,
          },
        });
      },
      { inputPath: server.files.videoMp4Path, outputDir: convOutDir },
    );
    await expect(page.getByTestId('converter-view')).toContainText(/completed/i, { timeout: 30000 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '06-converter-workspace.png') });

    // 8. Settings screen screenshot
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('settings-view')).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '07-settings-screen.png') });

    // 9. Diagnostics & GPU encoder table screenshot
    await page.getByTestId('nav-diagnostics').click();
    await expect(page.getByTestId('diagnostics-view')).toBeVisible();
    await expect(page.getByTestId('diagnostics-view')).toContainText('libx264');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '08-diagnostics-gpu-probe.png') });

    // 10. Small window viewport (1024x640) layout & zero-overflow check
    await page.getByTestId('nav-all').click();
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.waitForTimeout(250);
    const overflowCheck = await page.evaluate(() => ({
      docScrollW: document.documentElement.scrollWidth,
      docClientW: document.documentElement.clientWidth,
    }));
    expect(overflowCheck.docScrollW).toBeLessThanOrEqual(overflowCheck.docClientW + 2);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '09-small-window-1024x640.png') });

    await app.close();
    activeApp = null;

    // 11. Restart Electron app to verify SQLite persistence of downloads + Dark theme + 125% scaling
    const restarted = await launchApp(userDataDir, downloadDir, ['--force-device-scale-factor=1.25']);
    activeApp = restarted.app;
    const rPage = restarted.page;
    const isDark = await rPage.evaluate(() => document.documentElement.classList.contains('dark'));
    expect(isDark).toBe(true);
    await expect(rPage.locator('tbody tr')).toHaveCount(2, { timeout: 15000 });
    await rPage.waitForTimeout(250);
    await rPage.screenshot({ path: path.join(SCREENSHOTS_DIR, '10-persisted-after-restart-125pct.png') });
    await restarted.app.close();
    activeApp = null;

    expect(consoleErrors).toEqual([]);
    } finally {
      if (activeApp) await activeApp.close().catch(() => {});
    }
  });

  test('renders Chrome extension popup cleanly and captures popup screenshot', async () => {
    // Load the real built popup.html inside an Electron BrowserWindow preview with mocked chrome.* stubs for visual inspection
    const { app, page } = await launchApp(path.join(workDir, 'popup-preview'), downloadDir);
    const popupHtml = fs.readFileSync(EXT_POPUP_HTML, 'utf8');
    const popupCss = fs.readFileSync(path.join(path.dirname(EXT_POPUP_HTML), 'popup.css'), 'utf8');
    const iconB64 = fs.readFileSync(path.join(path.dirname(EXT_POPUP_HTML), 'icons', 'icon-32.png')).toString('base64');

    await page.setViewportSize({ width: 380, height: 460 });
    const inlineHtml = popupHtml
      .replace('<link rel="stylesheet" href="popup.css" />', `<style>${popupCss}</style>`)
      .replace('src="icons/icon-32.png"', `src="data:image/png;base64,${iconB64}"`)
      .replace('<script src="popup.js" type="module"></script>', '');

    await page.setContent(inlineHtml);
    await page.evaluate(() => {
      document.getElementById('current-site')!.textContent = 'media.example.org';
      const st = document.getElementById('desktop-status')!;
      st.textContent = 'Desktop Connected';
      st.className = 'nf-status-pill connected';
      document.getElementById('count-video')!.textContent = '2';
      document.getElementById('list-video')!.innerHTML = `
        <div class="nf-item"><div class="nf-item-info"><div class="nf-item-name">master-1080p.m3u8</div><div class="nf-item-meta">STREAM · Size unknown · network</div></div><button class="nf-btn nf-btn-primary nf-btn-xs">Download</button></div>
        <div class="nf-item"><div class="nf-item-info"><div class="nf-item-name">intro-clip.mp4</div><div class="nf-item-meta">VIDEO · 14.2 MB · dom</div></div><button class="nf-btn nf-btn-primary nf-btn-xs">Download</button></div>
      `;
      document.getElementById('count-audio')!.textContent = '1';
      document.getElementById('list-audio')!.innerHTML = `
        <div class="nf-item"><div class="nf-item-info"><div class="nf-item-name">podcast-episode.mp3</div><div class="nf-item-meta">AUDIO · 8.6 MB · network</div></div><button class="nf-btn nf-btn-primary nf-btn-xs">Download</button></div>
      `;
      document.getElementById('count-file')!.textContent = '0';
      document.getElementById('list-file')!.innerHTML = `<div class="nf-empty">No direct downloadable files detected.</div>`;
      (document.getElementById('btn-download-all') as HTMLButtonElement).disabled = false;
      (document.getElementById('chk-floating') as HTMLInputElement).checked = true;
    });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '11-extension-popup.png') });
    await app.close();
  });

  test('positions Chrome extension floating button accurately on Reels and scrolled players under hostile CSS', async () => {
    const { app } = await launchApp(path.join(workDir, 'floating-btn-verify'), downloadDir);
    try {
      const contentScriptJs = fs.readFileSync(
        path.join(REPO_ROOT, 'release', 'chrome-extension-unpacked', 'content-script.js'),
        'utf8',
      );
      // Open a clean isolated BrowserWindow (separate from NovaFetch's CSP-hardened renderer) to simulate a live website
      const winPromise = app.waitForEvent('window');
      await app.evaluate(({ BrowserWindow }) => {
        const w = new BrowserWindow({ width: 1280, height: 800, show: false });
        void w.loadURL('about:blank');
      });
      const page = await winPromise;
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.setContent(`<!doctype html>
        <html>
          <head>
            <style>
              * { box-sizing: border-box; }
              body { margin: 0; height: 2600px; background: #0b0b0c; font-family: cursive; font-size: 36px; color: red; }
              div { position: static !important; padding: 24px; }
              .reels-modal {
                position: fixed !important;
                inset: 56px 0 0 0;
                padding: 0 !important;
                display: flex;
                justify-content: center;
                align-items: center;
                background: #000;
              }
              #reel-video {
                width: 360px;
                height: 640px;
                background: #1e293b;
                display: block;
              }
              #hidden-preloaded-video {
                width: 360px;
                height: 640px;
                display: none;
              }
            </style>
          </head>
          <body>
            <div class="reels-modal">
              <video id="reel-video" src="https://example.com/reel.mp4"></video>
              <video id="hidden-preloaded-video" src="https://example.com/next-reel.mp4"></video>
            </div>
          </body>
        </html>`);

      // Stub minimal chrome.* APIs required by content-script.js
      await page.evaluate(() => {
        (window as unknown as Record<string, unknown>).chrome = {
          runtime: {
            id: 'fihfdnnodmambpgbhjcnhljleejcddha',
            sendMessage: async (msg: { type?: string }) => {
              if (msg?.type === 'GET_SETTINGS') {
                return { ok: true, settings: { floatingButtonEnabled: true, excludedSites: [] } };
              }
              return { ok: true };
            },
            onMessage: { addListener: () => {} },
          },
          storage: {
            onChanged: { addListener: () => {}, removeListener: () => {} },
          },
        };
      });

      await page.addScriptTag({ content: contentScriptJs });
      await page.waitForTimeout(450);

      const metrics = await page.evaluate(() => {
        const videoRect = document.getElementById('reel-video')!.getBoundingClientRect();
        const overlays = Array.from(document.querySelectorAll<HTMLElement>('[data-novafetch-overlay="true"]')).map((el) => {
          const cs = window.getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return {
            tagName: el.tagName.toLowerCase(),
            position: cs.position,
            display: cs.display,
            zIndex: cs.zIndex,
            top: r.top,
            left: r.left,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          };
        });
        return {
          videoRect: {
            top: videoRect.top,
            left: videoRect.left,
            right: videoRect.right,
            bottom: videoRect.bottom,
            width: videoRect.width,
            height: videoRect.height,
          },
          overlays,
        };
      });

      // Exactly 2 overlay hosts created (one per <video>), ONLY 1 visible (hidden preloaded video stays display:none!)
      expect(metrics.overlays).toHaveLength(2);
      const visible = metrics.overlays.filter((o) => o.display !== 'none');
      const hidden = metrics.overlays.filter((o) => o.display === 'none');
      expect(visible).toHaveLength(1);
      expect(hidden).toHaveLength(1);

      const pill = visible[0]!;
      expect(pill.tagName).toBe('novafetch-overlay');
      expect(pill.position).toBe('fixed');
      expect(Number(pill.zIndex)).toBeGreaterThanOrEqual(2147483640);
      expect(pill.width).toBeGreaterThan(80);
      expect(pill.height).toBeGreaterThan(20);
      // Must sit in the top-right corner of the vertical Reel video, NOT bottom-left of viewport!
      expect(Math.abs(pill.top - (metrics.videoRect.top + 10))).toBeLessThanOrEqual(4);
      expect(pill.left).toBeGreaterThan(metrics.videoRect.left + 120);
      expect(pill.right).toBeLessThanOrEqual(metrics.videoRect.right + 2);
      expect(pill.bottom).toBeLessThan(metrics.videoRect.top + 80);

      // Also verify scrolled landscape player in a fresh isolated window tracks the video smoothly on scroll
      const win2Promise = app.waitForEvent('window');
      await app.evaluate(({ BrowserWindow }) => {
        const w = new BrowserWindow({ width: 1280, height: 800, show: false });
        void w.loadURL('about:blank');
      });
      const page2 = await win2Promise;
      await page2.setViewportSize({ width: 1280, height: 800 });
      await page2.setContent(`<!doctype html>
        <html>
          <head>
            <style>
              body { margin: 0; height: 3000px; background: #111; }
              #scrolled-video { margin: 900px 0 0 180px; width: 640px; height: 360px; display: block; background: #222; }
            </style>
          </head>
          <body>
            <video id="scrolled-video" src="https://example.com/clip.mp4"></video>
          </body>
        </html>`);
      await page2.evaluate(() => {
        (window as unknown as Record<string, unknown>).chrome = {
          runtime: {
            id: 'fihfdnnodmambpgbhjcnhljleejcddha',
            sendMessage: async (msg: { type?: string }) => {
              if (msg?.type === 'GET_SETTINGS') {
                return { ok: true, settings: { floatingButtonEnabled: true, excludedSites: [] } };
              }
              return { ok: true };
            },
            onMessage: { addListener: () => {} },
          },
          storage: {
            onChanged: { addListener: () => {}, removeListener: () => {} },
          },
        };
      });
      await page2.addScriptTag({ content: contentScriptJs });
      await page2.waitForTimeout(150);
      await page2.evaluate(() => window.scrollTo(0, 800));
      await page2.waitForTimeout(250);

      const scrolledMetrics = await page2.evaluate(() => {
        const videoRect = document.getElementById('scrolled-video')!.getBoundingClientRect();
        const overlay = document.querySelector<HTMLElement>('[data-novafetch-overlay="true"]')!;
        const cs = window.getComputedStyle(overlay);
        const r = overlay.getBoundingClientRect();
        return {
          videoTop: videoRect.top,
          videoRight: videoRect.right,
          display: cs.display,
          position: cs.position,
          top: r.top,
          right: r.right,
        };
      });
      expect(scrolledMetrics.display).toBe('block');
      expect(scrolledMetrics.position).toBe('fixed');
      expect(Math.abs(scrolledMetrics.top - (scrolledMetrics.videoTop + 10))).toBeLessThanOrEqual(4);
      expect(scrolledMetrics.right).toBeLessThanOrEqual(scrolledMetrics.videoRight + 2);
      expect(scrolledMetrics.right).toBeGreaterThan(scrolledMetrics.videoRight - 30);
    } finally {
      await app.close().catch(() => {});
    }
  });
});
