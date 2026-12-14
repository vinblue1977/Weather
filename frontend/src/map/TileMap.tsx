import { useEffect, useRef, useState } from 'preact/hooks';

import { clampScale, pan, pinchView, toPixel, visibleTiles, zoomBy, type Point, type Size, type View } from './geo';
import { alertsUrl, baseUrl, radarUrl } from './radar';
import { AlertsTile } from './AlertsTile';
import { RadarTile } from './RadarTile';
import type { TempGrid } from './temperature';
import type { WindGrid } from './wind';
import { WindLayer } from './WindLayer';

/** CARTO key from the build (VITE_CARTO_KEY); empty in dev and tests, which use the keyless URL. */
const CARTO_KEY = import.meta.env.VITE_CARTO_KEY;

/** Most frames kept mounted after Pause (memory on small phones). */
const WARM_MAX = 6;

export interface TileCounts {
  loaded: number;
  failed: number;
  total: number;
}

interface Props {
  view: View;
  onView: (v: View) => void;
  /** Frames to draw: an ISO time per frame (null = the latest). The one at `current` is visible. */
  frames: (string | null)[];
  current: number;
  /** The saved city to mark. */
  marker?: { lat: number; lon: number; label: string };
  /** Bump to reload radar tiles after an error. */
  nonce: number;
  onCounts: (c: TileCounts) => void;
  /** Air temperatures for rain-or-snow colours (see RadarTile). */
  temps?: TempGrid | null | 'pending';
  /** Draw wind arrows from this grid. */
  wind?: WindGrid | null;
  /** Draw the NWS warnings layer over the radar; `alertsStamp` changes when its tiles should be fetched again. */
  alerts?: boolean;
  alertsStamp?: number;
  /** Told when some warnings tiles could not be loaded, so the screen can say the map may be missing warnings. */
  onAlertsFailed?: (failed: boolean) => void;
  /** How many frames to mount, counting from the current one onward (default: just the current and its neighbours). Playback raises it to preload. */
  preload?: number;
  /** Told, per frame, whether all its tiles on screen have settled (drawn or failed). */
  onFrames?: (ready: boolean[]) => void;
  /** Told which frame's tiles stand in for the current one while it loads (null: none), so the screen can label the right time. */
  onUnder?: (index: number | null) => void;
}

/** A small slippy map: dark base tiles with radar frames on top. Drag to pan; pinch or the buttons zoom. No map library. */
export function TileMap({ view, onView, frames, current, marker, nonce, onCounts, temps, wind, alerts = false, alertsStamp = 0, onAlertsFailed, preload = 0, onFrames, onUnder }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ w: 360, h: 420 });
  // Fingers (or the mouse button) currently down, by pointer id, in box px. One drags; two pinch.
  const pointers = useRef(new Map<number, Point>());
  const pinch = useRef<{ view: View; from: Point; dist: number; to: Point; scale: number } | null>(null);
  // While pinching, the drawn layers are only stretched; tiles for the new zoom level load when the fingers lift.
  const [stretch, setStretch] = useState<{ transform: string; scale: number } | null>(null);
  // Outcome per radar tile url, so panning (which keeps most tiles) does not lose the count. Tagged with the retry
  // number, so a retry starts clean without a post-render reset that could wipe an already-cached tile's result.
  const [stored, setStored] = useState<{ nonce: number; map: Record<string, 'ok' | 'err'> }>({ nonce, map: {} });
  const results = stored.nonce === nonce ? stored.map : {};
  const record = (url: string, v: 'ok' | 'err') => setStored((r) => ({ nonce, map: { ...(r.nonce === nonce ? r.map : {}), [url]: v } }));

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth || 360, h: el.clientHeight || 420 });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const tiles = visibleTiles(view, size);
  const currentTime = frames[current] ?? null;
  const urls = tiles.map((t) => radarUrl(currentTime, t.z, t.x, t.y));
  const loaded = urls.filter((u) => results[u] === 'ok').length;
  const failed = urls.filter((u) => results[u] === 'err').length;
  const total = urls.length;

  useEffect(() => onCounts({ loaded, failed, total }), [loaded, failed, total]);

  // Tiles currently mounted that are drawn, or failed, by url: the basis for "is this frame ready". A tile leaves the sets when
  // it unmounts (its frame moved out of range, or a retry), so a frame that must load again is not reported ready. Ref-backed
  // sets with a counter, so one tile does not copy a map.
  const drawn = useRef(new Set<string>());
  const bad = useRef(new Set<string>());
  const [, setTick] = useState(0);
  const mark = (set: Set<string>, url: string, on: boolean) => {
    if (on === set.has(url)) return;
    if (on) set.add(url);
    else set.delete(url);
    setTick((n) => n + 1);
  };
  const frameReady = frames.map((time) => tiles.every((t) => {
    const u = radarUrl(time, t.z, t.x, t.y);
    return drawn.current.has(u) || bad.current.has(u);
  }));
  const readyKey = frameReady.map((r) => (r ? 1 : 0)).join('');
  useEffect(() => onFrames?.(frameReady), [readyKey]);
  // The last frame that was fully drawn, by time (frame positions shift when the times refresh). While the current frame
  // is still loading, its missing tiles show this frame's tiles instead of a hole. Only used while playing (`preload`).
  const lastFull = useRef<{ nonce: number; key: string } | null>(null);
  const keyOf = (time: string | null) => time ?? 'latest';
  useEffect(() => {
    if (frameReady[current]) lastFull.current = { nonce, key: keyOf(frames[current] ?? null) };
  }, [readyKey, current]);
  const lf = lastFull.current && lastFull.current.nonce === nonce ? lastFull.current.key : null;
  const lfIndex = lf === null ? -1 : frames.findIndex((t) => keyOf(t) === lf);
  const under = preload > 0 && lfIndex >= 0 && lfIndex !== current && !frameReady[current] ? lfIndex : null;
  useEffect(() => onUnder?.(under), [under]);
  useEffect(() => () => onUnder?.(null), []);
  // Frames the preload has mounted stay mounted after Pause (up to WARM_MAX of them, the ones nearest ahead of the current
  // frame), so the next Play does not fetch them again. The set is only ever what the preload already mounted, is dropped
  // when the tiles on screen change (pan or zoom) or after a retry, and loses frames that left the list. It is written in an
  // effect, so rendering stays pure.
  const warm = useRef<{ sig: string; keys: Set<string> }>({ sig: '', keys: new Set() });
  const sig = `${nonce}|${tiles.map((t) => `${t.z}/${t.x}/${t.y}`).join(',')}`;
  const framesKey = frames.map(keyOf).join('|');
  useEffect(() => {
    if (warm.current.sig !== sig) warm.current = { sig, keys: new Set() };
    const listed = new Set(frames.map(keyOf));
    const keys = new Set([...warm.current.keys].filter((k) => listed.has(k)));
    if (preload > 0) {
      keys.clear();
      for (let k = 0; k < Math.min(preload, WARM_MAX, frames.length); k++) keys.add(keyOf(frames[(current + k) % frames.length] ?? null));
    }
    warm.current.keys = keys;
  }, [sig, framesKey, preload, current]);
  const warmKeys = warm.current.sig === sig ? warm.current.keys : null;
  // Warnings tiles: which urls failed (a later success clears it). Any failed tile on screen means warnings may be missing.
  const [alertErr, setAlertErr] = useState<{ nonce: number; map: Record<string, boolean> }>({ nonce, map: {} });
  const alertUrls = alerts ? tiles.map((t) => alertsUrl(t.z, t.x, t.y, alertsStamp)) : [];
  const alertsFailed = alertUrls.some((u) => alertErr.nonce === nonce && alertErr.map[u]);
  const markAlert = (url: string, bad: boolean) => setAlertErr((r) => ({ nonce, map: { ...(r.nonce === nonce ? r.map : {}), [url]: bad } }));
  useEffect(() => onAlertsFailed?.(alertsFailed), [alertsFailed]);

  const at = (e: PointerEvent): Point => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** Midpoint and spread of the first two pointers. */
  const fingers = () => {
    const [a, b] = [...pointers.current.values()];
    if (!a || !b) return null;
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const onDown = (e: PointerEvent) => {
    // A third finger is ignored.
    if (pointers.current.size >= 2) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, at(e));
    const f = fingers();
    if (f) pinch.current = { view, from: f.mid, dist: f.dist, to: f.mid, scale: 1 };
  };
  const onMove = (e: PointerEvent) => {
    const last = pointers.current.get(e.pointerId);
    if (!last) return;
    const next = at(e);
    pointers.current.set(e.pointerId, next);
    const p = pinch.current;
    const f = fingers();
    if (p && f) {
      p.to = f.mid;
      p.scale = clampScale(view, f.dist / p.dist);
      setStretch({ transform: `translate(${p.to.x - p.scale * p.from.x}px, ${p.to.y - p.scale * p.from.y}px) scale(${p.scale})`, scale: p.scale });
    } else onView(pan(view, next.x - last.x, next.y - last.y));
  };
  /** A finger left. A finished pinch settles on a zoom level; a cancelled one is dropped. The other finger can go on dragging. */
  const release = (e: PointerEvent, commit: boolean) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const p = pinch.current;
    if (!p) return;
    pinch.current = null;
    setStretch(null);
    // If something else moved the map meanwhile (a city or zoom button), that wins.
    if (commit && p.view === view) onView(pinchView(view, size, p.from, p.to, p.scale));
  };
  const onUp = (e: PointerEvent) => release(e, true);
  const onCancel = (e: PointerEvent) => release(e, false);
  const onKey = (e: KeyboardEvent) => {
    const step = 80;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const m = moves[e.key];
    if (m) {
      e.preventDefault();
      onView(pan(view, m[0], m[1]));
    } else if (e.key === '+' || e.key === '=') onView(zoomBy(view, 1));
    else if (e.key === '-') onView(zoomBy(view, -1));
  };

  const pin = marker ? toPixel(view, size, marker.lat, marker.lon) : null;

  return (
    <div class="tmap" ref={box} role="application" aria-label="Radar map" tabIndex={0} onKeyDown={onKey} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel} onLostPointerCapture={onCancel}>
      <div class="maplayers" style={{ transform: stretch?.transform ?? '' }}>
        {tiles.map((t) => (
          <img key={`b${t.z}/${t.x}/${t.y}`} class="tile" alt="" draggable={false} src={baseUrl(t.z, t.x, t.y, CARTO_KEY)} style={{ left: `${t.left}px`, top: `${t.top}px` }} />
        ))}
        {frames.map((time, i) => {
          // The visible frame plus its neighbours stay mounted (the others are hidden), and playback mounts more
          // (`preload`, a few at a time), so playing and scrubbing show already-loaded tiles instead of blanks.
          const ahead = (i - current + frames.length) % frames.length < preload;
          const near = ahead || warmKeys?.has(keyOf(time)) || i === under || i === current || i === (current + 1) % frames.length || i === (current - 1 + frames.length) % frames.length;
          if (!near) return null;
          return (
            <div class={i === current || i === under ? 'frame' : 'frame hide'} key={`f${time ?? 'latest'}-${nonce}`} aria-hidden={i === current ? undefined : true}>
              {tiles.map((t) => {
                const url = radarUrl(time, t.z, t.x, t.y);
                return (
                  <RadarTile key={url} url={url} z={t.z} x={t.x} y={t.y} temps={temps} left={t.left} top={t.top} covered={i === under && drawn.current.has(radarUrl(currentTime, t.z, t.x, t.y))} onOk={() => record(url, 'ok')} onErr={() => { record(url, 'err'); mark(bad.current, url, true); }} onReady={() => mark(drawn.current, url, true)} onGone={() => { mark(drawn.current, url, false); mark(bad.current, url, false); }} />
                );
              })}
            </div>
          );
        })}
        {alerts
          ? tiles.map((t) => {
              const url = alertsUrl(t.z, t.x, t.y, alertsStamp);
              return <AlertsTile key={`w${t.z}/${t.x}/${t.y}-${nonce}`} url={url} left={t.left} top={t.top} onOk={() => markAlert(url, false)} onErr={() => markAlert(url, true)} />;
            })
          : null}
        {wind && !stretch ? <WindLayer grid={wind} view={view} size={size} /> : null}
        {marker && pin ? (
          <div class="pin" style={{ left: `${pin.x}px`, top: `${pin.y}px`, transform: stretch ? `scale(${1 / stretch.scale}) translate(-6px, -6px)` : '' }}>
            <i />
            <span>{marker.label}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
