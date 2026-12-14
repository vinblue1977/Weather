// @vitest-environment jsdom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';

vi.mock('./screens/Today', () => ({ Today: () => <p>today</p> }));
vi.mock('./screens/Cities', () => ({ Cities: () => <p>cities</p> }));
vi.mock('./screens/AddCity', () => ({ AddCity: () => <p>add</p> }));
vi.mock('./screens/MapScreen', () => ({ MapScreen: () => <p>map</p> }));
vi.mock('./screens/Alerts', () => ({ Alerts: () => <p>alerts</p> }));

let box: HTMLDivElement;
const scrollTo = vi.fn();

beforeEach(() => {
  window.scrollTo = scrollTo;
  scrollTo.mockClear();
  location.hash = '#/';
  box = document.createElement('div');
  document.body.appendChild(box);
});

afterEach(() => {
  act(() => {
    render(null, box);
  });
  box.remove();
});

describe('App', () => {
  it('opens each screen at the top of the page', () => {
    act(() => {
      render(<App />, box);
    });
    expect(scrollTo).not.toHaveBeenCalled(); // first load: left alone
    act(() => {
      location.hash = '#/map';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(box.textContent).toContain('map');
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    scrollTo.mockClear();
    act(() => {
      location.hash = '#/alerts';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });
});
