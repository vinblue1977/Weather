import type { VNode } from 'preact';
import { describe, expect, it } from 'vitest';

import type { WeatherAlert } from '../weather/alerts';
import { AlertBanner } from './AlertBanner';

const NOW = Date.parse('2026-06-01T20:00:00-04:00');
const alert = (id: string, event: string, severity: WeatherAlert['severity']): WeatherAlert => ({
  id, event, severity, urgency: '', headline: '', description: '', instruction: '', area: 'Wake County', ends: NOW + 3_600_000,
});

function render(alerts: WeatherAlert[] | undefined) {
  return AlertBanner({ alerts, now: NOW }) as VNode<{ role?: string; children: VNode<{ class: string; href: string }> }> | null;
}

describe('AlertBanner', () => {
  it('shows nothing without alerts, or with only Minor ones', () => {
    expect(render(undefined)).toBeNull();
    expect(render([])).toBeNull();
    expect(render([alert('a', 'Wind Advisory', 'Minor')])).toBeNull();
  });

  it('ignores an alert that ended since it was fetched', () => {
    expect(render([{ ...alert('a', 'Tornado Warning', 'Extreme'), ends: NOW - 1 }])).toBeNull();
  });

  it('is an urgent alert region for a warning and links to the Alerts screen', () => {
    const v = render([alert('a', 'Tornado Warning', 'Extreme')]);
    expect(v?.props.role).toBe('alert');
    expect(v?.props.children.props).toMatchObject({ class: 'banner urgent', href: '#/alerts' });
  });

  it('is cautionary, not an alert region, for a Moderate alert', () => {
    const v = render([alert('a', 'Winter Weather Advisory', 'Moderate')]);
    expect(v?.props.role).toBeUndefined();
    expect(v?.props.children.props.class).toBe('banner caution');
  });
});
