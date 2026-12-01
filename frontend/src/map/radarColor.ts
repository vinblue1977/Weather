/**
 * Recolours NOAA radar tiles for the dark map. NOAA draws its weakest echoes in a dull blue-grey that is hard to see
 * (and hard to tell from snow or rain), so the weak end of its colour ramp is replaced by flat, brighter colours:
 *   blue / grey (weakest)  -> pale cyan
 *   teal                   -> mint
 *   green                  -> bright green
 * Yellow, orange, red and magenta (heavy rain) are already vivid and are left alone. Alpha is never changed.
 * NOAA publishes no colour table for the tiles, so the bands are hue ranges measured on real tiles (their ramp runs
 * blue 210-240°, cyan 180°, teal 150°, green 120°, yellow-green 90°, yellow 60°, orange 30°, red 0°).
 */

export const PALE_CYAN: readonly [number, number, number] = [165, 236, 255];
export const MINT: readonly [number, number, number] = [110, 228, 200];
export const GREEN: readonly [number, number, number] = [62, 210, 96];

/** Below this saturation a pixel is grey. NOAA's weakest echoes are mid-grey; white and black (outlines, top-of-scale returns) are left alone. */
const GREY_SATURATION = 0.12;
const GREY_MIN = 60;
const GREY_MAX = 225;

/** Rewrites RGBA pixels in place. */
export function recolor(px: Uint8ClampedArray): void {
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    const r = px[i] ?? 0;
    const g = px[i + 1] ?? 0;
    const b = px[i + 2] ?? 0;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    let to: readonly [number, number, number] | null = null;
    if (max === 0 || delta / max < GREY_SATURATION) {
      if (max >= GREY_MIN && max <= GREY_MAX) to = PALE_CYAN;
    } else {
      let h: number;
      if (max === r) h = ((g - b) / delta) % 6;
      else if (max === g) h = (b - r) / delta + 2;
      else h = (r - g) / delta + 4;
      h = (h * 60 + 360) % 360;
      if (h >= 190 && h < 270) to = PALE_CYAN;
      else if (h >= 140 && h < 190) to = MINT;
      else if (h >= 75 && h < 140) to = GREEN;
    }
    if (to) {
      px[i] = to[0];
      px[i + 1] = to[1];
      px[i + 2] = to[2];
    }
  }
}
