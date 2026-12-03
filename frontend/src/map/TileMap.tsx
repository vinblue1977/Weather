import { useEffect, useRef, useState } from 'preact/hooks';

import { pan, toPixel, visibleTiles, zoomBy, type Size, type View } from './geo';
import { alertsUrl, baseUrl, radarUrl } from './radar';
import { AlertsTile } from './AlertsTile';
import { RadarTile } from './RadarTile';
import type { TempGrid } from './temperature';
import type { WindGrid } from './wind';
import { WindLayer } from './WindLayer';

/** CARTO key from the build (VITE_CARTO_KEY); empty in dev and tests, which use the keyless URL. */
const CARTO_KEY = import.meta.env.VITE_CARTO_KEY;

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
}

/** A small slippy map: dark base tiles with radar frames on top. Drag to pan, the buttons zoom. No map library. */
export function TileMap({ view, onView, frames, current, marker, nonce, onCounts, temps, wind, alerts = false, alertsStamp = 0, onAlertsFailed }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ w: 360, h: 420 });
  const drag = useRef<{ x: number; y: number } | null>(null);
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

  // Warnings tiles: which urls failed (a later success clears it). Any failed tile on screen means warnings may be missing.
  const [alertErr, setAlertErr] = useState<{ nonce: number; map: Record<string, boolean> }>({ nonce, map: {} });
  const alertUrls = alerts ? tiles.map((t) => alertsUrl(t.z, t.x, t.y, alertsStamp)) : [];
  const alertsFailed = alertUrls.some((u) => alertErr.nonce === nonce && alertErr.map[u]);
  const markAlert = (url: string, bad: boolean) => setAlertErr((r) => ({ nonce, map: { ...(r.nonce === nonce ? r.map : {}), [url]: bad } }));
  useEffect(() => onAlertsFailed?.(alertsFailed), [alertsFailed]);

  const onDown = (e: PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    drag.current = { x: e.clientX, y: e.clientY };
    onView(pan(view, e.clientX - d.x, e.clientY - d.y));
  };
  const onUp = () => {
    drag.current = null;
  };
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
    <div class="tmap" ref={box} role="application" aria-label="Radar map" tabIndex={0} onKeyDown={onKey} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      {tiles.map((t) => (
        <img key={`b${t.z}/${t.x}/${t.y}`} class="tile" alt="" draggable={false} src={baseUrl(t.z, t.x, t.y, CARTO_KEY)} style={{ left: `${t.left}px`, top: `${t.top}px` }} />
      ))}
      {frames.map((time, i) => {
        // The visible frame plus its neighbours stay mounted (the others are hidden), so playing and scrubbing show
        // already-loaded tiles instead of blanks, while the radar server sees at most three frames at once.
        const near = i === current || i === (current + 1) % frames.length || i === (current - 1 + frames.length) % frames.length;
        if (!near) return null;
        return (
          <div class={i === current ? 'frame' : 'frame hide'} key={`f${time ?? 'latest'}-${nonce}`} aria-hidden={i === current ? undefined : true}>
            {tiles.map((t) => {
              const url = radarUrl(time, t.z, t.x, t.y);
              return (
                <RadarTile key={url} url={url} z={t.z} x={t.x} y={t.y} temps={temps} left={t.left} top={t.top} onOk={() => record(url, 'ok')} onErr={() => record(url, 'err')} />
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
      {wind ? <WindLayer grid={wind} view={view} size={size} /> : null}
      {marker && pin ? (
        <div class="pin" style={{ left: `${pin.x}px`, top: `${pin.y}px` }}>
          <i />
          <span>{marker.label}</span>
        </div>
      ) : null}
    </div>
  );
}
