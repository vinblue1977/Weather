import { browserStorage, createCityStore } from './cities';
import { fetchAlerts, type WeatherAlert } from './weather/alerts';
import { fetchForecast } from './weather/forecast';
import { searchPlaces } from './weather/geocode';
import type { Forecast, Place } from './weather/types';

/** Demo data is for `npm run dev` only. In a production build `import.meta.env.DEV` is false and every demo branch is removed. */
function demoOn(): boolean {
  return import.meta.env.DEV && new URLSearchParams(window.location.search).has('mock');
}

export const cityStore = createCityStore(import.meta.env.DEV && demoOn() ? null : browserStorage(), window);

export async function seedDemo(): Promise<void> {
  if (import.meta.env.DEV && demoOn()) {
    const demo = await import('./mock');
    if (cityStore.get().cities.length === 0) demo.DEMO_CITIES.forEach((c) => cityStore.add(c));
  }
}

export async function loadForecast(lat: number, lon: number, signal: AbortSignal): Promise<Forecast> {
  if (import.meta.env.DEV && demoOn()) {
    const demo = await import('./mock');
    return demo.sampleForecast(lat, lon);
  }
  return fetchForecast(fetch.bind(globalThis), lat, lon, signal);
}

export async function loadAlerts(lat: number, lon: number, signal: AbortSignal): Promise<WeatherAlert[]> {
  if (import.meta.env.DEV && demoOn()) {
    const demo = await import('./mock');
    return demo.sampleAlerts(lat, lon);
  }
  return fetchAlerts(fetch.bind(globalThis), lat, lon, signal);
}

export async function findPlaces(query: string, signal: AbortSignal): Promise<Place[]> {
  if (import.meta.env.DEV && demoOn()) {
    const demo = await import('./mock');
    return demo.sampleSearch(query);
  }
  return searchPlaces(fetch.bind(globalThis), query, signal);
}
