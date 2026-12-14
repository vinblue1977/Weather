// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as data from '../data';
import { resetWindCache, WIND_COLS, WIND_ROWS } from '../map/wind';
import { MapScreen } from './MapScreen';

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
  resetWindCache();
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

  it('starts with the wind layer on when the link asks for it', () => {
    location.hash = '#/map?layer=wind';
    mount(<MapScreen />);
    expect(location.hash).toBe('#/map');
    location.hash = '';

    expect([...box.querySelectorAll('.legrow b')].map((b) => b.textContent)).toContain('Wind');
  });

  it('shows the rain, snow and mix legend and explains how the type is chosen', () => {
    mount(<MapScreen />);

    const rows = [...box.querySelectorAll('[aria-label="Radar colours"] .legrow:not(.scale) b')].map((b) => b.textContent);
    expect(rows).toEqual(['Rain', 'Snow', 'Mix']);
    expect(box.textContent).toContain('Very light');
    expect(box.textContent).toContain('Rain runs from blue to red, snow is white to violet and pink is a wintry mix');
  });

  it('shows the NWS warnings over the radar only after Alerts is switched on in the Layers panel, and explains them in the legend', () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.7721, lon: -78.6386 });
    mount(<MapScreen />);

    expect(box.querySelector('img.alerts')).toBeNull();
    expect(box.querySelector('#layers-panel')).toBeNull();
    const button = box.querySelector('button[aria-label="Layers"]') as HTMLButtonElement;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      button.click();
    });
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect([...box.querySelectorAll('#layers-panel .lrow')].map((r) => r.textContent?.trim())).toEqual(['Wind', 'Alerts']);

    const toggle = box.querySelector('#layers-panel [aria-label="Alerts"]') as HTMLButtonElement;
    act(() => {
      toggle.click();
    });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    const tile = box.querySelector('img.alerts') as HTMLImageElement | null;
    expect(tile?.getAttribute('src')).toContain('watch_warn_adv/MapServer/export');
    expect(box.textContent).toContain('Areas under National Weather Service warnings, watches and advisories');

    act(() => {
      toggle.click();
    });
    expect(box.querySelector('img.alerts')).toBeNull();
    expect(box.textContent).not.toContain('Areas under National Weather Service');
  });

  it('swaps in refreshed warnings tiles without removing the old ones, and says so when they cannot be loaded', () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.7721, lon: -78.6386 });
    mount(<MapScreen />);
    act(() => {
      (box.querySelector('button[aria-label="Layers"]') as HTMLButtonElement).click();
    });
    act(() => {
      (box.querySelector('#layers-panel [aria-label="Alerts"]') as HTMLButtonElement).click();
    });

    // Nothing is drawn until a tile has loaded; then it is shown and the loader goes away.
    expect(box.querySelectorAll('img.alerts:not(.pre)')).toHaveLength(0);
    const loaders = [...box.querySelectorAll('img.alerts.pre')];
    expect(loaders.length).toBeGreaterThan(0);
    const firstSrc = loaders[0]?.getAttribute('src');
    act(() => {
      loaders.forEach((img) => img.dispatchEvent(new Event('load')));
    });
    expect(box.querySelectorAll('img.alerts:not(.pre)')).toHaveLength(loaders.length);
    expect(box.querySelectorAll('img.alerts.pre')).toHaveLength(0);

    // Five minutes later the same tiles stay visible while the new images load behind them.
    act(() => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(box.querySelectorAll('img.alerts:not(.pre)')).toHaveLength(loaders.length);
    const next = box.querySelector('img.alerts.pre');
    expect(next?.getAttribute('src')).not.toBe(firstSrc);

    // A failed refresh keeps the old tiles and warns that warnings may be missing.
    expect(box.querySelector('.legrow[role="alert"]')).toBeNull();
    act(() => {
      next?.dispatchEvent(new Event('error'));
    });
    expect(box.querySelector('.legrow[role="alert"]')?.textContent).toContain('Warnings could not be loaded');
    expect(box.querySelectorAll('img.alerts:not(.pre)')).toHaveLength(loaders.length);
  });

  it('draws wind arrows only while Wind is on, with its legend and credit', async () => {
    const body = Array.from({ length: WIND_ROWS * WIND_COLS }, () => ({ current: { wind_speed_10m: 12, wind_direction_10m: 270 } }));
    const fetcher = vi.fn((url: string) =>
      url.includes('wind_speed_10m') ? Promise.resolve(new Response(JSON.stringify(body))) : Promise.reject(new Error('no network in tests')),
    );
    vi.stubGlobal('fetch', fetcher);
    mount(<MapScreen />);
    const windCalls = () => fetcher.mock.calls.filter(([url]) => url.includes('wind_speed_10m')).length;
    expect(windCalls()).toBe(0);
    act(() => {
      (box.querySelector('button[aria-label="Layers"]') as HTMLButtonElement).click();
    });
    const toggle = box.querySelector('#layers-panel [aria-label="Wind"]') as HTMLButtonElement;
    act(() => {
      toggle.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(windCalls()).toBe(1);
    expect(box.querySelectorAll('svg.wind path').length).toBeGreaterThan(10);
    expect(box.textContent).toContain('20+ mph');
    expect(box.textContent).toContain('Current wind (not the radar time): Open-Meteo');

    act(() => {
      toggle.click();
    });
    expect(box.querySelector('svg.wind')).toBeNull();
    expect(box.textContent).not.toContain('20+ mph');
  });

  it('says so when wind cannot be loaded', async () => {
    mount(<MapScreen />);
    act(() => {
      (box.querySelector('button[aria-label="Layers"]') as HTMLButtonElement).click();
    });
    act(() => {
      (box.querySelector('#layers-panel [aria-label="Wind"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(box.querySelector('.legrow[role="alert"]')?.textContent).toContain('Wind could not be loaded.');
    expect(box.querySelector('svg.wind')).toBeNull();
  });

  it('closes the Layers panel with Escape or a tap outside it', () => {
    mount(<MapScreen />);
    const button = box.querySelector('button[aria-label="Layers"]') as HTMLButtonElement;
    act(() => {
      button.click();
    });
    expect(box.querySelector('#layers-panel')).not.toBeNull();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(box.querySelector('#layers-panel')).toBeNull();

    act(() => {
      button.click();
    });
    expect(box.querySelector('#layers-panel')).not.toBeNull();
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(box.querySelector('#layers-panel')).toBeNull();
  });

  it('offers an All tab that marks every saved city, and drops it when only one city is left', () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.7721, lon: -78.6386 });
    data.cityStore.add({ name: 'Austin', state: 'TX', lat: 30.2672, lon: -97.7431 });
    mount(<MapScreen />);
    const tabs = () => [...box.querySelectorAll('[aria-label="City"] button')] as HTMLButtonElement[];
    expect(tabs().map((b) => b.textContent)).toEqual(['All', 'Raleigh', 'Austin']);
    expect(box.querySelectorAll('.pin')).toHaveLength(1);

    act(() => {
      tabs()[0]?.click();
    });
    expect(box.querySelector('.top small')?.textContent).toBe('All cities');
    expect([...box.querySelectorAll('.pin')].map((p) => p.textContent)).toEqual(['Raleigh', 'Austin']);
    expect(tabs()[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(tabs()[1]?.getAttribute('aria-pressed')).toBe('false');
    // Raleigh and Austin are ~1,200 km apart: the view must be zoomed out from the single-city level 6.
    expect(box.querySelector('img.tile')?.getAttribute('src')).not.toContain('/6/');
    expect(box.textContent).not.toContain('Add a city to start the map there.');

    // Picking a city again goes back to one pin.
    act(() => {
      tabs()[2]?.click();
    });
    expect(box.querySelector('.top small')?.textContent).toBe('Austin, TX');
    expect(box.querySelectorAll('.pin')).toHaveLength(1);

    // With one city left there is no tab row, and "All" is not shown.
    act(() => {
      tabs()[0]?.click();
    });
    act(() => {
      const raleigh = data.cityStore.get().cities.find((c) => c.name === 'Raleigh');
      if (raleigh) data.cityStore.remove(raleigh.id);
    });
    expect(box.querySelector('[aria-label="City"]')).toBeNull();
    expect(box.querySelector('.top small')?.textContent).toBe('Austin, TX');
    expect(box.querySelectorAll('.pin')).toHaveLength(1);
    // The map is back on that city at the single-city zoom, not left on the zoomed-out All view.
    expect(box.querySelector('img.tile')?.getAttribute('src')).toContain('/6/');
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

    // Zoom in updates the tile URL zoom level (6 -> 7).
    const firstTileSrcBefore = box.querySelector('img.tile')?.getAttribute('src') ?? '';
    expect(firstTileSrcBefore).toContain('/6/');
    const zoomIn = box.querySelector('button[aria-label="Zoom in"]') as HTMLButtonElement | null;
    act(() => {
      zoomIn?.click();
    });
    expect(box.querySelector('img.tile')?.getAttribute('src')).toContain('/7/');

    // Play first preloads the frames, then advances only to frames whose tiles are ready.
    const range = box.querySelector('input[type="range"]') as HTMLInputElement;
    const play = box.querySelector('button.playbtn') as HTMLButtonElement;
    expect(range.value).toBe('11');
    act(() => {
      play.click();
    });
    expect(play.textContent).toBe('Loading frames…');
    expect(play.getAttribute('aria-label')).toBe('Loading frames, tap to cancel');
    expect(play.title).toBe('Tap to cancel');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(range.value).toBe('11'); // nothing loaded yet: no step
    // Load tiles batch by batch (the preload mounts a few frames at a time) until Play starts.
    for (let i = 0; i < 6 && play.textContent === 'Loading frames…'; i++) {
      act(() => {
        box.querySelectorAll('img.radar').forEach((img) => img.dispatchEvent(new Event('load')));
      });
    }
    expect(play.textContent).toBe('Pause');
    expect(play.getAttribute('aria-label')).toBeNull();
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

    // Zooming out asks for tiles nobody has loaded yet.
    act(() => {
      (box.querySelector('button[aria-label="Zoom out"]') as HTMLButtonElement).click();
    });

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
});
