import type { Place } from '../weather/types';
import { placeLabel, type SearchPhase } from './search';

interface PanelProps {
  phase: SearchPhase;
  results: Place[];
  onPick: (p: Place) => void;
  onRetry: () => void;
}

/** The results area under the search box: one state per phase. Plain function of its props, so it is easy to test. */
export function SearchPanel({ phase, results, onPick, onRetry }: PanelProps) {
  switch (phase) {
    case 'hidden':
      return null;
    case 'offline':
      return <p class="hint" role="status">Search needs a connection. Reconnect and try again.</p>;
    case 'loading':
      return <p class="hint" role="status">Searching…</p>;
    case 'error':
      return (
        <div class="card status" role="alert">
          <p class="status-title">Search took a coffee break</p>
          <p class="muted">We could not search just now. Check your connection and try again.</p>
          <button type="button" class="btn" onClick={onRetry}>Try again</button>
        </div>
      );
    case 'empty':
      return <p class="hint">No US matches. Try a nearby city or a 5-digit ZIP.</p>;
    case 'results':
      return (
        <ul class="sresults" aria-label="Search results">
          {results.map((p, i) => (
            <li key={`${i}:${p.lat},${p.lon}`}>
              <button type="button" onClick={() => onPick(p)}>
                <span class="nm">{placeLabel(p)}</span>
                {p.county ? <span class="ds">{p.county}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      );
  }
}
