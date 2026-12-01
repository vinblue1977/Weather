import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

import { stampServiceWorker } from './stamp-sw.mjs';
import { buildId, precacheList, stampWorker } from './src/swManifest.ts';

export default defineConfig({
  plugins: [preact(), stampServiceWorker({ buildId, precacheList, stampWorker })],
});
