import { describe, expect, it } from 'vitest';
import type { Run } from '../types';
import { analyse, analyseShots, analyseTracking, findings, shakeStretches, trailSpikes } from './analysis';
import { aimUnits, estimatePxPerCount, focalPx, horizontalFov, pxToDeg, type AimUnits } from './geometry';
import { buildReplay, indexAt, projectAim, projectDelta, trailRange } from './replay';
import { alreadyCompressed, orphanVideos, type VideoFile } from './videoMatch';
import { BUFFER_MS, linkRun, resumeFrom, runsIn, runWindow, splitRecordings, withEarlier } from './segment';
import { aimTrend, groupByScenario, weekCompare } from './format';
import { pbRuns, toPrune, UNFINISHED_GRACE_MS, unfinishedToDrop } from './retention';
import { migrateAimSettings } from './settings';
import { edge } from './shape';
import { decodeTrace, encodeTrace, type AimClick, type AimFrame } from './types';
import type { AimRecording } from './store';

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

  /** Crosshair stops at `stop`° (target at 10°, radius 0.5°), clicks at 400 ms; targets given. */
  const killShot = (stop: number, targets: SimTarget[]) =>
    analyseShots(simulate(700, (t) => [ease(0, stop, 100, 300)(t), 0], targets), click(400), UNITS)[0];

  it('a click just off a target that is then killed is a hit', () => {
    // 1.2 radii off (a square target's corner), target gone right after the click.
    const s = killShot(10.6, [{ id: 1, pos: () => [10, 0], r: 0.5, from: 0, to: 410 }]);
    expect(s.hit).toBe(true);
  });

  it('a target that disappears is not a kill when the click was clearly off', () => {
    expect(killShot(10.8, [{ id: 1, pos: () => [10, 0], r: 0.5, from: 0, to: 410 }]).hit).toBe(false);
  });

  it('moves the target by the mouse movement between the frame and the click', () => {
    // Frame at 0 ms: target 1.5 radii right. By the next frame (16 ms) the flick has
    // brought it to the centre; the click is halfway, at 0.75 radii.
    const counts = Math.round((Math.atan(30 / F) * 180) / Math.PI / DPC);
    const frames: AimFrame[] = [
      { t: T0, dx: 0, dy: 0, targets: [{ id: 1, x: 30, y: 0, r: 20 }] },
      { t: T0 + 16, dx: counts, dy: 0, targets: [{ id: 1, x: 0, y: 0, r: 20 }] },
      { t: T0 + 32, dx: 0, dy: 0, targets: [{ id: 1, x: 0, y: 0, r: 20 }] },
    ];
    const s = analyseShots(frames, click(8), UNITS)[0];
    expect(s.hit).toBe(true);
    expect(s.errRadii).toBeCloseTo(0.75, 1);
  });

  it('calibrates hits to the game\'s own count', () => {
    // Three clicks at 0.2, 0.9 and 1.05 radii: all inside Hone's tolerance.
    const frames: AimFrame[] = [];
    for (let t = 0; t < 900; t += 10) {
      const x = t < 300 ? 4 : t < 600 ? 18 : 21;
      frames.push({ t: T0 + t, dx: 0, dy: 0, targets: [{ id: Math.floor(t / 300) + 1, x, y: 0, r: 20 }] });
    }
    const clicks = [...click(100), ...click(400), ...click(700)];
    expect(analyseShots(frames, clicks, UNITS).map((s) => s.hit)).toEqual([true, true, true]);
    // The game says 2 of 3 hit: the furthest becomes a miss, with a miss type.
    const cal = analyseShots(frames, clicks, UNITS, { hits: 2, shots: 3 });
    expect(cal.map((s) => s.hit)).toEqual([true, true, false]);
    expect(cal[2].kind).not.toBeNull();
    // Too few shots seen to compare: left alone.
    expect(analyseShots(frames, clicks, UNITS, { hits: 2, shots: 10 }).map((s) => s.hit)).toEqual([true, true, true]);
  });

  it('uses the target outline when there is one', () => {
    // A tall pill, 10 px wide and 40 px high, centred on the crosshair's right.
    const pill = (k: number) => {
      const a = ((k + 0.5) * Math.PI * 2) / 16;
      return Math.min(5 / Math.max(1e-9, Math.abs(Math.cos(a))), 20 / Math.max(1e-9, Math.abs(Math.sin(a))));
    };
    const shape = Array.from({ length: 16 }, (_, k) => pill(k));
    const r = Math.sqrt((10 * 40) / Math.PI); // ~11 px: a circle with its area
    const shotAt = (x: number, y: number, withShape: boolean) => {
      const tg = { id: 1, x, y, r, ...(withShape ? { shape } : {}) };
      const frames: AimFrame[] = [0, 10, 20, 30].map((t) => ({ t: T0 + t, dx: 0, dy: 0, targets: [tg] }));
      return analyseShots(frames, click(10), UNITS)[0];
    };
    // 8 px beside a 5 px half-width: a miss, though inside the equal-area circle.
    expect(shotAt(-8, 0, false).hit).toBe(true);
    expect(shotAt(-8, 0, true).hit).toBe(false);
    // 15 px above the centre, inside the pill's length: a hit, though outside the circle.
    expect(shotAt(0, 15, false).hit).toBe(false);
    expect(shotAt(0, 15, true).hit).toBe(true);
    // The edge towards the crosshair follows the shape.
    expect(edge({ id: 1, x: 0, y: 0, r, shape }, 1, 0)).toBeLessThan(6);
    expect(edge({ id: 1, x: 0, y: 0, r, shape }, 0, -1)).toBeGreaterThan(19);
    expect(edge({ id: 1, x: 0, y: 0, r }, 1, 0)).toBe(r);
  });

  it('a target the detector loses for a frame was not killed', () => {
    // Gone for one frame, then seen again in the same place under a new id.
    const s = killShot(10.6, [
      { id: 1, pos: () => [10, 0], r: 0.5, from: 0, to: 405 },
      { id: 2, pos: () => [10, 0], r: 0.5, from: 415, to: 1e9 },
    ]);
    expect(s.hit).toBe(false);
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

  it('finds shaking from spikes in the trail', () => {
    const target = [{ id: 1, pos: () => [0, 0] as [number, number], r: 3, from: 0, to: 1e9 }];
    // Following a target that strafes left and right every 400 ms: smooth, long legs.
    const strafe = (t: number) => 4 * Math.sin((t / 400) * Math.PI);
    const follow = simulate(6000, (t) => [strafe(t), 0], target);
    expect(shakeStretches(trailSpikes(follow, DPC))).toEqual([]);
    // The same, with an 8 Hz shake of ±0.4° from 2 to 4 s.
    const shake = (t: number) => (t >= 2000 && t < 4000 ? 0.4 * Math.sin((t / 1000) * 8 * 2 * Math.PI) : 0);
    const shaky = simulate(6000, (t) => [strafe(t) * 0.2 + shake(t), shake(t + 30) * 0.5], target);
    const found = shakeStretches(trailSpikes(shaky, DPC));
    expect(found).toHaveLength(1);
    expect(T0 + 2000 - found[0].start).toBeLessThan(300);
    expect(found[0].end - (T0 + 4000)).toBeLessThan(300);
    // A resting mouse with tiny noise isn't shaking.
    const still = simulate(6000, (t) => [0.01 * Math.sin(t / 7), 0], target);
    expect(shakeStretches(trailSpikes(still, DPC))).toEqual([]);
  });

  it('takes hits from the kill log', () => {
    // Every click lands well inside the detected target (a glow), but the game
    // killed it only on the 2nd and 4th.
    const frames = simulate(1000, () => [0, 0], [{ id: 1, pos: () => [0.3, 0], r: 1, from: 0, to: 1e9 }]);
    const clicks = [100, 300, 500, 700].flatMap(click);
    const kills = (shift: number) => [
      { t: T0 + 300 + shift, shots: 2, hits: 1 },
      { t: T0 + 700 + shift, shots: 2, hits: 1 },
    ];
    const hits = (k: ReturnType<typeof kills>, known = 2) => analyseShots(frames, clicks, UNITS, { hits: known, shots: 4, kills: k }).map((x) => x.hit);
    expect(hits(kills(0))).toEqual([false, true, false, true]);
    // The game's clock a little off from Hone's.
    expect(hits(kills(-30))).toEqual([false, true, false, true]);
    // A log that doesn't line up with the clicks is ignored.
    expect(hits([{ t: T0 + 50_000, shots: 4, hits: 4 }], 4)).toEqual([true, true, true, true]);
  });

  it('does not read flicks to a teleporting target as shaky', () => {
    // Reactive tracking: the target jumps every 600 ms; you flick to it in 150 ms and hold.
    const spots = [0, 12, -8, 15, -14, 6, -3, 10, -11, 4];
    const targets = spots.map((x, k) => ({ id: k + 1, pos: () => [x, 0] as [number, number], r: 1.5, from: k * 600, to: (k + 1) * 600 }));
    const aim = (t: number): [number, number] => {
      const k = Math.min(spots.length - 1, Math.floor(t / 600));
      return [ease(spots[Math.max(0, k - 1)], spots[k], k * 600, k * 600 + 150)(t), 0];
    };
    const hold: AimClick[] = [
      { t: T0, down: true },
      { t: T0 + 6000, down: false },
    ];
    const steady = analyseTracking(simulate(6000, aim, targets), hold, UNITS, true)!;
    expect(steady.jitterDeg).toBeLessThan(0.1);
    // A real wobble on the target still counts.
    const wobble = (t: number): [number, number] => [aim(t)[0] + 0.6 * Math.sin(t / 12), 0.6 * Math.cos(t / 15)];
    const shaky = analyseTracking(simulate(6000, wobble, targets), hold, UNITS, true)!;
    expect(shaky.jitterDeg).toBeGreaterThan(0.25);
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

describe('tracking states and events', () => {
  const held = (ms: number): AimClick[] => [
    { t: T0, down: true },
    { t: T0 + ms, down: false },
  ];
  const tri = (t: number) => {
    const p = (t / 1000) % 2;
    return (p < 1 ? p : 2 - p) * 30 - 15;
  };
  const target = (pos: (t: number) => number, r = 0.5) => [{ id: 1, pos: (t: number) => [pos(t), 0] as [number, number], r, from: 0, to: 1e9 }];

  it('says whether you are behind or ahead of a moving target', () => {
    // 80 ms behind a target moving at 30°/s (2.4°, off a 0.5° target), then 80 ms ahead.
    const behind = analyse(simulate(4000, (t) => [tri(Math.max(0, t - 80)), 0], target(tri)), held(4000), UNITS);
    const b = behind.summary.tracking!.states!;
    expect(b.behind).toBeGreaterThan(0.7);
    expect(b.ahead).toBeLessThan(0.1);
    expect(findings(behind.summary).join(' ')).toMatch(/behind the target \d+% of the time/);
    const ahead = analyse(simulate(4000, (t) => [tri(t + 80), 0], target(tri)), held(4000), UNITS);
    expect(ahead.summary.tracking!.states!.ahead).toBeGreaterThan(0.7);
    // Per frame, for the replay's strip.
    expect(behind.track!.states.filter((x) => x === 'behind').length).toBeGreaterThan(300);
  });

  it('measures carrying on past a direction change', () => {
    // On the target except after each direction change: 100 ms carrying on the
    // old way at the old speed (3°), then 200 ms back onto it.
    const off = (d: number) => (d < 100 ? 0.06 * d : d < 300 ? 6 * (1 - ease(0, 1, 100, 300)(d)) : 0);
    const aim = (t: number) => {
      const r = Math.floor(t / 1000) * 1000;
      const dir = (r / 1000) % 2 === 1 ? 1 : -1; // moving right before odd seconds
      return tri(t) + (r > 0 ? dir * off(t - r) : 0);
    };
    const a = analyse(simulate(5500, (t) => [aim(t), 0], target(tri)), held(5500), UNITS);
    const turns = a.track!.events.filter((e) => e.kind === 'turn');
    expect(turns).toHaveLength(5);
    for (const [k, e] of turns.entries()) {
      expect(Math.abs(e.t - T0 - (k + 1) * 1000)).toBeLessThan(30);
      expect(e.distDeg).toBeGreaterThan(2.5);
      expect(e.distDeg).toBeLessThan(3.5);
      expect(e.followMs!).toBeGreaterThan(80);
      expect(e.followMs!).toBeLessThan(130);
      expect(e.lost).toBe(true);
    }
    expect(a.summary.tracking!.turns).toMatchObject({ count: 5, lost: 5 });
    // Each time, the crosshair went past the target: a tracking overshoot.
    const misses = a.track!.misses;
    expect(misses.map((m) => `${m.group} ${m.kind}`)).toEqual(Array(5).fill('tracking overshoot'));
    expect(a.summary.tracking!.misses).toEqual({ overshoot: 5, undershoot: 0, landed: 0 });
    expect(findings(a.summary).join(' ')).toMatch(/5 of the 5 times you came off the target you went past it/);
  });

  it('counts falling behind a steadily moving target as a tracking undershoot', () => {
    // Target moves right at 30°/s; you fall up to 2° behind for 500 ms.
    const behind = (t: number) => (t < 800 ? 0 : t < 1300 ? 2 * Math.sin(((t - 800) / 500) * Math.PI) : 0);
    const a = analyse(simulate(2000, (t) => [t * 0.03 - 15 - behind(t), 0], target((t) => t * 0.03 - 15)), held(2000), UNITS);
    expect(a.track!.misses.map((m) => `${m.group} ${m.kind}`)).toEqual(['tracking undershoot']);
  });

  it('measures a dash, and a turn into a dash is one dash', () => {
    // On a still target; at 1.2 s it dashes 15° right in 50 ms (turning back from
    // a slow drift left), and you are back on it at 1.7 s.
    const tgX = (t: number) => (t < 1000 ? 0 : t < 1200 ? -0.005 * (t - 1000) : t < 1250 ? -1 + ((t - 1200) / 50) * 16 : 15);
    const aimX = (t: number) => (t < 1300 ? tgX(Math.min(t, 1200)) : ease(-1, 15, 1300, 1700)(t));
    const a = analyse(simulate(2500, (t) => [aimX(t), 0], target(tgX)), held(2500), UNITS);
    const events = a.track!.events;
    expect(events.map((e) => e.kind)).toEqual(['dash']);
    expect(events[0].distDeg).toBeGreaterThan(14);
    expect(events[0].lost).toBe(true);
    expect(events[0].followMs!).toBeGreaterThan(350);
    expect(events[0].followMs!).toBeLessThan(550);
    // The flick back onto it landed; time during the dash isn't a tracking miss.
    expect(a.track!.misses.map((m) => `${m.group} ${m.kind}`)).toEqual(['dash landed']);
    expect(a.track!.misses[0].reactionMs!).toBeGreaterThan(30);
  });

  it('says whether the flick after a dash overshot or undershot', () => {
    const tgX = (t: number) => (t < 1200 ? 0 : t < 1250 ? ((t - 1200) / 50) * 15 : 15);
    // Flick from 0 to `to` between 1.3 and 1.5 s, then settle onto the target.
    const flick = (to: number) => (t: number) =>
      t < 1300 ? 0 : t < 1500 ? ease(0, to, 1300, 1500)(t) : t < 1800 ? to : ease(to, 15, 1800, 2100)(t);
    const kinds = (to: number) =>
      analyse(simulate(2600, (t) => [flick(to)(t), 0], target(tgX)), held(2600), UNITS)
        .track!.misses.filter((m) => m.group === 'dash')
        .map((m) => m.kind);
    expect(kinds(19)).toEqual(['overshoot']);
    expect(kinds(11)).toEqual(['undershoot']);
    expect(kinds(15)).toEqual(['landed']);
  });

  describe('switching targets while holding the button', () => {
    const at = (id: number, x: number, from: number, to: number, r = 1) => ({ id, pos: () => [x, 0] as [number, number], r, from, to });
    // On target 1 at 0° until it dies at 1 s; target 2 appears at 20°; flick there
    // from 1.15 s to 1.4 s, ending at `to`, then settle onto it by 1.7 s.
    const flickTo = (to: number) => (t: number) => (t < 1150 ? 0 : t < 1400 ? ease(0, to, 1150, 1400)(t) : ease(to, 20, 1500, 1700)(t));
    const misses = (aim: (t: number) => number, targets: ReturnType<typeof at>[]) =>
      analyse(simulate(3000, (t) => [aim(t), 0], targets), held(3000), UNITS).track!.misses.map((m) => `${m.group} ${m.kind}`);

    it('judges the flick to the next target after a kill, not as falling behind', () => {
      const killed = [at(1, 0, 0, 1000), at(2, 20, 1000, 1e9)];
      expect(misses(flickTo(20), killed)).toEqual(['switch landed']);
      expect(misses(flickTo(16), killed)).toEqual(['switch undershoot']);
      expect(misses(flickTo(24), killed)).toEqual(['switch overshoot']);
    });

    it('marks only the end of the flick, near the target, not the whole trip', () => {
      const a = analyse(simulate(3000, (t) => [flickTo(16)(t), 0], [at(1, 0, 0, 1000), at(2, 20, 1000, 1e9)]), held(3000), UNITS);
      const [m] = a.track!.misses;
      // The flick runs from ~1.15 s to 1.4 s; it got within 3° of the target's edge only at its end.
      expect(m.startT - T0).toBeGreaterThan(1250);
      expect(m.endT - T0).toBeGreaterThan(1380);
    });

    it("doesn't count the flick to the next target as behind or ahead", () => {
      // Target 2 moves, so the trip to it would otherwise read as behind it.
      const moving = { id: 2, pos: (t: number) => [20 + 0.01 * (t - 1000), 0] as [number, number], r: 1, from: 1000, to: 1e9 };
      const a = analyse(simulate(3000, (t) => [t < 1150 ? 0 : t < 1700 ? ease(0, 25.5, 1150, 1700)(t) : 20 + 0.01 * (t - 1000), 0], [at(1, 0, 0, 1000), moving]), held(3000), UNITS);
      const flick = a.track!.states.filter((_, i) => i >= 138 && i < 192);
      expect(flick.filter((s) => s === 'behind' || s === 'ahead')).toEqual([]);
    });

    it('also when you go for another target while the first is still there', () => {
      expect(misses(flickTo(20), [at(1, 0, 0, 1e9), at(2, 20, 0, 1e9)])).toEqual(['switch landed']);
    });

    it("isn't fooled by the same target getting a new id", () => {
      // Detection renumbers the target in place at 1 s; you just keep tracking it.
      expect(misses(() => 0, [at(1, 0, 0, 1000), at(2, 0.2, 1000, 1e9)])).toEqual([]);
    });

    it('still counts falling off a target that never dies (a failed run) as tracking misses', () => {
      // One target the whole time; you drift 4° off it and back without any switch.
      const drift = (t: number) => (t < 1000 ? 0 : t < 1600 ? 4 * Math.sin(((t - 1000) / 600) * Math.PI) : 0);
      expect(misses(drift, [at(1, 0, 0, 1e9)])).toEqual(['tracking overshoot']);
    });
  });

  it('counts the button as held from the start when the recording begins with a release', () => {
    // Pressed before the recording began (before the first target, or a reload):
    // the first event is the release at 2 s.
    const frames = simulate(4000, (t) => [tri(Math.max(0, t - 80)), 0], target(tri));
    const clicks: AimClick[] = [
      { t: T0 + 2000, down: false },
      { t: T0 + 2300, down: true },
    ];
    const a = analyse(frames, clicks, UNITS);
    expect(a.summary.kind).toBe('tracking');
    // Tracked from the start, not only from the press at 2.3 s.
    const firstTracked = a.track!.states.findIndex((x) => x !== null);
    expect(frames[firstTracked].t - T0).toBeLessThan(100);
  });

  it('has no behind/ahead or events without a sensitivity', () => {
    const a = analyse(simulate(3000, (t) => [tri(Math.max(0, t - 80)), 0], target(tri)), held(3000), {
      ...UNITS,
      sensSource: 'assumed',
    });
    expect(a.summary.tracking!.states).toBeUndefined();
    expect(a.track!.events).toEqual([]);
  });
});

describe('segment', () => {
  it('resumes after the last saved recording, within the capture history', () => {
    const now = T0 + 3_600_000;
    // A recording in progress during a reload is re-read from the capture's history.
    expect(resumeFrom(now, now - 120_000)).toBe(now - 120_000 + 1);
    // Never further back than the capture keeps.
    expect(resumeFrom(now, now - 2 * BUFFER_MS)).toBe(now - BUFFER_MS);
    expect(resumeFrom(now, null)).toBe(now - BUFFER_MS);
  });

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
    // No outlines measured: none come back.
    expect(back.frames[10].targets[0].shape).toBeUndefined();
  });

  it('keeps target outlines in the trace', () => {
    const shape = Array.from({ length: 16 }, (_, k) => 10 + k);
    const frames: AimFrame[] = [{ t: T0, dx: 0, dy: 0, targets: [{ id: 1, x: 5, y: 6, r: 12, shape }] }];
    const back = decodeTrace(encodeTrace(frames, [])).frames[0].targets[0];
    back.shape!.forEach((d, k) => expect(d).toBeCloseTo(shape[k], 0));
    // Older traces without outlines still decode.
    const old = { ...encodeTrace(frames, []), shapes: undefined };
    expect(decodeTrace(old).frames[0].targets[0].shape).toBeUndefined();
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

describe('videos', () => {
  const v = (start: number, end: number): VideoFile => ({ name: `${start}-${end}.mp4`, path: `/v/${start}-${end}.mp4`, start, end, bytes: 1 });

  it('finds unused videos after a grace period', () => {
    const videos = [v(0, 1000), v(5000, 9000), v(100_000, 110_000)];
    expect(orphanVideos(videos, new Set(['5000-9000.mp4']), 150_000).map((x) => x.start)).toEqual([0]);
  });

  it('notices a video swapped for its compressed copy but not marked', () => {
    const ref = { name: 'a.mp4', path: '/v/a.mp4', start: 0, bytes: 95_000_000 };
    expect(alreadyCompressed(ref, 11_700_000)).toBe(true);
    // Same size (not swapped), a little smaller (rewritten, not compressed), or already marked.
    expect(alreadyCompressed(ref, 95_000_000)).toBe(false);
    expect(alreadyCompressed(ref, 90_000_000)).toBe(false);
    expect(alreadyCompressed({ ...ref, compressed: true }, 11_700_000)).toBe(false);
    expect(alreadyCompressed(ref, 0)).toBe(false);
  });

  it('projects past aim points onto the screen', () => {
    const [x, y] = projectDelta(HFOV / 2, 0, F);
    expect(x).toBeCloseTo(W / 2, 6);
    expect(y).toBe(0);
    expect(projectDelta(-2, 1, F)[0]).toBeLessThan(0);
  });

  it('projects past aim directions in 3D', () => {
    // Looking level, a yaw-only difference is the flat projection.
    const [x, y] = projectAim(HFOV / 2, 0, 0, 0, F)!;
    expect(x).toBeCloseTo(W / 2, 6);
    expect(y).toBeCloseTo(0, 6);
    // Same direction: the centre, whatever the angles.
    const c = projectAim(30, -40, 30, -40, F)!;
    expect(Math.hypot(c[0], c[1])).toBeLessThan(1e-9);
    // Looking up 60°, a 10° turn at the same pitch moves less sideways than when level
    // (horizontal circles shrink towards the pole) and curves upwards on screen.
    const up = projectAim(10, -60, 0, -60, F)!;
    const level = projectAim(10, 0, 0, 0, F)!;
    expect(up[0]).toBeLessThan(level[0] * 0.6);
    expect(up[1]).toBeLessThan(0); // up = negative y
    // Behind the camera: not drawn.
    expect(projectAim(180, 0, 0, 0, F)).toBeNull();
  });
});

describe('settings', () => {
  it('turns Steam video on by default, once, for settings saved before it was', () => {
    expect(migrateAimSettings(undefined).steamVideo).toBe(true);
    expect(migrateAimSettings({ steamVideo: false, rateHz: 30 })).toMatchObject({ steamVideo: true, rateHz: 30, version: 2 });
    // Turned off after the change: stays off.
    expect(migrateAimSettings({ steamVideo: false, version: 2 }).steamVideo).toBe(false);
  });

  it("keeps only KovaaK's, with its own settings", () => {
    const kovaaks = { exe: 'FPSAimTrainer-Win64-Shipping.exe', name: "KovaaK's", hfov: 103, cm360: 34.6, dpi: 1600, color: null };
    const aimLab = { exe: 'AimLab_tb.exe', name: 'Aim Lab', hfov: null, cm360: null, dpi: null, color: null };
    expect(migrateAimSettings({ games: [aimLab, kovaaks], version: 2 }).games).toEqual([kovaaks]);
    expect(migrateAimSettings({ games: [aimLab], version: 2 }).games.map((g) => g.exe)).toEqual(['FPSAimTrainer-Win64-Shipping.exe']);
    expect(migrateAimSettings(undefined).games).toHaveLength(1);
  });
});

describe('scenario grouping and trend', () => {
  const zero = { overshoot: 0, undershoot: 0, early: 0, late: 0, 'off-axis': 0, static: 0 };
  const rec = (id: string, scenario: string | null, at: number, over: Partial<AimRecording> = {}): AimRecording =>
    ({
      id,
      game: 'FPSAimTrainer',
      label: null,
      startedAt: new Date(T0 + at),
      endedAt: new Date(T0 + at + 60_000),
      runId: null,
      scenario,
      summary: { kind: 'clicking', durationMs: 60_000, shots: 0, hits: 0, missKinds: zero, tracking: null },
      ...over,
    }) as AimRecording;

  it('compares the last 7 days with the 7 before', () => {
    const DAY = 86_400_000;
    const now = T0 + 20 * DAY;
    const clicks = (shots: number, hits: number, overshoot: number) => ({ summary: { ...rec('x', null, 0).summary, shots, hits, missKinds: { ...zero, overshoot } } });
    const w = weekCompare(
      [
        rec('a', 'S', 19 * DAY, clicks(10, 8, 1)),
        rec('b', 'S', 15 * DAY, clicks(10, 6, 3)),
        rec('c', 'S', 10 * DAY, clicks(20, 10, 8)),
        rec('d', 'T', 9 * DAY, { summary: { ...rec('x', null, 0).summary, kind: 'tracking', tracking: { onTarget: 0.5 } as never } }),
        rec('old', 'S', 2 * DAY, clicks(10, 0, 10)),
      ],
      now,
    );
    expect(w.thisWeek).toMatchObject({ recordings: 2, hitRate: 0.7, onTarget: null });
    expect(w.thisWeek.missRate!.overshoot).toBeCloseTo(0.2);
    expect(w.lastWeek).toMatchObject({ recordings: 2, hitRate: 0.5, onTarget: 0.5 });
    expect(w.lastWeek.missRate!.overshoot).toBeCloseTo(0.4);
    expect(weekCompare([], now).thisWeek).toMatchObject({ recordings: 0, hitRate: null, missRate: null });
  });

  it('groups by scenario, newest first, unnamed last', () => {
    const groups = groupByScenario([
      rec('a', 'Tile Frenzy', 1000),
      rec('b', null, 9000),
      rec('c', 'Sparky', 5000),
      rec('d', 'Tile Frenzy', 7000),
      rec('e', null, 0, { label: 'Valorant range' }),
    ]);
    expect(groups.map((g) => g.name)).toEqual(['Tile Frenzy', 'Sparky', 'Valorant range', null]);
    expect(groups[0].recordings.map((r) => r.id)).toEqual(['d', 'a']);
    expect(groups[0].last.getTime()).toBe(T0 + 7000);
  });

  it('extracts clicking and tracking metrics, oldest first', () => {
    const clicking = rec('a', 'Tile Frenzy', 2000, {
      runId: 'run1',
      summary: { ...rec('x', null, 0).summary, shots: 10, hits: 6, missKinds: { ...zero, overshoot: 3, undershoot: 1 } },
    });
    const tracking = rec('b', 'Sparky', 1000, {
      summary: {
        ...rec('x', null, 0).summary,
        kind: 'tracking',
        tracking: {
          onTarget: 0.5,
          states: { on: 0.5, behind: 0.3, ahead: 0.1, off: 0.1 },
          misses: { overshoot: 6, undershoot: 2, landed: 0 },
          dashFlicks: { landed: 3, overshoot: 1, undershoot: 0, reactionMs: 150 },
        },
      } as AimRecording['summary'],
    });
    const [t, c] = aimTrend([clicking, tracking], new Map([['run1', 1234]]));
    expect(t).toMatchObject({ id: 'b', hitRate: null, onTarget: 0.5, behind: 0.3, ahead: 0.1, dashLanded: 0.75, overshoot: 0.75, undershoot: 0.25, score: null });
    expect(c).toMatchObject({ id: 'a', hitRate: 0.6, onTarget: null, overshoot: 0.75, undershoot: 0.25, score: 1234 });
  });
});

describe('cleanup rules', () => {
  const DAY = 86_400_000;
  const GB = 1024 ** 3;
  const now = T0 + 100 * DAY;
  // id, age in days, video GB
  const rec = (id: string, days: number, gb = 0, extra: object = {}) => ({
    id,
    startedAt: new Date(now - days * DAY),
    bytes: 1000,
    hasTrace: true,
    video: gb ? { bytes: gb * GB } : null,
    ...extra,
  });
  const none = { retentionDays: 0, maxStorageGB: 0, maxRecordings: 0 };
  const recs = [rec('a', 1, 1), rec('b', 5, 2), rec('c', 10, 3), rec('d', 40, 1), rec('e', 60, 0, { hasTrace: false })];

  it('keeps everything with no limits, and skips recordings already cleaned', () => {
    expect(toPrune(recs, none, now)).toEqual([]);
    expect(toPrune(recs, { ...none, retentionDays: 1 }, now)).not.toContain('e');
  });

  it('removes by age', () => {
    expect(toPrune(recs, { ...none, retentionDays: 30 }, now)).toEqual(['d']);
  });

  it('removes the oldest past the count limit', () => {
    expect(toPrune(recs, { ...none, maxRecordings: 2 }, now)).toEqual(['c', 'd']);
  });

  it('removes the oldest once the storage limit is reached', () => {
    // a (1) + b (2) = 3 GB fit; c would make 6.
    expect(toPrune(recs, { ...none, maxStorageGB: 3.5 }, now)).toEqual(['c', 'd']);
  });

  it('never removes kept recordings, and they do not count toward limits', () => {
    const withKept = [rec('k', 2, 5, { keep: true }), ...recs];
    expect(toPrune(withKept, { ...none, maxStorageGB: 3.5, maxRecordings: 2, retentionDays: 1 }, now)).toEqual(['b', 'c', 'd']);
    expect(toPrune(withKept, { ...none, maxRecordings: 2 }, now)).toEqual(['c', 'd']);
  });

  it('treats an auto-kept PB recording as kept', () => {
    const withPb = [rec('pb', 50, 1, { autoKeep: 1 }), ...recs];
    expect(toPrune(withPb, { ...none, retentionDays: 30 }, now)).toEqual(['d']);
  });
});

describe('PB recordings kept automatically', () => {
  const run = (id: string, scenario: string, score: number, day: number) => ({ id, scenario, score, playedAt: new Date(T0 + day * 86_400_000) });
  const keys = new Set(['whisphere', 'pasu']);

  it("finds each benchmark scenario's PB run; a tie keeps the earlier run", () => {
    const runs = [
      run('w1', 'Whisphere', 100, 1),
      run('w2', 'Whisphere', 120, 2),
      run('w3', 'Whisphere', 120, 3), // ties the PB: doesn't take over
      run('p1', ' Pasu ', 50, 1), // names match the way benchmarks match them
      run('x1', 'Not in a benchmark', 999, 1),
    ];
    expect([...pbRuns(runs, keys)].sort()).toEqual(['p1', 'w2']);
  });

  it('moves to a strictly higher score', () => {
    const runs = [run('w1', 'Whisphere', 100, 1), run('w2', 'Whisphere', 120, 2), run('w4', 'Whisphere', 121, 4)];
    expect([...pbRuns(runs, keys)]).toEqual(['w4']);
  });

  it('covers every scenario without a benchmark filter', () => {
    const runs = [run('w1', 'Whisphere', 100, 1), run('x1', 'Not in a benchmark', 999, 1), run('x2', 'Not in a benchmark', 50, 2)];
    expect([...pbRuns(runs)].sort()).toEqual(['w1', 'x1']);
  });

  it('auto-kept attempts are not dropped as unfinished', () => {
    const old = new Date(T0);
    const recs = [
      { id: 'a', endedAt: old, pendingRun: true },
      { id: 'b', endedAt: old, pendingRun: true, autoKeep: 1 as const },
    ];
    expect(unfinishedToDrop(recs, T0 + 3_600_000)).toEqual(['a']);
  });
});

describe("unfinished KovaaK's attempts", () => {
  // The 8 Dec session that prompted this: finished runs (with a stats file) and
  // the recordings Hone saved, as local times.
  const at = (hms: string) => new Date(`2026-12-08T${hms}`).getTime();
  const run = (scenario: string, start: string, end: string) =>
    ({ id: scenario, scenario, playedAt: new Date(at(end)), challengeStart: `${start}.000` }) as unknown as Run;
  const runs = [
    run('WhisphereRawControl', '13:08:48', '13:09:48'),
    run('Whisphere', '13:11:02', '13:12:01'),
    run('Pokeball Frenzy Auto TE Wide', '13:28:10', '13:29:10'),
    run('VT Controlsphere Novice S5 Hard', '13:31:44', '13:32:44'),
    run('domiSwitch Easy', '13:44:46', '13:45:46'),
  ];
  const seg = (start: string, end: string) => ({ start: at(start), end: at(end) });

  it('splits a recording that runs across two back-to-back runs', () => {
    // 10 Dec: two Pasu runs 10 s apart, recorded as one; only the second was kept.
    const day = (hms: string) => new Date(`2026-12-10T${hms}`).getTime();
    const pasu = (start: string, end: string) =>
      ({ id: end, scenario: 'Pasu', playedAt: new Date(day(end)), challengeStart: `${start}.000` }) as unknown as Run;
    const first = pasu('13:07:32', '13:08:32');
    const second = pasu('13:08:42', '13:09:42');
    expect(runsIn({ start: day('13:07:33'), end: day('13:09:42') }, [second, first])).toEqual([first, second]);
    expect(runsIn({ start: day('13:08:41'), end: day('13:09:42') }, [first, second])).toEqual([second]);
    expect(runsIn({ start: day('13:08:33'), end: day('13:08:40') }, [first, second])).toEqual([]);
  });

  it('reaches back to frames before the first target', () => {
    const f = (t: number, targets = 0) => ({ t, dx: 1, dy: 0, targets: Array.from({ length: targets }, (_, id) => ({ id, x: 0, y: 0, w: 10, h: 10 })) });
    const seg = { frames: [f(5000, 1), f(5100, 1)], clicks: [{ t: 4900, down: true }], start: 5000, end: 5100 };
    const earlier = { frames: [f(4000), f(4500), f(5000, 1), f(5100, 1)], clicks: [{ t: 4200, down: true }, { t: 4900, down: true }] };
    const out = withEarlier(seg, earlier);
    expect(out.frames.map((x) => x.t)).toEqual([4000, 4500, 5000, 5100]);
    expect(out.clicks.map((c) => c.t)).toEqual([4200, 4900]);
    expect(out.start).toBe(4000);
    expect(withEarlier(seg, { frames: [], clicks: [] })).toBe(seg);
  });

  it('finds no run for restarted or quit attempts, and the run for finished ones', () => {
    const attempts = [seg('13:08:32', '13:08:47'), seg('13:12:20', '13:12:38'), seg('13:30:05', '13:30:17'), seg('13:57:50', '13:57:58')];
    for (const a of attempts) expect(linkRun(a, runs)).toBeNull();
    expect(linkRun(seg('13:08:47', '13:09:50'), runs)?.scenario).toBe('WhisphereRawControl');
    expect(linkRun(seg('13:10:59', '13:12:02'), runs)?.scenario).toBe('Whisphere');
    expect(linkRun(seg('13:45:14', '13:45:56'), runs)?.scenario).toBe('domiSwitch Easy'); // started late, still over half
  });

  const now = at('14:00:00');
  const rec = (id: string, endedAgoMs: number, extra: object = {}) => ({ id, endedAt: new Date(now - endedAgoMs), pendingRun: true, ...extra });

  it('drops flagged attempts once the grace period has passed', () => {
    expect(unfinishedToDrop([rec('old', UNFINISHED_GRACE_MS + 1), rec('fresh', 60_000)], now)).toEqual(['old']);
  });

  it('never drops kept, labelled, linked or older (unflagged) recordings', () => {
    const late = UNFINISHED_GRACE_MS * 10;
    const recs = [
      rec('kept', late, { keep: true }),
      rec('labelled', late, { label: 'Warm-up' }),
      rec('linked', late, { pendingRun: undefined }),
      rec('before this change', late, { pendingRun: undefined }),
    ];
    expect(unfinishedToDrop(recs, now)).toEqual([]);
  });
});
