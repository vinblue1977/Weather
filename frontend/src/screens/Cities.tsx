import { useEffect, useState } from 'preact/hooks';

import { cityLabel, MAX_CITIES, type City } from '../cities';
import { cityStore } from '../data';
import { Facts } from '../components/Facts';
import { Header } from '../components/Header';
import { OfflineNotice } from '../components/OfflineNotice';
import { useActiveAlerts, useCities, useForecasts, useOnline } from '../hooks';
import { offlineText } from '../offlineCache';
import { describeCode } from '../weather/codes';
import { isUrgent, stillActive, type WeatherAlert } from '../weather/alerts';
import { cityFacts, tempRange } from '../weather/summary';
import { isUsLatLon } from '../weather/validate';
import type { Forecast } from '../weather/types';

function Row({ city, f, alerts, failed, online, editing, first, last, onRetry }: { city: City; f?: Forecast; alerts?: WeatherAlert[]; failed: boolean; online: boolean; editing: boolean; first: boolean; last: boolean; onRetry: () => void }) {
  const cond = f ? describeCode(f.current.code, f.current.isDay) : null;
  const today = f?.days[0];
  const range = f ? tempRange(f.days) : null;
  const span = range ? range.max - range.min || 1 : 1;
  const active = stillActive(alerts, Date.now());
  const top = [...active].sort((a, b) => Number(isUrgent(b)) - Number(isUrgent(a)))[0] ?? null;
  const open = () => {
    cityStore.select(city.id);
    window.location.hash = '#/';
  };
  return (
    <div class={`row${editing ? ' editing' : ''}`}>
      {editing ? (
        <div class="reorder">
          <button type="button" class="mini" disabled={first} aria-label={`Move ${city.name} up`} onClick={() => cityStore.move(city.id, -1)}>▲</button>
          <button type="button" class="mini" disabled={last} aria-label={`Move ${city.name} down`} onClick={() => cityStore.move(city.id, 1)}>▼</button>
        </div>
      ) : null}
      <button type="button" class="rowmain" onClick={open} disabled={editing}>
        <span class="ic" aria-hidden="true">{cond?.emoji ?? '⏳'}</span>
        <span class="who">
          <span class="nm">{cityLabel(city)}</span>
          <span class="ds">
            {!cond ? (
              failed ? (
                online ? 'Could not load' : 'Offline'
              ) : (
                'Loading…'
              )
            ) : top ? (
              <span class={`al${isUrgent(top) ? ' urgent' : ''}`}>
                <i aria-hidden="true" />
                <span>{top.event}</span>
              </span>
            ) : (
              <Facts facts={cityFacts(cond.label, today)} />
            )}
          </span>
          {today && range ? (
            <span class="r" aria-hidden="true">
              <i style={{ left: `${((today.lo - range.min) / span) * 100}%`, right: `${100 - ((today.hi - range.min) / span) * 100}%` }} />
            </span>
          ) : null}
        </span>
        <span class="big">{f ? `${Math.round(f.current.temp)}°` : '–'}</span>
      </button>
      {failed && !editing ? <button type="button" class="mini retry" aria-label={`Retry ${city.name}`} onClick={onRetry}>Retry</button> : null}
      {editing ? <button type="button" class="mini del" aria-label={`Remove ${city.name}`} onClick={() => cityStore.remove(city.id)}>✕</button> : null}
    </div>
  );
}

export function Cities() {
  const { cities } = useCities();
  const { data, failed, stale, retry } = useForecasts(cities);
  const online = useOnline();
  const alerts = useActiveAlerts(cities);
  const staleTimes = cities.filter((c) => stale[c.id]).flatMap((c) => data[c.id]?.fetchedAt ?? []);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  // Leaving edit mode when the list empties keeps the Done button and later rows consistent.
  useEffect(() => {
    if (cities.length === 0) setEditing(false);
  }, [cities.length]);

  const locate = () => {
    if (!('geolocation' in navigator)) return setNote('This device cannot share its location.');
    setNote('Finding you…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (!isUsLatLon(latitude, longitude)) return setNote('Weather here is for US locations only.');
        const r = cityStore.setMyLocation(Math.round(latitude * 10000) / 10000, Math.round(longitude * 10000) / 10000);
        setNote(r === 'full' ? `You can save up to ${MAX_CITIES} cities.` : r === 'duplicate' ? 'That place is already saved.' : r === 'invalid' ? 'Weather here is for US locations only.' : '');
      },
      () => setNote('Could not get your location. You can still search by city or ZIP.'),
      { timeout: 10_000, maximumAge: 300_000 },
    );
  };

  return (
    <>
      <Header
        left={<a class="ib" href="#/" aria-label="Back to Today">‹</a>}
        title="Cities"
        sub={`${cities.length} of ${MAX_CITIES} saved`}
        right={cities.length > 0 ? <button type="button" class="ib text" onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit'}</button> : undefined}
      />
      <a class="search" href="#/cities/add"><span aria-hidden="true">🔍</span> Search city or ZIP code</a>
      <button type="button" class="loc" onClick={locate}><span aria-hidden="true">◎</span> Use my current location</button>
      {staleTimes.length > 0 ? <OfflineNotice text={offlineText(online, Math.min(...staleTimes), Date.now())} /> : null}
      {note ? <p class="hint" role="status">{note}</p> : null}
      {cities.map((c, i) => (
        <Row city={c} f={data[c.id]} alerts={alerts.byCity[c.id]} failed={failed[c.id] === true} online={online} editing={editing} first={i === 0} last={i === cities.length - 1} onRetry={retry} />
      ))}
      {cities.length === 0 ? <p class="hint">No cities yet. Search above to add your first.</p> : <p class="hint">{editing ? 'Use ▲ ▼ to reorder, ✕ to remove' : 'Tap a city to see its forecast'}</p>}
    </>
  );
}
