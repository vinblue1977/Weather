import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { REFRESH_MS, startRefresh, type Visibility } from './refresh';

function fakeDoc(state: DocumentVisibilityState = 'visible') {
  let handler: (() => void) | null = null;
  const doc: Visibility & { set(s: DocumentVisibilityState): void } = {
    visibilityState: state,
    addEventListener: (_t, fn) => void (handler = fn),
    removeEventListener: () => void (handler = null),
    set(s) {
      doc.visibilityState = s;
      handler?.();
    },
  };
  return { doc, hasHandler: () => handler !== null };
}

describe('startRefresh', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs on open and every five minutes while visible', () => {
    const run = vi.fn();
    startRefresh(run, fakeDoc().doc);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(REFRESH_MS);
    expect(run).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(REFRESH_MS * 2);
    expect(run).toHaveBeenCalledTimes(4);
  });

  it('pauses while hidden and refetches when visible again', () => {
    const run = vi.fn();
    const { doc } = fakeDoc();
    startRefresh(run, doc);
    doc.set('hidden');
    vi.advanceTimersByTime(REFRESH_MS * 3);
    expect(run).toHaveBeenCalledTimes(1);
    doc.set('visible');
    expect(run).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(REFRESH_MS);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('does not start the timer when opened hidden', () => {
    const run = vi.fn();
    startRefresh(run, fakeDoc('hidden').doc);
    vi.advanceTimersByTime(REFRESH_MS * 2);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('refreshes when the network comes back (only while visible), and stops listening on stop', () => {
    const online: { fire: (() => void) | null } = { fire: null };
    const win = { addEventListener: (_t: 'online', fn: () => void) => void (online.fire = fn), removeEventListener: () => void (online.fire = null) };
    const run = vi.fn();
    const { doc } = fakeDoc();
    const stop = startRefresh(run, doc, REFRESH_MS, win);
    online.fire?.();
    expect(run).toHaveBeenCalledTimes(2);
    doc.visibilityState = 'hidden';
    online.fire?.();
    expect(run).toHaveBeenCalledTimes(2);
    stop();
    expect(online.fire).toBeNull();
  });

  it('stops completely', () => {
    const run = vi.fn();
    const { doc, hasHandler } = fakeDoc();
    const stop = startRefresh(run, doc);
    stop();
    expect(hasHandler()).toBe(false);
    vi.advanceTimersByTime(REFRESH_MS * 2);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
