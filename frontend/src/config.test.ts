import { describe, expect, it } from 'vitest';

import { readConfig } from './config';

const KEY = 'B'.repeat(87);

describe('readConfig', () => {
  it('accepts a bare https origin and a 87-character key, trimming whitespace and a trailing slash', () => {
    expect(readConfig({ VITE_API_ORIGIN: ' https://abc.lambda-url.us-east-2.on.aws/ ', VITE_VAPID_PUBLIC_KEY: ` ${KEY}\n` })).toEqual({
      apiOrigin: 'https://abc.lambda-url.us-east-2.on.aws',
      vapidKey: KEY,
    });
  });

  it('treats missing values as not configured', () => {
    expect(readConfig({})).toEqual({ apiOrigin: null, vapidKey: null });
  });

  it('ignores malformed values instead of failing later', () => {
    const c = readConfig({ VITE_API_ORIGIN: 'http://example.com', VITE_VAPID_PUBLIC_KEY: 'too-short' });
    expect(c).toEqual({ apiOrigin: null, vapidKey: null });
    expect(readConfig({ VITE_API_ORIGIN: 'https://a.example.com/path' }).apiOrigin).toBeNull();
    expect(readConfig({ VITE_VAPID_PUBLIC_KEY: `${KEY}=` }).vapidKey).toBeNull();
  });
});
