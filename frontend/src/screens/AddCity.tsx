import { useState } from 'preact/hooks';

import { MAX_CITIES } from '../cities';
import { cityStore } from '../data';
import { Header } from '../components/Header';
import { useCities } from '../hooks';
import { usePlaceSearch } from '../placeSearch';
import type { Place } from '../weather/types';

/** "Add Urbana, Champaign County, Illinois": the place, county and state, so no two results share a name. */
const baseLabel = (p: Place) => `Add ${[p.name, p.county, p.stateName || p.state].filter(Boolean).join(', ')}`;
function addLabel(p: Place, all: readonly Place[], i: number): string {
  const base = baseLabel(p);
  // Two ZIP codes of one city have no county: tell them apart by position on the map.
  if (!all.some((q, j) => j !== i && baseLabel(q) === base)) return base;
  const at = (d: number) => `${base} (${p.lat.toFixed(d)}, ${p.lon.toFixed(d)})`;
  // Add decimals until the label is unique among the results; identical coordinates fall back to the result's position.
  for (const d of [2, 4]) if (!all.some((q, j) => j !== i && `${baseLabel(q)} (${q.lat.toFixed(d)}, ${q.lon.toFixed(d)})` === at(d))) return at(d);
  return `${at(4)}, result ${i + 1}`;
}

export function AddCity() {
  const { cities } = useCities();
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const { results, status, retry } = usePlaceSearch(text);

  const add = (p: Place) => {
    const r = cityStore.add({ name: p.name, state: p.state, lat: p.lat, lon: p.lon });
    setNote(r === 'full' ? `You can save up to ${MAX_CITIES} cities. Remove one first.` : '');
  };

  return (
    <>
      <Header left={<a class="ib" href="#/cities" aria-label="Back to Cities">‹</a>} title="Add a city" />
      <label class="search focus">
        <span aria-hidden="true">🔍</span>
        <input
          type="search"
          inputMode="search"
          autoComplete="off"
          autoCapitalize="words"
          maxLength={60}
          placeholder="Search city or ZIP code"
          aria-label="Search city or ZIP code"
          value={text}
          onInput={(e) => setText(e.currentTarget.value)}
        />
        {text ? <button type="button" class="clear" aria-label="Clear" onClick={() => setText('')}>✕</button> : null}
      </label>
      {note ? <p class="hint" role="status">{note}</p> : null}
      {status === 'loading' ? <p class="hint" role="status">Searching…</p> : null}
      {status === 'error' ? (
        <div class="card status" role="alert">
          <p class="status-title">Search took a coffee break</p>
          <p class="muted">We could not search just now. Check your connection and try again.</p>
          <button type="button" class="btn" onClick={() => retry()}>Try again</button>
        </div>
      ) : null}
      {status === 'done' && results.length === 0 ? <p class="hint">No US matches. Try a nearby city or a 5-digit ZIP.</p> : null}
      {results.length > 0 ? <h2 class="sh">Results</h2> : null}
      {results.map((p, i) => {
        const label = addLabel(p, results, i);
        const saved = cityStore.has(p.lat, p.lon);
        return (
          <div class="row res">
            <span class="ic" aria-hidden="true">📍</span>
            <span class="who">
              <span class="nm">{p.name}, {p.stateName || p.state}</span>
              <span class="ds">{p.county ? `${p.county} · ` : ''}{saved ? 'Saved' : 'US'}</span>
            </span>
            {saved ? <span class="ok" aria-label="Saved">✓</span> : <button type="button" class="plus" aria-label={label} onClick={() => add(p)}>+</button>}
          </div>
        );
      })}
      <p class="hint">US cities and ZIP codes only · try "27601"{cities.length >= MAX_CITIES ? ' · list is full' : ''}</p>
    </>
  );
}
