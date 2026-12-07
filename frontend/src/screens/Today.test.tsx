// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as data from '../data';
import type { WeatherAlert } from '../weather/alerts';
import type { Forecast } from '../weather/types';
import { Today } from './Today';

let box: HTMLDivElement;

/** The offset that makes the place's clock read `local` right now: screens drop hours that have ended there. */
const placeClock = (local: string) => Math.round((Date.parse(`${local}Z`) - Date.now()) / 1000);

function makeForecast(temp: number, fetchedAt = Date.now()): Forecast {
  const hours = Array.from({ length: 24 }, (_, i) => ({
    time: `2026-11-30T${String(i).padStart(2, '0')}:00`,
    temp: temp + (i % 4),
    feels: temp - 2,
    pop: 25,
    rain: 0.05,
    snow: 0,
    wind: 10,
    gust: 18,
    dir: 180,
    code: 61,
    humidity: 60,
    dew: 42,
  }));
  return {
    fetchedAt,
    utcOffset: placeClock('2026-11-30T12:30'),
    current: { time: '2026-11-30T12:00', temp, feels: temp - 2, humidity: 60, code: 61, isDay: true, wind: 10, gust: 18, dir: 180 },
    hours,
    allHours: hours,
    days: [
      {
        date: '2026-11-30',
        code: 61,
        hi: temp + 6,
        lo: temp - 8,
        pop: 40,
        rain: 0.2,
        snow: 0,
        sunrise: '2026-11-30T06:55',
        sunset: '2026-11-30T17:05',
        windMax: 15,
        gustMax: 24,
      },
      {
        date: '2026-12-01',
        code: 0,
        hi: temp + 8,
        lo: temp - 5,
        pop: 10,
        rain: 0,
        snow: 0,
        sunrise: '2026-12-01T06:56',
        sunset: '2026-12-01T17:05',
        windMax: 9,
        gustMax: 14,
      },
    ],
  };
}

const severeAlert: WeatherAlert = {
  id: 'alert-1',
  event: 'Tornado Warning',
  severity: 'Extreme',
  urgency: 'Immediate',
  headline: 'Tornado Warning issued',
  description: 'Take shelter now.',
  instruction: 'Move to a basement.',
  area: 'Wake County',
  ends: Date.now() + 3600_000,
};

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

describe('Today', () => {
  it('shows the empty onboarding card when no cities are saved', () => {
    mount(<Today />);
    expect(box.textContent).toContain('Where to?');
    expect(box.querySelector('a[href="#/cities/add"]')).not.toBeNull();
  });

  it('renders forecast, alert banner, stat strip, hourly row, and expandable 10-day rows', async () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.33, lon: -78.33 });
    vi.spyOn(data, 'loadForecast').mockResolvedValue(makeForecast(64));
    vi.spyOn(data, 'loadAlerts').mockResolvedValue([severeAlert]);

    mount(<Today />);
    expect(box.textContent).toContain('Loading forecast');

    await flush();

    expect(box.querySelector('.top')?.textContent).toContain('Raleigh');
    expect(box.querySelector('.now .t')?.textContent).toContain('64°F');
    expect(box.querySelector('.banner')?.textContent).toContain('Tornado Warning');

    // Rain, wind and humidity share one strip, and the next hours sit in one row.
    expect(box.querySelector('.stats')?.textContent).toMatch(/25%.*Rain next 24 h.*\d+(\.\d+)? in.*10 mph.*Wind S.*Gusts 18 mph.*60%.*Humidity.*Dew point 50°/);
    expect(box.querySelectorAll('.hours .hr')).toHaveLength(12);
    expect(box.querySelector('[role="tab"]')).toBeNull();

    // Expanding a forecast day opens its region and collapsing closes it.
    const dayBtn = box.querySelector('.fc button[aria-expanded]') as HTMLButtonElement | null;
    expect(dayBtn?.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      dayBtn?.click();
    });
    expect(dayBtn?.getAttribute('aria-expanded')).toBe('true');
    expect(box.querySelector('.fc [role="region"]')).not.toBeNull();
    act(() => {
      dayBtn?.click();
    });
    expect(dayBtn?.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows the retry card when forecast loading fails and recovers on retry', async () => {
    data.cityStore.add({ name: 'Austin', state: 'TX', lat: 30.33, lon: -97.33 });
    const forecastSpy = vi
      .spyOn(data, 'loadForecast')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(makeForecast(77));
    vi.spyOn(data, 'loadAlerts').mockResolvedValue([]);

    mount(<Today />);
    await flush();

    expect(box.textContent).toContain('The forecast took a coffee break');
    const retry = box.querySelector('[role="alert"] button') as HTMLButtonElement | null;
    act(() => {
      retry?.click();
    });
    await flush();

    expect(forecastSpy).toHaveBeenCalledTimes(2);
    expect(box.querySelector('.now .t')?.textContent).toContain('77°F');
  });

  it('shows stale cached forecast with offline notice when refresh fails', async () => {
    data.cityStore.add({ name: 'Denver', state: 'CO', lat: 39.33, lon: -104.33 });
    const city = data.cityStore.get().cities[0];
    if (!city) throw new Error('Expected city');
    data.offlineCache.saveForecast(city.id, makeForecast(51, Date.now() - 10 * 60_000));

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    vi.spyOn(data, 'loadForecast').mockRejectedValue(new Error('offline'));
    vi.spyOn(data, 'loadAlerts').mockRejectedValue(new Error('offline'));

    mount(<Today />);
    await flush();

    expect(box.querySelector('.now .t')?.textContent).toContain('51°F');
    expect(box.querySelector('.top small')?.textContent).toContain("Couldn't refresh");
    expect(box.textContent).toContain('Offline.');
  });

  it('starts a saved forecast at the hour it is now, not the hour it was fetched', async () => {
    data.cityStore.add({ name: 'Boise', state: 'ID', lat: 43.61, lon: -116.2 });
    const city = data.cityStore.get().cities[0];
    if (!city) throw new Error('Expected city');
    data.offlineCache.saveForecast(city.id, { ...makeForecast(51, Date.now() - 60 * 60_000), utcOffset: placeClock('2026-11-30T15:30') });
    vi.spyOn(data, 'loadForecast').mockRejectedValue(new Error('offline'));
    vi.spyOn(data, 'loadAlerts').mockRejectedValue(new Error('offline'));

    mount(<Today />);
    await flush();

    const first = box.querySelector('.hours .hr');
    expect(first?.textContent).toContain('Now');
    expect(first?.textContent).toContain('54°');
    expect(box.querySelector('.now .t')?.textContent).toContain('54°F');
    expect(box.querySelectorAll('.hours .hr')).toHaveLength(9);
    expect(box.querySelector('.top small')?.textContent).toContain('Showing forecast');
  });
});
