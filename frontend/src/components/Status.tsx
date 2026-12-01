export function Loading({ what }: { what: string }) {
  return (
    <div class="card status" role="status">
      <p class="status-title">Loading {what}…</p>
    </div>
  );
}

export function RetryCard({ onRetry, online = true }: { onRetry: () => void; online?: boolean }) {
  if (!online) {
    return (
      <div class="card status" role="status">
        <p class="status-title">You're offline</p>
        <p class="muted">There is no saved forecast for this place yet. It will load when you are back online. Alerts could not be checked.</p>
        <button type="button" class="btn" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  return (
    <div class="card status" role="alert">
      <p class="status-title">The forecast took a coffee break</p>
      <p class="muted">We could not load it just now. Check your connection and try again.</p>
      <button type="button" class="btn" onClick={onRetry}>Try again</button>
    </div>
  );
}
