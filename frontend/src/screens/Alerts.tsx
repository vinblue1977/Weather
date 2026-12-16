import { useEffect, useState } from 'preact/hooks';

import { cityLabel } from '../cities';
import { Collapsible } from '../components/Collapsible';
import { Header } from '../components/Header';
import { OfflineNotice } from '../components/OfflineNotice';
import { Segmented, Switch } from '../components/Switch';
import { cityStore } from '../data';
import type { MinSeverity } from '../api';
import { useActiveAlerts, useCities, useDeleting, useOnline } from '../hooks';
import { alertsOfflineText } from '../offlineCache';
import { canDeleteData, deleteMyData, explain } from '../runtime';
import { UNAVAILABLE_TEXT, useAlertToggle, type AlertToggle } from '../useAlertToggle';
import { LEVELS, useServerSettings } from '../useServerSettings';
import { groupAlerts, isUrgent, untilText, type Grouped } from '../weather/alerts';

function AlertCard({ g, now }: { g: Grouped; now: number }) {
  const { alert } = g;
  const urgent = isUrgent(alert);
  const until = untilText(alert.ends, now);
  const summary = alert.description.length > 320 ? `${alert.description.slice(0, 320).trimEnd()}…` : alert.description;
  return (
    <article class={`acard ${urgent ? 'hot' : 'warm'}`}>
      <h3>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3L2 20h20z" /><path d="M12 10v5M12 17.5v.5" /></svg>
        {alert.event}
      </h3>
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

/** An answer older than this is not shown as "no active alerts": the check is repeated first. */
const RECENT_MS = 15 * 60 * 1000;

/** The closed "Alert settings" header: "Off", "On" while the saved level is still loading, then "On · Severe+". */
function alertSummary(on: boolean, level: MinSeverity | undefined): string {
  if (!on) return 'Off';
  const text = LEVELS.find((l) => l.id === level)?.text;
  return text ? `On · ${text}` : 'On';
}

function EnableCard({ t, online, deleting }: { t: AlertToggle; online: boolean; deleting: boolean }) {
  if (t.on) return null;
  return (
    <section class="card enable">
      <h2>Severe weather alerts</h2>
      <p class="plain">Get a notification when the National Weather Service issues a warning for one of your saved cities, and again if it is upgraded or ends.</p>
      {t.availability === 'ready' ? (
        <>
          <button type="button" class="btn" disabled={t.busy || deleting || !online} onClick={() => void t.enable()}>{t.busy ? 'Turning on…' : 'Enable alerts'}</button>
          {!online ? <p class="muted">Turning on alerts needs a connection.</p> : null}
        </>
      ) : (
        <p class="muted">{UNAVAILABLE_TEXT[t.availability]}</p>
      )}
      {t.error ? <p class="problem" role="alert">{t.error}</p> : null}
    </section>
  );
}

const DATA_SUMMARY = { idle: 'Delete from server', confirm: 'Confirm deletion', busy: 'Deleting…', done: 'Deleted', failed: 'Not confirmed' };

/** "Delete my data". Usable with alerts off too, since the server keeps a device's data for a while after that. */
function DataCard({ t, online, deleting }: { t: AlertToggle; online: boolean; deleting: boolean }) {
  const [step, setStep] = useState<keyof typeof DATA_SUMMARY>('idle');
  const [problem, setProblem] = useState('');
  // Turning alerts on again stores data again, even if it then fails, so "Deleted" is no longer true.
  useEffect(() => {
    if (t.on || t.busy) setStep((s) => (s === 'done' ? 'idle' : s));
  }, [t.on, t.busy]);

  const remove = async () => {
    setStep('busy');
    setProblem('');
    try {
      await deleteMyData();
      setStep('done');
    } catch (e) {
      setProblem(explain(e));
      setStep('failed');
    }
  };

  return (
    <Collapsible title="Your data" summary={DATA_SUMMARY[step]}>
      {step === 'done' ? (
        <p class="note" role="status">Your data was deleted from the alert service. Severe weather alerts are off. Your saved cities are still on this device.</p>
      ) : step === 'confirm' || step === 'busy' ? (
        <div role="group" aria-label="Confirm deletion">
          <p class="warn">Delete this device’s data from the alert service? Severe weather alerts will turn off, and you will not be warned until you turn them on again. Your saved cities stay on this device.</p>
          <div class="btnrow">
            <button type="button" class="btn danger" disabled={step === 'busy' || t.busy || deleting || !online} onClick={() => void remove()}>{step === 'busy' ? 'Deleting…' : 'Delete data'}</button>
            <button type="button" class="btn" disabled={step === 'busy'} onClick={() => setStep('idle')}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <p class="note">For alerts, the service keeps this device’s alert settings, push subscription, alert cities and which alerts were sent to it. Unused data expires after 90 days.</p>
          {step === 'failed' ? <p class="problem" role="alert">Could not confirm that your data was deleted. {problem}</p> : null}
          <button type="button" class="btn danger" disabled={t.busy || deleting || !online} onClick={() => setStep('confirm')}>Delete my data</button>
        </>
      )}
      {!online && step !== 'done' ? <p class="note">Deleting needs a connection.</p> : null}
    </Collapsible>
  );
}

export function Alerts() {
  const { cities } = useCities();
  const { byCity, failed, checkedAt, retry } = useActiveAlerts(cities);
  const online = useOnline();
  const deleting = useDeleting();
  const t = useAlertToggle();
  const s = useServerSettings(t.on);
  const now = Date.now();
  const groups = groupAlerts(cities.map((c) => ({ place: cityLabel(c), alerts: byCity[c.id] })));
  const urgent = groups.filter((g) => isUrgent(g.alert));
  const other = groups.filter((g) => !isUrgent(g.alert));
  const answered = cities.some((c) => byCity[c.id] !== undefined);
  const recent = checkedAt !== undefined && now - checkedAt < RECENT_MS;
  return (
    <>
      <Header left={<a class="ib" href="#/" aria-label="Back to Today">‹</a>} title="Alerts" sub={cities.length ? `${cities.length} saved ${cities.length === 1 ? 'city' : 'cities'}` : undefined} />
      <EnableCard t={t} online={online} deleting={deleting} />
      {cities.length === 0 ? <p class="hint">Save a city to see its alerts.</p> : null}
      {urgent.length > 0 ? <div class="sh">Active now</div> : null}
      {urgent.map((g) => <AlertCard g={g} now={now} />)}
      {other.length > 0 ? <div class="sh">Also in effect</div> : null}
      {other.map((g) => <AlertCard g={g} now={now} />)}
      {cities.length > 0 && groups.length === 0 && answered && !failed && recent ? (
        <div class="card status">
          <p class="status-title">No active alerts</p>
          <p class="muted">The National Weather Service has nothing in effect for your saved cities.</p>
        </div>
      ) : null}
      {cities.length > 0 && !failed && !recent ? <p class="hint" role="status">Checking for alerts…</p> : null}
      {failed ? (
        <div class="card status" role="alert">
          <p class="status-title">{online ? 'Could not check for alerts' : 'Alerts could not be checked'}</p>
          <p class="muted">{alertsOfflineText(online, answered ? checkedAt : undefined, now)}{answered ? ' What is shown may be out of date.' : ''}</p>
          <button type="button" class="btn" onClick={retry}>Try again</button>
        </div>
      ) : null}
      {cities.length > 0 ? <p class="hint">Source: National Weather Service. Alerts for the places you saved only.</p> : null}

      {t.on && !online ? <OfflineNotice text="Offline. Alert settings need a connection and are unchanged until you are back online." /> : null}
      {t.on && t.error ? <p class="problem" role="alert">{t.error}</p> : null}
      {t.on && s.problem ? <p class="problem" role="alert">{s.problem}</p> : null}
      <Collapsible title="Alert settings" summary={alertSummary(t.on, s.settings?.minSeverity)} dimmed={!t.on} disabled={!t.on}>
        <div class="set">
          <div>
            Severe weather alerts
            <small>Push notifications on this device</small>
          </div>
          <Switch on={t.on} label="Severe weather alerts" disabled={!online || t.busy || deleting} onChange={(next) => void (next ? t.enable() : t.disable())} />
        </div>
        <p class="note">Alert me for</p>
        <Segmented
          value={s.settings?.minSeverity ?? 'Severe'}
          options={LEVELS}
          label="Lowest severity to alert for"
          disabled={!s.settings || !online || deleting}
          onChange={(minSeverity) => void s.change({ minSeverity })}
        />
        <div class="set">
          <div>
            All-clear messages
            <small>Tell me when a warning ends</small>
          </div>
          <Switch on={s.settings?.allClear ?? true} label="All-clear messages" disabled={!s.settings || !online || deleting} onChange={(allClear) => void s.change({ allClear })} />
        </div>
        <div class="set">
          <div>
            Send a test notification
            <small>{!online ? 'Needs a connection' : s.testNote || 'Check that this device receives alerts'}</small>
          </div>
          <button type="button" class="mini pill-btn" disabled={!online || deleting} onClick={() => void s.sendTest()}>Send</button>
        </div>
        <p class="note">Official National Weather Service alerts at or above this level: new alerts, upgrades, updates and all-clear messages.</p>
      </Collapsible>
      {canDeleteData() ? <DataCard t={t} online={online} deleting={deleting} /> : null}

      {cities.length > 0 ? (
        <Collapsible title="Alerts by city" summary={`${cities.filter((c) => c.alerts).length} of ${cities.length} on${t.on ? '' : ' · alerts off'}`}>
          {cities.map((c) => (
            <div class="set">
              <div>{cityLabel(c)}</div>
              <Switch on={c.alerts} label={`Alerts for ${cityLabel(c)}`} disabled={deleting} onChange={(next) => cityStore.setAlerts(c.id, next)} />
            </div>
          ))}
          {!t.on ? <p class="note">Saved now. You will get alerts for these cities once you turn alerts on.</p> : null}
        </Collapsible>
      ) : null}
      <p class="hint">Weather data: Open-Meteo, NWS backup. Alerts: National Weather Service.</p>
    </>
  );
}
