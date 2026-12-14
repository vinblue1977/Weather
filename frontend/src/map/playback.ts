/**
 * Radar playback rules, kept pure so they can be tested without a map.
 * Play first preloads the frames a few at a time (the radar server never sees every frame at once), then steps to the
 * next frame only once its tiles are ready, with a minimum time on each frame and a cap on the wait for a slow one.
 */

/** Least time a frame stays up while playing. */
export const PLAY_MIN_MS = 700;
/** Longest wait for the next frame's tiles before stepping on anyway, so a failed tile cannot stall playback. */
export const PLAY_WAIT_MAX_MS = 3000;
/** Longest the "Loading frames…" state lasts before playback starts with whatever has loaded. */
export const PRELOAD_MAX_MS = 10_000;
/** Playback starts once this many frames (of 12) are ready. */
export const PRELOAD_MOST = 10;
/** Frames added to the preload at a time (at most about this many frames' tiles are in flight). */
export const PRELOAD_STEP = 3;

/** Frame indexes from `current` forward, wrapping: the order playback will need them. */
export function playOrder(current: number, count: number): number[] {
  return Array.from({ length: count }, (_, k) => (current + k) % count);
}

/**
 * How many frames (in `playOrder`) should be mounted: a first batch, then another batch each time every one mounted
 * so far has settled. `ready[i]` is true once frame i's tiles have all loaded or failed.
 */
export function preloadCount(ready: readonly boolean[], current: number, step = PRELOAD_STEP): number {
  const order = playOrder(current, ready.length);
  let n = Math.min(step, order.length);
  while (n < order.length && order.slice(0, n).every((i) => ready[i])) n = Math.min(n + step, order.length);
  return n;
}

/** Has enough of the frames loaded to start playing? */
export function mostReady(ready: readonly boolean[], most = PRELOAD_MOST): boolean {
  return ready.filter(Boolean).length >= Math.min(most, ready.length);
}

/** How long to wait before stepping to the next frame, given how long this one has been up and whether the next is ready. */
export function nextDelay(elapsedMs: number, nextReady: boolean): number {
  return Math.max(0, (nextReady ? PLAY_MIN_MS : PLAY_WAIT_MAX_MS) - elapsedMs);
}
