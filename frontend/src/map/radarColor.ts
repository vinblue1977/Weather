/**
 * Recolours NOAA radar tiles for the dark map. NOAA's tiles show intensity only (a blue/green/yellow/orange/red ramp,
 * weakest echoes in a dull blue-grey that is hard to see), so each pixel's intensity is read from its colour (0 = weakest
 * blue/grey up to 5 = red, with every value in between) and redrawn in a palette for what is falling there: the classic
 * bright blue-green-yellow-orange-red ramp for rain, white-to-violet for snow, pink for a wintry mix. The palette blends
 * smoothly between its steps, so light echoes fade into each other instead of showing as flat slabs. Light echoes are also
 * drawn see-through (fully solid from yellow up), so a wide area of drizzle or virga does not hide the map under it.
 * Which palette applies comes from the wet-bulb temperature (see temperature.ts), faded across a degree or two so there is
 * no hard line between rain, mix and snow; with no temperatures every echo is rain.
 * White and black (outlines, top-of-scale returns) are left alone.
 *
 * NOAA publishes no colour table for the tiles, so the bands are hue ranges measured on real tiles (their ramp runs
 * blue 210-240°, cyan 180°, teal 150°, green 120°, yellow-green 90°, yellow 60°, orange 30°, red 0°, magenta 300°).
 */
import { CELLS, decodeWarmth, phaseWeights } from './temperature';

type Rgb = readonly [number, number, number];

/** Rain: the classic radar ramp, one colour per band, light (blue) to severe (red). */
export const BLUE: Rgb = [77, 163, 255];
export const TEAL: Rgb = [45, 200, 170];
export const GREEN: Rgb = [52, 199, 89];
export const YELLOW: Rgb = [255, 214, 10];
export const ORANGE: Rgb = [255, 149, 0];
export const RED: Rgb = [255, 59, 48];
export const RAIN: readonly Rgb[] = [BLUE, TEAL, GREEN, YELLOW, ORANGE, RED];

/** Snow: weakest to most intense, pale blue-white to violet. The light end is paler and bluer than rain's saturated blue. */
export const SNOW: readonly Rgb[] = [
  [190, 232, 255],
  [190, 212, 255],
  [178, 163, 255],
  [150, 122, 250],
  [128, 90, 240],
];

/** Wintry mix: one pink for the weak end; the heavy yellow-to-red echoes use rain's colours so severity still shows. */
export const MIX: Rgb = [255, 120, 190];

/** Below this saturation a pixel is grey. NOAA's weakest echoes are mid-grey. */
const GREY_SATURATION = 0.12;
const GREY_MIN = 60;
const GREY_MAX = 225;

/** How see-through the weakest echoes are (1 = solid), rising to solid at intensity SOLID_AT. */
const WEAK_ALPHA = 0.6;
const SOLID_AT = 3;

/** Hue (degrees) at each intensity step of NOAA's ramp, measured on real tiles: blue 225, teal 165, green 108, yellow 60, orange 30, red 0. */
const HUE_STEPS = [225, 165, 108, 60, 30, 0] as const;

/** Intensity of a pixel from 0 (blue/grey, the weakest) to 5 (red/magenta, the strongest), fractional in between; -1 when it is not radar. */
function intensity(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (max === 0 || delta / max < GREY_SATURATION) return max >= GREY_MIN && max <= GREY_MAX ? 0 : -1;
  let h: number;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;
  h = (h * 60 + 360) % 360;
  if (h >= 270) return 5;
  if (h >= HUE_STEPS[0]) return 0;
  for (let k = 1; k < HUE_STEPS.length; k++) {
    const from = HUE_STEPS[k - 1] ?? 0;
    const to = HUE_STEPS[k] ?? 0;
    if (h >= to) return k - 1 + (from - h) / (from - to);
  }
  return 5;
}

const lerp = (a: Rgb, b: Rgb, f: number): Rgb => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];

/** A colour on a palette at fractional position `t` (0 = first step), blended between the two steps around it. */
function along(palette: readonly Rgb[], t: number): Rgb {
  const k = Math.min(palette.length - 1, Math.floor(t));
  const a = palette[k] ?? palette[0] ?? BLUE;
  const b = palette[Math.min(palette.length - 1, k + 1)] ?? a;
  return lerp(a, b, Math.min(1, t - k));
}

/** Where intensity steps 0..5 fall on the five snow shades (teal and green share one). */
const SNOW_POS = [0, 1, 1, 2, 3, 4] as const;
function snowPos(t: number): number {
  const k = Math.min(SNOW_POS.length - 1, Math.floor(t));
  const a = SNOW_POS[k] ?? 0;
  const b = SNOW_POS[Math.min(SNOW_POS.length - 1, k + 1)] ?? a;
  return a + (b - a) * Math.min(1, t - k);
}

/** The colour for intensity `t` when the air is in rain (0), a wintry mix (1) or snow (2). */
export function colorFor(t: number, phase: number): Rgb {
  if (phase === 2) return along(SNOW, snowPos(t));
  const rain = along(RAIN, t);
  // Wintry mix: pink for the weak end, giving way to the rain ramp between green and yellow, so heavy echoes still show their severity.
  if (phase === 1 && t < SOLID_AT) return lerp(MIX, rain, Math.max(0, t - 2));
  return rain;
}

/** Opacity for intensity `t`: WEAK_ALPHA at the weakest, solid from SOLID_AT up. */
export function alphaFor(t: number): number {
  return WEAK_ALPHA + (1 - WEAK_ALPHA) * Math.min(1, t / SOLID_AT);
}

/** The three types' shares for every encoded warmth byte, worked out once. */
const WEIGHTS = Array.from({ length: 256 }, (_, b) => phaseWeights(decodeWarmth(b)));

/** The colour for intensity `t` at an encoded wet-bulb byte `w`: rain, mix and snow colours blended by their shares. */
export function colorAt(t: number, w: number): Rgb {
  const { snow, mix, rain } = WEIGHTS[w] ?? WEIGHTS[255] ?? { snow: 0, mix: 0, rain: 1 };
  if (rain === 1) return colorFor(t, 0);
  if (snow === 1) return colorFor(t, 2);
  const [r, m, s] = [colorFor(t, 0), colorFor(t, 1), colorFor(t, 2)];
  return [r[0] * rain + m[0] * mix + s[0] * snow, r[1] * rain + m[1] * mix + s[1] * snow, r[2] * rain + m[2] * mix + s[2] * snow];
}

/**
 * Rewrites RGBA pixels in place. `warmth` is the CELLS x CELLS encoded wet-bulb map of the tile (see tileWarmth); without it
 * every echo is rain. `width` is the tile's width in px.
 */
export function recolor(px: Uint8ClampedArray, width = 256, warmth: Uint8Array | null = null): void {
  const cell = width / CELLS;
  for (let i = 0; i + 3 < px.length; i += 4) {
    const a = px[i + 3] ?? 0;
    if (a === 0) continue;
    const t = intensity(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0);
    if (t < 0) continue;
    let w = 255;
    if (warmth) {
      const n = i / 4;
      const cx = Math.min(CELLS - 1, Math.floor((n % width) / cell));
      const cy = Math.min(CELLS - 1, Math.floor(Math.floor(n / width) / cell));
      w = warmth[cy * CELLS + cx] ?? 255;
    }
    const to = colorAt(t, w);
    px[i] = to[0];
    px[i + 1] = to[1];
    px[i + 2] = to[2];
    px[i + 3] = a * alphaFor(t);
  }
}
