// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, type Api, type Settings as ServerSettings } from '../api';
import * as data from '../data';
import * as runtime from '../runtime';
import * as alertToggle from '../useAlertToggle';
import { Settings } from './Settings';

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

function makeFakeApi(overrides: Partial<Api> = {}): Api {
  const defaultSettings: ServerSettings = { minSeverity: 'Severe', allClear: true, notifications: true };
  return {
    register: vi.fn(async () => defaultSettings),
    forget: vi.fn(async () => null),
    getSettings: vi.fn(async () => defaultSettings),
    putSettings: vi.fn(async (patch) => ({ ...defaultSettings, ...patch })),
    putSubscription: vi.fn(async () => null),
    deleteSubscription: vi.fn(async () => null),
    test: vi.fn(async () => null),
    listCities: vi.fn(async () => []),
    addCity: vi.fn(async (c) => ({ id: '1', ...c })),
    setCityAlerts: vi.fn(async () => null),
    removeCity: vi.fn(async () => null),
    ...overrides,
  };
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

describe('Settings', () => {
  it('enables notifications and updates per-city alert switches', () => {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.55, lon: -78.55 });
    const enable = vi.fn(async () => {});
    vi.spyOn(alertToggle, 'useAlertToggle').mockReturnValue({
      on: false,
      busy: false,
      error: '',
      availability: 'ready',
      enable,
      disable: vi.fn(async () => {}),
    });

    mount(<Settings />);

    const mainSwitch = box.querySelector('button[role="switch"][aria-label="Severe weather alerts"]') as HTMLButtonElement | null;
    expect(mainSwitch?.getAttribute('aria-checked')).toBe('false');
    act(() => {
      mainSwitch?.click();
    });
    expect(enable).toHaveBeenCalledTimes(1);

    const citySwitch = box.querySelector('button[role="switch"][aria-label="Alerts for Raleigh, NC"]') as HTMLButtonElement | null;
    expect(citySwitch?.getAttribute('aria-checked')).toBe('true');
    act(() => {
      citySwitch?.click();
    });
    expect(data.cityStore.get().cities[0]?.alerts).toBe(false);
  });

  it('loads and updates server notification settings and handles test notifications', async () => {
    const api = makeFakeApi({
      test: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new ApiError(429, 'Too many requests')),
    });
    vi.spyOn(runtime, 'getApi').mockReturnValue(api);
    vi.spyOn(alertToggle, 'useAlertToggle').mockReturnValue({
      on: true,
      busy: false,
      error: '',
      availability: 'ready',
      enable: vi.fn(async () => {}),
      disable: vi.fn(async () => {}),
    });

    mount(<Settings />);
    await flush();

    expect(api.getSettings).toHaveBeenCalledTimes(1);

    const extremeBtn = [...box.querySelectorAll('[role="radiogroup"] button')].find((b) => b.textContent === 'Extreme') as HTMLButtonElement | undefined;
    expect(extremeBtn).toBeDefined();
    act(() => {
      extremeBtn?.click();
    });
    await flush();
    expect(api.putSettings).toHaveBeenCalledWith({ minSeverity: 'Extreme' });

    const allClear = box.querySelector('button[role="switch"][aria-label="All-clear messages"]') as HTMLButtonElement | null;
    act(() => {
      allClear?.click();
    });
    await flush();
    expect(api.putSettings).toHaveBeenCalledWith({ allClear: false });

    const sendBtn = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Send') as HTMLButtonElement | undefined;
    act(() => {
      sendBtn?.click();
    });
    await flush();
    expect(box.textContent).toContain('Sent. It should arrive in a few seconds.');

    act(() => {
      sendBtn?.click();
    });
    await flush();
    expect(box.textContent).toContain('Wait a minute before sending another test.');
  });

  it('shows offline notice and disables alert controls when offline', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    vi.spyOn(runtime, 'getApi').mockReturnValue(makeFakeApi());
    vi.spyOn(alertToggle, 'useAlertToggle').mockReturnValue({
      on: true,
      busy: false,
      error: '',
      availability: 'ready',
      enable: vi.fn(async () => {}),
      disable: vi.fn(async () => {}),
    });

    mount(<Settings />);
    await flush();

    expect(box.textContent).toContain('Offline. Alert settings need a connection');
    const mainSwitch = box.querySelector('button[role="switch"][aria-label="Severe weather alerts"]') as HTMLButtonElement | null;
    const sendBtn = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Send') as HTMLButtonElement | undefined;
    expect(mainSwitch?.disabled).toBe(true);
    expect(sendBtn?.disabled).toBe(true);
  });
});
