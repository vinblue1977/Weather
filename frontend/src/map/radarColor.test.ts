import { describe, expect, it } from 'vitest';

import { alphaFor, BLUE, colorAt, colorFor, GREEN, MIX, ORANGE, RAIN, recolor, RED, SNOW, TEAL, YELLOW } from './radarColor';
import { CELLS, encodeWarmth } from './temperature';

/** An opaque pixel of the given hue (degrees), fully saturated, like NOAA's ramp. */
function hue(h: number): number[] {
  const x = 1 - Math.abs(((h / 60) % 2) - 1);
  const [r, g, b] = h < 60 ? [1, x, 0] : h < 120 ? [x, 1, 0] : h < 180 ? [0, 1, x] : h < 240 ? [0, x, 1] : h < 300 ? [x, 0, 1] : [1, 0, x];
  return [r, g, b].map((v) => Math.round(v * 255)).concat(255);
}
// NOAA's ramp steps: blue 225, teal 165, green 108, yellow 60, orange 30, red 0.
const STEPS = [225, 165, 108, 60, 30, 0];

function run(rgba: number[], phases: Uint8Array | null = null, width = 256): number[] {
  const px = new Uint8ClampedArray(rgba);
  recolor(px, width, phases);
  return [...px];
}
/** The colour part of a pixel is within `tol` of `want` on every channel. */
const near = (got: number[], want: readonly number[], tol = 3) => want.forEach((v, i) => expect(Math.abs((got[i] ?? 0) - v)).toBeLessThanOrEqual(tol));

describe('colorAt', () => {
  it('fades between rain, mix and snow instead of switching, so no colour jumps across a degree of wet-bulb', () => {
    let last = colorAt(0, encodeWarmth(30));
    for (let f = 30.5; f <= 40; f += 0.5) {
      const c = colorAt(0, encodeWarmth(f));
      c.forEach((v, k) => expect(Math.abs(v - (last[k] ?? 0))).toBeLessThan(70));
      last = c;
    }
    expect(colorAt(0, encodeWarmth(20))).toEqual([...colorFor(0, 2)]);
    expect(colorAt(0, encodeWarmth(60))).toEqual([...colorFor(0, 0)]);
    expect(colorAt(0, encodeWarmth(35))[0]).toBeCloseTo(colorFor(0, 1)[0], -1);
  });
});

describe('recolor', () => {
  it('draws rain on the classic ramp, one colour per step of NOAA’s ramp', () => {
    [BLUE, TEAL, GREEN, YELLOW, ORANGE, RED].forEach((want, k) => near(run(hue(STEPS[k] ?? 0)), want, 6));
    expect(RAIN).toHaveLength(6);
    near(run([200, 0, 200, 255]), RED, 0); // magenta, top of NOAA's scale
  });

  it('blends between the steps, so a pixel half-way between green and yellow is half-way in colour', () => {
    const mid = run(hue(84));
    expect(mid[0]).toBeGreaterThan(GREEN[0] + 40);
    expect(mid[0]).toBeLessThan(YELLOW[0] - 40);
  });

  it('draws grey (NOAA’s weakest echo) as the blue end of the ramp, see-through', () => {
    const out = run([0xa8, 0xae, 0xb4, 200]);
    near(out, BLUE, 0);
    expect(out[3]).toBe(Math.round(200 * alphaFor(0)));
  });

  it('makes light echoes see-through and strong ones solid, never more opaque than the tile was', () => {
    expect(alphaFor(0)).toBeCloseTo(0.6);
    expect(alphaFor(1)).toBeGreaterThan(alphaFor(0));
    expect(alphaFor(3)).toBe(1);
    expect(alphaFor(5)).toBe(1);
    expect(run(hue(225))[3]).toBeLessThan(255);
    expect(run(hue(60))[3]).toBe(255);
    expect(run(hue(0))[3]).toBe(255);
    expect(run([...hue(60).slice(0, 3), 100])[3]).toBe(100);
  });

  it('leaves transparent pixels alone', () => {
    expect(run([10, 120, 200, 0])).toEqual([10, 120, 200, 0]);
  });

  it('leaves white and black alone, so outlines and top-of-scale pixels keep their look', () => {
    expect(run([255, 255, 255, 255])).toEqual([255, 255, 255, 255]);
    expect(run([240, 240, 240, 255])).toEqual([240, 240, 240, 255]);
    expect(run([0, 0, 0, 255])).toEqual([0, 0, 0, 255]);
  });

  it('handles many pixels', () => {
    const out = run([...hue(0), ...hue(0)]);
    expect(out).toHaveLength(8);
    near(out.slice(4), RED, 0);
  });

  // Wet-bulb of 20°F is all snow, 35°F all mix (a narrow band), 60°F all rain.
  const all = (phase: number) => new Uint8Array(CELLS * CELLS).fill(encodeWarmth([60, 35, 20][phase] ?? 60));

  it('draws snow in white-to-violet shades that climb with intensity', () => {
    const shades = [0, 1, 1, 2, 3, 4];
    STEPS.forEach((h, k) => near(run(hue(h), all(2), 1), SNOW[shades[k] ?? 0] ?? [], 6));
  });

  it('draws the weak end of a wintry mix in one pink and fades it into the rain ramp from green to yellow', () => {
    near(run(hue(225), all(1), 1), MIX, 0);
    near(run(hue(165), all(1), 1), MIX, 6);
    near(run(hue(108), all(1), 1), MIX, 6);
    near(run(hue(60), all(1), 1), YELLOW, 6);
    near(run(hue(30), all(1), 1), ORANGE, 6);
    near(run(hue(0), all(1), 1), RED, 6);
    const between = colorFor(2.5, 1);
    expect(between).not.toEqual([...MIX]);
    expect(between).not.toEqual([...colorFor(2.5, 0)]);
    expect(run([255, 255, 255, 255], all(2), 1)).toEqual([255, 255, 255, 255]);
    expect(run([10, 120, 200, 0], all(2), 1)).toEqual([10, 120, 200, 0]);
  });

  it('writes the weighted blend of the three colours for a pixel in the fade band', () => {
    const w = encodeWarmth(34.5);
    const want = colorAt(0, w);
    const out = run(hue(225), new Uint8Array(CELLS * CELLS).fill(w), 1);
    near(out, want, 1);
    // Strictly between pure snow and pure mix.
    expect(want).not.toEqual([...colorFor(0, 2)]);
    expect(want).not.toEqual([...colorFor(0, 1)]);
  });

  it('picks the type by where the pixel is on the tile', () => {
    const warmth = new Uint8Array(CELLS * CELLS).fill(encodeWarmth(60)); // rain everywhere ...
    for (let cy = 0; cy < CELLS; cy++) for (let cx = CELLS / 2; cx < CELLS; cx++) warmth[cy * CELLS + cx] = encodeWarmth(20); // ... but snow on the right half
    const out = run([...hue(225), ...hue(225)], warmth, 2);
    near(out.slice(0, 4), BLUE, 0);
    near(out.slice(4, 8), SNOW[0] ?? [], 0);
  });
});
