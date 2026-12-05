import { fileURLToPath, URL } from 'node:url';
import path from 'node:path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'expo/build/async-require/setup.js': path.resolve('./vitest.expo-setup.js'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: ['.expo/**', 'node_modules/**'],
  },
});
