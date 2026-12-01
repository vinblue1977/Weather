import { useEffect, useState } from 'preact/hooks';

import { findPlaces } from './data';
import type { SearchStatus } from './map/search';
import { parseQuery } from './weather/validate';
import type { Place } from './weather/types';

export const SEARCH_DEBOUNCE_MS = 250;

/** Debounced city/ZIP search, shared by Add city and the Map search. `enabled` false (offline) keeps it idle. */
export function usePlaceSearch(text: string, enabled = true) {
  const [results, setResults] = useState<Place[]>([]);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled || !parseQuery(text)) {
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
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [text, nonce, enabled]);

  return { results, status, retry: () => setNonce((n) => n + 1) };
}
