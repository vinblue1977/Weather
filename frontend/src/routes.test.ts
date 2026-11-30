import { describe, expect, it } from 'vitest';

import { activeTab } from './routes';

describe('activeTab', () => {
  it('maps hashes to tabs and falls back to Today', () => {
    expect(activeTab('#/')).toBe('#/');
    expect(activeTab('#/map')).toBe('#/map');
    expect(activeTab('#/cities/add')).toBe('#/cities');
    expect(activeTab('#/alerts')).toBe('#/alerts');
    expect(activeTab('#/nope')).toBe('#/');
    expect(activeTab('#/mapping')).toBe('#/');
    expect(activeTab('#/alerts-archive')).toBe('#/');
    expect(activeTab('#/map?layer=snow')).toBe('#/map');
    expect(activeTab('')).toBe('#/');
  });
});
