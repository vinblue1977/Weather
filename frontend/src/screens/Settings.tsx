import { useEffect, useRef, useState } from 'preact/hooks';

import { ApiError, type MinSeverity, type Settings as ServerSettings } from '../api';
import { cityLabel } from '../cities';
import { Header } from '../components/Header';
import { Segmented, Switch } from '../components/Switch';
import { cityStore } from '../data';
import { OfflineNotice } from '../components/OfflineNotice';
import { useCities, useOnline } from '../hooks';
import { explain, getApi } from '../runtime';
import { UNAVAILABLE_TEXT, useAlertToggle } from '../useAlertToggle';

const LEVELS: readonly { id: MinSeverity; text: string }[] = [
  { id: 'Moderate', text: 'Moderate+' },
  { id: 'Severe', text: 'Severe+' },
  { id: 'Extreme', text: 'Extreme' },
];

/** The server's copy of the notification settings, loaded while alerts are on. */
function useServerSettings(on: boolean) {
  const [settings, setSettings] = useState<ServerSettings | null>(null);
  const [problem, setProblem] = useState('');
  const [testNote, setTestNote] = useState('');

  useEffect(() => {
    setSettings(null);
    setProblem('');
    const api = getApi();
    if (!on || !api) return;
    let live = true;
    api.getSettings().then(
      (s) => live && setSettings(s),
      (e: unknown) => live && setProblem(explain(e)),
    );
    return () => {
      live = false;
    };
  }, [on]);

  const latest = useRef(0);
  const change = async (patch: Partial<Pick<ServerSettings, 'minSeverity' | 'allClear'>>) => {
    const api = getApi();
    if (!api || !settings) return;
    const mine = ++latest.current;
    setSettings((cur) => (cur ? { ...cur, ...patch } : cur));
    setProblem('');
    try {
      const saved = await api.putSettings(patch);
      // Only the newest request's answer is shown; an older one finishing late must not undo a newer choice.
      if (mine === latest.current) setSettings(saved);
    } catch (e) {
      if (mine !== latest.current) return;
      try {
        setSettings(await api.getSettings());
      } catch {
        // keep the optimistic value; the message below says it was not saved
      }
      setProblem(explain(e));
    }
  };

  const sendTest = async () => {
    const api = getApi();
    if (!api) return;
    setTestNote('Sending…');
    try {
      await api.test();
      setTestNote('Sent. It should arrive in a few seconds.');
    } catch (e) {
      setTestNote(e instanceof ApiError && e.status === 429 ? 'Wait a minute before sending another test.' : explain(e));
    }
  };

  return { settings, problem, testNote, change, sendTest };
}

export function Settings() {
  const { cities } = useCities();
  const t = useAlertToggle();
  const s = useServerSettings(t.on);
  // These switches talk to the alert service, so they wait for a connection instead of failing silently.
  const online = useOnline();
  return (
    <>
      <Header left={<a class="ib" href="#/" aria-label="Back to Today">‹</a>} title="Settings" />
      {!online ? <OfflineNotice text="Offline. Alert settings need a connection and are unchanged until you are back online." /> : null}

      <div class="sh">Notifications</div>
      <section class="card flush">
        <div class="set">
          <div>
            Severe weather alerts
            <small>Push notifications on this device</small>
          </div>
          <Switch
            on={t.on}
            label="Severe weather alerts"
            disabled={!online || t.busy || (!t.on && t.availability !== 'ready')}
            onChange={(next) => void (next ? t.enable() : t.disable())}
          />
        </div>
        {!t.on && t.availability !== 'ready' ? <p class="note">{UNAVAILABLE_TEXT[t.availability]}</p> : null}
        {t.error ? <p class="problem" role="alert">{t.error}</p> : null}
        {t.on ? (
          <>
            <p class="note">Alert me for</p>
            <Segmented
              value={s.settings?.minSeverity ?? 'Severe'}
              options={LEVELS}
              label="Lowest severity to alert for"
              disabled={!s.settings || !online}
              onChange={(minSeverity) => void s.change({ minSeverity })}
            />
            <div class="set">
              <div>
                All-clear messages
                <small>Tell me when a warning ends</small>
              </div>
              <Switch on={s.settings?.allClear ?? true} label="All-clear messages" disabled={!s.settings || !online} onChange={(allClear) => void s.change({ allClear })} />
            </div>
            <div class="set">
              <div>
                Send a test notification
                <small>{!online ? 'Needs a connection' : s.testNote || 'Check that this device receives alerts'}</small>
              </div>
              <button type="button" class="mini pill-btn" disabled={!online} onClick={() => void s.sendTest()}>Send</button>
            </div>
            {s.problem ? <p class="problem" role="alert">{s.problem}</p> : null}
          </>
        ) : null}
      </section>
      <p class="hint">Only severe weather: warnings, upgrades, updates and all-clear messages.</p>

      <div class="sh">Alerts by city</div>
      {cities.length === 0 ? (
        <p class="hint">Save a city to choose its alerts.</p>
      ) : (
        <section class="card flush">
          {cities.map((c) => (
            <div class="set">
              <div>{cityLabel(c)}</div>
              <Switch on={c.alerts} label={`Alerts for ${cityLabel(c)}`} onChange={(next) => cityStore.setAlerts(c.id, next)} />
            </div>
          ))}
        </section>
      )}
      {cities.length > 0 && !t.on ? <p class="hint">These apply once alerts are on.</p> : null}

      <div class="sh">About</div>
      <section class="card flush">
        <div class="set">Weather data<span class="v">Open-Meteo, NWS backup</span></div>
        <div class="set">Alerts<span class="v">National Weather Service</span></div>
      </section>
    </>
  );
}
