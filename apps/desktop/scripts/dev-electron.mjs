import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createServer } from 'vite';

const desktopDir = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(desktopDir, '..', '..');

const viteServer = await createServer({
  configFile: path.join(desktopDir, 'vite.config.ts'),
});
await viteServer.listen();
const devUrl = `http://127.0.0.1:5179`;
console.log(`Vite renderer listening on ${devUrl}`);

// Build Electron main & preload
await new Promise((resolve, reject) => {
  const b = spawn(process.execPath, [path.join(desktopDir, 'scripts', 'build-electron.mjs')], { stdio: 'inherit' });
  b.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build-electron exited ${code}`))));
});

const electronExe = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(electronExe)) {
  console.log('Electron binary missing; running Electron installer...');
  const installScript = path.join(repoRoot, 'node_modules', 'electron', 'install.js');
  await new Promise((resolve, reject) => {
    const inst = spawn(process.execPath, [installScript], {
      stdio: 'inherit',
      env: {
        ...process.env,
        electron_config_cache: process.env.electron_config_cache || process.env.ELECTRON_CACHE || path.join(repoRoot, '.cache', 'electron'),
      },
    });
    inst.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`electron install exited ${code}`))));
  });
}
const electronEnv = { ...process.env, NOVAFETCH_DEV_URL: devUrl };
delete electronEnv.ELECTRON_RUN_AS_NODE;

const appProc = spawn(electronExe, [path.join(desktopDir, 'dist-electron', 'main.cjs')], {
  stdio: 'inherit',
  env: electronEnv,
});

appProc.on('exit', async (code) => {
  await viteServer.close();
  process.exit(code ?? 0);
});
