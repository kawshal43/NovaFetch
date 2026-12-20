import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const root = import.meta.dirname;

const PROD_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self';";

function injectProductionCsp(): Plugin {
  return {
    name: 'novafetch-prod-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${PROD_CSP}" />`,
      );
    },
  };
}

export default defineConfig({
  root: path.join(root, 'src', 'renderer'),
  base: './',
  plugins: [react(), tailwindcss(), injectProductionCsp()],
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
