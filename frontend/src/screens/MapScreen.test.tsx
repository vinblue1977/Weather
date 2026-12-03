// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_CITIES } from '../cities';
import * as data from '../data';
import { SEARCH_DEBOUNCE_MS } from '../placeSearch';
import type { Place } from '../weather/types';
import { MapScreen } from './MapScreen';

const raleigh: Place = { name: 'Raleigh', state: 'NC', stateName: 'North Carolina', county: 'Wake', lat: 35.7721, lon: -78.6386 };
const outsideRadar: Place = { name: 'Saipan', state: 'MP', stateName: 'Northern Mariana Islands', county: '', lat: 15.2, lon: 145.7 };

let box: HTMLDivElement;

function mount(node: ComponentChildren) {
  act(() => {
    render(node, box);
  });
}

function resetStores() {
  for (const c of [...data.cityStore.get().cities]) data.cityStore.remove(c.id);
  localStorage.clear();
}

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: online });
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}

function loadActiveRadarTiles() {
  const active = box.querySelector('.frame:not(.hide)');
  const imgs = [...(active?.querySelectorAll('img.radar') ?? [])];
  act(() => {
    imgs.forEach((img) => img.dispatchEvent(new Event('load')));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-30T22:00:00Z'));
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network in tests')));
  setOnline(true);
  resetStores();
  box = document.createElement('div');
  document.body.appendChild(box);
});

afterEach(() => {
  act(() => {
    render(null, box);
  });
  box.remove();
  resetStores();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('MapScreen', () => {
  it('shows the US view and add-city hint when no cities are saved', () => {
    mount(<MapScreen />);

    expect(box.querySelector('.top small')?.textContent).toBe('United States');
    expect(box.querySelector('[role="group"][aria-label="City"]')).toBeNull();
    expect(box.querySelector('.pin')).toBeNull();
    expect(box.textContent).toContain('Add a city to start the map there.');
  });

  it('shows the rain, snow and mix legend and explains how the type is chosen', () => {
    mount(<MapScreen />);

    const rows = [...box.querySelectorAll('[aria-label="Radar colours"] .legrow:not(.scale) b')].map((b) => b.textContent);
    expect(rows).toEqual(['Rain', 'Snow', 'Mix']);
    expect(box.textContent).toContain('Very light');
    expect(box.textContent).toContain('Rain runs from blue to red, snow is white to violet and pink is a wintry mix');
  });

  it('switches saved cities, zooms, plays radar frames, and handles radar status transitions', () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.7721, lon: -78.6386 });
    data.cityStore.add({ name: 'Austin', state: 'TX', lat: 30.2672, lon: -97.7431 });
    mount(<MapScreen />);

    expect(box.querySelector('.top small')?.textContent).toBe('Raleigh, NC');
    expect(box.querySelector('.pin')?.textContent).toBe('Raleigh');
    expect(box.querySelector('.mapstatus')?.textContent).toContain('Loading radar');

    // Loading all active radar tiles clears the status banner.
    loadActiveRadarTiles();
    expect(box.querySelector('.mapstatus')).toBeNull();

    // Switching to the second saved city chip updates the header and pin.
    const austinBtn = [...box.querySelectorAll('[aria-label="City"] button')].find((b) => b.textContent === 'Austin') as HTMLButtonElement | undefined;
    expect(austinBtn).toBeDefined();
    act(() => {
      austinBtn?.click();
    });
    expect(box.querySelector('.top small')?.textContent).toBe('Austin, TX');
    expect(box.querySelector('.pin')?.textContent).toBe('Austin');

    // Zoom in updates the tile URL zoom level (7 -> 8).
    const firstTileSrcBefore = box.querySelector('img.tile')?.getAttribute('src') ?? '';
    expect(firstTileSrcBefore).toContain('/7/');
    const zoomIn = box.querySelector('button[aria-label="Zoom in"]') as HTMLButtonElement | null;
    act(() => {
      zoomIn?.click();
    });
    expect(box.querySelector('img.tile')?.getAttribute('src')).toContain('/8/');

    // Play advances the scrubber index, and manual scrub pauses it.
    const range = box.querySelector('input[type="range"]') as HTMLInputElement;
    const play = box.querySelector('button.playbtn') as HTMLButtonElement;
    expect(range.value).toBe('11');
    act(() => {
      play.click();
    });
    expect(play.textContent).toBe('Pause');
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(range.value).toBe('0');
    act(() => {
      range.value = '5';
      range.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(play.textContent).toBe('Play');
    expect(range.value).toBe('5');

    // Tile errors show the retry button, and offline shows the offline banner.
    const active = box.querySelector('.frame:not(.hide)');
    const imgs = [...(active?.querySelectorAll('img.radar') ?? [])];
    // Each tile retries once without CORS before it counts as failed, so it errors twice.
    for (let i = 0; i < 2; i++) {
      act(() => {
        imgs.forEach((img) => img.dispatchEvent(new Event('error')));
      });
    }
    expect(box.querySelector('.mapstatus button.retry')?.textContent).toBe('Try again');

    setOnline(false);
    expect(box.querySelector('.mapstatus')?.textContent).toContain("You're offline. Radar needs a connection.");
  });

  it('searches for a place, lets the user add it to saved cities, and resets on clear', async () => {
    data.cityStore.add({ name: 'Austin', state: 'TX', lat: 30.2672, lon: -97.7431 });
    vi.spyOn(data, 'findPlaces').mockResolvedValue([raleigh, outsideRadar]);
    mount(<MapScreen />);

    const input = box.querySelector('input[type="search"]') as HTMLInputElement;
    act(() => {
      input.value = 'Ral';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    const firstResult = box.querySelector('.sresults button') as HTMLButtonElement | null;
    expect(firstResult).not.toBeNull();
    act(() => {
      firstResult?.click();
    });

    expect(box.querySelector('.pickedbar .nm')?.textContent).toBe('Raleigh, North Carolina');
    const addBtn = box.querySelector('.pickedbar button.mini') as HTMLButtonElement | null;
    expect(addBtn?.textContent).toBe('Add to my cities');

    act(() => {
      addBtn?.click();
    });
    expect(data.cityStore.has(raleigh.lat, raleigh.lon)).toBe(true);
    expect(box.querySelector('.pickedbar .ok')?.textContent).toBe('Saved');

    // Clear returns to the selected saved city (Austin).
    const clear = box.querySelector('button.clear') as HTMLButtonElement | null;
    act(() => {
      clear?.click();
    });
    expect(box.querySelector('.pickedbar')).toBeNull();
    expect(box.querySelector('.top small')?.textContent).toBe('Austin, TX');
  });

  it('shows the outside-coverage banner and full-list hint when adding at capacity', async () => {
    for (let i = 0; i < MAX_CITIES; i++) {
      data.cityStore.add({ name: `City ${i}`, state: 'TX', lat: 30 + i * 0.2, lon: -97 - i * 0.2 });
    }
    vi.spyOn(data, 'findPlaces').mockResolvedValue([outsideRadar]);
    mount(<MapScreen />);

    const input = box.querySelector('input[type="search"]') as HTMLInputElement;
    act(() => {
      input.value = 'Saipan';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    const pick = box.querySelector('.sresults button') as HTMLButtonElement | null;
    act(() => {
      pick?.click();
    });
    expect(box.querySelector('.mapstatus')?.textContent).toContain('Radar covers the United States only');

    const addBtn = box.querySelector('.pickedbar button.mini') as HTMLButtonElement | null;
    act(() => {
      addBtn?.click();
    });
    expect(box.querySelector('[role="status"]')?.textContent).toContain('Your city list is full (10)');
  });
});
