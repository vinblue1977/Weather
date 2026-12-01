import { getJson, isRecord } from './http';
import { WeatherError, type Fetcher } from './types';
import { isUsLatLon } from './validate';

/** Active alerts from the National Weather Service, the same source the push poller watches. */
export type Severity = 'Unknown' | 'Minor' | 'Moderate' | 'Severe' | 'Extreme';

export const SEVERITY_RANK: Record<Severity, number> = { Unknown: 0, Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };

export interface WeatherAlert {
  id: string;
  event: string;
  severity: Severity;
  urgency: string;
  headline: string;
  description: string;
  instruction: string;
  area: string;
  /** When it stops being in effect, ms since epoch; null when NWS gives no end. */
  ends: number | null;
}

const BASE = 'https://api.weather.gov/alerts/active';

export function buildAlertsUrl(lat: number, lon: number): string {
  if (!isUsLatLon(lat, lon)) throw new WeatherError('invalid-input');
  return `${BASE}?point=${lat.toFixed(4)},${lon.toFixed(4)}&status=actual&message_type=alert,update`;
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function time(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
}

/** Keeps the alerts that are real (not tests), still in effect, and well-formed; most severe first, then the soonest to end. */
export function parseAlerts(json: unknown, now: number): WeatherAlert[] {
  if (!isRecord(json) || !Array.isArray(json.features)) throw new WeatherError('bad-response');
  const out: WeatherAlert[] = [];
  for (const f of json.features as unknown[]) {
    const p = isRecord(f) && isRecord(f.properties) ? f.properties : null;
    if (!p || typeof p.event !== 'string' || !p.event.trim()) continue;
    if (p.status !== 'Actual' || p.messageType === 'Cancel') continue;
    const ends = time(p.ends) ?? time(p.expires);
    if (ends !== null && ends <= now) continue;
    const severity = typeof p.severity === 'string' && Object.hasOwn(SEVERITY_RANK, p.severity) ? (p.severity as Severity) : 'Unknown';
    out.push({
      id: str(p.id, 200) || `${p.event}-${ends ?? ''}`,
      event: p.event.trim().slice(0, 100),
      severity,
      urgency: str(p.urgency, 20),
      headline: str(p.headline, 300),
      description: str(p.description, 4000),
      instruction: str(p.instruction, 2000),
      area: str(p.areaDesc, 300),
      ends,
    });
  }
  return sortAlerts(out);
}

export function sortAlerts(alerts: WeatherAlert[]): WeatherAlert[] {
  return [...alerts].sort(
    (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (a.ends ?? Infinity) - (b.ends ?? Infinity),
  );
}

export async function fetchAlerts(fetcher: Fetcher, lat: number, lon: number, signal?: AbortSignal, now = Date.now()): Promise<WeatherAlert[]> {
  return parseAlerts(await getJson(fetcher, buildAlertsUrl(lat, lon), signal, 'application/geo+json'), now);
}

/** Drops alerts whose end time has passed since they were fetched (a cached answer must not outlive its alerts). */
export function stillActive(alerts: WeatherAlert[] | undefined, now: number): WeatherAlert[] {
  return (alerts ?? []).filter((a) => a.ends === null || a.ends > now);
}

export interface Grouped {
  alert: WeatherAlert;
  /** The saved cities it applies to, in the order given. */
  places: string[];
}

/** One entry per alert, even when several saved cities share it (a county-wide warning), most severe first. */
export function groupAlerts(entries: { place: string; alerts: WeatherAlert[] | undefined }[], now = Date.now()): Grouped[] {
  const byId = new Map<string, Grouped>();
  for (const { place, alerts } of entries) {
    for (const alert of stillActive(alerts, now)) {
      const found = byId.get(alert.id);
      if (!found) byId.set(alert.id, { alert, places: [place] });
      else if (!found.places.includes(place)) found.places.push(place);
    }
  }
  const order = sortAlerts([...byId.values()].map((g) => g.alert));
  return order.flatMap((a) => byId.get(a.id) ?? []);
}

/** "Until 4:45 PM", or "Until Sat 4:00 PM" when it is not today. */
export function untilText(ends: number | null, now: number): string {
  if (ends === null) return '';
  const d = new Date(ends);
  const sameDay = d.toDateString() === new Date(now).toDateString();
  const clock = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `Until ${sameDay ? '' : `${d.toLocaleDateString([], { weekday: 'short' })} `}${clock}`;
}

/** Warnings and worse read as urgent (red); Moderate and below as cautionary (amber). */
export function isUrgent(a: Pick<WeatherAlert, 'severity'>): boolean {
  return SEVERITY_RANK[a.severity] >= SEVERITY_RANK.Severe;
}
