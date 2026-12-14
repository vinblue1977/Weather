// @vitest-environment jsdom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BLUE, SNOW } from './radarColor';
import { RadarTile } from './RadarTile';
import { COLS, ROWS, type TempGrid } from './temperature';

let box: HTMLDivElement;
const cold = (): TempGrid => ({ temps: new Array<number>(ROWS * COLS).fill(15) });
const onOk = vi.fn();
const onErr = vi.fn();

function mount(temps?: TempGrid | null | 'pending') {
  act(() => {
    render(<RadarTile url="https://radar.test/t.png" z={6} x={17} y={25} temps={temps} left={1} top={2} onOk={onOk} onErr={onErr} />, box);
  });
  return box.querySelector('img') as HTMLImageElement;
}

async function loaded(img: HTMLImageElement) {
  await act(async () => {
    img.dispatchEvent(new Event('load'));
    await Promise.resolve();
    await Promise.resolve();
  });
}

function fakeCanvas(getImageData: () => unknown) {
  const putImageData = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), getImageData, putImageData } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['x'], { type: 'image/png' })));
  return putImageData;
}

beforeEach(() => {
  box = document.createElement('div');
  document.body.appendChild(box);
  onOk.mockReset();
  onErr.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:recoloured');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  act(() => {
    render(null, box);
  });
  box.remove();
  vi.restoreAllMocks();
});

/** The first pixel is `want` (give or take a unit, as the hue is read from NOAA's blue) and see-through, as weak echoes are drawn. */
function expectWeak(data: Uint8ClampedArray, want: readonly number[]) {
  want.forEach((v, k) => expect(Math.abs((data[k] ?? 0) - v)).toBeLessThanOrEqual(3));
  expect(data[3]).toBeGreaterThan(0);
  expect(data[3]).toBeLessThan(255);
}

describe('RadarTile', () => {
  it('loads with CORS, stays hidden, then shows a recoloured copy and counts the tile once', async () => {
    const data = new Uint8ClampedArray([0x63, 0x76, 0xa8, 255]);
    const putImageData = fakeCanvas(() => ({ data }));
    const img = mount();
    expect(img.getAttribute('crossorigin')).toBe('anonymous');
    expect(img.className).toContain('wait');

    await loaded(img);
    expect(onOk).toHaveBeenCalledTimes(1);
    expectWeak(data, BLUE);
    expect(putImageData).toHaveBeenCalled();
    expect(img.getAttribute('src')).toBe('blob:recoloured');

    // The recoloured copy loading reveals the tile and is not counted again.
    await loaded(img);
    expect(img.className).not.toContain('wait');
    expect(onOk).toHaveBeenCalledTimes(1);
  });

  it('shows the plain tile when there is no canvas', async () => {
    const img = mount(); // jsdom has no canvas support, so getContext gives nothing usable
    await loaded(img);
    expect(onOk).toHaveBeenCalledTimes(1);
    expect(img.className).not.toContain('wait');
    expect(img.getAttribute('src')).toBe('https://radar.test/t.png');
  });

  it('shows the plain tile when the canvas is tainted', async () => {
    fakeCanvas(() => {
      throw new DOMException('tainted', 'SecurityError');
    });
    const img = mount();
    await loaded(img);
    expect(onOk).toHaveBeenCalledTimes(1);
    expect(img.className).not.toContain('wait');
    expect(img.getAttribute('src')).toBe('https://radar.test/t.png');
  });

  it('retries without CORS after a first error and reports failure only after a second', () => {
    const img = mount();
    act(() => {
      img.dispatchEvent(new Event('error'));
    });
    expect(img.hasAttribute('crossorigin')).toBe(false);
    expect(onErr).not.toHaveBeenCalled();

    act(() => {
      img.dispatchEvent(new Event('error'));
    });
    expect(onErr).toHaveBeenCalledTimes(1);
    expect(onOk).not.toHaveBeenCalled();
  });

  it('falls back to the plain tile if the recoloured copy fails to load, and revokes its blob on unmount', async () => {
    fakeCanvas(() => ({ data: new Uint8ClampedArray([0x63, 0x76, 0xa8, 255]) }));
    const img = mount();
    await loaded(img);
    expect(img.getAttribute('src')).toBe('blob:recoloured');

    act(() => {
      img.dispatchEvent(new Event('error'));
    });
    expect(img.getAttribute('src')).toBe('https://radar.test/t.png');
    expect(img.className).not.toContain('wait');
    expect(onErr).not.toHaveBeenCalled();

    act(() => {
      render(null, box);
    });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:recoloured');
  });

  const settle = () =>
    act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });

  it('draws rain at once while the temperatures load, then redraws snow where it is freezing', async () => {
    const data = new Uint8ClampedArray(256 * 256 * 4);
    data.set([0x63, 0x76, 0xa8, 255]);
    fakeCanvas(() => ({ data }));
    const img = mount('pending');
    await loaded(img);
    expect(onOk).toHaveBeenCalledTimes(1);
    expectWeak(data, BLUE);
    expect(img.getAttribute('src')).toBe('blob:recoloured');

    mount(cold());
    await settle();
    expectWeak(data, SNOW[0] ?? []);
  });

  it('redraws when temperatures arrive after an earlier failure, and not when they fail again', async () => {
    const data = new Uint8ClampedArray(256 * 256 * 4);
    data.set([0x63, 0x76, 0xa8, 255]);
    const put = fakeCanvas(() => ({ data }));
    const img = mount(null);
    await loaded(img);
    const drawn = put.mock.calls.length;
    mount(null);
    await settle();
    expect(put.mock.calls.length).toBe(drawn);

    mount(cold());
    await settle();
    expect(put.mock.calls.length).toBe(drawn + 1);
    expectWeak(data, SNOW[0] ?? []);
  });

  it('draws rain when the temperatures could not be fetched', async () => {
    const data = new Uint8ClampedArray([0x63, 0x76, 0xa8, 255]);
    fakeCanvas(() => ({ data }));
    const img = mount(null);
    await loaded(img);
    expectWeak(data, BLUE);
  });
});
