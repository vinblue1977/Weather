// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_CITIES } from '../cities';
import * as data from '../data';
import { SEARCH_DEBOUNCE_MS } from '../placeSearch';
import type { Place } from '../weather/types';
import { AddCity } from './AddCity';

const raleigh: Place = { name: 'Raleigh', state: 'NC', stateName: 'North Carolina', county: 'Wake', lat: 35.7721, lon: -78.6386 };
const durham: Place = { name: 'Durham', state: 'NC', stateName: 'North Carolina', county: 'Durham', lat: 35.994, lon: -78.8986 };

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

function typeSearch(text: string) {
  const input = box.querySelector('input[type="search"]') as HTMLInputElement | null;
  if (!input) throw new Error('Search input missing');
  act(() => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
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
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('AddCity', () => {
  it('searches places, adds one to cityStore, and marks it saved', async () => {
    vi.spyOn(data, 'findPlaces').mockResolvedValue([raleigh, durham]);
    mount(<AddCity />);

    typeSearch('Ral');
    expect(box.textContent).toContain('Searching');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    const addRaleigh = box.querySelector('button[aria-label="Add Raleigh, Wake, North Carolina"]') as HTMLButtonElement | null;
    expect(addRaleigh).not.toBeNull();

    act(() => {
      addRaleigh?.click();
    });

    expect(data.cityStore.has(raleigh.lat, raleigh.lon)).toBe(true);
    expect(box.querySelector('button[aria-label="Add Raleigh, Wake, North Carolina"]')).toBeNull();
    expect(box.querySelector('[aria-label="Saved"]')).not.toBeNull();

    // Clear button resets the search text and results.
    const clear = box.querySelector('button.clear') as HTMLButtonElement | null;
    act(() => {
      clear?.click();
    });
    expect((box.querySelector('input[type="search"]') as HTMLInputElement).value).toBe('');
    expect(box.querySelectorAll('.row.res')).toHaveLength(0);
  });

  it('gives every Add button its own name, with county and state', async () => {
    const chicagoA: Place = { name: 'Chicago Peak', state: 'IL', stateName: 'Illinois', county: 'Cook County', lat: 41.9, lon: -87.6 };
    const chicagoB: Place = { name: 'Chicago Peak', state: 'IL', stateName: 'Illinois', county: 'Will County', lat: 41.5, lon: -88.1 };
    const zipA: Place = { name: 'Urbana', state: 'IL', stateName: 'Illinois', county: '', lat: 40.1101, lon: -88.2 };
    const zipB: Place = { name: 'Urbana', state: 'IL', stateName: 'Illinois', county: '', lat: 40.1201, lon: -88.3 };
    const zipC: Place = { ...zipA, lat: 40.1149, lon: -88.2 };
    const zipD: Place = { ...zipA, lat: 40.1149, lon: -88.2 };
    vi.spyOn(data, 'findPlaces').mockResolvedValue([chicagoA, chicagoB, zipA, zipB, zipC, zipD]);
    mount(<AddCity />);
    typeSearch('Chicago');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });
    const names = [...box.querySelectorAll('button.plus')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Add Chicago Peak, Cook County, Illinois', 'Add Chicago Peak, Will County, Illinois', 'Add Urbana, Illinois (40.1101, -88.2000)', 'Add Urbana, Illinois (40.12, -88.30)', 'Add Urbana, Illinois (40.1149, -88.2000), result 5', 'Add Urbana, Illinois (40.1149, -88.2000), result 6']);
    expect(new Set(names).size).toBe(names.length);
  });

  it('shows empty matches message and error retry card', async () => {
    const findSpy = vi
      .spyOn(data, 'findPlaces')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce([]);
    mount(<AddCity />);

    typeSearch('27601');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    const alert = box.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Search took a coffee break');
    const retry = alert?.querySelector('button') as HTMLButtonElement | null;
    act(() => {
      retry?.click();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });
    expect(findSpy).toHaveBeenCalledTimes(2);
    expect(box.textContent).toContain('No US matches');
  });

  it('shows the full-list hint and status note when MAX_CITIES are saved', async () => {
    for (let i = 0; i < MAX_CITIES; i++) {
      data.cityStore.add({ name: `City ${i}`, state: 'TX', lat: 30 + i * 0.2, lon: -97 - i * 0.2 });
    }
    vi.spyOn(data, 'findPlaces').mockResolvedValue([raleigh]);
    mount(<AddCity />);

    expect(box.textContent).toContain('list is full');
    typeSearch('Raleigh');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    const add = box.querySelector('button[aria-label="Add Raleigh, Wake, North Carolina"]') as HTMLButtonElement | null;
    act(() => {
      add?.click();
    });
    expect(box.querySelector('[role="status"]')?.textContent).toContain(`You can save up to ${MAX_CITIES} cities`);
  });
});
