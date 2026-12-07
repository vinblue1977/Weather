// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as data from '../data';
import type { WeatherAlert } from '../weather/alerts';
import type { Forecast } from '../weather/types';
import { Cities } from './Cities';

let box: HTMLDivElement;

/** The offset that makes the place's clock read `local` right now: screens drop hours that have ended there. */
const placeClock = (local: string) => Math.round((Date.parse(`${local}Z`) - Date.now()) / 1000);

function makeForecast(temp: number, fetchedAt = Date.now()): Forecast {
  const hours = Array.from({ length: 24 }, (_, i) => ({
    time: `2026-11-30T${String(i).padStart(2, '0')}:00`,
    temp,
    feels: temp - 2,
    pop: 10,
    rain: 0,
    snow: 0,
    wind: 8,
    gust: 14,
    dir: 180,
    code: 0,
    humidity: 50,
    dew: 32,
  }));
  return {
    fetchedAt,
    utcOffset: placeClock('2026-11-30T12:30'),
    current: { time: '2026-11-30T12:00', temp, feels: temp - 2, humidity: 50, code: 0, isDay: true, wind: 8, gust: 14, dir: 180 },
    hours,
    allHours: hours,
    days: [
      {
        date: '2026-11-30',
        code: 0,
        hi: temp + 5,
        lo: temp - 10,
        pop: 10,
        rain: 0,
        snow: 0,
        sunrise: '2026-11-30T06:55',
        sunset: '2026-11-30T17:05',
        windMax: 12,
        gustMax: 20,
      },
    ],
  };
}

function mount(node: ComponentChildren) {
  act(() => {
    render(node, box);
  });
}

function resetStores() {
  for (const c of [...data.cityStore.get().cities]) data.cityStore.remove(c.id);
  localStorage.clear();
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  resetStores();
  window.location.hash = '#/cities';
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  box = document.createElement('div');
  document.body.appendChild(box);
});

afterEach(() => {
  act(() => {
    render(null, box);
  });
  box.remove();
  resetStores();
  vi.restoreAllMocks();
});

describe('Cities', () => {
  it('shows the empty prompt when no cities are saved', () => {
    mount(<Cities />);
    expect(box.textContent).toContain('0 of 10 saved');
    expect(box.textContent).toContain('No cities yet.');
  });

  it('renders loaded forecasts, selects a city on tap, and supports retry on failure', async () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.11, lon: -78.11 });
    data.cityStore.add({ name: 'Austin', state: 'TX', lat: 30.11, lon: -97.11 });

    const forecastSpy = vi
      .spyOn(data, 'loadForecast')
      .mockResolvedValueOnce(makeForecast(68))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(makeForecast(68))
      .mockResolvedValueOnce(makeForecast(75));

    mount(<Cities />);
    await flush();

    expect(box.textContent).toContain('Raleigh, NC');
    expect(box.textContent).toContain('68°');
    expect(box.textContent).toContain('Austin, TX');
    expect(box.textContent).toContain('Could not load');

    const retryAustin = box.querySelector('button[aria-label="Retry Austin"]') as HTMLButtonElement | null;
    expect(retryAustin).not.toBeNull();
    act(() => {
      retryAustin?.click();
    });
    await flush();

    expect(forecastSpy).toHaveBeenCalledTimes(4);
    expect(box.textContent).toContain('75°');

    const austinRow = [...box.querySelectorAll('button.rowmain')].find((b) => b.textContent?.includes('Austin')) as HTMLButtonElement | undefined;
    act(() => {
      austinRow?.click();
    });
    expect(data.cityStore.selected()?.name).toBe('Austin');
    expect(window.location.hash).toBe('#/');
  });

  it('shows an active alert instead of the facts, with the warning in red, and a range bar on every loaded row', async () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.11, lon: -78.11 });
    vi.spyOn(data, 'loadForecast').mockResolvedValue(makeForecast(68));
    const alert: WeatherAlert = { id: 'a1', event: 'Tornado Warning', severity: 'Extreme', urgency: 'Immediate', headline: '', description: '', instruction: '', area: 'Wake County', ends: Date.now() + 3600_000 };
    vi.spyOn(data, 'loadAlerts').mockResolvedValue([alert]);
    mount(<Cities />);
    await flush();
    await flush();

    expect(box.querySelector('.row .ds .al.urgent')?.textContent).toContain('Tornado Warning');
    expect(box.querySelectorAll('.row .r i')).toHaveLength(1);
  });

  it('does not show an alert that has already ended', async () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.11, lon: -78.11 });
    vi.spyOn(data, 'loadForecast').mockResolvedValue(makeForecast(68));
    const ended: WeatherAlert = { id: 'a2', event: 'Flood Watch', severity: 'Moderate', urgency: 'Expected', headline: '', description: '', instruction: '', area: '', ends: Date.now() - 600_000 };
    vi.spyOn(data, 'loadAlerts').mockResolvedValue([ended]);
    mount(<Cities />);
    await flush();
    await flush();

    expect(box.querySelector('.row .al')).toBeNull();
    expect(box.querySelector('.row .ds')?.textContent).toContain('H');
  });

  it('reorders and removes cities in Edit mode and exits edit mode when empty', async () => {
    data.cityStore.add({ name: 'Denver', state: 'CO', lat: 39.22, lon: -104.22 });
    data.cityStore.add({ name: 'Seattle', state: 'WA', lat: 47.22, lon: -122.22 });
    vi.spyOn(data, 'loadForecast').mockResolvedValue(makeForecast(55));

    mount(<Cities />);
    await flush();

    const editBtn = [...box.querySelectorAll('header button')].find((b) => b.textContent === 'Edit') as HTMLButtonElement | undefined;
    act(() => {
      editBtn?.click();
    });
    expect(editBtn?.textContent).toBe('Done');

    const moveSeattleUp = box.querySelector('button[aria-label="Move Seattle up"]') as HTMLButtonElement | null;
    act(() => {
      moveSeattleUp?.click();
    });
    expect(data.cityStore.get().cities.map((c) => c.name)).toEqual(['Seattle', 'Denver']);

    act(() => {
      (box.querySelector('button[aria-label="Remove Seattle"]') as HTMLButtonElement | null)?.click();
      (box.querySelector('button[aria-label="Remove Denver"]') as HTMLButtonElement | null)?.click();
    });
    expect(data.cityStore.get().cities).toHaveLength(0);
    expect(box.textContent).toContain('No cities yet.');
  });

  it('handles current location lookup for US and non-US coordinates', async () => {
    vi.spyOn(data, 'loadForecast').mockResolvedValue(makeForecast(72));
    const getCurrentPosition = vi.fn((ok: PositionCallback) => {
      ok({ coords: { latitude: 10, longitude: 10 } } as GeolocationPosition);
    });
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });

    mount(<Cities />);
    const locBtn = box.querySelector('button.loc') as HTMLButtonElement;
    act(() => {
      locBtn.click();
    });
    expect(box.querySelector('[role="status"]')?.textContent).toContain('US locations only');

    getCurrentPosition.mockImplementation((ok: PositionCallback) => {
      ok({ coords: { latitude: 35.7721, longitude: -78.6386 } } as GeolocationPosition);
    });
    act(() => {
      locBtn.click();
    });
    await flush();
    expect(data.cityStore.get().cities[0]?.name).toBe('My location');
  });
});
