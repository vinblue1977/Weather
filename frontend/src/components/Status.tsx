export function Loading({ what }: { what: string }) {
  return (
    <div class="card status" role="status">
      <p class="status-title">Loading {what}…</p>
    </div>
  );
}

export function RetryCard({ onRetry }: { onRetry: () => void }) {
  return (
    <div class="card status" role="alert">
      <p class="status-title">The forecast took a coffee break</p>
      <p class="muted">We could not load it just now. Check your connection and try again.</p>
      <button type="button" class="btn" onClick={onRetry}>Try again</button>
    </div>
  );
}
