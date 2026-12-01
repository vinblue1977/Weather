import { describe, expect, it } from 'vitest';

import { GREEN, MINT, PALE_CYAN, recolor } from './radarColor';

function run(rgba: number[]): number[] {
  const px = new Uint8ClampedArray(rgba);
  recolor(px);
  return [...px];
}

describe('recolor', () => {
  it('turns the weak blue and grey end of the NOAA ramp into pale cyan, keeping alpha', () => {
    expect(run([0x63, 0x76, 0xa8, 255])).toEqual([...PALE_CYAN, 255]); // blue
    expect(run([0xa8, 0xae, 0xb4, 200])).toEqual([...PALE_CYAN, 200]); // grey
  });

  it('brightens teal to mint and green to bright green', () => {
    expect(run([20, 150, 130, 255])).toEqual([...MINT, 255]);
    expect(run([30, 160, 40, 255])).toEqual([...GREEN, 255]);
  });

  it('leaves yellow, orange, red, magenta and transparent pixels alone', () => {
    for (const px of [[255, 255, 0, 255], [255, 140, 0, 255], [220, 20, 20, 255], [200, 0, 200, 255], [10, 120, 200, 0]]) {
      expect(run(px)).toEqual(px);
    }
  });

  it('leaves white and black alone, so outlines and top-of-scale pixels keep their look', () => {
    expect(run([255, 255, 255, 255])).toEqual([255, 255, 255, 255]);
    expect(run([240, 240, 240, 255])).toEqual([240, 240, 240, 255]);
    expect(run([0, 0, 0, 255])).toEqual([0, 0, 0, 255]);
  });

  it('handles many pixels', () => {
    expect(run([0x63, 0x76, 0xa8, 255, 255, 0, 0, 255])).toEqual([...PALE_CYAN, 255, 255, 0, 0, 255]);
  });
});
