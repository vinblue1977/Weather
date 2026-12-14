// @vitest-environment jsdom
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pan, pinchView, zoomBy, type View } from './geo';
import { TileMap, type TileCounts } from './TileMap';

const raleigh: View = { lat: 35.7721, lon: -78.6386, zoom: 7 };
const frames = ['2026-11-30T21:15:00Z', '2026-11-30T21:30:00Z', '2026-11-30T21:45:00Z', null];

let box: HTMLDivElement;

function mount(node: ComponentChildren) {
  act(() => {
    render(node, box);
  });
}

beforeEach(() => {
  box = document.createElement('div');
  document.body.appendChild(box);
});

afterEach(() => {
  act(() => {
    render(null, box);
  });
  box.remove();
});

describe('TileMap', () => {
  it('mounts only the active radar frame and its two neighbours, and places the marker pin', () => {
    const onCounts = vi.fn();
    mount(
      <TileMap
        view={raleigh}
        onView={vi.fn()}
        frames={frames}
        current={1}
        markers={[{ id: 'raleigh', lat: raleigh.lat, lon: raleigh.lon, label: 'Raleigh' }]}
        nonce={0}
        onCounts={onCounts}
      />,
    );

    const frameEls = [...box.querySelectorAll('.frame')];
    expect(frameEls).toHaveLength(3);
    expect(frameEls.filter((el) => el.getAttribute('aria-hidden') !== 'true')).toHaveLength(1);
    expect(frameEls[1]?.className).toBe('frame');
    expect(frameEls[0]?.className).toBe('frame hide');
    expect(frameEls[2]?.className).toBe('frame hide');

    const baseTiles = box.querySelectorAll('img.tile:not(.radar)');
    expect(baseTiles.length).toBeGreaterThan(0);

    const pin = box.querySelector('.pin');
    expect(pin?.textContent).toBe('Raleigh');
  });

  it('mounts further frames when asked to preload, and reports which frames are ready', () => {
    const onFrames = vi.fn<(r: boolean[]) => void>();
    mount(<TileMap view={raleigh} onView={vi.fn()} frames={frames} current={0} nonce={0} onCounts={vi.fn()} preload={3} onFrames={onFrames} />);
    // Frames 0, 1 and 2 by preload, plus 3 as the previous frame of 0.
    expect(box.querySelectorAll('.frame')).toHaveLength(4);
    expect(onFrames.mock.calls.at(-1)?.[0]).toEqual([false, false, false, false]);

    act(() => {
      box.querySelectorAll('.frame')[1]?.querySelectorAll('img.radar').forEach((img) => img.dispatchEvent(new Event('load')));
    });
    expect(onFrames.mock.calls.at(-1)?.[0]).toEqual([false, true, false, false]);
  });

  it('keeps showing the previous frame\'s tile where the new frame\'s tile is still loading', () => {
    const props = { view: raleigh, onView: vi.fn(), frames, nonce: 0, onCounts: vi.fn() };
    mount(<TileMap {...props} current={0} preload={1} />);
    act(() => {
      box.querySelectorAll('.frame')[0]?.querySelectorAll('img.radar').forEach((img) => img.dispatchEvent(new Event('load')));
    });
    mount(<TileMap {...props} current={1} preload={1} />);

    const els = [...box.querySelectorAll('.frame')];
    const old = els.find((f) => !f.classList.contains('hide') && f.getAttribute('aria-hidden') === 'true');
    expect(old).toBeDefined(); // the old frame stays visible under the loading one
    const oldTiles = [...(old?.querySelectorAll('img.radar') ?? [])];
    expect(oldTiles.length).toBeGreaterThan(0);
    expect(oldTiles.every((t) => !t.classList.contains('wait'))).toBe(true);

    // When the new frame's tiles are drawn they cover the old ones.
    act(() => {
      box.querySelectorAll('.frame:not([aria-hidden])')[0]?.querySelectorAll('img.radar').forEach((img) => img.dispatchEvent(new Event('load')));
    });
    expect(box.querySelectorAll('.frame:not(.hide)')).toHaveLength(1);
  });

  const loadAll = (sel: string) =>
    act(() => {
      box.querySelectorAll(sel).forEach((img) => img.dispatchEvent(new Event('load')));
    });

  it('keeps preloaded frames mounted and ready after Pause, so the next Play does not load them again', () => {
    const onFrames = vi.fn<(r: boolean[]) => void>();
    const props = { view: raleigh, onView: vi.fn(), frames, nonce: 0, onCounts: vi.fn(), onFrames };
    mount(<TileMap {...props} current={0} preload={4} />);
    loadAll('img.radar');
    expect(onFrames.mock.calls.at(-1)?.[0]).toEqual([true, true, true, true]);
    mount(<TileMap {...props} current={0} preload={0} />); // Pause: frame 2 is outside the neighbours but stays
    expect(onFrames.mock.calls.at(-1)?.[0]).toEqual([true, true, true, true]);
    expect(box.querySelectorAll('.frame')).toHaveLength(4);
  });

  it('drops the kept frames when the tiles on screen change or after a retry', () => {
    const onFrames = vi.fn<(r: boolean[]) => void>();
    const props = { onView: vi.fn(), frames, onCounts: vi.fn(), onFrames };
    mount(<TileMap {...props} view={raleigh} nonce={0} current={0} preload={4} />);
    loadAll('img.radar');
    mount(<TileMap {...props} view={raleigh} nonce={0} current={0} preload={0} />);
    expect(box.querySelectorAll('.frame')).toHaveLength(4);
    mount(<TileMap {...props} view={zoomBy(raleigh, 1)} nonce={0} current={0} preload={0} />);
    expect(box.querySelectorAll('.frame')).toHaveLength(3); // current, next, previous only
    mount(<TileMap {...props} view={zoomBy(raleigh, 1)} nonce={0} current={0} preload={4} />);
    mount(<TileMap {...props} view={zoomBy(raleigh, 1)} nonce={1} current={0} preload={0} />);
    expect(box.querySelectorAll('.frame')).toHaveLength(3);
  });

  it('keeps at most six frames warm after Pause and drops those that left the list', () => {
    const many = Array.from({ length: 12 }, (_, i) => `2026-11-30T21:${String(i * 5).padStart(2, '0')}:00Z`);
    const props = { view: raleigh, onView: vi.fn(), nonce: 0, onCounts: vi.fn() };
    mount(<TileMap {...props} frames={many} current={0} preload={12} />);
    mount(<TileMap {...props} frames={many} current={0} preload={0} />);
    // frames 0-5 kept, plus the previous neighbour (11): 7 in all.
    expect(box.querySelectorAll('.frame')).toHaveLength(7);
    mount(<TileMap {...props} frames={many.slice(6)} current={0} preload={0} />);
    expect(box.querySelectorAll('.frame')).toHaveLength(many.slice(6).filter((_, i) => i <= 1 || i === 5).length);
  });

  it('reports which frame stands in for the one that is still loading', () => {
    const onUnder = vi.fn<(i: number | null) => void>();
    const props = { view: raleigh, onView: vi.fn(), frames, nonce: 0, onCounts: vi.fn(), onUnder };
    mount(<TileMap {...props} current={0} preload={1} />);
    loadAll('.frame:not(.hide) img.radar');
    mount(<TileMap {...props} current={1} preload={1} />);
    expect(onUnder.mock.calls.at(-1)?.[0]).toBe(0);
    loadAll('.frame:not(.hide) img.radar');
    expect(onUnder.mock.calls.at(-1)?.[0]).toBeNull();
  });

  it('falls back to the frame by its time when the frame list shifts', () => {
    const a = ['2026-11-30T21:15:00Z', '2026-11-30T21:30:00Z', '2026-11-30T21:45:00Z', null];
    const b = ['2026-11-30T21:30:00Z', '2026-11-30T21:45:00Z', '2026-11-30T22:00:00Z', null];
    const props = { view: raleigh, onView: vi.fn(), nonce: 0, onCounts: vi.fn(), preload: 1 };
    mount(<TileMap {...props} frames={a} current={1} />);
    loadAll('.frame:not(.hide) img.radar'); // the 21:30 frame is fully drawn
    mount(<TileMap {...props} frames={b} current={2} />); // 22:00 is current; 21:30 moved to index 0
    const under = [...box.querySelectorAll('.frame:not(.hide)')].filter((f) => f.getAttribute('aria-hidden') === 'true');
    expect(under).toHaveLength(1);
    const src = under[0]?.querySelector('img.radar')?.getAttribute('src') ?? '';
    expect(decodeURIComponent(src)).toContain('21:30:00');
  });

  it('keeps the old tile where the new frame\'s tile failed, and does not use the fallback outside playback', () => {
    const props = { view: raleigh, onView: vi.fn(), frames, nonce: 0, onCounts: vi.fn() };
    mount(<TileMap {...props} current={0} preload={1} />);
    loadAll('.frame:not(.hide) img.radar');
    mount(<TileMap {...props} current={1} preload={1} />);
    const cur = [...box.querySelectorAll('.frame:not([aria-hidden]) img.radar')];
    act(() => {
      for (let i = 0; i < 2; i++) cur.forEach((img) => img.dispatchEvent(new Event('error')));
    });
    const old = [...box.querySelectorAll('.frame[aria-hidden="true"]:not(.hide) img.radar')];
    expect(old.length).toBeGreaterThan(0);
    expect(old.every((t) => !t.classList.contains('wait'))).toBe(true);

    mount(<TileMap {...props} current={2} preload={0} />);
    expect(box.querySelectorAll('.frame')).toHaveLength(3);
    expect(box.querySelectorAll('.frame:not(.hide)')).toHaveLength(1);
  });

  it('omits the pin when there are no markers and tracks radar tile load/error counts across retries', () => {
    const onCounts = vi.fn<(c: TileCounts) => void>();
    mount(<TileMap view={raleigh} onView={vi.fn()} frames={frames} current={3} nonce={0} onCounts={onCounts} />);

    expect(box.querySelector('.pin')).toBeNull();
    const lastBefore = onCounts.mock.calls.at(-1)?.[0];
    expect(lastBefore).toBeDefined();
    const total = lastBefore?.total ?? 0;
    expect(total).toBeGreaterThan(0);

    const activeFrame = box.querySelector('.frame:not(.hide)');
    const radarImgs = [...(activeFrame?.querySelectorAll('img.radar') ?? [])];
    expect(radarImgs).toHaveLength(total);

    act(() => {
      radarImgs[0]?.dispatchEvent(new Event('load'));
      // The first error retries the tile without CORS; only the second counts as failed.
      radarImgs[1]?.dispatchEvent(new Event('error'));
    });
    expect(onCounts.mock.calls.at(-1)?.[0]).toEqual({ loaded: 1, failed: 0, total });
    expect(radarImgs[1]?.hasAttribute('crossorigin')).toBe(false);
    act(() => {
      radarImgs[1]?.dispatchEvent(new Event('error'));
    });

    expect(onCounts.mock.calls.at(-1)?.[0]).toEqual({ loaded: 1, failed: 1, total });

    // Bumping nonce starts a fresh count for the retry.
    mount(<TileMap view={raleigh} onView={vi.fn()} frames={frames} current={3} nonce={1} onCounts={onCounts} />);
    expect(onCounts.mock.calls.at(-1)?.[0]).toEqual({ loaded: 0, failed: 0, total });
  });

  it('pans and zooms from keyboard and pointer drag', () => {
    const onView = vi.fn<(v: View) => void>();
    mount(<TileMap view={raleigh} onView={onView} frames={frames} current={3} nonce={0} onCounts={vi.fn()} />);

    const map = box.querySelector('[role="application"]') as HTMLElement | null;
    expect(map).not.toBeNull();
    if (!map) return;

    act(() => {
      map.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      map.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }));
      map.dispatchEvent(new KeyboardEvent('keydown', { key: '-', bubbles: true }));
    });

    expect(onView).toHaveBeenNthCalledWith(1, pan(raleigh, 80, 0));
    expect(onView).toHaveBeenNthCalledWith(2, zoomBy(raleigh, 1));
    expect(onView).toHaveBeenNthCalledWith(3, zoomBy(raleigh, -1));

    map.setPointerCapture = vi.fn();
    act(() => {
      const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 120 });
      Object.assign(down, { pointerId: 1 });
      map.dispatchEvent(down);

      const move = new MouseEvent('pointermove', { bubbles: true, clientX: 140, clientY: 90 });
      Object.assign(move, { pointerId: 1 });
      map.dispatchEvent(move);

      const up = new MouseEvent('pointerup', { bubbles: true });
      Object.assign(up, { pointerId: 1 });
      map.dispatchEvent(up);
    });

    expect(onView).toHaveBeenNthCalledWith(4, pan(raleigh, 40, -30));
  });

  function pointer(map: HTMLElement, type: string, pointerId: number, clientX: number, clientY: number) {
    const e = new MouseEvent(type, { bubbles: true, clientX, clientY });
    Object.assign(e, { pointerId });
    act(() => {
      map.dispatchEvent(e);
    });
  }

  function pinchSetup() {
    const onView = vi.fn<(v: View) => void>();
    mount(<TileMap view={raleigh} onView={onView} frames={frames} current={3} nonce={0} onCounts={vi.fn()} />);
    const map = box.querySelector('[role="application"]') as HTMLElement;
    map.setPointerCapture = vi.fn();
    const layers = box.querySelector('.maplayers') as HTMLElement;
    pointer(map, 'pointerdown', 1, 130, 210);
    pointer(map, 'pointerdown', 2, 230, 210);
    return { onView, map, layers };
  }

  it('stretches the map while two fingers spread, then zooms once around them when one lifts', () => {
    const { onView, map, layers } = pinchSetup();
    pointer(map, 'pointermove', 1, 80, 210);
    pointer(map, 'pointermove', 2, 280, 210);

    expect(onView).not.toHaveBeenCalled();
    expect(layers.style.transform).toContain('scale(2)');

    pointer(map, 'pointerup', 2, 280, 210);
    expect(layers.style.transform).toBe('');
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onView).toHaveBeenLastCalledWith(pinchView(raleigh, { w: 360, h: 420 }, { x: 180, y: 210 }, { x: 180, y: 210 }, 2));

    // The finger still down drags from where it is, without a jump.
    pointer(map, 'pointermove', 1, 90, 215);
    expect(onView).toHaveBeenLastCalledWith(pan(raleigh, 10, 5));
  });

  it('drops a pinch the browser cancels', () => {
    const { onView, map, layers } = pinchSetup();
    pointer(map, 'pointermove', 2, 330, 210);
    pointer(map, 'pointercancel', 2, 330, 210);

    expect(layers.style.transform).toBe('');
    expect(onView).not.toHaveBeenCalled();
  });

  it('ignores a pinch if something else moved the map while the fingers were down', () => {
    const { onView, map } = pinchSetup();
    pointer(map, 'pointermove', 2, 330, 210);
    mount(<TileMap view={zoomBy(raleigh, -1)} onView={onView} frames={frames} current={3} nonce={0} onCounts={vi.fn()} />);
    pointer(map, 'pointerup', 2, 330, 210);

    expect(onView).not.toHaveBeenCalled();
  });
});
