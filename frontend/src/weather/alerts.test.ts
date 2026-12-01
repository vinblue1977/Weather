import { describe, expect, it, vi } from 'vitest';

import { buildAlertsUrl, fetchAlerts, groupAlerts, isUrgent, parseAlerts, untilText, type WeatherAlert } from './alerts';
import { WeatherError } from './types';

const NOW = Date.parse('2026-06-01T20:00:00-04:00');
const feature = (over: Record<string, unknown> = {}) => ({
  properties: {
    id: 'urn:oid:1',
    event: 'Tornado Warning',
    severity: 'Extreme',
    urgency: 'Immediate',
    status: 'Actual',
    messageType: 'Alert',
    headline: 'Tornado Warning issued',
    description: 'Take cover now.',
    instruction: 'Move to an interior room.',
    areaDesc: 'Wake, NC',
    ends: '2026-06-01T20:45:00-04:00',
    ...over,
  },
});

describe('parseAlerts', () => {
  it('reads an alert', () => {
    const [a] = parseAlerts({ features: [feature()] }, NOW);
    expect(a).toMatchObject({ event: 'Tornado Warning', severity: 'Extreme', urgency: 'Immediate', area: 'Wake, NC', instruction: 'Move to an interior room.' });
    expect(a?.ends).toBe(Date.parse('2026-06-01T20:45:00-04:00'));
  });

  it('drops tests, cancellations, expired alerts and rows without an event', () => {
    const json = {
      features: [
        feature({ id: 'a', status: 'Test' }),
        feature({ id: 'b', messageType: 'Cancel' }),
        feature({ id: 'c', ends: '2026-06-01T19:59:00-04:00' }),
        feature({ id: 'd', event: '' }),
        feature({ id: 'e' }),
        null,
        'x',
      ],
    };
    expect(parseAlerts(json, NOW).map((a) => a.id)).toEqual(['e']);
  });

  it('falls back to the expiry when there is no end, and keeps open-ended alerts', () => {
    const [a, b] = parseAlerts({ features: [feature({ id: 'x', ends: null, expires: '2026-06-01T21:00:00-04:00' }), feature({ id: 'y', ends: null, expires: null })] }, NOW);
    expect(a?.ends).toBe(Date.parse('2026-06-01T21:00:00-04:00'));
    expect(b?.ends).toBeNull();
  });

  it('puts the most severe first, then the one ending soonest, and treats an unknown severity as Unknown', () => {
    const alerts = parseAlerts(
      {
        features: [
          feature({ id: 'adv', event: 'Wind Advisory', severity: 'Minor', ends: '2026-06-01T22:00:00-04:00' }),
          feature({ id: 'late', event: 'Flood Warning', severity: 'Severe', ends: '2026-06-02T08:00:00-04:00' }),
          feature({ id: 'soon', event: 'Severe Thunderstorm Warning', severity: 'Severe', ends: '2026-06-01T21:00:00-04:00' }),
          feature({ id: 'odd', event: 'Odd', severity: 'Catastrophic' }),
          feature({ id: 'tor', ends: '2026-06-01T20:45:00-04:00' }),
        ],
      },
      NOW,
    );
    expect(alerts.map((a) => a.id)).toEqual(['tor', 'soon', 'late', 'adv', 'odd']);
    expect(alerts[4]?.severity).toBe('Unknown');
  });

  it('refuses a reply that is not a feature list', () => {
    expect(() => parseAlerts({ nope: 1 }, NOW)).toThrow(WeatherError);
    expect(() => parseAlerts(null, NOW)).toThrow(WeatherError);
  });
});

describe('alert URLs and fetching', () => {
  it('asks for actual alerts at a 4-decimal point', () => {
    expect(buildAlertsUrl(35.77211, -78.63861)).toBe('https://api.weather.gov/alerts/active?point=35.7721,-78.6386&status=actual&message_type=alert,update');
  });

  it('refuses a point outside the US', () => {
    expect(() => buildAlertsUrl(51.5, -0.12)).toThrow(WeatherError);
  });

  it('fetches with the geo+json accept header', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ features: [feature()] })));
    const alerts = await fetchAlerts(fetcher, 35.7721, -78.6386, undefined, NOW);
    expect(alerts).toHaveLength(1);
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ headers: { Accept: 'application/geo+json' } });
  });
});

describe('groupAlerts', () => {
  const alert = (id: string, severity: WeatherAlert['severity'], ends = NOW + 3_600_000): WeatherAlert => ({
    id, event: id, severity, urgency: '', headline: '', description: '', instruction: '', area: '', ends,
  });

  it('lists a shared alert once with every place it applies to', () => {
    const shared = alert('shared', 'Severe');
    const g = groupAlerts(
      [
        { place: 'Raleigh, NC', alerts: [shared, alert('adv', 'Minor'), alert('old', 'Severe', NOW - 1)] },
        { place: 'Cary, NC', alerts: [shared] },
        { place: 'Denver, CO', alerts: undefined },
      ],
      NOW,
    );
    expect(g.map((x) => [x.alert.id, x.places])).toEqual([
      ['shared', ['Raleigh, NC', 'Cary, NC']],
      ['adv', ['Raleigh, NC']],
    ]);
  });
});

describe('wording helpers', () => {
  it('treats Severe and Extreme as urgent', () => {
    expect(isUrgent({ severity: 'Severe' })).toBe(true);
    expect(isUrgent({ severity: 'Extreme' })).toBe(true);
    expect(isUrgent({ severity: 'Moderate' })).toBe(false);
  });

  it('says nothing for an open-ended alert and starts "Until" for the others', () => {
    expect(untilText(null, NOW)).toBe('');
    expect(untilText(NOW + 3_600_000, NOW)).toMatch(/^Until /);
    expect(untilText(NOW + 3 * 86_400_000, NOW)).toMatch(/^Until \S+ /);
  });
});
