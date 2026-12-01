export const REFRESH_MS = 5 * 60 * 1000;

/** The bits of `document` the refresher needs, so tests can fake it. */
export interface Visibility {
  visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', fn: () => void): void;
  removeEventListener(type: 'visibilitychange', fn: () => void): void;
}

/** Where the `online` event comes from (window). */
export interface OnlineEvents {
  addEventListener(type: 'online', fn: () => void): void;
  removeEventListener(type: 'online', fn: () => void): void;
}

/**
 * Runs `run` now, whenever the page becomes visible again, whenever the network comes back, and every `intervalMs` while it is visible.
 * Returns a function that stops everything.
 */
export function startRefresh(run: () => void, doc: Visibility = document, intervalMs: number = REFRESH_MS, win: OnlineEvents | undefined = typeof window === 'undefined' ? undefined : window): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const stopTimer = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const startTimer = () => {
    stopTimer();
    timer = setInterval(run, intervalMs);
  };
  const onChange = () => {
    if (doc.visibilityState === 'visible') {
      run();
      startTimer();
    } else {
      stopTimer();
    }
  };
  const onOnline = () => {
    if (doc.visibilityState === 'visible') run();
  };
  doc.addEventListener('visibilitychange', onChange);
  win?.addEventListener('online', onOnline);
  run();
  if (doc.visibilityState === 'visible') startTimer();
  return () => {
    stopTimer();
    doc.removeEventListener('visibilitychange', onChange);
    win?.removeEventListener('online', onOnline);
  };
}
