// Demo data for local development only; loaded by a dynamic import that production builds drop.
import type { NewCity } from './cities';
import type { WeatherAlert } from './weather/alerts';
import type { Forecast, Hour, Place } from './weather/types';

export const DEMO_CITIES: NewCity[] = [
  { name: 'Raleigh', state: 'NC', lat: 35.7721, lon: -78.6386 },
  { name: 'Denver', state: 'CO', lat: 39.7392, lon: -104.9903 },
  { name: 'Seattle', state: 'WA', lat: 47.6062, lon: -122.3321 },
  { name: 'Miami', state: 'FL', lat: 25.7617, lon: -80.1918 },
  { name: 'Austin', state: 'TX', lat: 30.2672, lon: -97.7431 },
];

const PLACES: Place[] = [
  { name: 'Raleigh', state: 'NC', stateName: 'North Carolina', county: 'Wake County', lat: 35.7721, lon: -78.6386 },
  { name: 'Rahway', state: 'NJ', stateName: 'New Jersey', county: 'Union County', lat: 40.6082, lon: -74.2776 },
  { name: 'Ralston', state: 'NE', stateName: 'Nebraska', county: 'Douglas County', lat: 41.2064, lon: -96.0442 },
  { name: 'Ralls', state: 'TX', stateName: 'Texas', county: 'Crosby County', lat: 33.6812, lon: -101.3796 },
];

/** Raleigh has a warning and a later advisory, so the banner and the Alerts screen can be seen in `npm run dev`. */
export function sampleAlerts(lat: number, lon: number): WeatherAlert[] {
  if (Math.abs(lat - 35.7721) > 0.01 || Math.abs(lon + 78.6386) > 0.01) return [];
  const now = Date.now();
  return [
    {
      id: 'demo-1',
      event: 'Tornado Warning',
      severity: 'Extreme',
      urgency: 'Immediate',
      headline: 'Tornado Warning issued by NWS Raleigh NC',
      description: 'Take cover now in a sturdy building, away from windows. A tornado was detected by radar and is moving northeast at 35 mph.',
      instruction: 'Move to an interior room on the lowest floor.',
      area: 'Wake County',
      ends: now + 45 * 60_000,
    },
    {
      id: 'demo-2',
      event: 'Winter Weather Advisory',
      severity: 'Moderate',
      urgency: 'Expected',
      headline: 'Winter Weather Advisory issued by NWS Raleigh NC',
      description: '2 to 3 inches of snow expected. Slippery roads, especially bridges and overpasses.',
      instruction: '',
      area: 'Wake County',
      ends: now + 20 * 3_600_000,
    },
  ];
}

export function sampleSearch(query: string): Place[] {
  const q = query.trim().toLowerCase();
  if (/^\d{5}$/.test(q)) return PLACES.slice(0, 1);
  return PLACES.filter((p) => p.name.toLowerCase().startsWith(q));
}

type Kind = 'rain-snow' | 'snow' | 'light-rain' | 'sunny' | 'partly';

const KINDS: Record<string, Kind> = {
  '35.77,-78.64': 'rain-snow',
  '39.74,-104.99': 'snow',
  '47.61,-122.33': 'light-rain',
  '25.76,-80.19': 'sunny',
  '30.27,-97.74': 'partly',
};

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** A forecast that starts today at 4 PM local, like the approved mock. */
export function sampleForecast(lat: number, lon: number): Forecast {
  const kind = KINDS[`${lat.toFixed(2)},${lon.toFixed(2)}`] ?? 'partly';
  const base = new Date();
  const ymd = (offset: number) => {
    const d = new Date(Date.UTC(base.getFullYear(), base.getMonth(), base.getDate() + offset));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  };
  const mild = kind === 'sunny' ? 78 : kind === 'snow' ? 24 : kind === 'light-rain' ? 46 : kind === 'partly' ? 63 : 54;
  /** The hour `k` after the 4 PM start (negative = earlier today). */
  const hourAt = (k: number): Hour => {
    const j = 16 + k;
    const hour = j % 24;
    const day = Math.floor(j / 24);
    const i = Math.max(k, 0);
    const wave = 4 * Math.sin(((hour - 9) / 24) * 2 * Math.PI);
    const temp = Math.round(mild - (kind === 'rain-snow' ? Math.min(i, 9) * 3 : 0) + wave + (day >= 2 ? [0, 2, -3, 4, 1, -2, 3, 0][day % 8] ?? 0 : 0));
    let rain = 0;
    let snow = 0;
    let code = kind === 'sunny' ? 0 : kind === 'partly' ? 2 : 3;
    if (k >= 0) {
      if (kind === 'rain-snow' && i < 14) {
        if (i < 5) { rain = 0.08; code = 63; } else { snow = 0.25; code = 73; }
      }
      if (kind === 'snow' && i < 20) { snow = 0.12; code = 85; }
      if (kind === 'light-rain' && i < 16) { rain = 0.03; code = 61; }
      if (day >= 3 && day % 3 === 0 && hour >= 12 && hour < 18 && kind !== 'sunny') { rain = 0.05; code = 61; }
    }
    const wet = rain + snow > 0;
    return {
      time: `${ymd(day)}T${pad(hour)}:00`,
      temp,
      feels: temp - 5,
      pop: wet ? Math.max(90 - i, 30) : kind === 'rain-snow' && day < 2 ? 30 : 5,
      rain,
      snow,
      wind: (kind === 'rain-snow' && day < 2 ? 24 : 9) + (hour % 5),
      gust: (kind === 'rain-snow' && day < 2 ? 38 : 15) + (hour % 7),
      dir: 225,
      code,
      humidity: wet ? 88 : 55,
      dew: temp - 4,
    };
  };
  const allHours: Hour[] = Array.from({ length: 240 }, (_, j) => hourAt(j - 16));
  const hours = allHours.slice(16, 16 + 48);
  const first = hours[0] as Hour;
  const names: Record<Kind, number[]> = {
    'rain-snow': [63, 73, 0, 2, 80, 3, 3, 2, 0, 1],
    snow: [85, 73, 71, 3, 2, 0, 1, 3, 2, 0],
    'light-rain': [61, 61, 3, 80, 3, 2, 61, 3, 2, 0],
    sunny: [0, 0, 1, 0, 2, 0, 0, 1, 0, 0],
    partly: [2, 3, 2, 61, 3, 2, 0, 1, 2, 2],
  };
  const codes = names[kind];
  const days = codes.map((code, i) => {
    const hi = Math.round(first.temp + 4 + ([0, -16, -10, -3, 0, 2, -4, 3, 5, 1][i] ?? 0) * (kind === 'rain-snow' ? 1 : 0.3));
    const snowy = code === 71 || code === 73 || code === 85;
    const rainy = code >= 61 && !snowy;
    const dayHrs = allHours.filter((h) => h.time.startsWith(ymd(i)));
    return {
      date: ymd(i),
      code,
      hi,
      lo: hi - (kind === 'rain-snow' ? 22 : 12) + (i % 3),
      pop: code >= 61 ? 80 - i * 4 : code === 3 ? 10 : 0,
      rain: rainy ? 0.1 + (i % 3) * 0.1 : 0,
      snow: snowy ? 1.5 : 0,
      sunrise: `${ymd(i)}T07:0${i % 10}`,
      sunset: `${ymd(i)}T17:1${i % 10}`,
      windMax: Math.max(...dayHrs.map((h) => h.wind ?? 0)),
      gustMax: Math.max(...dayHrs.map((h) => h.gust ?? 0)),
    };
  });
  return {
    fetchedAt: Date.now(),
    current: { time: first.time, temp: first.temp, feels: first.feels, humidity: first.humidity, code: first.code, isDay: true, wind: first.wind, gust: first.gust, dir: first.dir },
    hours,
    allHours,
    days,
  };
}
