import { WeatherError, type Fetcher } from './types';

const TIMEOUT_MS = 10_000;

/** GET a URL and parse JSON. Every failure becomes a WeatherError with a safe code. */
export async function getJson(fetcher: Fetcher, url: string, signal?: AbortSignal, accept = 'application/json'): Promise<unknown> {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  if (signal?.aborted) ctl.abort();
  const timer = setTimeout(onAbort, TIMEOUT_MS);
  try {
    const res = await fetcher(url, { signal: ctl.signal, headers: { Accept: accept } });
    if (res.status === 404) throw new WeatherError('not-found');
    if (!res.ok) throw new WeatherError('bad-response');
    return await res.json();
  } catch (e) {
    if (e instanceof WeatherError) throw e;
    if (signal?.aborted) throw new WeatherError('aborted');
    if (e instanceof SyntaxError) throw new WeatherError('bad-response');
    throw new WeatherError('network');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
