// How the player misses: deterministic measurements on a recording's frames
// (targets relative to the crosshair) and raw mouse movement. No AI involved;
// every number can be traced back to the frames.
import { pxToDeg, type AimUnits } from './geometry';
import { crosshairOn, edgeToCrosshair } from './shape';
import type { AimClick, AimFrame, AimTarget } from './types';

export type MissKind = 'overshoot' | 'undershoot' | 'early' | 'late' | 'off-axis' | 'static';

export const MISS_KINDS: readonly MissKind[] = ['overshoot', 'undershoot', 'early', 'late', 'off-axis', 'static'];

export const MISS_LABELS: Record<MissKind, string> = {
  overshoot: 'Overshoot',
  undershoot: 'Undershoot',
  early: 'Early click',
  late: 'Late click',
  'off-axis': 'Off-axis',
  static: 'Still, off target',
};

/** CSS colour per miss type (tokens in index.css; always shown with a label). */
export const MISS_COLORS: Record<MissKind, string> = {
  overshoot: 'var(--miss-1)',
  undershoot: 'var(--miss-2)',
  early: 'var(--miss-3)',
  late: 'var(--miss-4)',
  'off-axis': 'var(--miss-5)',
  static: 'var(--miss-6)',
};

export const MISS_HELP: Record<MissKind, string> = {
  overshoot: 'You moved past the target before clicking.',
  undershoot: 'You stopped short of the target and clicked.',
  early: 'You clicked while still moving quickly towards the target.',
  late: 'Your crosshair was on the target shortly before the click, but had left it.',
  'off-axis': 'Your movement was in the right direction, but the miss is to the side of it.',
  static: 'You clicked without moving, next to the target.',
};

/** Speed above which a click towards the target counts as early (deg/s). */
const EARLY_SPEED = 40;
/**
 * Window for the movement direction before a click (ms): the net movement of
 * the flick, so a click made after stopping still knows which way you came.
 */
const DIRECTION_MS = 300;
/** A click this soon after being on target counts as late (ms). */
const LATE_MS = 150;
/** A target that disappears this soon after a click was hit (ms). */
const KILL_MS = 150;
/**
 * How far from a killed target's centre a click still counts (radii). The radius
 * is that of a circle with the target's area, so a square's corners are at ~1.25.
 */
const KILL_RADII = 1.3;
/** The same with the target's outline known: only a little detection slack. */
const KILL_OUTLINE = 1.15;

/** A killed target stays gone at least this long (ms); a detector dropout comes back. */
const GONE_MS = 100;

/**
 * Whether the target `tg` (seen in frame `i`) disappeared within KILL_MS after
 * the click and stayed gone for GONE_MS. "Gone" means no target where it would
 * now be on screen (shifted by the mouse movement since), whatever its id: a
 * target the detector loses for a frame, or tracks under a new id, was not killed.
 */
function killed(frames: readonly AimFrame[], i: number, clickT: number, tg: AimTarget, u: AimUnits): boolean {
  const rad = Math.PI / 180;
  let cx = 0;
  let cy = 0;
  let goneAt: number | null = null;
  for (let j = i + 1; j < frames.length; j++) {
    const f = frames[j];
    if (goneAt === null && f.t > clickT + KILL_MS) return false;
    if (goneAt !== null && f.t > goneAt + GONE_MS) return true;
    cx += f.dx;
    cy += f.dy;
    const px = tg.x - u.focal * Math.tan(cx * u.degPerCount * rad);
    const py = tg.y - u.focal * Math.tan(cy * u.degPerCount * rad);
    const there = f.targets.some((x) => Math.hypot(x.x - px, x.y - py) <= Math.max(tg.r, x.r));
    if (there) {
      if (goneAt !== null) return false; // it came back
    } else {
      goneAt ??= f.t;
    }
  }
  // The recording ended while it was gone.
  return goneAt !== null;
}

export interface Shot {
  t: number;
  hit: boolean;
  /** Why the shot missed; null for hits. */
  kind: MissKind | null;
  /** Target relative to the crosshair at the click, degrees (+x right, +y down). */
  errX: number;
  errY: number;
  /** Distance from the target's centre in target radii. */
  errRadii: number;
  /** Error along the crosshair's movement (+ = target still ahead) and across it, degrees. */
  along: number;
  across: number;
  /** Crosshair movement direction before the click, unit vector (0,0 when still). */
  dirX: number;
  dirY: number;
  /** Crosshair speed at the click, deg/s. */
  speed: number;
  targetId: number;
}

export interface Flick {
  /** Click time. */
  t: number;
  hit: boolean;
  /** Target appeared → movement started, ms (null when the target was already visible). */
  reactionMs: number | null;
  /** Movement start → click, ms. */
  flickMs: number;
  /** Angle to the target when the movement started, degrees. */
  distanceDeg: number;
  peakSpeed: number;
  /** Extra sub-movements after the main one. */
  corrections: number;
  /** First within 1.5 target radii → click, ms. */
  settleMs: number | null;
}

export interface TrackingStats {
  /** Share of frames with the crosshair on the target. */
  onTarget: number;
  /** Mean error along the target's movement, degrees (+ = behind the target, - = ahead). */
  lagDeg: number;
  /** The same as time, ms (median); null when the sensitivity is unknown. */
  lagMs: number | null;
  /** RMS of the error after removing its slow part (shakiness), degrees. */
  jitterDeg: number;
  /** RMS horizontal and vertical error, degrees. */
  errX: number;
  errY: number;
  /** Target changes direction → you follow, ms (median). */
  reversalMs: number | null;
  frames: number;
}

export type ScenarioKind = 'clicking' | 'tracking' | 'mixed';

export interface AimSummary {
  kind: ScenarioKind;
  durationMs: number;
  /** Processed frames per second. */
  fps: number;
  shots: number;
  hits: number;
  /** Hits matched to the game's own count (KovaaK's run). */
  calibrated?: boolean;
  missKinds: Record<MissKind, number>;
  /** Mean miss position relative to the target, degrees (+x = right of it, +y = below it). */
  biasX: number;
  biasY: number;
  /** Median miss distance in target radii. */
  missRadii: number | null;
  flicks: {
    count: number;
    reactionMs: number | null;
    flickMs: number | null;
    peakSpeed: number | null;
    corrections: number | null;
    settleMs: number | null;
  } | null;
  tracking: TrackingStats | null;
  units: Pick<AimUnits, 'hfov' | 'fovAssumed' | 'degPerCount' | 'sensSource'>;
}

export interface AimAnalysis {
  summary: AimSummary;
  shots: Shot[];
  flicks: Flick[];
}

// ---- helpers --------------------------------------------------------------

export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const rms = (xs: readonly number[]) => Math.sqrt(mean(xs.map((x) => x * x)));

/** Index of the last frame at or before t (0 if none). */
export function frameAt(frames: readonly { t: number }[], t: number): number {
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function nearest(targets: readonly AimTarget[]): AimTarget | null {
  let best: AimTarget | null = null;
  for (const t of targets) if (!best || Math.hypot(t.x, t.y) < Math.hypot(best.x, best.y)) best = t;
  return best;
}

/** Crosshair speed per frame (deg/s), lightly smoothed over 3 frames. */
export function speeds(frames: readonly AimFrame[], degPerCount: number): number[] {
  const raw = frames.map((f, i) => {
    if (i === 0) return 0;
    const dt = Math.max(4, f.t - frames[i - 1].t);
    return ((Math.hypot(f.dx, f.dy) * degPerCount) / dt) * 1000;
  });
  return raw.map((_, i) => mean(raw.slice(Math.max(0, i - 1), i + 2)));
}

/** Clicks and the time the button is held. */
function clickStats(clicks: readonly AimClick[], end: number) {
  let downs = 0;
  let held = 0;
  let since: number | null = null;
  for (const c of clicks) {
    if (c.down) {
      downs++;
      since ??= c.t;
    } else if (since !== null) {
      held += c.t - since;
      since = null;
    }
  }
  if (since !== null) held += Math.max(0, end - since);
  return { downs, held };
}

/** Whether the button is held at time t. */
function heldAt(clicks: readonly AimClick[], t: number): boolean {
  let down = false;
  for (const c of clicks) {
    if (c.t > t) break;
    down = c.down;
  }
  return down;
}

// ---- shots ----------------------------------------------------------------

/** The game's own count for a run (KovaaK's stats), to calibrate hits against. */
export interface KnownHits {
  hits: number;
  shots: number;
}

/**
 * Whether Hone's clicks can be calibrated against the game's count: about the
 * same number of shots (Hone only sees clicks with a target in the captured area).
 */
const calibratable = (n: number, known: KnownHits | undefined): known is KnownHits =>
  !!known && known.shots > 0 && n >= known.shots * 0.85 && n <= known.shots * 1.15;

export function analyseShots(frames: readonly AimFrame[], clicks: readonly AimClick[], u: AimUnits, known?: KnownHits): Shot[] {
  const shots: (Shot & { missKind: MissKind; score: number })[] = [];
  const deg = (px: number) => pxToDeg(px, u.focal);
  const sp = speeds(frames, u.degPerCount);
  const rad = Math.PI / 180;
  for (const c of clicks) {
    if (!c.down) continue;
    const i = frameAt(frames, c.t);
    const f = frames[i];
    if (!f || Math.abs(f.t - c.t) > 100) continue;
    const seen = nearest(f.targets);
    if (!seen) continue;
    // Move the target by the mouse movement between this frame and the click:
    // in a fast flick the crosshair travels a long way in a few milliseconds.
    const next = frames[i + 1];
    const frac = next && next.t > f.t ? Math.min(1, Math.max(0, (c.t - f.t) / (next.t - f.t))) : 0;
    const shift = (counts: number) => u.focal * Math.tan(frac * counts * u.degPerCount * rad);
    const tg = next ? { ...seen, x: seen.x - shift(next.dx), y: seen.y - shift(next.dy) } : seen;
    const dist = Math.hypot(tg.x, tg.y);
    // Edge of the target towards the crosshair: its outline when known (any
    // shape), else the radius of a circle with its area.
    const reach = edgeToCrosshair(tg);
    const outlined = !!tg.shape;
    let hit = outlined ? dist <= reach + 1 : dist <= reach * 1.1;
    // Just outside (a square target's corners, when only a circle is known), but the target was killed.
    const kill = dist <= reach * (outlined ? KILL_OUTLINE : KILL_RADII) && killed(frames, i, c.t, seen, u);
    if (!hit && kill) hit = true;
    // Movement over the last DIRECTION_MS.
    let mx = 0;
    let my = 0;
    let j = i;
    while (j > 0 && frames[j].t > c.t - DIRECTION_MS) {
      mx += frames[j].dx;
      my += frames[j].dy;
      j--;
    }
    const moved = Math.hypot(mx, my) * u.degPerCount;
    const speed = sp[i];
    const errX = deg(tg.x);
    const errY = deg(tg.y);
    const still = moved < 0.3;
    const dirX = still ? 0 : mx / Math.hypot(mx, my);
    const dirY = still ? 0 : my / Math.hypot(mx, my);
    const along = errX * dirX + errY * dirY;
    const across = errX * dirY - errY * dirX;
    // What kind of miss it would be.
    let wasOn = false;
    for (let k = i - 1; k >= 0 && frames[k].t >= c.t - LATE_MS; k--) {
      const p = frames[k].targets.find((x) => x.id === tg.id);
      if (p && crosshairOn(p)) wasOn = true;
    }
    // Still moving through the target at the click = late; stopped beyond it = overshoot.
    let missKind: MissKind;
    if (wasOn && sp[i] >= 5) missKind = 'late';
    else if (still) missKind = 'static';
    else if (Math.abs(across) > Math.abs(along)) missKind = 'off-axis';
    else if (along < 0) missKind = 'overshoot';
    else missKind = speed > EARLY_SPEED ? 'early' : 'undershoot';
    const errRadii = dist / Math.max(1, reach);
    shots.push({
      t: c.t,
      hit,
      kind: hit ? null : missKind,
      missKind,
      // For calibration: closer is more likely a hit; a killed target even more so.
      score: errRadii * (kill ? 0.8 : 1),
      errX,
      errY,
      errRadii,
      along,
      across,
      dirX,
      dirY,
      speed,
      targetId: tg.id,
    });
  }
  // The game knows which clicks hit. When Hone saw about as many shots, the
  // clicks closest to their target are the hits, as many as the game counted:
  // this corrects detected targets that look bigger than they are (glow).
  if (calibratable(shots.length, known)) {
    const want = Math.round((shots.length * known.hits) / known.shots);
    const order = shots.map((_, k) => k).sort((a, b) => shots[a].score - shots[b].score);
    order.forEach((k, rank) => {
      shots[k].hit = rank < want;
      shots[k].kind = rank < want ? null : shots[k].missKind;
    });
  }
  return shots.map(({ missKind: _m, score: _s, ...shot }) => shot);
}

// ---- flicks ---------------------------------------------------------------

export function analyseFlicks(frames: readonly AimFrame[], shots: readonly Shot[], u: AimUnits): Flick[] {
  const sp = speeds(frames, u.degPerCount);
  const flicks: Flick[] = [];
  let prevT = -Infinity;
  for (const s of shots) {
    const i = frameAt(frames, s.t);
    // When the target first appeared (contiguously).
    let k = i;
    while (k > 0 && frames[k - 1].targets.some((x) => x.id === s.targetId)) k--;
    const appeared = frames[k].t;
    const from = Math.max(appeared, prevT);
    prevT = s.t;
    const a = frameAt(frames, from);
    if (s.t - from < 50 || i - a < 2) continue;
    let peak = 0;
    let peakI = a;
    for (let j = a; j <= i; j++) {
      if (sp[j] > peak) {
        peak = sp[j];
        peakI = j;
      }
    }
    if (peak < 30) continue; // a small adjustment, not a flick
    const onsetThr = Math.max(20, 0.15 * peak);
    let onset = a;
    while (onset < peakI && sp[onset] < onsetThr) onset++;
    const tgAtOnset = frames[onset].targets.find((x) => x.id === s.targetId);
    if (!tgAtOnset) continue;
    const thr = Math.max(20, 0.2 * peak);
    let corrections = 0;
    let low = false;
    for (let j = peakI; j <= i; j++) {
      if (sp[j] < thr) low = true;
      else if (low) {
        corrections++;
        low = false;
      }
    }
    let settle: number | null = null;
    for (let j = onset; j <= i; j++) {
      const p = frames[j].targets.find((x) => x.id === s.targetId);
      if (p && crosshairOn(p, 1.5)) {
        settle = s.t - frames[j].t;
        break;
      }
    }
    flicks.push({
      t: s.t,
      hit: s.hit,
      reactionMs: appeared >= from && appeared > frames[0].t ? frames[onset].t - appeared : null,
      flickMs: s.t - frames[onset].t,
      distanceDeg: pxToDeg(Math.hypot(tgAtOnset.x, tgAtOnset.y), u.focal),
      peakSpeed: peak,
      corrections,
      settleMs: settle,
    });
  }
  return flicks;
}

// ---- tracking -------------------------------------------------------------

export function analyseTracking(
  frames: readonly AimFrame[],
  clicks: readonly AimClick[],
  u: AimUnits,
  onlyWhileHeld: boolean,
): TrackingStats | null {
  const deg = (px: number) => pxToDeg(px, u.focal);
  // Crosshair view angle per frame.
  const yaw: number[] = [];
  const pitch: number[] = [];
  let ya = 0;
  let pa = 0;
  for (const f of frames) {
    ya += f.dx * u.degPerCount;
    pa += f.dy * u.degPerCount;
    yaw.push(ya);
    pitch.push(pa);
  }
  type Sample = { i: number; id: number; ex: number; ey: number; on: boolean };
  const samples: Sample[] = [];
  frames.forEach((f, i) => {
    if (onlyWhileHeld && !heldAt(clicks, f.t)) return;
    const tg = nearest(f.targets);
    if (!tg) return;
    samples.push({ i, id: tg.id, ex: deg(tg.x), ey: deg(tg.y), on: crosshairOn(tg) });
  });
  if (samples.length < 30) return null;

  // Target velocity in world angles (same target, ~4 frames apart).
  const lags: number[] = [];
  const lagMs: number[] = [];
  const vel: ({ vx: number; vy: number } | null)[] = samples.map((s, n) => {
    const b = samples[n - 4];
    if (!b || b.id !== s.id || s.i - b.i !== 4) return null;
    const dt = (frames[s.i].t - frames[b.i].t) / 1000;
    if (dt <= 0) return null;
    return {
      vx: (yaw[s.i] + s.ex - (yaw[b.i] + b.ex)) / dt,
      vy: (pitch[s.i] + s.ey - (pitch[b.i] + b.ey)) / dt,
    };
  });
  const sensKnown = u.sensSource !== 'assumed';
  samples.forEach((s, n) => {
    if (sensKnown) {
      const v = vel[n];
      if (!v) return;
      const speed = Math.hypot(v.vx, v.vy);
      if (speed < 5) return;
      const lag = (s.ex * v.vx + s.ey * v.vy) / speed;
      lags.push(lag);
      lagMs.push((lag / speed) * 1000);
    } else {
      // Without a sensitivity the target's own speed is unknown; while tracking
      // you move with it, so your movement direction stands in for its direction.
      const f = frames[s.i];
      const b = frames[Math.max(0, s.i - 4)];
      let mx = 0;
      let my = 0;
      for (let k = Math.max(1, s.i - 3); k <= s.i; k++) {
        mx += frames[k].dx;
        my += frames[k].dy;
      }
      const m = Math.hypot(mx, my);
      if (m < 4 || f.t - b.t <= 0) return;
      lags.push((s.ex * mx + s.ey * my) / m);
    }
  });

  // Jitter: error minus its moving average over ±3 samples of the same target.
  const resid: number[] = [];
  samples.forEach((s, n) => {
    const win = samples.slice(Math.max(0, n - 3), n + 4).filter((x) => x.id === s.id && Math.abs(x.i - s.i) <= 3);
    if (win.length < 5) return;
    resid.push(Math.hypot(s.ex - mean(win.map((x) => x.ex)), s.ey - mean(win.map((x) => x.ey))));
  });

  // Reversals: horizontal target velocity changes sign; time until the crosshair follows.
  const reversals: number[] = [];
  const crossV = (i: number) => {
    const j = Math.max(0, i - 3);
    const dt = (frames[i].t - frames[j].t) / 1000;
    return dt > 0 ? (yaw[i] - yaw[j]) / dt : 0;
  };
  // Compare directions only where the speed is clear (> 10°/s), on both sides.
  let lastSign = 0;
  let lastId = -1;
  samples.forEach((s, n) => {
    const v = vel[n];
    if (!sensKnown || !v || Math.abs(v.vx) < 10) return;
    const sign = Math.sign(v.vx);
    if (s.id === lastId && lastSign !== 0 && sign !== lastSign) {
      const t0 = frames[s.i].t;
      for (let i = s.i; i < frames.length && frames[i].t - t0 <= 500; i++) {
        const cv = crossV(i);
        if (Math.sign(cv) === sign && Math.abs(cv) > 10) {
          reversals.push(frames[i].t - t0);
          break;
        }
      }
    }
    lastSign = sign;
    lastId = s.id;
  });

  return {
    onTarget: samples.filter((s) => s.on).length / samples.length,
    lagDeg: mean(lags),
    lagMs: median(lagMs),
    jitterDeg: rms(resid),
    errX: rms(samples.map((s) => s.ex)),
    errY: rms(samples.map((s) => s.ey)),
    reversalMs: median(reversals),
    frames: samples.length,
  };
}

// ---- summary --------------------------------------------------------------

export function analyse(frames: readonly AimFrame[], clicks: readonly AimClick[], u: AimUnits, known?: KnownHits): AimAnalysis {
  const start = frames[0]?.t ?? 0;
  const end = frames[frames.length - 1]?.t ?? start;
  const durationMs = Math.max(1, end - start);
  const { downs, held } = clickStats(clicks, end);
  const heldShare = held / durationMs;
  const clickRate = downs / (durationMs / 1000);
  const kind: ScenarioKind =
    heldShare > 0.3 || downs === 0 ? 'tracking' : clickRate >= 0.3 && heldShare < 0.15 ? 'clicking' : 'mixed';

  const shots = kind === 'tracking' ? [] : analyseShots(frames, clicks, u, known);
  const flicks = analyseFlicks(frames, shots, u);
  const tracking = kind === 'clicking' ? null : analyseTracking(frames, clicks, u, heldShare > 0.3);

  const misses = shots.filter((s) => !s.hit);
  const missKinds = Object.fromEntries(MISS_KINDS.map((k) => [k, 0])) as Record<MissKind, number>;
  for (const m of misses) if (m.kind) missKinds[m.kind]++;

  const med = (xs: number[]) => median(xs);
  return {
    shots,
    flicks,
    summary: {
      kind,
      durationMs,
      fps: frames.length / (durationMs / 1000),
      shots: shots.length,
      hits: shots.length - misses.length,
      calibrated: calibratable(shots.length, known),
      missKinds,
      // Miss position relative to the target = -(target relative to crosshair).
      biasX: -mean(misses.map((m) => m.errX)),
      biasY: -mean(misses.map((m) => m.errY)),
      missRadii: med(misses.map((m) => m.errRadii)),
      flicks: flicks.length
        ? {
            count: flicks.length,
            reactionMs: med(flicks.flatMap((f) => (f.reactionMs === null ? [] : [f.reactionMs]))),
            flickMs: med(flicks.map((f) => f.flickMs)),
            peakSpeed: med(flicks.map((f) => f.peakSpeed)),
            corrections: mean(flicks.map((f) => f.corrections)),
            settleMs: med(flicks.flatMap((f) => (f.settleMs === null ? [] : [f.settleMs]))),
          }
        : null,
      tracking,
      units: { hfov: u.hfov, fovAssumed: u.fovAssumed, degPerCount: u.degPerCount, sensSource: u.sensSource },
    },
  };
}

// ---- findings -------------------------------------------------------------

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Plain-language findings from a summary, most important first. */
export function findings(s: AimSummary): string[] {
  const out: string[] = [];
  const misses = s.shots - s.hits;
  if (s.shots >= 10 && misses >= 5) {
    const sorted = MISS_KINDS.map((k) => [k, s.missKinds[k]] as const).sort((a, b) => b[1] - a[1]);
    const [top, n] = sorted[0];
    const share = n / misses;
    if (share >= 0.35) {
      const advice: Record<MissKind, string> = {
        overshoot: 'slow down the end of each flick, or try a slightly lower sensitivity',
        undershoot: 'commit to the full distance; your flicks stop short',
        early: 'let the crosshair arrive before clicking',
        late: 'click as you cross the target rather than after',
        'off-axis': 'aim the flick straight at the target; the error is sideways',
        static: 'make a small correction before clicking when you are just off',
      };
      out.push(`${pct(share)} of your misses are ${MISS_LABELS[top].toLowerCase()}s: ${advice[top]}.`);
    }
    const bias = Math.hypot(s.biasX, s.biasY);
    if (bias > 0.15) {
      const dir =
        Math.abs(s.biasX) > Math.abs(s.biasY) ? (s.biasX > 0 ? 'right of' : 'left of') : s.biasY > 0 ? 'below' : 'above';
      out.push(`Your misses lean ${dir} the target (on average ${bias.toFixed(2)}°).`);
    }
  }
  if (s.flicks && s.flicks.count >= 5) {
    if (s.flicks.corrections !== null && s.flicks.corrections >= 1)
      out.push(
        `Flicks need ${s.flicks.corrections.toFixed(1)} corrections on average: the first movement often doesn't land.`,
      );
    if (s.flicks.reactionMs !== null && s.flicks.reactionMs > 300)
      out.push(`You start moving ${Math.round(s.flicks.reactionMs)} ms after a target appears (median).`);
  }
  const t = s.tracking;
  if (t) {
    if (t.lagMs === null && Math.abs(t.lagDeg) >= 0.3)
      out.push(
        t.lagDeg > 0
          ? `While tracking you trail the target by about ${t.lagDeg.toFixed(1)}°; anticipate its movement more.`
          : `While tracking you run ahead of the target by about ${(-t.lagDeg).toFixed(1)}°.`,
      );
    if (t.lagMs !== null && Math.abs(t.lagMs) >= 15)
      out.push(
        t.lagMs > 0
          ? `While tracking you trail the target by about ${Math.round(t.lagMs)} ms; anticipate its movement more.`
          : `While tracking you run ahead of the target by about ${Math.round(-t.lagMs)} ms.`,
      );
    if (t.errY > t.errX * 1.3 && t.errY > 0.2) out.push('Your vertical tracking error is larger than horizontal.');
    if (t.reversalMs !== null && t.reversalMs > 200)
      out.push(`When the target changes direction you take ${Math.round(t.reversalMs)} ms to follow.`);
    if (t.jitterDeg > 0.25) out.push(`Your tracking is shaky (jitter ${t.jitterDeg.toFixed(2)}°); try a looser grip.`);
  }
  if (s.units.sensSource !== 'settings')
    out.push(
      s.units.sensSource === 'estimated'
        ? 'Sensitivity was estimated from the recording; set it for this game for exact speeds.'
        : 'Sensitivity unknown: speeds are approximate.',
    );
  return out;
}
