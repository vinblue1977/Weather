// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { effectiveStatus } from './placeSearch';

describe('effectiveStatus', () => {
  const base = { status: 'done' as const, settledFor: 'Raleigh', text: 'Raleigh', enabled: true };

  it('shows the settled status only for the text it was fetched for', () => {
    expect(effectiveStatus(base)).toBe('done');
    expect(effectiveStatus({ ...base, status: 'error' })).toBe('error');
    expect(effectiveStatus({ ...base, text: 'Raleig' })).toBe('loading');
    expect(effectiveStatus({ ...base, status: 'idle', settledFor: null })).toBe('loading');
  });

  it('is idle when disabled (offline or a place is picked) or the text is not searchable', () => {
    expect(effectiveStatus({ ...base, enabled: false })).toBe('idle');
    expect(effectiveStatus({ ...base, text: 'R' })).toBe('idle');
  });
});
