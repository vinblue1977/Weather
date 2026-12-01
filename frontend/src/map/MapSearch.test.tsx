// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as data from '../data';
import { SEARCH_DEBOUNCE_MS } from '../placeSearch';
import type { Place } from '../weather/types';
import { MapSearch } from './MapSearch';

const raleigh: Place = { name: 'Raleigh', state: 'NC', stateName: 'North Carolina', county: 'Wake', lat: 35.7721, lon: -78.6386 };
const durham: Place = { name: 'Durham', state: 'NC', stateName: 'North Carolina', county: 'Durham', lat: 35.994, lon: -78.8986 };

let box: HTMLDivElement;

function mount(node: ComponentChildren) {
  act(() => {
    render(node, box);
  });
}

function inputText(text: string) {
  const input = box.querySelector('input[type="search"]') as HTMLInputElement | null;
  if (!input) throw new Error('Search input missing');
  act(() => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  box = document.createElement('div');
  document.body.appendChild(box);
});

afterEach(() => {
  act(() => {
    render(null, box);
  });
  box.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('MapSearch', () => {
  it('debounces queries, displays results, and picks a place', async () => {
    const findSpy = vi.spyOn(data, 'findPlaces').mockResolvedValue([raleigh, durham]);
    const onText = vi.fn();
    const onPick = vi.fn();

    mount(<MapSearch text="" onText={onText} open={false} online={true} picked={false} onPick={onPick} onClear={vi.fn()} />);

    inputText('Ral');
    expect(onText).toHaveBeenCalledWith('Ral');
    expect(findSpy).not.toHaveBeenCalled();

    mount(<MapSearch text="Ral" onText={onText} open={true} online={true} picked={false} onPick={onPick} onClear={vi.fn()} />);
    expect(findSpy).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    expect(findSpy).toHaveBeenCalledTimes(1);
    expect(findSpy.mock.calls[0]?.[0]).toBe('Ral');

    const buttons = [...box.querySelectorAll('.sresults button')];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.textContent).toContain('Raleigh, North Carolina');

    act(() => {
      (buttons[0] as HTMLButtonElement).click();
    });
    expect(onPick).toHaveBeenCalledWith(raleigh);
  });

  it('skips searching when picked is true and clears via the clear button', async () => {
    const findSpy = vi.spyOn(data, 'findPlaces').mockResolvedValue([raleigh]);
    const onClear = vi.fn();

    mount(<MapSearch text="Raleigh, NC" onText={vi.fn()} open={false} online={true} picked={true} onPick={vi.fn()} onClear={onClear} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });
    expect(findSpy).not.toHaveBeenCalled();
    expect(box.querySelector('.sresults')).toBeNull();

    const clear = box.querySelector('button.clear') as HTMLButtonElement | null;
    expect(clear).not.toBeNull();
    act(() => {
      clear?.click();
    });
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('shows the offline status without calling findPlaces when offline', async () => {
    const findSpy = vi.spyOn(data, 'findPlaces').mockResolvedValue([raleigh]);

    mount(<MapSearch text="Ral" onText={vi.fn()} open={true} online={false} picked={false} onPick={vi.fn()} onClear={vi.fn()} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    expect(findSpy).not.toHaveBeenCalled();
    expect(box.querySelector('[role="status"]')?.textContent).toContain('Search needs a connection');
  });

  it('offers a retry when search fails and retries on click', async () => {
    const findSpy = vi
      .spyOn(data, 'findPlaces')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce([raleigh]);

    mount(<MapSearch text="Ral" onText={vi.fn()} open={true} online={true} picked={false} onPick={vi.fn()} onClear={vi.fn()} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    const alert = box.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('We could not search just now');
    const retry = alert?.querySelector('button') as HTMLButtonElement | null;
    expect(retry).not.toBeNull();

    act(() => {
      retry?.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });

    expect(findSpy).toHaveBeenCalledTimes(2);
    expect(box.querySelectorAll('.sresults button')).toHaveLength(1);
  });
});
