import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const root = import.meta.dirname;

export default defineConfig({
  root: path.join(root, 'src', 'renderer'),
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@novafetch/shared': path.resolve(root, '..', '..', 'packages', 'shared', 'src', 'index.ts'),
      '@novafetch/media-core/presets': path.resolve(root, '..', '..', 'packages', 'media-core', 'src', 'presets.ts'),
      '@novafetch/media-core/compatibility': path.resolve(root, '..', '..', 'packages', 'media-core', 'src', 'compatibility.ts'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5179,
    strictPort: true,
  },
  build: {
    outDir: path.join(root, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'chrome130',
  },
});
