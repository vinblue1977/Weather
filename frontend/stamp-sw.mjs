import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/**
 * Vite plugin: after the build, stamps dist/sw.js with this build's ID and file list, so every deploy gets its own
 * shell cache. The pure helpers (src/swManifest.ts, unit tested) are passed in.
 * Plain JavaScript because the frontend has no Node type definitions for tsc to check this file against.
 */
export function stampServiceWorker({ buildId, precacheList, stampWorker }) {
  let outDir = '';
  return {
    name: 'stamp-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle() {
      const sha = (data) => createHash('sha256').update(data).digest('hex');
      const paths = precacheList(walk(outDir).map((f) => relative(outDir, f)));
      const digests = Object.fromEntries(paths.map((p) => [p, sha(readFileSync(join(outDir, p)))]));
      const file = join(outDir, 'sw.js');
      writeFileSync(file, stampWorker(readFileSync(file, 'utf8'), buildId(digests, sha), paths));
    },
  };
}
