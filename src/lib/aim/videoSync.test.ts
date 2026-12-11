import { describe, expect, it } from 'vitest';
import type { AimFrame } from './types';
import {
  atEdge,
  bestOffset,
  centreShare,
  colourCandidates,
  FIRST_GUESS_MS,
  inRange,
  learnedOffset,
  NARROW_RANGE_MS,
  onTargetSeries,
  rgbToHsv,
  searchRange,
  syncMoments,
  typicalRadius,
  WIDE_RANGE_MS,
  type OnTarget,
  type VideoSample,
} from './videoSync';

const T0 = 1_700_000_000_000;

/** Capture every 25 ms with the crosshair going on and off a target at irregular times. */
function capture(ms: number): OnTarget[] {
  const out: OnTarget[] = [];
  let on = false;
  let next = 300;
  let k = 1;
  for (let t = 0; t <= ms; t += 25) {
    if (t >= next) {
      on = !on;
      next = t + 150 + ((k * 137) % 400);
      k++;
    }
    out.push({ t: T0 + t, on });
  }
  return out;
}

/** 60 fps video whose first frame is at `videoStart + trueOffset`, showing the target at the centre when on. */
function video(series: OnTarget[], videoStart: number, trueOffset: number, fromS: number, toS: number): VideoSample[] {
  const at = (t: number) => [...series].reverse().find((s) => s.t <= t)?.on ?? false;
  const out: VideoSample[] = [];
  for (let m = fromS; m <= toS; m += 1 / 60) out.push({ m, share: at(videoStart + trueOffset + m * 1000) ? 0.8 : 0.05 });
  return out;
}

describe('video sync', () => {
  it('finds whether a target is under the crosshair, and its usual size', () => {
    const f = (targets: AimFrame['targets'], t = 0): AimFrame => ({ t, dx: 0, dy: 0, targets });
    const frames = [f([{ id: 1, x: 3, y: 4, r: 10 }]), f([{ id: 1, x: 30, y: 0, r: 10 }]), f([]), f([{ id: 2, x: 0, y: 0, r: 20 }])];
    expect(onTargetSeries(frames).map((s) => s.on)).toEqual([true, false, false, true]);
    expect(typicalRadius(frames)).toBe(20);
    expect(typicalRadius([f([])])).toBeNull();
  });

  it('picks on/off moments spread over the recording', () => {
    const s = capture(20_000);
    const m = syncMoments(s, 6);
    expect(m.length).toBe(6);
    for (let i = 1; i < m.length; i++) expect(m[i]).toBeGreaterThan(m[i - 1]);
    expect(syncMoments(s.map((x) => ({ ...x, on: false })), 6)).toEqual([]);
  });

  it('matches colours like the Rust detector', () => {
    expect(rgbToHsv(255, 0, 0)).toEqual([0, 1, 1]);
    const [h] = rgbToHsv(255, 0, 64);
    expect(h).toBeGreaterThan(340);
    const red = { h_min: 340, h_max: 20, s_min: 0.4, v_min: 0.3 };
    expect(inRange(red, 350, 1, 1)).toBe(true);
    expect(inRange(red, 10, 1, 1)).toBe(true);
    expect(inRange(red, 120, 1, 1)).toBe(false);
    expect(inRange(red, 0, 0.1, 1)).toBe(false);
  });

  it('suggests the target colour and measures it at the centre', () => {
    const size = 9;
    const px = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i++) px.set([40, 40, 40, 255], i * 4);
    // A cyan target over the middle 5×5.
    for (let y = 2; y < 7; y++) for (let x = 2; x < 7; x++) px.set([0, 220, 230, 255], (y * size + x) * 4);
    const [first] = colourCandidates([px]);
    expect(inRange(first, ...rgbToHsv(0, 220, 230))).toBe(true);
    expect(centreShare(px, size, 2, first)).toBe(1);
    expect(centreShare(px, size, 4, first)).toBeGreaterThan(0.3);
    expect(centreShare(px, size, 4, first)).toBeLessThan(1);
  });

  it('recovers the offset to within a capture frame', () => {
    const s = capture(30_000);
    const videoStart = T0 - 2000;
    for (const trueOffset of [-240, 0, 95, 410]) {
      const samples = [5, 12, 20, 27].flatMap((c) => video(s, videoStart, trueOffset, c, c + 2));
      const r = bestOffset(s, samples, videoStart, { min: -600, max: 600 });
      expect(r).not.toBeNull();
      expect(Math.abs(r!.offset - trueOffset)).toBeLessThanOrEqual(25);
      expect(r!.score).toBeGreaterThan(0.8);
    }
  });

  it('gives up when the video shows nothing changing', () => {
    const s = capture(10_000);
    const flat = Array.from({ length: 120 }, (_, i) => ({ m: 3 + i / 60, share: 0.1 }));
    expect(bestOffset(s, flat, T0, { min: -500, max: 500 })).toBeNull();
  });
});

describe("learning this PC's delay", () => {
  it('starts from a first guess and searches wide', () => {
    expect(learnedOffset([])).toBe(FIRST_GUESS_MS);
    expect(searchRange([])).toBe(WIDE_RANGE_MS);
    expect(searchRange([-140, -120])).toBe(WIDE_RANGE_MS);
  });

  it("learns the PC's offset, ignoring a bad measurement", () => {
    expect(learnedOffset([-90, -95, -88, 400, -92])).toBe(-90);
  });

  it('narrows the search once measurements agree', () => {
    expect(searchRange([-90, -95, -88, -92])).toBe(NARROW_RANGE_MS);
    // Spread out: wider, but never past the wide range.
    expect(searchRange([-300, -100, 100, 300])).toBe(1200);
    expect(searchRange([-1000, 0, 1000, 2000])).toBe(WIDE_RANGE_MS);
  });

  it('flags a result at the edge of the range searched', () => {
    expect(atEdge(-90 + 295, -90, 300)).toBe(true);
    expect(atEdge(-90 - 150, -90, 300)).toBe(false);
  });
});
