import { cityLabel } from '../cities';
import { Header } from '../components/Header';
import { useActiveAlerts, useCities } from '../hooks';
import { UNAVAILABLE_TEXT, useAlertToggle } from '../useAlertToggle';
import { groupAlerts, isUrgent, untilText, type Grouped } from '../weather/alerts';

function AlertCard({ g, now }: { g: Grouped; now: number }) {
  const { alert } = g;
  const urgent = isUrgent(alert);
  const until = untilText(alert.ends, now);
  const summary = alert.description.length > 320 ? `${alert.description.slice(0, 320).trimEnd()}…` : alert.description;
  return (
    <article class={`acard ${urgent ? 'hot' : 'warm'}`}>
      <h3><span aria-hidden="true">⚠</span>{alert.event}</h3>
      <div class="when">{[until, 'National Weather Service'].filter(Boolean).join(' · ')}</div>
      {summary ? <p>{summary}</p> : null}
      {alert.instruction ? <p><b>What to do.</b> {alert.instruction}</p> : null}
      {alert.description.length > 320 ? (
        <details>
          <summary>Full alert</summary>
          <p class="full">{alert.description}</p>
        </details>
      ) : null}
      <div class="meta">
        {g.places.map((p) => <span>{p}</span>)}
        {alert.area ? <span>{alert.area}</span> : null}
        {alert.severity !== 'Unknown' ? <span>{alert.severity}</span> : null}
        {alert.urgency && alert.urgency !== 'Unknown' ? <span>{alert.urgency}</span> : null}
      </div>
    </article>
  );
}

function EnableCard() {
  const t = useAlertToggle();
  if (t.on) return null;
  return (
    <section class="card enable">
      <h2>Severe weather alerts</h2>
      <p class="plain">Get a notification when the National Weather Service issues a warning for one of your saved cities, and again if it is upgraded or ends.</p>
      {t.availability === 'ready' ? (
        <button type="button" class="btn" disabled={t.busy} onClick={() => void t.enable()}>{t.busy ? 'Turning on…' : 'Enable alerts'}</button>
      ) : (
        <p class="muted">{UNAVAILABLE_TEXT[t.availability]}</p>
      )}
      {t.error ? <p class="problem" role="alert">{t.error}</p> : null}
    </section>
  );
}

export function Alerts() {
  const { cities } = useCities();
  const { byCity, failed, loading, retry } = useActiveAlerts(cities);
  const now = Date.now();
  const groups = groupAlerts(cities.map((c) => ({ place: cityLabel(c), alerts: byCity[c.id] })));
  const urgent = groups.filter((g) => isUrgent(g.alert));
  const other = groups.filter((g) => !isUrgent(g.alert));
  const answered = cities.some((c) => byCity[c.id] !== undefined);
  return (
    <>
      <Header left={<a class="ib" href="#/" aria-label="Back to Today">‹</a>} title="Alerts" sub={cities.length ? `${cities.length} saved ${cities.length === 1 ? 'city' : 'cities'}` : undefined} right={<a class="ib" href="#/settings" aria-label="Settings">⚙</a>} />
      <EnableCard />
      {cities.length === 0 ? <p class="hint">Save a city to see its alerts.</p> : null}
      {urgent.length > 0 ? <div class="sh">Active now</div> : null}
      {urgent.map((g) => <AlertCard g={g} now={now} />)}
      {other.length > 0 ? <div class="sh">Also in effect</div> : null}
      {other.map((g) => <AlertCard g={g} now={now} />)}
      {cities.length > 0 && groups.length === 0 && answered ? (
        <div class="card status">
          <p class="status-title">No active alerts</p>
          <p class="muted">The National Weather Service has nothing in effect for your saved cities.</p>
        </div>
      ) : null}
      {cities.length > 0 && !answered && loading ? <p class="hint" role="status">Checking for alerts…</p> : null}
      {failed ? (
        <div class="card status" role="alert">
          <p class="status-title">Could not check for alerts</p>
          <p class="muted">{answered ? 'What is shown may be out of date.' : 'Check your connection and try again.'}</p>
          <button type="button" class="btn" onClick={retry}>Try again</button>
        </div>
      ) : null}
      {cities.length > 0 ? <p class="hint">Source: National Weather Service. Alerts for the places you saved only.</p> : null}
    </>
  );
}
