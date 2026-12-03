import { useState } from 'preact/hooks';

import { useAlertsOn } from './hooks';
import { alertsConfigured, disableAlerts, enableAlerts, explain, permission, support } from './runtime';

export type Availability = 'ready' | 'not-configured' | 'install' | 'unsupported' | 'blocked';

/** Why alerts can or cannot be turned on right now. */
export function availability(): Availability {
  if (!alertsConfigured()) return 'not-configured';
  const s = support();
  if (s === 'install' || s === 'unsupported') return s;
  return permission() === 'denied' ? 'blocked' : 'ready';
}

export const UNAVAILABLE_TEXT: Record<Exclude<Availability, 'ready'>, string> = {
  'not-configured': 'Alerts are not set up in this version of the app.',
  install: 'On iPhone and iPad, add Weather to your Home Screen first (Share, then Add to Home Screen), then open it from there.',
  unsupported: 'This browser cannot receive push notifications.',
  blocked: 'Notifications are blocked for Weather. Allow them in your device settings, then come back.',
};

/** "Enable alerts" and its opposite, with the progress and the problem to show. */
export function useAlertToggle() {
  const on = useAlertsOn();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (job: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setError(await job());
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };

  return {
    on,
    busy,
    error,
    availability: availability(),
    enable: () =>
      run(async () => ((await enableAlerts()) === 'denied' ? UNAVAILABLE_TEXT.blocked : '')),
    disable: () =>
      run(async () => {
        await disableAlerts();
        return '';
      }),
  };
}

export type AlertToggle = ReturnType<typeof useAlertToggle>;
