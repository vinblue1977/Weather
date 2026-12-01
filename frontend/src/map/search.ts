import { MAX_CITIES, type AddResult } from '../cities';
import { parseQuery } from '../weather/validate';
import type { Place } from '../weather/types';
import { clampZoom, type View } from './geo';

/** A city name spans a few counties; a ZIP is one small area, so zoom in closer. */
export const CITY_SEARCH_ZOOM = 8;
export const ZIP_SEARCH_ZOOM = 9;

/** "Raleigh, North Carolina": how a result is named in the list and on the pin. */
export function placeLabel(p: Pick<Place, 'name' | 'state' | 'stateName'>): string {
  const region = p.stateName || p.state;
  return region ? `${p.name}, ${region}` : p.name;
}

/** The zoom for a search: closer for a ZIP than for a city name. */
export function searchZoom(text: string): number {
  return clampZoom(parseQuery(text)?.kind === 'zip' ? ZIP_SEARCH_ZOOM : CITY_SEARCH_ZOOM);
}

/** Where to point the map for a picked result. */
export function placeToView(p: Pick<Place, 'lat' | 'lon'>, text: string): View {
  return { lat: p.lat, lon: p.lon, zoom: searchZoom(text) };
}

export type SearchStatus = 'idle' | 'loading' | 'done' | 'error';
export type SearchPhase = 'hidden' | 'offline' | 'loading' | 'error' | 'empty' | 'results';

/** What the results area shows. Offline wins over everything, because a search cannot run. */
export function searchPhase(opts: { text: string; open: boolean; online: boolean; status: SearchStatus; count: number }): SearchPhase {
  if (!opts.open || !opts.text.trim()) return 'hidden';
  if (!opts.online) return 'offline';
  if (!parseQuery(opts.text)) return 'hidden';
  if (opts.status === 'loading') return 'loading';
  if (opts.status === 'error') return 'error';
  if (opts.status === 'done') return opts.count > 0 ? 'results' : 'empty';
  return 'hidden';
}

/** Editing the text after a pick drops the pick (pin, bar, label), so a stale place can never be saved. */
export function pickedAfterEdit<T extends Pick<Place, 'name' | 'state' | 'stateName'>>(picked: T | null, text: string): T | null {
  return picked && text === placeLabel(picked) ? picked : null;
}

/** The status to show: results that were fetched for an older text count as still loading. */
export function effectiveStatus(opts: { status: SearchStatus; settledFor: string | null; text: string; enabled: boolean }): SearchStatus {
  if (!opts.enabled || !parseQuery(opts.text)) return 'idle';
  if (opts.status === 'idle' || opts.settledFor !== opts.text) return 'loading';
  return opts.status;
}

/** The calm note after "Add to my cities" (empty on success). */
export function addNote(r: AddResult): string {
  if (r === 'full') return `Your city list is full (${MAX_CITIES}). Remove one to add another.`;
  if (r === 'invalid') return 'That place could not be saved.';
  return '';
}
