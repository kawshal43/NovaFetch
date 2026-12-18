/**
 * Launches the REAL packaged Windows executable (apps/desktop/release-out/win-unpacked/NovaFetch.exe)
 * outside the development server, verifies all 6 bundled engines resolve from process.resourcesPath,
 * performs an actual HTTP download + real FFmpeg conversion, and exits cleanly.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { startLocalTestServer } from '../tests/integration/local-test-server.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const PACKAGED_EXE = path.join(REPO_ROOT, 'apps', 'desktop', 'release-out', 'win-unpacked', 'NovaFetch.exe');
const FFMPEG_PATH = path.join(REPO_ROOT, 'apps', 'desktop', 'release-out', 'win-unpacked', 'resources', 'engines', 'win-x64', 'ffmpeg.exe');

async function main() {
  if (!fs.existsSync(PACKAGED_EXE)) {
    throw new Error(`Packaged executable not found at ${PACKAGED_EXE}`);
  }
  console.log(`Verifying packaged executable: ${PACKAGED_EXE}`);

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novafetch-pkg-verify-'));
  const userDataDir = path.join(workDir, 'userdata');
  const downloadDir = path.join(workDir, 'downloads');
  const server = await startLocalTestServer(FFMPEG_PATH, workDir);

  let app = null;
  try {
    const launchEnv = {
      ...process.env,
      NOVAFETCH_TEST_USER_DATA: userDataDir,
      NOVAFETCH_TEST_DOWNLOAD_DIR: downloadDir,
      NOVAFETCH_IPC_DESCRIPTOR: path.join(userDataDir, 'ipc.json'),
    };
    delete launchEnv.ELECTRON_RUN_AS_NODE;

    app = await electron.launch({
      executablePath: PACKAGED_EXE,
      env: launchEnv,
    });

    const page = await app.firstWindow();
    await page.waitForSelector('[data-testid="status-bar"]', { timeout: 30000 });

    // Wait for all 6 bundled engines from resources/engines/win-x64 to report healthy
    await page.waitForFunction(
      () => document.querySelector('[data-testid="status-bar"]')?.textContent?.includes('Engines: 6/6'),
      null,
      { timeout: 30000 },
    );

    const enginePaths = await page.evaluate(async () => {
      const health = await window.novafetch.engines.health();
      return health.map((h) => ({ name: h.name, healthy: h.healthy, path: h.path }));
    });
    console.log('Packaged engine health:', JSON.stringify(enginePaths, null, 2));

    for (const eng of enginePaths) {
      if (!eng.healthy) throw new Error(`Packaged engine unhealthy: ${eng.name}`);
      if (!eng.path?.toLowerCase().includes('win-unpacked\\resources\\engines\\win-x64')) {
        throw new Error(`Packaged engine did not resolve from packaged resourcesPath: ${eng.path}`);
      }
    }

    // Perform real download via packaged app
    const dlResult = await page.evaluate(async (url) => {
      const job = await window.novafetch.downloads.enqueue({
        url,
        engine: 'aria2',
        startImmediately: true,
        origin: 'desktop',
      });
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        const cur = await window.novafetch.downloads.get(job.id);
        if (cur?.state === 'completed') return cur;
        if (cur?.state === 'failed') throw new Error(`Download failed: ${cur.errorMessage}`);
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error('Timed out waiting for packaged download');
    }, `${server.baseUrl}/files/video.mp4`);

    console.log('Packaged real download completed:', dlResult.finalPath);
    if (!dlResult.finalPath || !fs.existsSync(dlResult.finalPath)) {
      throw new Error('Packaged downloaded file missing on disk');
    }

    // Perform real conversion via packaged app
    const convResult = await page.evaluate(
      async ({ inputPath, outputDir }) => {
        const job = await window.novafetch.converter.enqueue({
          inputPath,
          outputDir,
          options: {
            mode: 'smart',
            outputFormat: 'mkv',
            hardwareAccel: 'auto',
            allowCpuFallback: true,
            keepOriginal: true,
          },
        });
        const deadline = Date.now() + 30000;
        while (Date.now() < deadline) {
          const list = await window.novafetch.converter.list();
          const cur = list.find((c) => c.id === job.id);
          if (cur?.state === 'completed') return cur;
          if (cur?.state === 'failed') throw new Error(`Conversion failed: ${cur.errorMessage}`);
          await new Promise((r) => setTimeout(r, 250));
        }
        throw new Error('Timed out waiting for packaged conversion');
      },
      { inputPath: dlResult.finalPath, outputDir: path.join(workDir, 'converted') },
    );

    console.log('Packaged real conversion completed:', convResult.outputPath, 'encoder:', convResult.encoderUsed);
    if (!convResult.outputPath || !fs.existsSync(convResult.outputPath)) {
      throw new Error('Packaged converted file missing on disk');
    }

    console.log('PACKAGED_APP_VERIFICATION_PASSED');
  } finally {
    if (app) await app.close().catch(() => {});
    await server.close();
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error('Packaged app verification failed:', err);
  process.exit(1);
});
