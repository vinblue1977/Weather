import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

import { stampServiceWorker } from './stamp-sw.mjs';
import { buildId, precacheList, stampWorker } from './src/swManifest.ts';

export default defineConfig({
  plugins: [preact(), stampServiceWorker({ buildId, precacheList, stampWorker })],
  // The tap-target test reads the real stylesheets as text; other CSS imports stay stubbed.
  test: { css: { include: [/(styles|map)\.css\?raw/] } },
});
