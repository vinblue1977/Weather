import { describe, expect, it } from 'vitest';

import { MAX_ZOOM, MIN_ZOOM } from './geo';
import { addNote, CITY_SEARCH_ZOOM, effectiveStatus, pickedAfterEdit, placeLabel, placeToView, searchPhase, searchZoom, ZIP_SEARCH_ZOOM } from './search';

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

describe('pickedAfterEdit', () => {
  it('keeps the pick while the text is its label and drops it on any edit or clear', () => {
    expect(pickedAfterEdit(raleigh, 'Raleigh, North Carolina')).toBe(raleigh);
    expect(pickedAfterEdit(raleigh, 'Raleigh, North Carolin')).toBeNull();
    expect(pickedAfterEdit(raleigh, '')).toBeNull();
    expect(pickedAfterEdit(null, 'Raleigh')).toBeNull();
  });
});

describe('effectiveStatus', () => {
  const base = { status: 'done' as const, settledFor: 'Raleigh', text: 'Raleigh', enabled: true };

  it('shows the settled status only for the text it was fetched for', () => {
    expect(effectiveStatus(base)).toBe('done');
    expect(effectiveStatus({ ...base, status: 'error' })).toBe('error');
    expect(effectiveStatus({ ...base, text: 'Raleig' })).toBe('loading');
    expect(effectiveStatus({ ...base, status: 'idle', settledFor: null })).toBe('loading');
  });

  it('is idle when disabled (offline or a place is picked) or the text is not searchable', () => {
    expect(effectiveStatus({ ...base, enabled: false })).toBe('idle');
    expect(effectiveStatus({ ...base, text: 'R' })).toBe('idle');
  });
});

describe('addNote', () => {
  it('explains a full list and a bad place, and is silent on success', () => {
    expect(addNote('full')).toContain('full');
    expect(addNote('invalid')).toContain('could not');
    expect(addNote('added')).toBe('');
    expect(addNote('duplicate')).toBe('');
  });
});
