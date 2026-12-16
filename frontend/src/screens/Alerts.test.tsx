// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, type Api, type Settings as ServerSettings } from '../api';
import * as data from '../data';
import * as runtime from '../runtime';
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

function makeFakeApi(overrides: Partial<Api> = {}): Api {
  const defaultSettings: ServerSettings = { minSeverity: 'Severe', allClear: true, notifications: true };
  return {
    register: vi.fn(async () => defaultSettings),
    forget: vi.fn(async () => {}),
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

/** Opens a collapsed card by its title. */
function openSection(title: string): HTMLButtonElement {
  const head = [...box.querySelectorAll('button.collhead')].find((b) => b.textContent?.startsWith(title)) as HTMLButtonElement;
  act(() => {
    head.click();
  });
  return head;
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

  describe('settings (moved here from the old Settings screen)', () => {
    it('keeps Alert settings and Alerts by city closed at first, with a summary on each, and opens them on tap', async () => {
      data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.55, lon: -78.55 });
      data.cityStore.add({ name: 'Austin', state: 'TX', lat: 30.11, lon: -97.11 });
      const first = data.cityStore.get().cities[0];
      if (first) data.cityStore.setAlerts(first.id, false);
      vi.spyOn(runtime, 'getApi').mockReturnValue(makeFakeApi());
      mockToggle({ on: true });
      mount(<Alerts />);
      await flush();

      const heads = [...box.querySelectorAll('button.collhead')];
      expect(heads.map((h) => h.textContent)).toEqual(['Alert settingsOn · Severe+›', 'Alerts by city1 of 2 on›']);
      expect(heads.every((h) => h.getAttribute('aria-expanded') === 'false')).toBe(true);
      expect(box.querySelector('[aria-label="All-clear messages"]')).toBeNull();

      const head = openSection('Alert settings');
      expect(head.getAttribute('aria-expanded')).toBe('true');
      expect(box.querySelector('[aria-label="All-clear messages"]')).not.toBeNull();
      act(() => {
        head.click();
      });
      expect(box.querySelector('[aria-label="All-clear messages"]')).toBeNull();
      expect(box.textContent).toContain('Weather data: Open-Meteo, NWS backup.');
    });

    it('turns alerts off from Alert settings and switches a city, while alerts are off the cities card stays active with a note and Alert settings cannot open', () => {
      data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.55, lon: -78.55 });
      const enable = vi.fn(async () => {});
      mockToggle({ on: false, enable });
      mount(<Alerts />);

      const settingsHead = [...box.querySelectorAll('button.collhead')][0] as HTMLButtonElement;
      expect(settingsHead.disabled).toBe(true);
      expect(settingsHead.textContent).toContain('Off');
      openSection('Alerts by city');
      expect(box.textContent).toContain('Saved now.');
      const cityHead = [...box.querySelectorAll('button.collhead')][1] as HTMLButtonElement;
      expect(cityHead.textContent).toContain('1 of 1 on · alerts off');
      expect(cityHead.disabled).toBe(false);
      expect(cityHead.closest('section')?.classList.contains('dim')).toBe(false);
      const citySwitch = box.querySelector('button[role="switch"][aria-label="Alerts for Raleigh, NC"]') as HTMLButtonElement;
      expect(citySwitch.getAttribute('aria-checked')).toBe('true');
      act(() => {
        citySwitch.click();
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
      mockToggle({ on: true });
      mount(<Alerts />);
      await flush();
      openSection('Alert settings');

      expect(api.getSettings).toHaveBeenCalledTimes(1);
      const extremeBtn = [...box.querySelectorAll('[role="radiogroup"] button')].find((b) => b.textContent === 'Extreme') as HTMLButtonElement | undefined;
      expect(extremeBtn).toBeDefined();
      act(() => {
        extremeBtn?.click();
      });
      await flush();
      expect(api.putSettings).toHaveBeenCalledWith({ minSeverity: 'Extreme' });

      const levels = [...box.querySelectorAll('[role="radiogroup"] button')].map((b) => b.textContent);
      expect(levels).toEqual(['Minor+', 'Moderate+', 'Severe+', 'Extreme']);
      const minorBtn = [...box.querySelectorAll('[role="radiogroup"] button')].find((b) => b.textContent === 'Minor+') as HTMLButtonElement | undefined;
      act(() => {
        minorBtn?.click();
      });
      await flush();
      expect(api.putSettings).toHaveBeenCalledWith({ minSeverity: 'Minor' });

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

    it('shows the offline notice and disables the alert controls when offline', async () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      vi.spyOn(runtime, 'getApi').mockReturnValue(makeFakeApi());
      const disable = vi.fn(async () => {});
      mockToggle({ on: true, disable });
      mount(<Alerts />);
      await flush();
      openSection('Alert settings');

      expect(box.textContent).toContain('Offline. Alert settings need a connection');
      const mainSwitch = box.querySelector('button[role="switch"][aria-label="Severe weather alerts"]') as HTMLButtonElement | null;
      const sendBtn = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Send') as HTMLButtonElement | undefined;
      expect(mainSwitch?.disabled).toBe(true);
      expect(sendBtn?.disabled).toBe(true);
    });

    it('shows the offline notice outside the closed card, and "On" alone until the saved level has loaded', () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      vi.spyOn(runtime, 'getApi').mockReturnValue(makeFakeApi({ getSettings: vi.fn(() => new Promise<ServerSettings>(() => {})) }));
      mockToggle({ on: true });
      mount(<Alerts />);

      expect(box.textContent).toContain('Offline. Alert settings need a connection');
      expect([...box.querySelectorAll('button.collhead')][0]?.textContent).toBe('Alert settingsOn›');
    });

    it('closes Alert settings when alerts go off, so it does not reopen by itself', () => {
      vi.spyOn(runtime, 'getApi').mockReturnValue(makeFakeApi());
      const spy = mockToggle({ on: true });
      mount(<Alerts />);
      openSection('Alert settings');
      expect(box.querySelector('[aria-label="All-clear messages"]')).not.toBeNull();

      spy.mockReturnValue({ on: false, busy: false, error: '', availability: 'ready', enable: vi.fn(async () => {}), disable: vi.fn(async () => {}) });
      mount(<Alerts />);
      expect(box.querySelector('[aria-label="All-clear messages"]')).toBeNull();
      spy.mockReturnValue({ on: true, busy: false, error: '', availability: 'ready', enable: vi.fn(async () => {}), disable: vi.fn(async () => {}) });
      mount(<Alerts />);
      expect(box.querySelector('[aria-label="All-clear messages"]')).toBeNull();
    });

    it('has no Settings or gear button in the header', () => {
      mockToggle({ on: true });
      mount(<Alerts />);
      expect(box.querySelector('a[href="#/settings"]')).toBeNull();
    });
  });
});

describe('Delete my data', () => {
  const button = (text: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
  const tap = async (text: string) => {
    act(() => {
      button(text)?.click();
    });
    await flush();
  };

  function setup(on = false) {
    data.cityStore.add({ name: 'Raleigh', state: 'NC', lat: 35.55, lon: -78.55 });
    vi.spyOn(data, 'loadAlerts').mockResolvedValue([]);
    vi.spyOn(runtime, 'getApi').mockReturnValue(makeFakeApi());
    vi.spyOn(runtime, 'canDeleteData').mockReturnValue(true);
    mockToggle({ on });
    const remove = vi.spyOn(runtime, 'deleteMyData').mockResolvedValue(undefined);
    mount(<Alerts />);
    openSection('Your data');
    return remove;
  }

  it('is offered with alerts off, asks first without window.confirm, and Cancel does nothing', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    const remove = setup(false);
    await tap('Delete my data');
    expect(box.textContent).toContain('Your saved cities stay on this device.');
    await tap('Cancel');
    expect(button('Delete my data')).toBeDefined();
    expect(remove).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('deletes after confirming, says so, and keeps the saved cities', async () => {
    const remove = setup(true);
    await tap('Delete my data');
    await tap('Delete data');
    expect(remove).toHaveBeenCalledTimes(1);
    expect(box.querySelector('[role="status"].note')?.textContent).toContain('Your data was deleted');
    expect(data.cityStore.get().cities).toHaveLength(1);
  });

  it('never says deleted when the request failed, and can be tried again', async () => {
    const remove = setup(true);
    remove.mockRejectedValueOnce(new ApiError(0, 'Could not reach the alert service'));
    await tap('Delete my data');
    await tap('Delete data');
    expect(box.querySelector('.problem')?.textContent).toBe(
      'Could not confirm that your data was deleted. Could not reach the alert service. Check your connection and try again.',
    );
    expect(box.textContent).not.toContain('Your data was deleted');
    expect(box.textContent).toContain('Not confirmed');
    await tap('Delete my data');
    await tap('Delete data');
    expect(box.textContent).toContain('Your data was deleted');
  });

  it('locks the other alert controls while deleting', async () => {
    vi.spyOn(runtime.deletion, 'get').mockReturnValue(true);
    setup(true);
    await flush();
    openSection('Alert settings');
    openSection('Alerts by city');
    const switches = [...box.querySelectorAll<HTMLButtonElement>('button[role="switch"], [role="radiogroup"] button')];
    expect(switches.length).toBeGreaterThan(3);
    expect(switches.every((b) => b.disabled)).toBe(true);
    expect(button('Send')?.disabled).toBe(true);
    expect(button('Delete my data')?.disabled).toBe(true);
  });

  it('drops "Deleted" as soon as an attempt to turn alerts on starts, even one that fails', async () => {
    setup(false);
    await tap('Delete my data');
    await tap('Delete data');
    expect(box.textContent).toContain('Your data was deleted');
    mockToggle({ on: false, busy: true });
    mount(<Alerts />);
    await flush();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(box.textContent).not.toContain('Your data was deleted');
  });

  it('makes no device ID while alerts are off', async () => {
    setup(false);
    await flush();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(runtime.getApi).not.toHaveBeenCalled();
  });

  it('cannot be started offline', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    setup(false);
    expect(button('Delete my data')?.disabled).toBe(true);
    expect(box.textContent).toContain('Deleting needs a connection.');
  });
});
