import path from 'node:path';
import esbuild from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(root, '..', '..');

const workspaceAlias = {
  '@novafetch/shared': path.join(repoRoot, 'packages', 'shared', 'src', 'index.ts'),
  '@novafetch/database': path.join(repoRoot, 'packages', 'database', 'src', 'index.ts'),
  '@novafetch/media-core': path.join(repoRoot, 'packages', 'media-core', 'src', 'index.ts'),
  '@novafetch/download-core': path.join(repoRoot, 'packages', 'download-core', 'src', 'index.ts'),
};

await esbuild.build({
  entryPoints: [path.join(root, 'src', 'main', 'index.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  outfile: path.join(root, 'dist-electron', 'main.cjs'),
  external: ['electron', 'node:sqlite'],
  alias: workspaceAlias,
  sourcemap: true,
});

await esbuild.build({
  entryPoints: [path.join(root, 'src', 'preload', 'index.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  outfile: path.join(root, 'dist-electron', 'preload.cjs'),
  external: ['electron'],
  sourcemap: true,
});

console.log('Built Electron main.cjs and preload.cjs successfully.');
