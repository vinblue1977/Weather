import { describe, expect, it } from 'vitest';

import { mostReady, nextDelay, playOrder, PLAY_MIN_MS, PLAY_WAIT_MAX_MS, preloadCount } from './playback';

const none = Array<boolean>(12).fill(false);

describe('playback', () => {
  it('orders frames from the current one onward, wrapping', () => {
    expect(playOrder(10, 12)).toEqual([10, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('preloads a batch at a time, adding the next batch once the mounted ones settle', () => {
    expect(preloadCount(none, 0)).toBe(3);
    const first = none.map((_, i) => i < 3);
    expect(preloadCount(first, 0)).toBe(6);
    expect(preloadCount(none.map((_, i) => i < 2), 0)).toBe(3);
    expect(preloadCount(Array<boolean>(12).fill(true), 5)).toBe(12);
    // Counted from the current frame, wrapping.
    expect(preloadCount(none.map((_, i) => i >= 10 || i === 0), 10)).toBe(6);
  });

  it('starts playing once most frames are ready', () => {
    expect(mostReady(none.map((_, i) => i < 9))).toBe(false);
    expect(mostReady(none.map((_, i) => i < 10))).toBe(true);
    expect(mostReady([true, true])).toBe(true);
  });

  it('steps after the minimum time when the next frame is ready, and waits (up to a cap) when it is not', () => {
    expect(nextDelay(0, true)).toBe(PLAY_MIN_MS);
    expect(nextDelay(PLAY_MIN_MS + 50, true)).toBe(0);
    expect(nextDelay(PLAY_MIN_MS, false)).toBe(PLAY_WAIT_MAX_MS - PLAY_MIN_MS);
    expect(nextDelay(PLAY_WAIT_MAX_MS, false)).toBe(0);
  });
});
