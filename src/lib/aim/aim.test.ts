import { describe, expect, it } from 'vitest';
import type { Run } from '../types';
import { analyse, analyseShots, analyseTracking, findings } from './analysis';
import { aimUnits, estimatePxPerCount, focalPx, horizontalFov, pxToDeg, type AimUnits } from './geometry';
import { buildReplay, indexAt, trailRange } from './replay';
import { linkRun, runWindow, splitRecordings } from './segment';
import { decodeTrace, encodeTrace, type AimClick, type AimFrame } from './types';

// ---- a tiny simulator: world-fixed targets seen through a moving crosshair ----

const W = 1920;
const H = 1080;
const HFOV = 103;
const F = focalPx(W, HFOV);
const DPC = 0.022; // degrees per mouse count
const T0 = 1_700_000_000_000;
const UNITS: AimUnits = {
  screenW: W,
  screenH: H,
  hfov: HFOV,
  fovAssumed: false,
  focal: F,
  degPerCount: DPC,
  sensSource: 'settings',
};

interface SimTarget {
  id: number;
  /** World position (degrees) as a function of time (ms since start). */
  pos: (t: number) => [number, number];
  r: number;
  from: number;
  to: number;
}

/** Frames at `fps` for `ms`, crosshair at view angle `aim(t)`. */
function simulate(ms: number, aim: (t: number) => [number, number], targets: SimTarget[], fps = 120): AimFrame[] {
  const frames: AimFrame[] = [];
  let cx = 0;
  let cy = 0;
  for (let t = 0; t <= ms; t += 1000 / fps) {
    const [ax, ay] = aim(t);
    const nx = Math.round(ax / DPC);
    const ny = Math.round(ay / DPC);
    const yaw = nx * DPC;
    const pitch = ny * DPC;
    const px = (deg: number) => F * Math.tan((deg * Math.PI) / 180);
    frames.push({
      t: T0 + t,
      dx: nx - cx,
      dy: ny - cy,
      targets: targets
        .filter((tg) => t >= tg.from && t < tg.to)
        .map((tg) => {
          const [wx, wy] = tg.pos(t);
          return { id: tg.id, x: px(wx - yaw), y: px(wy - pitch), r: px(tg.r) };
        }),
    });
    cx = nx;
    cy = ny;
  }
  return frames;
}

const click = (t: number): AimClick[] => [
  { t: T0 + t, down: true },
  { t: T0 + t + 40, down: false },
];

/** Smooth move from a to b between t0 and t1 (ms), then hold. */
const ease = (a: number, b: number, t0: number, t1: number) => (t: number) => {
  if (t <= t0) return a;
  if (t >= t1) return b;
  const k = (t - t0) / (t1 - t0);
  return a + (b - a) * (k * k * (3 - 2 * k));
};

/** One flick at a target 10° right that spawns at 0 ms; crosshair path given. */
function flickShot(path: (t: number) => number, clickAt: number) {
  const frames = simulate(clickAt + 300, (t) => [path(t), 0], [
    { id: 1, pos: () => [10, 0], r: 0.5, from: 0, to: 10_000 },
  ]);
  return analyseShots(frames, click(clickAt), UNITS)[0];
}

describe('geometry', () => {
  it('converts FOV scales to horizontal FOV', () => {
    expect(horizontalFov(90, 'CSGO (4:3)', 16 / 9)).toBeCloseTo(106.26, 1);
    expect(horizontalFov(103, 'Overwatch', 16 / 9)).toBeCloseTo(103, 5);
    expect(horizontalFov(103, 'Horizontal', 21 / 9)).toBe(103);
  });

  it('maps the screen edge to half the FOV', () => {
    expect(pxToDeg(W / 2, F)).toBeCloseTo(HFOV / 2, 6);
  });

  it('estimates sensitivity from how targets move with the mouse', () => {
    const frames = simulate(3000, (t) => [Math.sin(t / 300) * 8, 0], [
      { id: 1, pos: () => [2, 0], r: 0.5, from: 0, to: 1e9 },
      { id: 2, pos: () => [-3, 1], r: 0.5, from: 0, to: 1e9 },
    ]);
    const ppc = estimatePxPerCount(frames, W)!;
    // Near the centre one count moves the image by about F * DPC in radians.
    expect(ppc).toBeCloseTo((F * DPC * Math.PI) / 180, 1);
    const u = aimUnits(frames, { screenW: W, screenH: H, hfov: HFOV });
    expect(u.sensSource).toBe('estimated');
    expect(u.degPerCount).toBeCloseTo(DPC, 2);
  });
});

describe('shots and miss types', () => {
  it('a click on the target is a hit', () => {
    const s = flickShot(ease(0, 10, 100, 300), 450);
    expect(s.hit).toBe(true);
    expect(s.kind).toBeNull();
  });

  it('stopping past the target is an overshoot', () => {
    const s = flickShot(ease(0, 11.2, 100, 300), 330);
    expect(s.hit).toBe(false);
    expect(s.kind).toBe('overshoot');
    expect(s.along).toBeLessThan(0);
  });

  it('stopping past the target and clicking later is still an overshoot', () => {
    const s = flickShot(ease(0, 11.2, 100, 300), 450);
    expect(s.kind).toBe('overshoot');
    expect(s.speed).toBeLessThan(1);
  });

  it('stopping short is an undershoot', () => {
    const s = flickShot(ease(0, 8.8, 100, 300), 330);
    expect(s.kind).toBe('undershoot');
    expect(s.along).toBeGreaterThan(0);
  });

  it('clicking while still moving fast is early', () => {
    const s = flickShot(ease(0, 10, 100, 300), 230);
    expect(s.kind).toBe('early');
  });

  it('clicking just after sliding off the target is late', () => {
    // Reaches the target at 300 ms, keeps drifting right, clicks at 400 ms.
    const path = (t: number) => (t < 300 ? ease(0, 10, 100, 300)(t) : 10 + ((t - 300) / 100) * 0.9);
    const s = flickShot(path, 400);
    expect(s.kind).toBe('late');
  });

  it('a miss to the side of the movement is off-axis', () => {
    const frames = simulate(600, (t) => [ease(0, 10, 100, 300)(t), 0], [
      { id: 1, pos: () => [10, 1.5], r: 0.5, from: 0, to: 1e9 },
    ]);
    expect(analyseShots(frames, click(330), UNITS)[0].kind).toBe('off-axis');
  });
});

describe('analyse', () => {
  it('summarises a clicking recording with flicks and a dominant overshoot', () => {
    // Targets spawn alternately at ±10°; every flick lands 1.2° past them.
    const targets: SimTarget[] = [];
    const segs: [number, number, number][] = [];
    let pos = 0;
    for (let k = 0; k < 12; k++) {
      const x = k % 2 ? -10 : 10;
      const t0 = k * 600;
      targets.push({ id: k + 1, pos: () => [x, 0], r: 0.5, from: t0, to: t0 + 500 });
      segs.push([pos, x + Math.sign(x - pos) * 1.2, t0]);
      pos = x + Math.sign(x - pos) * 1.2;
    }
    const aim = (t: number) => {
      const k = Math.min(segs.length - 1, Math.floor(t / 600));
      const [a, b, t0] = segs[k];
      return [ease(a, b, t0 + 200, t0 + 400)(t), 0] as [number, number];
    };
    const frames = simulate(12 * 600, aim, targets);
    const clicks = segs.flatMap(([, , t0]) => click(t0 + 430));
    const { summary, flicks } = analyse(frames, clicks, UNITS);
    expect(summary.kind).toBe('clicking');
    expect(summary.shots).toBe(12);
    expect(summary.hits).toBe(0);
    expect(summary.missKinds.overshoot).toBe(12);
    expect(flicks.length).toBeGreaterThan(8);
    expect(summary.flicks!.reactionMs!).toBeGreaterThan(150);
    expect(summary.flicks!.reactionMs!).toBeLessThan(260);
    expect(findings(summary)[0]).toMatch(/overshoot/);
  });

  it('measures tracking lag behind a moving target', () => {
    // Target moves back and forth at 30°/s; the crosshair follows 50 ms late.
    const tri = (t: number) => {
      const p = (t / 1000) % 2;
      return (p < 1 ? p : 2 - p) * 30 - 15;
    };
    const frames = simulate(6000, (t) => [tri(Math.max(0, t - 50)), 0], [
      { id: 1, pos: (t) => [tri(t), 0], r: 2, from: 0, to: 1e9 },
    ]);
    const clicks: AimClick[] = [
      { t: T0, down: true },
      { t: T0 + 6000, down: false },
    ];
    const tr = analyseTracking(frames, clicks, UNITS, true)!;
    expect(tr.lagMs!).toBeGreaterThan(40);
    expect(tr.lagMs!).toBeLessThan(60);
    expect(tr.lagDeg).toBeCloseTo(1.5, 0);
    expect(tr.onTarget).toBeGreaterThan(0.9);
    expect(tr.jitterDeg).toBeLessThan(0.1);
    expect(tr.reversalMs!).toBeGreaterThan(20);
    // A lone tracked target moves with the mouse: no sensitivity estimate from it.
    expect(estimatePxPerCount(frames, W)).toBeNull();
    // Without a sensitivity, lag is given in degrees only.
    const unknown = analyseTracking(frames, clicks, { ...UNITS, degPerCount: 0.05, sensSource: 'assumed' }, true)!;
    expect(unknown.lagMs).toBeNull();
    expect(unknown.lagDeg).toBeCloseTo(1.5, 0);
    const { summary } = analyse(frames, clicks, UNITS);
    expect(summary.kind).toBe('tracking');
    expect(findings(summary).join(' ')).toMatch(/trail the target by about 5\d ms/);
  });
});

describe('segment', () => {
  const frame = (t: number, withTarget: boolean): AimFrame => ({
    t,
    dx: 0,
    dy: 0,
    targets: withTarget ? [{ id: 1, x: 0, y: 0, r: 5 }] : [],
  });

  it('splits at gaps and idle time, and keeps the open recording', () => {
    const frames: AimFrame[] = [];
    for (let t = 0; t < 5000; t += 50) frames.push(frame(t, true)); // recording 1
    for (let t = 5000; t < 9000; t += 50) frames.push(frame(t, false)); // menu
    for (let t = 9000; t < 13_000; t += 50) frames.push(frame(t, true)); // recording 2
    for (let t = 16_000; t < 17_000; t += 50) frames.push(frame(t, true)); // after a gap, still open
    const { done, rest } = splitRecordings(frames, [{ t: 100, down: true }], 17_000);
    expect(done.map((s) => [s.start, s.end])).toEqual([
      [0, 4950],
      [9000, 12_950],
    ]);
    expect(done[0].clicks.length).toBe(1);
    expect(rest.frames[0].t).toBe(16_000);
    // Later, with no new frames, the open one is too short to keep.
    expect(splitRecordings(rest.frames, rest.clicks, 30_000).done).toEqual([]);
  });

  it('links a recording to the KovaaK’s run it overlaps', () => {
    const run = (end: string, start: string) =>
      ({ id: end, playedAt: new Date(end), challengeStart: start }) as unknown as Run;
    const a = run('2026-05-01T20:01:00', '20:00:00.000');
    const b = run('2026-05-01T20:02:30', '20:01:30.500');
    expect(runWindow(b)!.start).toBe(new Date('2026-05-01T20:01:30.500').getTime());
    const seg = { start: new Date('2026-05-01T20:01:29').getTime(), end: new Date('2026-05-01T20:02:31').getTime() };
    expect(linkRun(seg, [a, b])).toBe(b);
    // Across midnight.
    expect(runWindow(run('2026-05-02T00:00:30', '23:59:30.000'))!.start).toBe(
      new Date('2026-05-01T23:59:30').getTime(),
    );
  });
});

describe('trace and replay', () => {
  it('round-trips frames through the compact trace', () => {
    const frames = simulate(500, (t) => [t / 100, 0], [{ id: 3, pos: () => [4, 1], r: 0.5, from: 0, to: 300 }]);
    const clicks = click(200);
    const back = decodeTrace(encodeTrace(frames, clicks));
    expect(back.frames.length).toBe(frames.length);
    expect(back.frames[10].dx).toBe(frames[10].dx);
    expect(back.frames[10].targets[0].x).toBeCloseTo(frames[10].targets[0].x, 3);
    expect(back.frames[10].t).toBeCloseTo(frames[10].t, 0);
    expect(back.clicks).toEqual(clicks);
  });

  it('keeps a still target fixed in world angles while the view moves', () => {
    const frames = simulate(1000, (t) => [Math.sin(t / 150) * 6, Math.cos(t / 200) * 2], [
      { id: 1, pos: () => [4, -1], r: 0.5, from: 0, to: 1e9 },
    ]);
    const r = buildReplay(frames, UNITS);
    for (const ts of r.targets) {
      expect(ts[0].x).toBeCloseTo(4, 6);
      expect(ts[0].y).toBeCloseTo(-1, 6);
    }
    const lastT = frames[frames.length - 1].t - T0;
    expect(r.yaw[r.yaw.length - 1]).toBeCloseTo(Math.round((Math.sin(lastT / 150) * 6) / DPC) * DPC, 6);
    const [a, b] = trailRange(r, 500, 200);
    expect(r.t[b]).toBeLessThanOrEqual(500);
    expect(r.t[a]).toBeLessThanOrEqual(300);
    expect(indexAt(r, -5)).toBe(0);
  });
});
