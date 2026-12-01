import { usePlaceSearch } from '../placeSearch';
import type { Place } from '../weather/types';
import { searchPhase } from './search';
import { SearchPanel } from './SearchPanel';

interface Props {
  text: string;
  onText: (t: string) => void;
  open: boolean;
  online: boolean;
  /** A place is picked: the text is its label, so do not search for it. */
  picked: boolean;
  onPick: (p: Place) => void;
  onClear: () => void;
}

/** "Search the map": a US city or ZIP box. Uses the same search (and debounce) as Add city. */
export function MapSearch({ text, onText, open, online, picked, onPick, onClear }: Props) {
  const { results, status, retry } = usePlaceSearch(text, online && !picked);
  const phase = searchPhase({ text, open: open && !picked, online, status, count: results.length });
  return (
    <div class="mapsearch">
      <label class="search focus">
        <span aria-hidden="true">🔍</span>
        <input
          type="search"
          inputMode="search"
          autoComplete="off"
          autoCapitalize="words"
          maxLength={60}
          placeholder="Search the map"
          aria-label="Search the map by US city or ZIP code"
          value={text}
          onInput={(e) => onText(e.currentTarget.value)}
        />
        {text ? <button type="button" class="clear" aria-label="Clear search" onClick={onClear}>✕</button> : null}
      </label>
      <SearchPanel phase={phase} results={results} onPick={onPick} onRetry={retry} />
    </div>
  );
}
