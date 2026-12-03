import { useEffect, useRef, useState } from 'preact/hooks';

import { Switch } from '../components/Switch';

interface Props {
  wind: boolean;
  onWind: (on: boolean) => void;
  alerts: boolean;
  onAlerts: (on: boolean) => void;
}

/** The round Layers button under the zoom buttons, and the small panel it opens: one switch per optional layer (radar is always drawn). */
export function LayersMenu({ wind, onWind, alerts, onAlerts }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Escape or a tap outside closes the panel.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  return (
    <div class="layers" ref={box}>
      <button type="button" class="layersbtn" aria-label="Layers" aria-expanded={open} aria-controls="layers-panel" onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3l9 5-9 5-9-5z" />
          <path d="M3 12.5l9 5 9-5" />
          <path d="M3 16.5l9 5 9-5" />
        </svg>
      </button>
      {open ? (
        <div class="layerspanel" id="layers-panel" role="group" aria-label="Map layers">
          <div class="lrow">
            Wind
            <Switch on={wind} label="Wind" onChange={onWind} />
          </div>
          <div class="lrow">
            Alerts
            <Switch on={alerts} label="Alerts" onChange={onAlerts} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
