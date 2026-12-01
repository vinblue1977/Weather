/** Build-time helpers for the service worker's shell cache. Pure, so they are tested without a build. */

/** Files that never go in the shell cache: the worker itself, source maps, and the older `.woff` copies (every browser with a service worker reads `.woff2`). */
export function isPrecached(path: string): boolean {
  if (path === '/sw.js') return false;
  return !/\.(map|woff)$/.test(path) && !path.endsWith('.DS_Store');
}

/** The URL paths to cache, sorted, from the files in the build folder (paths relative to it, any separator). */
export function precacheList(files: string[]): string[] {
  return files
    .map((f) => `/${f.replaceAll('\\', '/').replace(/^\/+/, '')}`)
    .filter(isPrecached)
    .sort();
}

/** A short ID for this build: it changes whenever any cached file's name or content changes. `digests` maps path to a content hash. */
export function buildId(digests: Record<string, string>, hash: (text: string) => string): string {
  const lines = Object.keys(digests)
    .sort()
    .map((p) => `${p}\0${digests[p]}`);
  return hash(lines.join('\n')).slice(0, 12);
}

/** Writes the build ID and file list into the worker's two placeholder lines. */
export function stampWorker(source: string, id: string, paths: string[]): string {
  if (!/^const BUILD = .*$/m.test(source) || !/^const PRECACHE = .*$/m.test(source)) throw new Error('sw.js lost its build placeholders');
  return source
    .replace(/^const BUILD = .*$/m, () => `const BUILD = ${JSON.stringify(id)};`)
    .replace(/^const PRECACHE = .*$/m, () => `const PRECACHE = ${JSON.stringify(paths)};`);
}
