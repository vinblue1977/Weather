import { describe, expect, it } from 'vitest';

import { BLUE, GREEN, MIX, ORANGE, RAIN, recolor, RED, SNOW, TEAL, YELLOW } from './radarColor';
import { CELLS } from './temperature';

const sn = (i: number): number[] => [...(SNOW[i] ?? [])];

function run(rgba: number[]): number[] {
  const px = new Uint8ClampedArray(rgba);
  recolor(px);
  return [...px];
}

describe('recolor', () => {
  it('draws rain on the classic ramp: blue, teal, green, yellow, orange, red, keeping alpha', () => {
    expect(run([0x63, 0x76, 0xa8, 255])).toEqual([...BLUE, 255]); // blue
    expect(run([0xa8, 0xae, 0xb4, 200])).toEqual([...BLUE, 200]); // grey
    expect(run([20, 150, 130, 255])).toEqual([...TEAL, 255]);
    expect(run([30, 160, 40, 255])).toEqual([...GREEN, 255]);
    expect(run([255, 255, 0, 255])).toEqual([...YELLOW, 255]);
    expect(run([255, 140, 0, 255])).toEqual([...ORANGE, 255]);
    expect(run([220, 20, 20, 255])).toEqual([...RED, 255]);
    expect(run([200, 0, 200, 255])).toEqual([...RED, 255]); // magenta, top of NOAA's scale
    expect(RAIN).toHaveLength(6);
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
    expect(run([0x63, 0x76, 0xa8, 255, 255, 0, 0, 255])).toEqual([...BLUE, 255, ...RED, 255]);
  });

  const all = (phase: number) => new Uint8Array(CELLS * CELLS).fill(phase);
  const runIn = (rgba: number[], phase: number): number[] => {
    const px = new Uint8ClampedArray(rgba);
    recolor(px, 1, all(phase));
    return [...px];
  };

  it('draws snow in white-to-violet shades that climb with intensity, and keeps alpha', () => {
    expect(runIn([0x63, 0x76, 0xa8, 255], 2)).toEqual([...sn(0), 255]); // blue
    expect(runIn([20, 150, 130, 200], 2)).toEqual([...sn(1), 200]); // teal
    expect(runIn([30, 160, 40, 255], 2)).toEqual([...sn(1), 255]); // green
    expect(runIn([255, 255, 0, 255], 2)).toEqual([...sn(2), 255]); // yellow
    expect(runIn([255, 140, 0, 255], 2)).toEqual([...sn(3), 255]); // orange
    expect(runIn([220, 20, 20, 255], 2)).toEqual([...sn(4), 255]); // red
    expect(runIn([200, 0, 200, 255], 2)).toEqual([...sn(4), 255]); // magenta
  });

  it('draws the weak end of a wintry mix in one pink, gives heavy echoes the yellow-to-red of the rain ramp, and leaves outlines and transparent pixels alone', () => {
    expect(runIn([255, 140, 0, 255], 1)).toEqual([...ORANGE, 255]);
    expect(runIn([220, 20, 20, 255], 1)).toEqual([...RED, 255]);
    expect(runIn([30, 160, 40, 255], 1)).toEqual([...MIX, 255]);
    expect(runIn([0x63, 0x76, 0xa8, 255], 1)).toEqual([...MIX, 255]);
    expect(runIn([255, 255, 255, 255], 2)).toEqual([255, 255, 255, 255]);
    expect(runIn([10, 120, 200, 0], 2)).toEqual([10, 120, 200, 0]);
  });

  it('picks the phase by where the pixel is on the tile', () => {
    const phases = new Uint8Array(CELLS * CELLS); // rain everywhere ...
    for (let cy = 0; cy < CELLS; cy++) for (let cx = CELLS / 2; cx < CELLS; cx++) phases[cy * CELLS + cx] = 2; // ... but snow on the right half
    const px = new Uint8ClampedArray([0x63, 0x76, 0xa8, 255, 0x63, 0x76, 0xa8, 255]);
    recolor(px, 2, phases);
    expect([...px]).toEqual([...BLUE, 255, ...sn(0), 255]);
  });
});
