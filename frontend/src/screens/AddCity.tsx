import { useEffect, useState } from 'preact/hooks';

import { MAX_CITIES } from '../cities';
import { cityStore, findPlaces } from '../data';
import { Header } from '../components/Header';
import { useCities } from '../hooks';
import { parseQuery } from '../weather/validate';
import type { Place } from '../weather/types';

type Status = 'idle' | 'loading' | 'done' | 'error';

export function AddCity() {
  const { cities } = useCities();
  const [text, setText] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [note, setNote] = useState('');
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!parseQuery(text)) {
      setResults([]);
      setStatus('idle');
      return;
    }
    setStatus('loading');
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      findPlaces(text, ctl.signal).then(
        (r) => {
          if (ctl.signal.aborted) return;
          setResults(r);
          setStatus('done');
        },
        () => {
          if (ctl.signal.aborted) return;
          setStatus('error');
        },
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [text, nonce]);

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
          <button type="button" class="btn" onClick={() => setNonce(nonce + 1)}>Try again</button>
        </div>
      ) : null}
      {status === 'done' && results.length === 0 ? <p class="hint">No US matches. Try a nearby city or a 5-digit ZIP.</p> : null}
      {results.length > 0 ? <h2 class="sh">Results</h2> : null}
      {results.map((p) => {
        const saved = cityStore.has(p.lat, p.lon);
        return (
          <div class="row res">
            <span class="ic" aria-hidden="true">📍</span>
            <span class="who">
              <span class="nm">{p.name}, {p.stateName || p.state}</span>
              <span class="ds">{p.county ? `${p.county} · ` : ''}{saved ? 'Saved' : 'US'}</span>
            </span>
            {saved ? <span class="ok" aria-label="Saved">✓</span> : <button type="button" class="plus" aria-label={`Add ${p.name}`} onClick={() => add(p)}>+</button>}
          </div>
        );
      })}
      <p class="hint">US cities and ZIP codes only · try "27601"{cities.length >= MAX_CITIES ? ' · list is full' : ''}</p>
    </>
  );
}
