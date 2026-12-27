import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { localProjectsPlugin } from './src/server/local-projects';
import { mediapipeAssets } from './src/server/mediapipe-assets';
import { gnmAssets } from './src/server/gnm-assets';
import { liveRelay } from './src/server/live-relay';
export default defineConfig({
  resolve: { alias: {
    'mesh-avatar': fileURLToPath(new URL('./packages/runtime/src/index.ts', import.meta.url)),
    'mesh-avatar-element': fileURLToPath(new URL('./packages/element/src/index.ts', import.meta.url)),
  } },
  server: { host: '127.0.0.1' },
  plugins: [react(), localProjectsPlugin(fileURLToPath(new URL('.', import.meta.url))), mediapipeAssets(fileURLToPath(new URL('.', import.meta.url))), gnmAssets(fileURLToPath(new URL('.', import.meta.url))), liveRelay(fileURLToPath(new URL('.', import.meta.url))), {
    name: 'sample-rig',
    resolveId(id) {
      if (id === 'virtual:sample-rig') return '\0sample-rig';
    },
    load(id) {
      if (id === '\0sample-rig') {
        const json = readFileSync(new URL('./samples/miko-qipao/rig.json', import.meta.url), 'utf8');
        return `export default ${json}`;
      }
    },
  }],
  publicDir: 'samples',
  build: { rollupOptions: { input: { editor: 'index.html', stream: 'stream.html', live: 'live.html' } } },
  test: { include: ['tests/**/*.test.ts', 'packages/runtime/tests/**/*.test.ts', 'packages/element/tests/**/*.test.ts', 'packages/react/tests/**/*.test.ts'] },
});
