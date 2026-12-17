import { defineConfig } from 'vitest/config';
import path from 'node:path';

const root = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: {
      '@novafetch/shared': path.join(root, 'packages/shared/src/index.ts'),
      '@novafetch/database': path.join(root, 'packages/database/src/index.ts'),
      '@novafetch/media-core': path.join(root, 'packages/media-core/src/index.ts'),
      '@novafetch/download-core': path.join(root, 'packages/download-core/src/index.ts'),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.ts'],
          testTimeout: 30000,
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.test.ts'],
          testTimeout: 180000,
          hookTimeout: 120000,
          fileParallelism: false,
        },
      },
    ],
  },
});
