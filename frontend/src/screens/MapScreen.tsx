import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { cityLabel, type City } from '../cities';
import { Header } from '../components/Header';
import { cityStore } from '../data';
import { useCities, useOnline } from '../hooks';
import { fitView, zoomBy, type View } from '../map/geo';
import { ATTRIBUTION, frameLabel, frameOffsets, frameTime, inRadarCoverage, needsRefresh, radarStatus, REFRESH_MS, STATUS_TEXT } from '../map/radar';
import { mostReady, nextDelay, preloadCount, PRELOAD_MAX_MS } from '../map/playback';
import { loadTemps, TEMPS_REFRESH_MS, type TempGrid } from '../map/temperature';
import { LayersMenu } from '../map/LayersMenu';
import { TileMap, type TileCounts } from '../map/TileMap';
import { loadWind, WIND_MAX_AGE_MS, type WindGrid } from '../map/wind';
import '../map/map.css';

const US_CENTER: View = { lat: 39.5, lon: -98.35, zoom: 4 };
const CITY_ZOOM = 6;
/** How often an open map asks for wind again; the cache decides whether that costs a request. */
const WIND_CHECK_MS = 5 * 60_000;

/** The "All" tab: every saved city on one map. */
const ALL = 'all';
/** The map box is measured by TileMap; a phone-sized box is close enough to choose the zoom for "All". */
const FIT_SIZE = { w: 340, h: 420 };
const FIT_PAD = 70;

function viewFor(c: City | null): View {
  return c ? { lat: c.lat, lon: c.lon, zoom: CITY_ZOOM } : US_CENTER;
}

function viewForAll(cities: readonly City[]): View {
  return fitView(cities, FIT_SIZE, FIT_PAD, CITY_ZOOM);
}

/** Air temperatures for the rain/snow colours: 'pending' until the first answer, null when they could not be fetched. */
function useTemps(retry: number): TempGrid | null | 'pending' {
  const [temps, setTemps] = useState<TempGrid | null | 'pending'>('pending');
  useEffect(() => {
    let alive = true;
    const load = () => void loadTemps(fetch.bind(globalThis)).then((t) => alive && setTemps(t));
    load();
    const id = setInterval(load, TEMPS_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [retry]);
  return temps;
}

/** Wind for the arrows, fetched only while the layer is on: 'pending' until the first answer, null when unavailable. */
function useWind(on: boolean, retry: number): WindGrid | null | 'pending' {
  const [wind, setWind] = useState<WindGrid | null | 'pending'>('pending');
  useEffect(() => {
    if (!on) {
      setWind('pending');
      return;
    }
    let alive = true;
    // A hidden page does not spend requests.
    const load = () => {
      if (document.visibilityState !== 'hidden') void loadWind(fetch.bind(globalThis)).then((w) => alive && setWind(w));
    };
    load();
    const id = setInterval(load, WIND_CHECK_MS);
    // Timers sleep in the background: check again on return, so old wind is not left on screen.
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', load);
    };
  }, [on, retry]);
  // Never draw a grid past its age limit, even while its replacement is still on the way.
  if (!on || (wind && wind !== 'pending' && Date.now() - wind.at >= WIND_MAX_AGE_MS)) return 'pending';
  return wind;
}

/** Radar over the selected saved city, with the past hour to scrub or play. */
export function MapScreen() {
  const { cities } = useCities();
  const [cityId, setCityId] = useState<string | null>(() => cityStore.selected()?.id ?? null);
  // "All" only exists while there are two or more cities; with fewer, fall back to the selected one.
  const showingAll = cityId === ALL && cities.length > 1;
  const city = showingAll ? null : (cities.find((c) => c.id === cityId) ?? cityStore.selected());
  const [view, setView] = useState<View>(() => viewFor(city));
  const [now, setNow] = useState(() => Date.now());
  const offsets = useMemo(frameOffsets, []);
  const frames = useMemo(() => offsets.map((o) => frameTime(now, o)), [offsets, now]);
  const [index, setIndex] = useState(offsets.length - 1);
  const [playing, setPlaying] = useState(false);
  // Today's Wind card links here with `?layer=wind`.
  const [showWind, setShowWind] = useState(() => new URLSearchParams(location.hash.split('?')[1]).get('layer') === 'wind');
  const [showAlerts, setShowAlerts] = useState(false);
  // The link's request is used once: a reload must not turn Wind back on after it was switched off.
  useEffect(() => {
    if (location.hash.includes('?')) history.replaceState(null, '', '#/map');
  }, []);
  const [alertsFailed, setAlertsFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [counts, setCounts] = useState<TileCounts>({ loaded: 0, failed: 0, total: 0 });
  const online = useOnline();
  const temps = useTemps(nonce);
  const wind = useWind(showWind, nonce);
  const windGrid = wind === 'pending' ? null : wind;
  // The newest frames move on every 5 minutes: recompute on a timer and when the app comes back to the foreground.
  useEffect(() => {
    const tick = () => setNow((t) => (needsRefresh(t, Date.now()) ? Date.now() : t));
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    const id = setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Play: preload the frames (a few at a time), then step to the next frame only once its tiles are ready.
  const [ready, setReady] = useState<boolean[]>([]);
  const [started, setStarted] = useState(false);
  const [underIdx, setUnderIdx] = useState<number | null>(null);
  const enough = mostReady(ready);
  useEffect(() => {
    if (!playing) {
      setStarted(false);
      return;
    }
    if (started) return;
    if (enough) {
      setStarted(true);
      return;
    }
    const id = setTimeout(() => setStarted(true), PRELOAD_MAX_MS); // go with what has loaded
    return () => clearTimeout(id);
  }, [playing, started, enough]);
  const loadingFrames = playing && !started && !enough;
  const next = (index + 1) % offsets.length;
  const nextReady = ready[next] === true;
  const shownAt = useRef(Date.now());
  useEffect(() => {
    shownAt.current = Date.now();
  }, [index, started]);
  useEffect(() => {
    if (!playing || !started || !offsets.length) return;
    const id = setTimeout(() => setIndex(next), nextDelay(Date.now() - shownAt.current, nextReady));
    return () => clearTimeout(id);
  }, [playing, started, index, next, nextReady]);

  // Back online after an offline spell (not on mount): try the radar again.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) setNonce((n) => n + 1);
    wasOnline.current = online;
  }, [online]);

  const pick = (c: City) => {
    setCityId(c.id);
    setView(viewFor(c));
  };
  const pickAll = () => {
    setCityId(ALL);
    setView(viewForAll(cities));
  };
  // While "All" is chosen, a city added or removed (on another tab or in another window) refits the map; with one city left it goes to that city.
  const citiesKey = cities.map((c) => c.id).join('|');
  useEffect(() => {
    if (cityId !== ALL) return;
    if (cities.length > 1) setView(viewForAll(cities));
    else {
      setCityId(cities[0]?.id ?? null);
      setView(viewFor(cities[0] ?? null));
    }
  }, [cityId, citiesKey]);
  const covered = inRadarCoverage(view.lat, view.lon);
  const raw = radarStatus({ online, covered, ...counts });
  // The loading banner is for the first load only: later frame changes would flash it (and re-announce it).
  const [loadedOnce, setLoadedOnce] = useState(false);
  useEffect(() => {
    if (raw === 'ready') setLoadedOnce(true);
  }, [raw]);
  const status = raw === 'loading' && loadedOnce ? 'ready' : raw;
  // While an earlier frame's tiles stand in for one still loading, the label names the frame actually on screen.
  const standIn = playing && underIdx !== null && underIdx !== index;
  const offset = offsets[standIn ? underIdx : index] ?? 0;

  return (
    <>
      <Header title="Radar" sub={showingAll ? 'All cities' : city ? cityLabel(city) : 'United States'} />
      {cities.length > 1 && (
        <div class="seg-tabs scroll" role="group" aria-label="City">
          <button type="button" class={showingAll ? 'on' : ''} aria-pressed={showingAll} onClick={pickAll}>
            All
          </button>
          {cities.map((c) => (
            <button type="button" key={c.id} class={c.id === city?.id ? 'on' : ''} aria-pressed={c.id === city?.id} onClick={() => pick(c)}>
              {c.name}
            </button>
          ))}
        </div>
      )}
      <div class="mapwrap">
        <TileMap
          view={view}
          onView={setView}
          frames={frames}
          current={index}
          markers={(showingAll ? cities : city ? [city] : []).map((c) => ({ id: c.id, lat: c.lat, lon: c.lon, label: c.name }))}
          nonce={nonce}
          onCounts={setCounts}
          temps={temps}
          wind={windGrid}
          alerts={showAlerts}
          alertsStamp={Math.floor(now / REFRESH_MS)}
          onAlertsFailed={setAlertsFailed}
          preload={playing ? preloadCount(ready, index) : 0}
          onFrames={setReady}
          onUnder={setUnderIdx}
        />
        <div class="zoom">
          <button type="button" aria-label="Zoom in" onClick={() => setView((v) => zoomBy(v, 1))}>+</button>
          <button type="button" aria-label="Zoom out" onClick={() => setView((v) => zoomBy(v, -1))}>−</button>
          <LayersMenu wind={showWind} onWind={setShowWind} alerts={showAlerts} onAlerts={setShowAlerts} />
        </div>
        {status !== 'ready' && (
          <div class={`mapstatus ${status === 'error' || status === 'offline' || status === 'uncovered' ? 'bad' : ''}`} role={status === 'loading' ? 'status' : 'alert'}>
            {STATUS_TEXT[status]}
            {(status === 'error' || status === 'partial') && (
              <button type="button" class="mini retry" onClick={() => setNonce((n) => n + 1)}>Try again</button>
            )}
          </div>
        )}
      </div>
      <div class="card scrub">
        <div class="scrubtop">
          <b class={standIn ? 'stale' : undefined}>{frameLabel(now, offset)}</b>
          <button type="button" class="playbtn" aria-label={loadingFrames ? 'Loading frames, tap to cancel' : undefined} title={loadingFrames ? 'Tap to cancel' : undefined} onClick={() => setPlaying((p) => !p)}>{loadingFrames ? 'Loading frames…' : playing ? 'Pause' : 'Play'}</button>
        </div>
        <input
          type="range"
          min={0}
          max={offsets.length - 1}
          value={index}
          aria-label="Radar time"
          onInput={(e) => {
            setPlaying(false);
            setIndex(Number(e.currentTarget.value));
          }}
        />
        <div class="tl"><span>1 hour ago</span><span>Latest</span></div>
        <div class="leg" role="group" aria-label="Radar colours">
          <div class="legrow"><b>Rain</b><span class="ramp"><i class="r0" /><i class="r1" /><i class="r2" /><i class="r3" /><i class="r4" /><i class="r5" /></span></div>
          <div class="legrow"><b>Snow</b><span class="ramp"><i class="s0" /><i class="s1" /><i class="s2" /><i class="s3" /><i class="s4" /></span></div>
          <div class="legrow"><b>Mix</b><span class="ramp"><i class="mx" /></span></div>
          <div class="legrow scale"><b /><span>Very light</span><span>Intense</span></div>
          {showWind ? (
            <div class={`legrow${wind === null ? ' bad' : ''}`} role={wind === null ? 'alert' : undefined}>
              <b>Wind</b>
              {windGrid ? (
                <span class="windrow">
                  <span>Under 10</span>
                  <span class="ramp"><i class="w0" /><i class="w1" /><i class="w2" /></span>
                  <span>20+ mph</span>
                </span>
              ) : (
                <span>{wind === null ? 'Wind could not be loaded.' : 'Loading wind…'}</span>
              )}
            </div>
          ) : null}
          {showAlerts ? (
            <div class={`legrow${alertsFailed ? ' bad' : ''}`} role={alertsFailed ? 'alert' : undefined}>
              <b>Alerts</b>
              <span>
                {alertsFailed
                  ? 'Warnings could not be loaded, so some may be missing here. Check the Alerts tab.'
                  : 'Areas under National Weather Service warnings, watches and advisories'}
              </span>
            </div>
          ) : null}
        </div>
        {showWind && windGrid ? (
          <p class="legnote">
            Current wind (not the radar time): Open-Meteo, lower 48 states. Updated {new Date(windGrid.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </p>
        ) : null}
      </div>
      {!city && !showingAll && <p class="hint">Add a city to start the map there. <a href="#/cities/add">Add a city</a></p>}
      <p class="hint">Radar shows how intense the precipitation is. Rain runs from blue to red, snow is white to violet and pink is a wintry mix, guessed from the air temperature, so check your forecast near freezing.</p>
      <p class="hint attr">{ATTRIBUTION}</p>
    </>
  );
}
