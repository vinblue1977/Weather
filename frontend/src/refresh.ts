export const REFRESH_MS = 5 * 60 * 1000;

/** The bits of `document` the refresher needs, so tests can fake it. */
export interface Visibility {
  visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', fn: () => void): void;
  removeEventListener(type: 'visibilitychange', fn: () => void): void;
}

/**
 * Runs `run` now, whenever the page becomes visible again, and every `intervalMs` while it is visible.
 * Returns a function that stops everything.
 */
export function startRefresh(run: () => void, doc: Visibility = document, intervalMs: number = REFRESH_MS): () => void {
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
  doc.addEventListener('visibilitychange', onChange);
  run();
  if (doc.visibilityState === 'visible') startTimer();
  return () => {
    stopTimer();
    doc.removeEventListener('visibilitychange', onChange);
  };
}
