import { useEffect, useState } from 'preact/hooks';

import { findPlaces } from './data';
import { parseQuery } from './weather/validate';
import type { Place } from './weather/types';

export const SEARCH_DEBOUNCE_MS = 250;

export type SearchStatus = 'idle' | 'loading' | 'done' | 'error';

/** The status to show: results that were fetched for an older text count as still loading. */
export function effectiveStatus(opts: { status: SearchStatus; settledFor: string | null; text: string; enabled: boolean }): SearchStatus {
  if (!opts.enabled || !parseQuery(opts.text)) return 'idle';
  if (opts.status === 'idle' || opts.settledFor !== opts.text) return 'loading';
  return opts.status;
}

/** Debounced city/ZIP search, used by Add city. `enabled` false (offline) keeps it idle. */
export function usePlaceSearch(text: string, enabled = true) {
  const [results, setResults] = useState<Place[]>([]);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [settledFor, setSettledFor] = useState<string | null>(null);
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
          setSettledFor(text);
          setStatus('done');
        },
        () => {
          if (ctl.signal.aborted) return;
          setSettledFor(text);
          setStatus('error');
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [text, nonce, enabled]);

  // Results and errors belong to the text they were fetched for; for any other text they are not shown.
  const shown = effectiveStatus({ status, settledFor, text, enabled });
  return { results: shown === 'done' ? results : [], status: shown, retry: () => setNonce((n) => n + 1) };
}
