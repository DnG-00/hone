import { describe, expect, it } from 'vitest';
import { parseColour, rangeFromRgb, rgbOfRange, rgbToHsv, toHex } from './colour';
import { WHITE } from './settings';

describe('parseColour', () => {
  it('reads hex, rgb and hsl', () => {
    expect(parseColour('#ff8800')).toEqual([255, 136, 0]);
    expect(parseColour('FF8800')).toEqual([255, 136, 0]);
    expect(parseColour('#f80')).toEqual([255, 136, 0]);
    expect(parseColour('rgb(255, 136, 0)')).toEqual([255, 136, 0]);
    expect(parseColour('rgba(255,136,0,0.5)')).toEqual([255, 136, 0]);
    expect(parseColour('255 136 0')).toEqual([255, 136, 0]);
    expect(parseColour('255, 136, 0')).toEqual([255, 136, 0]);
    expect(parseColour('hsl(0, 100%, 50%)')).toEqual([255, 0, 0]);
  });
  it('rejects anything else', () => {
    for (const t of ['', 'orange', '#ff88', '300, 0, 0', 'rgb(1, 2)', '#gg0000']) expect(parseColour(t)).toBeNull();
  });
  it('round-trips through hex', () => {
    expect(toHex([255, 136, 0])).toBe('#ff8800');
  });
});

describe('rangeFromRgb', () => {
  /** Whether a colour falls in the range, as the capture side checks it. */
  const contains = (r: ReturnType<typeof rangeFromRgb>, c: [number, number, number]) => {
    const [h, s, v] = rgbToHsv(c);
    const hue = r.h_min <= r.h_max ? h >= r.h_min && h <= r.h_max : h >= r.h_min || h <= r.h_max;
    return hue && s >= r.s_min && s <= (r.s_max ?? 1) && v >= r.v_min;
  };
  it('matches the colour, and duller or darker shades of it', () => {
    const r = rangeFromRgb([255, 136, 0]);
    expect(contains(r, [255, 136, 0])).toBe(true);
    expect(contains(r, [200, 120, 40])).toBe(true);
    expect(contains(r, [0, 120, 255])).toBe(false);
    expect(contains(r, [128, 128, 128])).toBe(false);
  });
  it('handles red across 0°', () => {
    const r = rangeFromRgb([255, 0, 20]);
    expect(contains(r, [255, 30, 0])).toBe(true);
    expect(contains(r, [255, 0, 60])).toBe(true);
  });
  it('matches white by brightness', () => {
    const { rgb, ...r } = rangeFromRgb([255, 255, 255]);
    expect(r).toEqual({ ...WHITE, s_max: 0.2 });
    expect(rgb).toEqual([255, 255, 255]);
  });
  it('shows the colour it was made from', () => {
    expect(rgbOfRange(rangeFromRgb([12, 200, 99]))).toEqual([12, 200, 99]);
    expect(rgbOfRange(WHITE)).toEqual([255, 255, 255]);
  });
});
