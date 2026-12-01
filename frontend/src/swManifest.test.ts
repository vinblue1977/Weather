import { describe, expect, it } from 'vitest';

import { buildId, isPrecached, precacheList, stampWorker } from './swManifest';

const hash = (t: string) =>
  [...t]
    .reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2 ** 32, 7)
    .toString(16)
    .padStart(16, '0');

describe('precacheList', () => {
  it('lists the shell with absolute paths, sorted, without the worker, maps or .woff copies', () => {
    expect(precacheList(['sw.js', 'index.html', 'assets/b.js', 'assets/a.css', 'assets/f.woff2', 'assets/f.woff', 'assets/b.js.map', 'icon-192.png', 'manifest.webmanifest', 'assets\\c.js'])).toEqual([
      '/assets/a.css',
      '/assets/b.js',
      '/assets/c.js',
      '/assets/f.woff2',
      '/icon-192.png',
      '/index.html',
      '/manifest.webmanifest',
    ]);
  });
  it('isPrecached rejects only what must not be cached', () => {
    expect(isPrecached('/sw.js')).toBe(false);
    expect(isPrecached('/assets/x.woff')).toBe(false);
    expect(isPrecached('/assets/x.woff2')).toBe(true);
  });
});

describe('buildId', () => {
  const a = { '/index.html': 'aaa', '/assets/x.js': 'bbb' };
  it('is stable regardless of key order, and 12 characters', () => {
    expect(buildId(a, hash)).toBe(buildId({ '/assets/x.js': 'bbb', '/index.html': 'aaa' }, hash));
    expect(buildId(a, hash)).toHaveLength(12);
  });
  it('changes when a file changes or is added', () => {
    const id = buildId(a, hash);
    expect(buildId({ ...a, '/index.html': 'changed' }, hash)).not.toBe(id);
    expect(buildId({ ...a, '/new.js': 'x' }, hash)).not.toBe(id);
  });
});

describe('stampWorker', () => {
  const src = "// x\nconst BUILD = 'dev';\nconst PRECACHE = [];\nrest();\n";
  it('fills both placeholders and leaves the rest alone', () => {
    expect(stampWorker(src, 'abc123', ['/a', '/b'])).toBe('// x\nconst BUILD = "abc123";\nconst PRECACHE = ["/a","/b"];\nrest();\n');
  });
  it('fails the build if the placeholders are missing, instead of shipping a worker with no shell', () => {
    expect(() => stampWorker('const BUILD = 1;', 'x', [])).toThrow();
  });
});
