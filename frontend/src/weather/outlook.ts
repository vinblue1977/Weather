import { airNow, chips, compass, fmtHour, peakWindDir, phaseEnd, phases, TRACE_SNOW } from './summary';
import type { Current, Hour } from './types';

const AHEAD = 24;
/** Below this chance, with nothing forecast to fall, the card says no rain is expected. */
const POSSIBLE = 20;

function highest(hours: Hour[], value: (h: Hour) => number | null): Hour | null {
  let best: Hour | null = null;
  for (const h of hours) {
    const v = value(h);
    if (v !== null && (best === null || v > (value(best) as number))) best = h;
  }
  return best;
}

/** What the Rain card on Today says about the next 24 hours. */
export function rainOutlook(all: Hour[]) {
  const hours = all.slice(0, AHEAD);
  const pops = hours.map((h) => h.pop).filter((v): v is number => v !== null);
  const peakChance = pops.length > 0 ? Math.round(Math.max(...pops)) : null;
  const phase = phases(all).find((p) => p.kind === 'rain');
  // With no rain coming, name the snow rather than calling its chance a chance of rain.
  const said = chips(all);
  const title =
    (said.find((c) => c.kind === 'rain') ?? said.find((c) => c.kind === 'snow'))?.text ??
    (peakChance === null ? 'No rain forecast to show' : peakChance >= POSSIBLE ? `Rain possible, up to ${peakChance}% chance` : 'No rain expected');
  // When the rain showing now stops, or when the next rain starts.
  let change: { label: 'Rain ends' | 'Rain starts'; time: string } | null = null;
  if (phase) {
    const time = phase.start > 0 ? hours[phase.start]?.time : phaseEnd(all, phase);
    if (time) change = { label: phase.start > 0 ? 'Rain starts' : 'Rain ends', time };
  }
  const top = highest(hours, (h) => h.rain);
  const wettest = top && (top.rain ?? 0) >= 0.005 ? top : null;
  // A wet hour can come from the weather code alone, with no amount to measure.
  return { hours, title, peakChance, wettest, change, wet: phase !== undefined };
}

/** What the Wind card on Today says about the next 24 hours. */
export function windOutlook(all: Hour[], current: Current) {
  const hours = all.slice(0, AHEAD);
  // The tile above counts the current reading, so "now" here does too.
  const first = hours[0];
  if (first) {
    const stronger = (current.wind ?? -1) > (first.wind ?? -1);
    hours[0] = {
      ...first,
      wind: stronger ? current.wind : first.wind,
      dir: stronger ? (current.dir ?? first.dir) : first.dir,
      gust: (current.gust ?? -1) > (first.gust ?? -1) ? current.gust : first.gust,
    };
  }
  const windiest = highest(hours, (h) => h.wind);
  const gustiest = highest(hours, (h) => h.gust);
  const wind = windiest?.wind ?? null;
  const gust = gustiest?.gust ?? null;
  const around = (h: Hour) => (h === hours[0] ? 'now' : `around ${fmtHour(h.time)}`);
  const title = gustiest
    ? `Gusts up to ${Math.round(gust as number)} mph ${around(gustiest)}`
    : windiest
      ? `Wind up to ${Math.round(wind as number)} mph ${around(windiest)}`
      : 'No wind forecast to show';
  return { hours, title, wind, gust, scale: Math.max(wind ?? 0, gust ?? 0), from: compass(peakWindDir(hours)) };
}

/** Dew point at or above this feels muggy, whatever the temperature (°F). */
const MUGGY_DEW = 65;
/** Air this close to its dew point is nearly saturated: damp (°F). */
const DAMP_GAP = 5;
/** Only air with a dew point below this can be called dry (°F). */
const DRY_DEW = 50;
/** Such air this far above its dew point is dry (°F). */
const DRY_GAP = 30;
/** With a dew point this low (cold air holds little water), a smaller gap is already dry. */
const COLD_DRY_DEW = 30;
const COLD_DRY_GAP = 15;
/** A new kind of air must last this many hours before the title announces it. */
const LASTS = 3;

type Air = 'muggy' | 'damp' | 'dry' | 'moderate';

const AIR: Record<Air, { name: string; comfort: string }> = {
  muggy: { name: 'muggy', comfort: 'The air is sticky, and sweat is slow to dry.' },
  damp: { name: 'damp', comfort: 'The air is nearly saturated, so wet things dry slowly.' },
  dry: { name: 'dry air', comfort: 'Dry air can leave skin and lips feeling dry.' },
  moderate: { name: 'moderate moisture', comfort: 'Neither muggy nor damp.' },
};

/** How the air feels in an hour, from temperature and dew point; null without a dew point. */
function air(h: Hour): Air | null {
  if (h.dew === null) return null;
  // Rounded as shown, so the wording never disagrees with the figures.
  const dew = Math.round(h.dew);
  const gap = Math.round(h.temp) - dew;
  if (dew >= MUGGY_DEW) return 'muggy';
  if (gap <= DAMP_GAP) return 'damp';
  if (dew < DRY_DEW && (gap >= DRY_GAP || (dew <= COLD_DRY_DEW && gap >= COLD_DRY_GAP))) return 'dry';
  return 'moderate';
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the Humidity card on Today says about the next 24 hours. */
export function humidityOutlook(all: Hour[], current: Current) {
  const hours = all.slice(0, AHEAD);
  // The tile above shows the current reading, so "now" here does too.
  const first = hours[0];
  if (first) hours[0] = { ...first, ...airNow(current, first) };
  const most = highest(hours, (h) => h.humidity);
  const least = highest(hours, (h) => (h.humidity === null ? null : -h.humidity));
  const dews = hours.map((h) => h.dew).filter((v): v is number => v !== null).map((v) => Math.round(v));
  const kinds = hours.map(air);
  const now = kinds[0] ?? null;
  let title = most ? `Humidity up to ${Math.round(most.humidity as number)}%` : 'No humidity forecast to show';
  if (now) {
    const turn = kinds.findIndex((k, i) => k !== null && k !== now && i + LASTS <= kinds.length && kinds.slice(i, i + LASTS).every((x) => x === k));
    const next = kinds[turn];
    if (next) title = `${sentence(AIR[now].name)} now, ${AIR[next].name} by ${fmtHour(hours[turn]?.time ?? '')}`;
    else if (hours.length === AHEAD && kinds.every((k) => k === now)) title = `${sentence(AIR[now].name)} for the next 24 hours`;
    else title = `${sentence(AIR[now].name)} now`;
  }
  return {
    hours,
    title,
    comfort: now ? AIR[now].comfort : null,
    most,
    least,
    dewRange: dews.length > 0 ? { min: Math.min(...dews), max: Math.max(...dews) } : null,
  };
}

/** What the Snow card on Today says about the next 24 hours. */
export function snowOutlook(all: Hour[], total: number | null) {
  const hours = all.slice(0, AHEAD);
  const [phase, another] = phases(all).filter((p) => p.kind === 'snow');
  // Amounts too small to make a snowy hour can still add up to a total on the tile.
  let title = (total ?? 0) < TRACE_SNOW ? 'Only a trace of snow forecast' : 'Light snow expected';
  let change: { label: 'Snow starts' | 'Snow ends'; time: string } | null = null;
  if (phase) {
    const from = phase.start > 0 ? hours[phase.start]?.time : undefined;
    const to = phaseEnd(all, phase);
    if (from) title = to ? `Snow from ${fmtHour(from)} until ${fmtHour(to)}` : `Snow from ${fmtHour(from)}`;
    else title = to ? `Snow until ${fmtHour(to)}` : 'Snow all day';
    if (another) title += ', more later';
    const time = from ?? to;
    if (time) change = { label: from ? 'Snow starts' : 'Snow ends', time };
  }
  const top = highest(hours, (h) => h.snow);
  // The same floor as a snowy hour (`hourWet`), so the stat never names an hour the title does not count.
  const snowiest = top && (top.snow ?? 0) >= 0.01 ? top : null;
  return { hours, title, snowiest, change, largest: top?.snow ?? 0 };
}
