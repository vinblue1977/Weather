// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as data from '../data';
import * as alertToggle from '../useAlertToggle';
import type { WeatherAlert } from '../weather/alerts';
import { Alerts } from './Alerts';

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

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function mockToggle(overrides: Partial<ReturnType<typeof alertToggle.useAlertToggle>> = {}) {
  return vi.spyOn(alertToggle, 'useAlertToggle').mockReturnValue({
    on: false,
    busy: false,
    error: '',
    availability: 'ready',
    enable: vi.fn(async () => {}),
    disable: vi.fn(async () => {}),
    ...overrides,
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

describe('Alerts', () => {
  it('shows the enable card and empty-cities hint when no cities are saved', () => {
    const enable = vi.fn(async () => {});
    mockToggle({ enable });
    mount(<Alerts />);

    expect(box.textContent).toContain('Save a city to see its alerts.');
    const btn = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Enable alerts') as HTMLButtonElement | undefined;
    expect(btn).toBeDefined();
    act(() => {
      btn?.click();
    });
    expect(enable).toHaveBeenCalledTimes(1);
  });

  it('shows unavailable guidance when notifications are blocked', () => {
    mockToggle({ availability: 'blocked', error: 'Permission denied' });
    mount(<Alerts />);
    expect(box.textContent).toContain(alertToggle.UNAVAILABLE_TEXT.blocked);
    expect(box.querySelector('[role="alert"]')?.textContent).toBe('Permission denied');
  });

  it('disables the enable button when offline', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    mockToggle({ availability: 'ready' });
    mount(<Alerts />);
    const btn = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Enable alerts') as HTMLButtonElement | undefined;
    expect(btn?.disabled).toBe(true);
    expect(box.textContent).toContain('Turning on alerts needs a connection.');
  });

  it('groups urgent and non-urgent alerts, hides enable card when on, and shows full-alert details', async () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.44, lon: -78.44 });
    mockToggle({ on: true });

    const longDesc = 'Severe storm warning '.repeat(20);
    const urgent: WeatherAlert = {
      id: 'u1',
      event: 'Flash Flood Warning',
      severity: 'Severe',
      urgency: 'Immediate',
      headline: 'Flooding imminent',
      description: longDesc,
      instruction: 'Turn around.',
      area: 'Wake',
      ends: Date.now() + 3600_000,
    };
    const other: WeatherAlert = {
      id: 'o1',
      event: 'Wind Advisory',
      severity: 'Moderate',
      urgency: 'Expected',
      headline: 'Gusty winds',
      description: 'Gusts up to 45 mph.',
      instruction: '',
      area: 'Wake',
      ends: Date.now() + 7200_000,
    };
    vi.spyOn(data, 'loadAlerts').mockResolvedValue([urgent, other]);

    mount(<Alerts />);
    await flush();

    expect(box.querySelector('.enable')).toBeNull();
    expect(box.textContent).toContain('Active now');
    expect(box.textContent).toContain('Also in effect');
    expect(box.textContent).toContain('Flash Flood Warning');
    expect(box.textContent).toContain('Wind Advisory');
    expect(box.querySelector('details summary')?.textContent).toBe('Full alert');
  });

  it('shows no active alerts when clear, and retry card when checking fails', async () => {
    data.cityStore.add({ name: 'Austin', state: 'TX', lat: 30.44, lon: -97.44 });
    mockToggle({ on: true });

    const alertSpy = vi
      .spyOn(data, 'loadAlerts')
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce([]);

    mount(<Alerts />);
    await flush();

    expect(box.textContent).toContain('Could not check for alerts');
    const retry = box.querySelector('[role="alert"] button') as HTMLButtonElement | null;
    act(() => {
      retry?.click();
    });
    await flush();

    expect(alertSpy).toHaveBeenCalledTimes(2);
    expect(box.textContent).toContain('No active alerts');
  });
});
