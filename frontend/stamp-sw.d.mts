import type { Plugin } from 'vite';

export function stampServiceWorker(helpers: {
  buildId: (digests: Record<string, string>, hash: (text: string) => string) => string;
  precacheList: (files: string[]) => string[];
  stampWorker: (source: string, id: string, paths: string[]) => string;
}): Plugin;
