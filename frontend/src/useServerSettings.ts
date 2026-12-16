import { useEffect, useRef, useState } from 'preact/hooks';

import { ApiError, type MinSeverity, type Settings as ServerSettings } from './api';
import { explain, getApi } from './runtime';

export const LEVELS: readonly { id: MinSeverity; text: string }[] = [
  { id: 'Minor', text: 'Minor+' },
  { id: 'Moderate', text: 'Moderate+' },
  { id: 'Severe', text: 'Severe+' },
  { id: 'Extreme', text: 'Extreme' },
];

/** The server's copy of the notification settings, loaded while alerts are on. */
export function useServerSettings(on: boolean) {
  const [settings, setSettings] = useState<ServerSettings | null>(null);
  const [problem, setProblem] = useState('');
  const [testNote, setTestNote] = useState('');

  useEffect(() => {
    setSettings(null);
    setProblem('');
    if (!on) return; // asking for the client makes a device ID, which must not happen with alerts off
    const api = getApi();
    if (!api) return;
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

