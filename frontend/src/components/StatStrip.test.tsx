// @vitest-environment jsdom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';

import { humidityOutlook, precipOutlook, windOutlook } from '../weather/outlook';
import { tiles } from '../weather/summary';
import type { Current, Hour } from '../weather/types';
import { StatStrip } from './StatStrip';

const hour = (i: number, extra: Partial<Hour> = {}): Hour => ({
  time: `2026-11-30T${String(i).padStart(2, '0')}:00`,
  temp: 50,
  feels: 50,
  pop: 0,
  rain: 0,
  snow: 0,
  wind: 5,
  gust: 10,
  dir: 0,
  code: 0,
  humidity: 50,
  dew: 40,
  ...extra,
});

const current: Current = { time: '2026-11-30T00:00', temp: 50, feels: 50, humidity: 69, code: 0, isDay: true, wind: 5, gust: 10, dir: 0 };

const day = (change: (i: number) => Partial<Hour> = () => ({})) => Array.from({ length: 24 }, (_, i) => hour(i, change(i)));

/** The figures in a card's row, by its label. */
const row = (box: Element, label: string) => {
  const found = [...box.querySelectorAll('.orow')].find((r) => r.querySelector('.ol')?.textContent === label);
  return [...(found?.querySelectorAll('span:not(.ol)') ?? [])].map((c) => c.textContent);
};

/** The strip with one tile tapped: 0 precipitation, 1 wind, 2 humidity. */
const opened = (tile: number, hours: Hour[], reading: Current = current) => {
  const box = document.createElement('div');
  act(() => {
    render(<StatStrip tiles={tiles(reading, hours)} hours={hours} current={reading} />, box);
  });
  act(() => box.querySelectorAll<HTMLButtonElement>('button.stat')[tile]?.click());
  return box;
};

describe('StatStrip', () => {
  it('opens Precipitation or Wind below the tiles, one at a time, and closes on a second tap', () => {
    const hours = day();
    const box = document.createElement('div');
    act(() => {
      render(<StatStrip tiles={tiles(current, hours)} hours={hours} current={current} />, box);
    });
    const [precip, wind] = [...box.querySelectorAll<HTMLButtonElement>('button.stat')];
    const region = () => box.querySelector('[role="region"]');
    expect(box.querySelectorAll('button')).toHaveLength(3);
    expect(region()).toBeNull();

    act(() => precip?.click());
    expect(region()?.getAttribute('aria-label')).toBe('Precipitation details');
    expect(region()?.querySelector('a')?.getAttribute('href')).toBe('#/map');

    act(() => wind?.click());
    expect(region()?.getAttribute('aria-label')).toBe('Wind details');
    expect(precip?.getAttribute('aria-expanded')).toBe('false');
    expect(region()?.querySelector('a')?.getAttribute('href')).toBe('#/map?layer=wind');

    act(() => wind?.click());
    expect(region()).toBeNull();
  });

  it('opens Humidity without a Map link and Precipitation with the radar link, rows for snow too', () => {
    const hours = day((i) => (i === 5 ? { snow: 0.3 } : {}));
    const box = document.createElement('div');
    act(() => {
      render(<StatStrip tiles={tiles(current, hours)} hours={hours} current={current} />, box);
    });
    const [precip, , humidity] = [...box.querySelectorAll<HTMLButtonElement>('button.stat')];
    const region = () => box.querySelector('[role="region"]');

    act(() => humidity?.click());
    expect(region()?.getAttribute('aria-label')).toBe('Humidity details');
    expect(region()?.querySelector('a')).toBeNull();
    expect(row(box, 'Dew pt')).toEqual(Array(8).fill('40°'));

    act(() => precip?.click());
    expect(region()?.getAttribute('aria-label')).toBe('Precipitation details');
    expect(region()?.querySelector('a')?.getAttribute('href')).toBe('#/map');
    expect(row(box, 'Snow in')).toEqual(['–', '0.3', '–', '–', '–', '–', '–', '–']);
    expect(row(box, 'Rain in')).toEqual([]);
    expect(region()?.querySelector('.ototal')?.textContent).toBe('Total, next 24 hours 0.3 in');
  });

  it('always shows the Precipitation tile, three tiles in all', () => {
    const box = document.createElement('div');
    act(() => {
      render(<StatStrip tiles={tiles(current, day())} hours={day()} current={current} />, box);
    });
    expect(box.querySelectorAll('button.stat')).toHaveLength(3);
    expect(box.querySelector('button.stat')?.textContent).toContain('Precipitation');
    expect(box.querySelector('button.stat')?.textContent).toContain('None expected');
  });

  it('leaves out a rain total NWS did not give, and titles a tiny total like the tile', () => {
    const hours = day((i) => (i < 3 ? { code: 63, pop: 90, rain: null } : i < 6 ? { code: 73, pop: 70, rain: null, snow: 0.4 } : { rain: null }));
    expect(opened(0, hours).querySelector('.ototal b')?.textContent).toBe('1.2 in snow');
    const tiny = opened(0, day((i) => (i === 0 ? { rain: 0.003, pop: 10 } : {})));
    expect(tiny.querySelector('button.stat')?.textContent).toContain('Rain next 24 h');
    expect(tiny.querySelector('.otitle')?.textContent).toBe('Only a trace of rain forecast');
  });

  it('shows rain and snow rows and totals when both fall', () => {
    const hours = day((i) => (i < 3 ? { code: 63, pop: 90, rain: 0.1 } : i < 6 ? { code: 73, pop: 70, snow: 0.4 } : {}));
    const box = opened(0, hours);
    expect(box.querySelector('button.stat')?.textContent).toContain('Rain, then snow');
    expect(box.querySelector('button.stat')?.textContent).toContain('Snow from 3 AM');
    expect(box.querySelector('[role="region"] h2')?.textContent).toBe('Rain until 3 AM, then snow from 3 AM');
    expect(row(box, 'Rain in')[0]).toBe('.30');
    expect(row(box, 'Snow in')[1]).toBe('1.2');
    expect(box.querySelector('.ototal')?.textContent).toBe('Total, next 24 hours 0.3 in rain · 1.2 in snow');
  });
});

describe('snow told by the weather code only (NWS sends no amounts)', () => {
  const nwsSnow = day((i) => (i >= 1 && i <= 2 ? { snow: null, code: 73, pop: 35 } : { snow: null, pop: 5 }));
  it('shows the chance on the tile and chances, not inches, in the card', () => {
    const box = opened(0, nwsSnow);
    const tile = box.querySelector('button.stat');
    expect(tile?.textContent).toContain('35%');
    expect(tile?.textContent).toContain('Snow next 24 h');
    expect(tile?.textContent).toContain('1 AM – 3 AM');
    const card = box.querySelector('[role="region"]');
    expect(card?.textContent).toContain('No snow amount is forecast.');
    expect(card?.textContent).not.toContain('Total');
    expect(row(box, 'Snow in')).toEqual([]);
    expect(row(box, 'Chance')[0]).toBe('35%');
  });
});

describe('card columns', () => {
  const times = ['Now', '3a', '6a', '9a', '12p', '3p', '6p', '9p'];

  it('shows the most wind and gust in each three hours, with the direction of the strongest', () => {
    const hours = day((i) => (i === 4 ? { wind: 18, gust: 31, dir: 315 } : {}));
    const box = opened(1, hours, { ...current, gust: 42 });
    expect(row(box, 'Wind').slice(0, 2)).toEqual(['5', '18']);
    // The first column counts the current reading, so it never shows less than the tile.
    expect(row(box, 'Gusts').slice(0, 2)).toEqual(['42', '31']);
    expect(row(box, 'From').slice(0, 2)).toEqual(['N', 'NW']);
    expect([...box.querySelectorAll('.orow.when span:not(.ol)')].map((c) => c.textContent)).toEqual(times);
    expect(box.querySelector('.ogw')?.getAttribute('aria-hidden')).toBe('true');
    expect(box.querySelectorAll('.sronly li')[1]?.textContent).toBe('3 AM: wind 18 mph, gusts 31 mph, from NW');
    expect(box.querySelector('.sts')).toBeNull();
  });

  it('adds up rain, and never shows a little as none', () => {
    const amounts: Record<number, number> = { 0: 0.1, 1: 0.05, 3: 0.002, 6: 0.01, 9: 1.2 };
    const box = opened(0, day((i) => ({ pop: i, rain: amounts[i] ?? 0 })));
    expect(row(box, 'Chance').slice(0, 3)).toEqual(['2%', '5%', '8%']);
    expect(row(box, 'Rain in')).toEqual(['.15', '<.01', '.01', '1.2', '–', '–', '–', '–']);
    expect(box.querySelector('.ototal')?.textContent).toBe('Total, next 24 hours 1.4 in');
    expect(box.querySelectorAll('.sronly li')[1]?.textContent).toBe('3 AM: chance 5%, rain under 0.01 inches');
  });

  it('totals a tiny amount as under 0.01, and rain with no amount as a trace', () => {
    expect(opened(0, day((i) => (i === 0 ? { rain: 0.003 } : {}))).querySelector('.ototal b')?.textContent).toBe('<0.01 in');
    expect(opened(0, day((i) => (i === 0 ? { code: 61 } : {}))).querySelector('.ototal b')?.textContent).toBe('Trace');
    // Nothing wet: no total to write.
    const dry = opened(0, day());
    expect(dry.querySelector('.ototal')).toBeNull();
    expect(dry.querySelector('button.stat .sn')?.textContent).toBe('None expected');
  });

  it('copes with a short forecast without amounts, as the NWS backup sends', () => {
    const box = opened(0, day(() => ({ rain: null, pop: null, snow: null })).slice(0, 7));
    expect(row(box, 'Chance')).toEqual(['–', '–', '–']);
    expect(row(box, 'Rain in')).toEqual([]);
    expect(box.querySelector('.ototal')).toBeNull();
    expect(box.querySelector('.sronly li')?.textContent).toBe('Now: chance unknown');
  });

  it('pairs each humidity with the dew point of that same hour', () => {
    const box = opened(2, day((i) => (i === 4 ? { humidity: 90, dew: 47 } : {})));
    expect(row(box, 'Humidity').slice(0, 2)).toEqual(['69%', '90%']);
    expect(row(box, 'Dew pt').slice(0, 2)).toEqual(['40°', '47°']);
    expect(box.querySelector('.olink')).toBeNull();
    expect(box.querySelector('.ototal')).toBeNull();
  });

  it('shows the current reading under "Now", as the tile does, not the most humid hour to come', () => {
    const box = opened(2, day((i) => (i === 2 ? { humidity: 97, dew: 49 } : {})));
    expect(row(box, 'Humidity')[0]).toBe('69%');
    expect(row(box, 'Dew pt')[0]).toBe('40°');
    expect(box.querySelectorAll('button.stat')[2]?.textContent).toContain('69%');
    expect(box.querySelectorAll('button.stat')[2]?.textContent).toContain('Dew point 40°');
  });

  it("takes a copied hour's own dew point rather than working one out", () => {
    const box = opened(2, day(), { ...current, dew: 44 });
    expect(row(box, 'Dew pt')[0]).toBe('44°');
    expect(box.querySelectorAll('button.stat')[2]?.textContent).toContain('Dew point 44°');
  });

  it('writes a total the same way on the tile and the card', () => {
    const cases: [Partial<Hour>, string][] = [
      [{ rain: 0.003 }, '<0.01 in'],
      [{ code: 61 }, 'Trace'],
      [{ rain: 0.62 }, '0.6 in'],
    ];
    for (const [first, text] of cases) {
      const box = opened(0, day((i) => (i === 0 ? first : {})));
      expect(box.querySelector('button.stat .sn')?.textContent).toBe(text);
      expect(box.querySelector('.ototal b')?.textContent).toBe(text);
    }
  });

  it('calls snow a trace on the tile and the card alike', () => {
    const check = (snow: number, tile: string, title: string) => {
      // Spread thinly, so no single hour is snowy.
      const box = opened(0, day(() => ({ snow: snow / 24 })));
      expect(box.querySelector('button.stat .sn')?.textContent).toBe(tile);
      expect(box.querySelector('.otitle')?.textContent).toBe(title);
    };
    check(0.093, 'Trace', 'Only a trace of snow forecast');
    // Shows as 0.10 inches, so it is not a trace anywhere.
    check(0.096, 'Light', 'Light snow expected');
  });

  it('keys the wind and gust bars by colour', () => {
    const box = opened(1, day());
    const keys = [...box.querySelectorAll('.ol .oswatch')].map((k) => `${k.parentElement?.textContent} ${k.className}`);
    expect(keys).toEqual(['Wind oswatch f-wind', 'Gusts oswatch f-gust']);
  });

  it('sums snow, and keeps a total too small for any hour readable', () => {
    const light = opened(0, day(() => ({ snow: 0.007 })));
    expect(light.querySelector('.otitle')?.textContent).toBe('Light snow expected');
    expect(light.querySelector('button.stat')?.textContent).toContain('Light');
    expect(row(light, 'Snow in')).toEqual(Array(8).fill('.02'));

    const trace = opened(0, day(() => ({ snow: 0.002 })));
    expect(trace.querySelector('.otitle')?.textContent).toBe('Only a trace of snow forecast');
    expect(trace.querySelector('button.stat')?.textContent).toContain('Trace');
    expect(row(trace, 'Snow in')).toEqual(Array(8).fill('<.01'));
  });
});

describe('humidityOutlook', () => {
  const damp = { temp: 36, dew: 33, humidity: 90 };
  const dry = { temp: 32, dew: 12, humidity: 45 };
  const now: Current = { ...current, temp: 36, humidity: 89 };

  it('names the change to dry air, with the hour it happens', () => {
    const o = humidityOutlook(day((i) => (i < 15 ? damp : dry)), now);
    expect(o.title).toBe('Damp now, dry air by 3 PM');
    expect(o.blocks[5]).toEqual({ time: '2026-11-30T15:00', humidity: 45, dew: 12 });
  });

  it('judges "now" from the current reading alone, as the tile does', () => {
    // The hour's forecast says saturated; the reading says 36 degrees and 55%.
    const hours = day(() => damp);
    const reading = { ...current, temp: 36, humidity: 55 };
    expect(humidityOutlook(hours, reading).title).toBe('Dry air now, damp by 1 AM');
    expect(tiles(reading, hours).dew).toBe(21);
    // Without a current humidity, the whole of "now" comes from the hour.
    const forecast = { ...current, temp: 60, humidity: null };
    expect(humidityOutlook(hours, forecast).title).toBe('Damp for the next 24 hours');
    expect(tiles(forecast, hours).dew).toBe(33);
  });

  it('does not announce a change that does not last', () => {
    expect(humidityOutlook(day((i) => (i === 4 || i === 23 ? dry : damp)), now).title).toBe('Damp now');
    expect(humidityOutlook(day(() => damp), now).title).toBe('Damp for the next 24 hours');
  });

  it('judges the air from temperature and dew point', () => {
    const air = (temp: number, dew: number) => humidityOutlook(day(() => ({ temp, dew })), { ...current, temp, humidity: null }).title.replace(' for the next 24 hours', '');
    expect(air(80, 65)).toBe('Muggy');
    expect(air(55, 50)).toBe('Damp');
    expect(air(56, 50)).toBe('Moderate moisture');
    expect(air(94, 64)).toBe('Moderate moisture');
    expect(air(80, 50)).toBe('Moderate moisture');
    expect(air(79, 49)).toBe('Dry air');
    expect(air(45, 30)).toBe('Dry air');
    expect(air(44, 30)).toBe('Moderate moisture');
  });

  it('makes no claim about the air without a dew point', () => {
    const o = humidityOutlook(day(() => ({ dew: null })), { ...current, humidity: null });
    expect(o.title).toBe('Humidity up to 50%');
    const none = humidityOutlook(day(() => ({ dew: null, humidity: null })), { ...current, humidity: null });
    expect(none.title).toBe('No humidity forecast to show');
    expect(none.blocks[0]).toEqual({ time: '2026-11-30T00:00', humidity: null, dew: null });
  });
});

describe('precipOutlook', () => {
  it('says when the current precipitation ends, or when later precipitation starts', () => {
    expect(precipOutlook(day((i) => (i < 3 ? { pop: 90, rain: 0.05 } : {}))).title).toBe('Rain until 3 AM');
    expect(precipOutlook(day((i) => (i === 5 ? { pop: 60, rain: 0.1 } : {}))).title).toBe('Rain from 5 AM');
    expect(precipOutlook(day((i) => (i >= 5 && i < 9 ? { snow: 0.2 } : {}))).title).toBe('Snow from 5 AM');
    expect(precipOutlook(day((i) => (i < 2 ? { snow: 0.2 } : {}))).title).toBe('Snow until 2 AM');
  });

  it('names rain then snow, in the order they fall', () => {
    const o = precipOutlook(day((i) => (i < 3 ? { code: 63, pop: 90, rain: 0.1 } : i < 6 ? { code: 73, pop: 70, snow: 0.2 } : {})));
    expect(o.title).toBe('Rain until 3 AM, then snow from 3 AM');
    expect(o.blocks.map((b) => b.kind).slice(0, 3)).toEqual(['rain', 'snow', 'rain']);
  });

  it('gives no end time to precipitation that lasts past the 24 hours shown', () => {
    const rain = Array.from({ length: 48 }, (_, i) => hour(i % 24, { pop: 90, rain: 0.1 }));
    expect(precipOutlook(rain).title).toBe('Rain all day');
    const snow = Array.from({ length: 48 }, (_, i) => hour(i % 24, { snow: 0.1 }));
    expect(precipOutlook(snow).title).toBe('Snow all day');
    expect(precipOutlook(snow).snowTotal).toBe(2.4);
  });

  it('does not call a chance of precipitation dry, and does not call unknown data dry', () => {
    expect(precipOutlook(day(() => ({ pop: 40 }))).title).toBe('Precipitation possible, up to 40% chance');
    expect(precipOutlook(day()).title).toBe('No rain or snow expected');
    expect(precipOutlook(day(() => ({ pop: null, rain: null }))).title).toBe('No precipitation forecast to show');
  });

  it('colours the bars of a dry stretch by what the day brings', () => {
    expect(precipOutlook(day((i) => (i === 4 ? { code: 73, pop: 40 } : { pop: 10 }))).blocks.every((b) => b.kind === 'snow')).toBe(true);
    expect(precipOutlook(day()).blocks.every((b) => b.kind === 'rain')).toBe(true);
  });
});

describe('windOutlook', () => {
  it('counts the current reading in the title', () => {
    expect(windOutlook(day(), { ...current, gust: 42 }).title).toBe('Gusts up to 42 mph now');
  });

  it('names the top gust and its hour, and scales the bars to it', () => {
    const w = windOutlook(day((i) => (i === 7 ? { wind: 18, gust: 31 } : {})), current);
    expect(w.title).toBe('Gusts up to 31 mph around 7 AM');
    expect(w.scale).toBe(31);
  });

  it('falls back to wind speed without gusts, and says so when there is neither', () => {
    expect(windOutlook(day(() => ({ gust: null })), { ...current, gust: null }).title).toBe('Wind up to 5 mph now');
    expect(windOutlook(day(() => ({ wind: null, gust: null })), { ...current, wind: null, gust: null }).title).toBe('No wind forecast to show');
  });
});
