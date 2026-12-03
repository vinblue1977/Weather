/**
 * Recolours NOAA radar tiles for the dark map. NOAA's tiles show intensity only (a blue/green/yellow/orange/red ramp,
 * weakest echoes in a dull blue-grey that is hard to see), so each pixel is sorted into a colour band (blue/grey up to red) and
 * redrawn in a palette for what is falling there: the classic bright blue-green-yellow-orange-red ramp for rain,
 * white-to-violet for snow, pink for a wintry mix. Which palette
 * applies comes from the air temperature (see temperature.ts); with no temperatures every echo is drawn as rain.
 * Alpha is never changed. White and black (outlines, top-of-scale returns) are left alone.
 *
 * NOAA publishes no colour table for the tiles, so the bands are hue ranges measured on real tiles (their ramp runs
 * blue 210-240°, cyan 180°, teal 150°, green 120°, yellow-green 90°, yellow 60°, orange 30°, red 0°, magenta 300°).
 */
import { CELLS } from './temperature';

type Rgb = readonly [number, number, number];

/** Rain: the classic radar ramp, one colour per band, light (blue) to severe (red). */
export const BLUE: Rgb = [77, 163, 255];
export const TEAL: Rgb = [45, 200, 170];
export const GREEN: Rgb = [52, 199, 89];
export const YELLOW: Rgb = [255, 214, 10];
export const ORANGE: Rgb = [255, 149, 0];
export const RED: Rgb = [255, 59, 48];
export const RAIN: readonly Rgb[] = [BLUE, TEAL, GREEN, YELLOW, ORANGE, RED];

/** Snow: weakest to most intense, white to violet, so it never looks like rain's blue. */
export const SNOW: readonly Rgb[] = [
  [236, 240, 255],
  [208, 202, 255],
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

/** The colour band of a pixel: 0 blue/grey, 1 teal, 2 green, 3 yellow, 4 orange, 5 red/magenta; -1 when it is not radar. */
function band(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (max === 0 || delta / max < GREY_SATURATION) return max >= GREY_MIN && max <= GREY_MAX ? 0 : -1;
  let h: number;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;
  h = (h * 60 + 360) % 360;
  if (h >= 190 && h < 270) return 0;
  if (h >= 140 && h < 190) return 1;
  if (h >= 75 && h < 140) return 2;
  if (h >= 45 && h < 75) return 3;
  if (h >= 15 && h < 45) return 4;
  return 5;
}

/** Which of the five snow shades each band uses (teal and green share one). */
const SNOW_SHADE = [0, 1, 1, 2, 3, 4] as const;

/**
 * Rewrites RGBA pixels in place. `phases` is the CELLS x CELLS rain/mix/snow map of the tile (0 rain, 1 mix, 2 snow, see
 * tilePhases); without it every echo is rain. `width` is the tile's width in px.
 */
export function recolor(px: Uint8ClampedArray, width = 256, phases: Uint8Array | null = null): void {
  const cell = width / CELLS;
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    const l = band(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0);
    if (l < 0) continue;
    let phase = 0;
    if (phases) {
      const n = i / 4;
      const cx = Math.min(CELLS - 1, Math.floor((n % width) / cell));
      const cy = Math.min(CELLS - 1, Math.floor(Math.floor(n / width) / cell));
      phase = phases[cy * CELLS + cx] ?? 0;
    }
    let to: Rgb | null;
    if (phase === 2) to = SNOW[SNOW_SHADE[l] ?? 0] ?? null;
    else if (phase === 1) to = l <= 2 ? MIX : (RAIN[l] ?? null); // heavy echoes keep rain's yellow-to-red
    else to = RAIN[l] ?? null;
    if (to) {
      px[i] = to[0];
      px[i + 1] = to[1];
      px[i + 2] = to[2];
    }
  }
}
