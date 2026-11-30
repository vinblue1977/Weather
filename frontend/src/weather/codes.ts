export type Kind = 'clear' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm';

export interface Condition {
  label: string;
  emoji: string;
  kind: Kind;
}

/** WMO weather codes as used by Open-Meteo. */
export function describeCode(code: number, isDay = true): Condition {
  switch (code) {
    case 0: return { label: isDay ? 'Sunny' : 'Clear', emoji: isDay ? '☀️' : '🌙', kind: 'clear' };
    case 1: return { label: isDay ? 'Mostly sunny' : 'Mostly clear', emoji: isDay ? '🌤️' : '🌙', kind: 'clear' };
    case 2: return { label: 'Partly cloudy', emoji: isDay ? '⛅' : '☁️', kind: 'cloud' };
    case 3: return { label: 'Cloudy', emoji: '☁️', kind: 'cloud' };
    case 45: case 48: return { label: 'Fog', emoji: '🌫️', kind: 'fog' };
    case 51: case 53: case 55: return { label: 'Drizzle', emoji: '🌦️', kind: 'rain' };
    case 56: case 57: return { label: 'Freezing drizzle', emoji: '🌧️', kind: 'rain' };
    case 61: return { label: 'Light rain', emoji: '🌦️', kind: 'rain' };
    case 63: return { label: 'Rain', emoji: '🌧️', kind: 'rain' };
    case 65: return { label: 'Heavy rain', emoji: '🌧️', kind: 'rain' };
    case 66: case 67: return { label: 'Freezing rain', emoji: '🌧️', kind: 'rain' };
    case 71: return { label: 'Light snow', emoji: '🌨️', kind: 'snow' };
    case 73: return { label: 'Snow', emoji: '❄️', kind: 'snow' };
    case 75: return { label: 'Heavy snow', emoji: '❄️', kind: 'snow' };
    case 77: return { label: 'Snow grains', emoji: '🌨️', kind: 'snow' };
    case 80: return { label: 'Light showers', emoji: '🌦️', kind: 'rain' };
    case 81: return { label: 'Showers', emoji: '🌧️', kind: 'rain' };
    case 82: return { label: 'Heavy showers', emoji: '🌧️', kind: 'rain' };
    case 85: return { label: 'Snow showers', emoji: '🌨️', kind: 'snow' };
    case 86: return { label: 'Heavy snow showers', emoji: '❄️', kind: 'snow' };
    case 95: return { label: 'Thunderstorm', emoji: '⛈️', kind: 'storm' };
    case 96: case 99: return { label: 'Thunderstorm with hail', emoji: '⛈️', kind: 'storm' };
    default: return { label: 'Unknown', emoji: '🌡️', kind: 'cloud' };
  }
}

/** The kind of precipitation a code implies, if any. */
export function codePrecip(code: number): 'rain' | 'snow' | null {
  const { kind } = describeCode(code);
  if (kind === 'rain' || kind === 'storm') return 'rain';
  if (kind === 'snow') return 'snow';
  return null;
}
