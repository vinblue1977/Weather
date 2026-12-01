import { describe, expect, it } from 'vitest';

import { MAX_ZOOM, MIN_ZOOM } from './geo';
import { CITY_SEARCH_ZOOM, placeLabel, placeToView, searchPhase, searchZoom, ZIP_SEARCH_ZOOM } from './search';

const raleigh = { name: 'Raleigh', state: 'NC', stateName: 'North Carolina', lat: 35.7721, lon: -78.6386 };

describe('placeLabel', () => {
  it('uses the state name, then the abbreviation, then just the name', () => {
    expect(placeLabel(raleigh)).toBe('Raleigh, North Carolina');
    expect(placeLabel({ ...raleigh, stateName: '' })).toBe('Raleigh, NC');
    expect(placeLabel({ ...raleigh, stateName: '', state: '' })).toBe('Raleigh');
  });
});

describe('searchZoom and placeToView', () => {
  it('zooms closer for a ZIP than for a city name, within the map limits', () => {
    expect(searchZoom('27601')).toBe(ZIP_SEARCH_ZOOM);
    expect(searchZoom('Raleigh')).toBe(CITY_SEARCH_ZOOM);
    expect(ZIP_SEARCH_ZOOM).toBeGreaterThan(CITY_SEARCH_ZOOM);
    expect(ZIP_SEARCH_ZOOM).toBeLessThanOrEqual(MAX_ZOOM);
    expect(CITY_SEARCH_ZOOM).toBeGreaterThanOrEqual(MIN_ZOOM);
  });

  it('centres the view on the place', () => {
    expect(placeToView(raleigh, 'Raleigh')).toEqual({ lat: 35.7721, lon: -78.6386, zoom: CITY_SEARCH_ZOOM });
    expect(placeToView(raleigh, '27601').zoom).toBe(ZIP_SEARCH_ZOOM);
  });
});

describe('searchPhase', () => {
  const base = { text: 'Raleigh', open: true, online: true, status: 'idle' as const, count: 0 };

  it('is hidden when closed, empty or not searchable', () => {
    expect(searchPhase({ ...base, open: false })).toBe('hidden');
    expect(searchPhase({ ...base, text: '  ' })).toBe('hidden');
    expect(searchPhase({ ...base, text: 'R' })).toBe('hidden');
  });

  it('shows the offline message whatever the search status is', () => {
    expect(searchPhase({ ...base, online: false })).toBe('offline');
    expect(searchPhase({ ...base, online: false, status: 'done', count: 3 })).toBe('offline');
  });

  it('follows the search status when online', () => {
    expect(searchPhase({ ...base, status: 'loading' })).toBe('loading');
    expect(searchPhase({ ...base, status: 'error' })).toBe('error');
    expect(searchPhase({ ...base, status: 'done', count: 0 })).toBe('empty');
    expect(searchPhase({ ...base, status: 'done', count: 2 })).toBe('results');
  });
});
