import { airNow, chips, compass, fmtHour, peakWindDir, phaseEnd, phases, isTraceSnow, SNOW_MIN_IN } from './summary';
import type { Current, Hour } from './types';

const AHEAD = 24;
/** Each column on a card covers this many hours. */
const BLOCK = 3;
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

/** The hours in runs of three: one run per column. A short forecast gives fewer, and the last may be shorter. */
function blocks(hours: Hour[]): [Hour, ...Hour[]][] {
  const out: [Hour, ...Hour[]][] = [];
  for (let i = 0; i < hours.length; i += BLOCK) out.push(hours.slice(i, i + BLOCK) as [Hour, ...Hour[]]);
  return out;
}

/** The sum of the known values; null when none is known. Rounded to shed floating-point dust. */
function sum(hours: Hour[], value: (h: Hour) => number | null): number | null {
  const known = hours.map(value).filter((v): v is number => v !== null);
  return known.length > 0 ? Math.round(known.reduce((a, b) => a + b, 0) * 10000) / 10000 : null;
}

/** What the Rain card on Today says about the next 24 hours. */
export function rainOutlook(all: Hour[]) {
  const hours = all.slice(0, AHEAD);
  const pops = hours.map((h) => h.pop).filter((v): v is number => v !== null);
  const peakChance = pops.length > 0 ? Math.round(Math.max(...pops)) : null;
  // With no rain coming, name the snow rather than calling its chance a chance of rain.
  const said = chips(all);
  const title =
    (said.find((c) => c.kind === 'rain') ?? said.find((c) => c.kind === 'snow'))?.text ??
    (peakChance === null ? 'No rain forecast to show' : peakChance >= POSSIBLE ? `Rain possible, up to ${peakChance}% chance` : 'No rain expected');
  return {
    title,
    blocks: blocks(hours).map((b) => ({ time: b[0].time, pop: highest(b, (h) => h.pop)?.pop ?? null, rain: sum(b, (h) => h.rain) })),
    total: sum(hours, (h) => h.rain),
    ahead: hours.length,
    // A wet hour can come from the weather code alone, with no amount to measure.
    wet: phases(all).some((p) => p.kind === 'rain'),
  };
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
  return {
    title,
    blocks: blocks(hours).map((b) => ({
      time: b[0].time,
      wind: highest(b, (h) => h.wind)?.wind ?? null,
      gust: highest(b, (h) => h.gust)?.gust ?? null,
      from: compass(peakWindDir(b)),
    })),
    /** The tallest bar's speed. */
    scale: Math.max(wind ?? 0, gust ?? 0),
  };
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

const AIR: Record<Air, string> = { muggy: 'muggy', damp: 'damp', dry: 'dry air', moderate: 'moderate moisture' };

/** What kind of air an hour has, from temperature and dew point; null without a dew point. */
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
  const kinds = hours.map(air);
  const now = kinds[0] ?? null;
  let title = most ? `Humidity up to ${Math.round(most.humidity as number)}%` : 'No humidity forecast to show';
  if (now) {
    const turn = kinds.findIndex((k, i) => k !== null && k !== now && i + LASTS <= kinds.length && kinds.slice(i, i + LASTS).every((x) => x === k));
    const next = kinds[turn];
    if (next) title = `${sentence(AIR[now])} now, ${AIR[next]} by ${fmtHour(hours[turn]?.time ?? '')}`;
    else if (hours.length === AHEAD && kinds.every((k) => k === now)) title = `${sentence(AIR[now])} for the next 24 hours`;
    else title = `${sentence(AIR[now])} now`;
  }
  return {
    title,
    // "Now" is the current reading, as on the tile. Later columns show their most humid hour and that hour's
    // dew point, so the two figures belong together.
    blocks: blocks(hours).map((b, i) => {
      const peak = i === 0 ? b[0] : (highest(b, (h) => h.humidity) ?? b[0]);
      return { time: b[0].time, humidity: peak.humidity, dew: peak.dew };
    }),
  };
}

/** What the Snow card on Today says about the next 24 hours. */
export function snowOutlook(all: Hour[]) {
  const hours = all.slice(0, AHEAD);
  const total = sum(hours, (h) => h.snow);
  const [phase, another] = phases(all).filter((p) => p.kind === 'snow');
  // Amounts too small to make a snowy hour can still add up to a total on the tile.
  let title = isTraceSnow(total ?? 0) ? 'Only a trace of snow forecast' : 'Light snow expected';
  if (phase) {
    const from = phase.start > 0 ? hours[phase.start]?.time : undefined;
    const to = phaseEnd(all, phase);
    if (from) title = to ? `Snow from ${fmtHour(from)} until ${fmtHour(to)}` : `Snow from ${fmtHour(from)}`;
    else title = to ? `Snow until ${fmtHour(to)}` : 'Snow all day';
    if (another) title += ', more later';
  }
  return { title, blocks: blocks(hours).map((b) => ({ time: b[0].time, snow: sum(b, (h) => h.snow), pop: highest(b, (h) => h.pop)?.pop ?? null })),
    total,
    ahead: hours.length,
    /** Snow is forecast but no amount is (NWS gives none): the card shows the chance instead. */
    noAmount: phases(all).some((p) => p.kind === 'snow') && !((total ?? 0) >= SNOW_MIN_IN),
  };
}
