// How the player misses: deterministic measurements on a recording's frames
// (targets relative to the crosshair) and raw mouse movement. No AI involved;
// every number can be traced back to the frames.
import { pxToDeg, type AimUnits } from './geometry';
import { crosshairOn, edgeToCrosshair } from './shape';
import type { KillEvent } from '../types';
import type { AimClick, AimFrame, AimTarget } from './types';
import { plural } from '../format';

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
  /** Share of tracked frames on, behind, ahead of or otherwise off the target (needs a known sensitivity). */
  states?: Record<TrackState, number>;
  /** Target direction changes: reaction time and how far you carried on the old way (medians), times you lost it. */
  turns?: TrackEventStats;
  /** Target dashes: time to catch up and how far it got ahead (medians), times you lost it. */
  dashes?: TrackEventStats;
  /** Tracking misses (off the target, outside dashes): ahead of it = overshoot, behind = undershoot. */
  misses?: Record<TrackMissKind, number>;
  /** The flick after each dash: where it ended, and dash → flick start (median, ms). */
  dashFlicks?: Record<TrackMissKind, number> & { reactionMs: number | null };
  /** Flicks to the next target after a switch (kill, target gone, or another target). */
  switchFlicks?: Record<TrackMissKind, number>;
}

const countKinds = (ms: readonly TrackMiss[]): Record<TrackMissKind, number> => ({
  overshoot: ms.filter((m) => m.kind === 'overshoot').length,
  undershoot: ms.filter((m) => m.kind === 'undershoot').length,
  landed: ms.filter((m) => m.kind === 'landed').length,
});

export interface TrackEventStats {
  count: number;
  followMs: number | null;
  distDeg: number | null;
  lost: number;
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
  /** Shaking, from spikes in the mouse trail. Absent in older summaries. */
  shake?: { shakyMs: number; shakyShare: number; stretches: number } | null;
  units: Pick<AimUnits, 'hfov' | 'fovAssumed' | 'degPerCount' | 'sensSource'>;
}

export interface AimAnalysis {
  summary: AimSummary;
  shots: Shot[];
  flicks: Flick[];
  /** Per-frame states and events for the replay (null when not tracking). */
  track: TrackDetail | null;
  /** Stretches where the mouse trail is full of spikes (shaking). */
  shake: ShakeStretch[];
}

export interface ShakeStretch {
  /** Epoch ms. */
  start: number;
  end: number;
  /** Spikes in it. */
  spikes: number;
}

/** A spike: the trail turns back by at least this much (degrees)... */
const SPIKE_TURN_DEG = 120;
/** ...with the movement on both sides of the turn this short (ms): a quick zig-zag, not following a target that turned. */
const SPIKE_LEG_MS = 150;
/** Movement under this (degrees) per leg is too small to count (a resting mouse). */
const SPIKE_MIN_DEG = 0.03;
/** Shaking: at least this many spikes within SHAKE_SPAN_MS. Normal aim (clicking or tracking) reaches at most about 6 a second; shaking 8 to 23. */
export const SHAKE_SPIKES = 8;
const SHAKE_SPAN_MS = 1000;
/** Stretches closer together than this (ms) are one. */
const SHAKE_GAP_MS = 500;

/**
 * Times of spikes in the mouse trail: places where it turns sharply back
 * after a short, quick movement and leaves just as quickly. Shaking draws
 * them in bursts; following a target that changes direction, or correcting
 * onto a target, turns back only now and then, after a longer movement.
 */
export function trailSpikes(frames: readonly AimFrame[], degPerCount: number): number[] {
  const out: number[] = [];
  type Leg = { x: number; y: number; t0: number; t1: number };
  let leg: Leg | null = null;
  let prev: Leg | null = null;
  const cosTurn = Math.cos((SPIKE_TURN_DEG * Math.PI) / 180);
  for (const f of frames) {
    const vx = f.dx * degPerCount;
    const vy = f.dy * degPerCount;
    if (Math.hypot(vx, vy) < SPIKE_MIN_DEG / 3) continue;
    // Moving more than 90° away from the current leg's direction: the leg ends.
    if (leg && leg.x * vx + leg.y * vy < 0 && Math.hypot(leg.x, leg.y) >= SPIKE_MIN_DEG) {
      if (prev) {
        const cos = (prev.x * leg.x + prev.y * leg.y) / (Math.hypot(prev.x, prev.y) * Math.hypot(leg.x, leg.y));
        if (cos <= cosTurn && leg.t1 - leg.t0 <= SPIKE_LEG_MS && prev.t1 - prev.t0 <= SPIKE_LEG_MS) out.push(leg.t0);
      }
      prev = leg;
      leg = null;
    }
    leg ??= { x: 0, y: 0, t0: f.t, t1: f.t };
    leg.x += vx;
    leg.y += vy;
    leg.t1 = f.t;
  }
  return out;
}

/** Stretches with at least SHAKE_SPIKES spikes in any SHAKE_SPAN_MS. */
export function shakeStretches(spikes: readonly number[]): ShakeStretch[] {
  const out: ShakeStretch[] = [];
  let j = 0;
  for (let i = 0; i < spikes.length; i++) {
    while (j < spikes.length && spikes[j] < spikes[i] + SHAKE_SPAN_MS) j++;
    if (j - i < SHAKE_SPIKES) continue;
    const last = out[out.length - 1];
    if (last && spikes[i] - last.end <= SHAKE_GAP_MS) last.end = Math.max(last.end, spikes[j - 1]);
    else out.push({ start: spikes[i], end: spikes[j - 1], spikes: 0 });
  }
  for (const s of out) s.spikes = spikes.filter((t) => t >= s.start && t <= s.end).length;
  return out;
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
/**
 * Whether the button was already held when the recording began: its first event
 * is a release (the press came before the first target, or before a reload).
 */
const heldAtStart = (clicks: readonly AimClick[]) => clicks.length > 0 && !clicks[0].down;

function clickStats(clicks: readonly AimClick[], start: number, end: number) {
  let downs = 0;
  let held = 0;
  let since: number | null = heldAtStart(clicks) ? start : null;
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
  let down = heldAtStart(clicks);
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
  /** The run's kill log: which clicks killed, so which hit. */
  kills?: readonly KillEvent[];
}

/** A click this close (ms) to a kill's time is the shot that killed. */
const KILL_MATCH_MS = 40;
/** How far apart the game's clock and Hone's may be (ms). */
const KILL_CLOCK_MS = 150;
/** Share of kills that must match a click for the kill log to be trusted. */
const KILL_MATCH_SHARE = 0.7;

/**
 * Mark hits from the kill log: the click at each kill's time hit, and the
 * other clicks at that target missed (unless it took several hits, when the
 * closest of them hit). Returns false, changing nothing, when the log doesn't
 * line up with the clicks.
 */
function hitsFromKills(shots: { t: number; hit: boolean; score: number }[], kills: readonly KillEvent[], totalHits: number): boolean {
  if (!kills.length || !shots.length) return false;
  const times = shots.map((s) => s.t);
  const nearestShot = (t: number) => {
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 && Math.abs(times[lo - 1] - t) < Math.abs(times[lo] - t) ? lo - 1 : lo;
  };
  // The two clocks may differ a little: take the typical gap first.
  const gaps = kills.map((k) => times[nearestShot(k.t)] - k.t).filter((g) => Math.abs(g) <= KILL_CLOCK_MS);
  const offset = median(gaps);
  if (offset === null) return false;
  const matched = kills.map((k) => {
    const n = nearestShot(k.t + offset);
    return Math.abs(times[n] - (k.t + offset)) <= KILL_MATCH_MS ? n : -1;
  });
  if (matched.filter((n) => n >= 0).length < kills.length * KILL_MATCH_SHARE) return false;

  const hit = new Array<boolean>(shots.length).fill(false);
  let from = 0;
  let given = 0;
  kills.forEach((k, j) => {
    const n = matched[j];
    if (n < 0) return;
    hit[n] = true;
    given++;
    // A target that took several hits: the closest earlier clicks at it.
    if (k.hits > 1) {
      const before = shots.map((_, x) => x).filter((x) => x >= from && x < n && !hit[x]);
      before.sort((a, b) => shots[a].score - shots[b].score).slice(0, k.hits - 1).forEach((x) => ((hit[x] = true), given++));
    }
    from = n + 1;
  });
  // Hits on a target not killed before the end.
  const left = totalHits - given;
  if (left > 0) {
    const after = shots.map((_, x) => x).filter((x) => x >= from && !hit[x]);
    after.sort((a, b) => shots[a].score - shots[b].score).slice(0, left).forEach((x) => (hit[x] = true));
  }
  shots.forEach((s, x) => (s.hit = hit[x]));
  return true;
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
  // The game knows which clicks hit. Best: its kill log says when each target
  // died, so which click killed it. Else, when Hone saw about as many shots,
  // the clicks closest to their target are the hits, as many as the game
  // counted. Both correct targets that look bigger than they are (glow).
  if (known?.kills && hitsFromKills(shots, known.kills, known.hits)) {
    for (const s of shots) s.kind = s.hit ? null : s.missKind;
  } else if (calibratable(shots.length, known)) {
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

/**
 * Where the crosshair is relative to a moving target, per frame: on it, behind it
 * (trailing along its movement), ahead of it (past where it is going), or off it
 * otherwise (the target is still, or the miss is to the side of its movement).
 */
export type TrackState = 'on' | 'behind' | 'ahead' | 'off';
export const TRACK_STATES: readonly TrackState[] = ['on', 'behind', 'ahead', 'off'];
export const TRACK_STATE_LABELS: Record<TrackState, string> = {
  on: 'On target',
  behind: 'Behind',
  ahead: 'Ahead',
  off: 'Off (target still, or to the side)',
};
/** CSS colour per state (tokens in index.css; always shown with a label). */
export const TRACK_STATE_COLORS: Record<TrackState, string> = {
  on: 'var(--hit)',
  behind: 'var(--miss-2)',
  ahead: 'var(--miss-1)',
  off: 'var(--ink-3)',
};

/** Something the target did that you had to react to. */
export type TrackEventKind = 'turn' | 'dash';

/**
 * Overshoot and undershoot in tracking, in groups that are different skills:
 * - tracking: a stretch off the target while it isn't dashing, by whether you
 *   were mostly ahead of it (overshoot) or behind it (undershoot);
 * - dash: the flick you make after the target dashes, by where it ended: past
 *   the target (overshoot), short of it (undershoot) or on it (landed);
 * - switch: the flick to the next target after the one you were on stopped
 *   being yours (it died, vanished, or you went for another), judged the same way.
 */
export type TrackGroup = 'tracking' | 'dash' | 'switch';
export type TrackMissKind = 'overshoot' | 'undershoot' | 'landed';

export interface TrackMiss {
  group: TrackGroup;
  /** 'landed' only for flicks (dash and switch). */
  kind: TrackMissKind;
  /** Where the replay marks it: tracking, the largest error; dash, where the flick ended. */
  t: number;
  startT: number;
  endT: number;
  /** How far outside the target's edge, degrees (0 when landed). */
  distDeg: number;
  /** Flicks: dash or switch → flick start, ms (0 if you were already moving that way). */
  reactionMs?: number;
}

export interface TrackEvent {
  kind: TrackEventKind;
  targetId: number;
  /** When the target turned or dashed. */
  t: number;
  /** Where the replay marks it: turn, where you stopped carrying on; dash, where it was furthest ahead. */
  markT: number;
  /**
   * Turn: time until your crosshair moved the target's new way (reaction), ms.
   * Dash: time until you were back on the target, ms. Null if not within the window.
   */
  followMs: number | null;
  /** Turn: how far your crosshair carried on the old way. Dash: how far the target got ahead of you. Degrees. */
  distDeg: number;
  /** Time off the target in the EVENT_MS after it, ms. */
  lostMs: number;
  /** You were on the target when it happened and then off it at least LOST_MS. */
  lost: boolean;
}

/** Per-frame states (null = no target or not tracking), events and misses, for the replay. */
export interface TrackDetail {
  states: (TrackState | null)[];
  events: TrackEvent[];
  misses: TrackMiss[];
}

/** Below this target speed (deg/s) there is no "behind" or "ahead". */
const STATE_MIN_SPEED = 8;
/** A miss mostly to the side of the target's movement is "off", not behind/ahead. */
const STATE_SIDE = 0.25;
/** A turn: the target's direction reverses (> 90°), moving at least this fast (deg/s) both ways. */
const TURN_MIN_SPEED = 10;
/** Samples to look back for where a turn really happened (its velocity spans 4 frames). */
const TURN_LOOKBACK = 8;
/** Jitter counts only frames with the crosshair within this far outside the target's edge (degrees). */
const JITTER_NEAR_DEG = 1;
/** Turns closer together than this (ms) are one (detection jitter). */
const TURN_GAP_MS = 150;
/** A dash: the target speeds up to at least this (deg/s) and DASH_FACTOR× its speed DASH_BEFORE_MS before. */
const DASH_MIN_SPEED = 60;
const DASH_FACTOR = 2.5;
const DASH_BEFORE_MS = 150;
const DASH_GAP_MS = 400;
/** How long after a turn to look for you following it (ms). */
const FOLLOW_MS = 500;
/** How long after a dash to look for you catching up (ms). */
const CATCH_MS = 1000;
/** Window after an event for the distance and time off target (ms). */
const EVENT_MS = 400;
/** On the target this soon before an event counts as being on it when it happened (ms). */
const WAS_ON_MS = 150;
/** Off the target at least this long (ms) after it, having been on it, is losing it. */
const LOST_MS = 100;
/** A turn this soon before a dash (ms) is part of the dash. */
const TURN_INTO_DASH_MS = 200;
/** A tracking miss: off the target at least this long (ms), outside dashes. */
const MISS_MIN_MS = 150;
/** A tracking miss is typed by how you came off the target: its first part (ms). */
const MISS_ONSET_MS = 100;
/**
 * Overshoot needs at least this share of the error growth from the target moving
 * away. When both move apart about equally (it turned, you carried on), carrying
 * on past it is the mistake: overshoot.
 */
const MISS_OVERSHOOT_RATIO = 0.75;
/** The flick after a dash: the fastest movement from just before it to this long after (ms). */
const FLICK_SEARCH_MS = 600;
/** A flick is at least this fast (deg/s); slower is just tracking on. */
const FLICK_MIN_SPEED = 60;
/** A flick ends when your speed drops below this share of its peak, or rises again. */
const FLICK_END = 0.25;
/**
 * A new nearest target within this many of its radii (and at least SAME_TARGET_DEG)
 * of the old one is the same target, seen under a new id (detection), not a switch.
 */
const SAME_TARGET_RADII = 1.5;
const SAME_TARGET_DEG = 1;
/** Switches closer together than this (ms) are one (the nearest target flipping while you move). */
const SWITCH_GAP_MS = 300;
/** The flick to the next target may start this long (ms) before it becomes the nearest one. */
const SWITCH_LEAD_MS = 300;
/**
 * A flick is marked (coloured) only from where it came near its target: within
 * this many of the target's radii of its edge, at least FLICK_NEAR_DEG. The trip
 * there is just moving. If it never came near, its last FLICK_TAIL_MS.
 */
const FLICK_NEAR_RADII = 3;
const FLICK_NEAR_DEG = 2;
const FLICK_TAIL_MS = 100;

export function analyseTracking(
  frames: readonly AimFrame[],
  clicks: readonly AimClick[],
  u: AimUnits,
  onlyWhileHeld: boolean,
): TrackingStats | null {
  return trackingCore(frames, clicks, u, onlyWhileHeld)?.stats ?? null;
}

/**
 * Moments the nearest target became a different one: the one you were on died,
 * vanished or you went for another. Not when the same target got a new id (it
 * stayed in place), and one per SWITCH_GAP_MS (the nearest one flips while you
 * move between two). Each is when and which target is the new one.
 */
export function targetSwitches(
  frames: readonly AimFrame[],
  samples: readonly { i: number; id: number; ex: number; ey: number }[],
  yaw: readonly number[],
  pitch: readonly number[],
  deg: (px: number) => number,
): { t: number; id: number }[] {
  const out: { t: number; id: number }[] = [];
  for (let n = 1; n < samples.length; n++) {
    const s = samples[n];
    const p = samples[n - 1];
    if (s.id === p.id) continue;
    // Where each target was, in view angles (crosshair + offset).
    const jump = Math.hypot(yaw[s.i] + s.ex - (yaw[p.i] + p.ex), pitch[s.i] + s.ey - (pitch[p.i] + p.ey));
    const r = deg(frames[p.i].targets.find((x) => x.id === p.id)?.r ?? 0);
    if (jump < Math.max(SAME_TARGET_DEG, r * SAME_TARGET_RADII)) continue;
    const t = frames[s.i].t;
    const last = out[out.length - 1];
    if (last && t - last.t < SWITCH_GAP_MS) last.id = s.id;
    else out.push({ t, id: s.id });
  }
  return out;
}

function trackingCore(
  frames: readonly AimFrame[],
  clicks: readonly AimClick[],
  u: AimUnits,
  onlyWhileHeld: boolean,
): { stats: TrackingStats; detail: TrackDetail } | null {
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
  const tracking = (t: number) => !onlyWhileHeld || heldAt(clicks, t);
  type Sample = { i: number; id: number; ex: number; ey: number; on: boolean };
  const samples: Sample[] = [];
  // How far outside the nearest target's edge the crosshair is, and the target
  // relative to the crosshair, per frame, degrees.
  const outside = new Array<number>(frames.length).fill(0);
  const errX = new Array<number>(frames.length).fill(0);
  const errY = new Array<number>(frames.length).fill(0);
  frames.forEach((f, i) => {
    if (!tracking(f.t)) return;
    const tg = nearest(f.targets);
    if (!tg) return;
    outside[i] = Math.max(0, deg(Math.hypot(tg.x, tg.y)) - deg(edgeToCrosshair(tg)));
    errX[i] = deg(tg.x);
    errY[i] = deg(tg.y);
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
  // Without a sensitivity the target's own movement is unknown (the crosshair's
  // part of it is mis-scaled): no behind/ahead or events then.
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
      // While tracking you move with the target, so your movement direction
      // stands in for its direction.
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

  // Jitter: error minus its moving average over ±3 samples of the same target,
  // only while on or close to the target. Flicks to a target that moved or
  // reappeared (reactive scenarios) accelerate hard and would read as wobble.
  const wobble: { t: number; deg: number }[] = [];
  samples.forEach((s, n) => {
    const win = samples.slice(Math.max(0, n - 3), n + 4).filter((x) => x.id === s.id && Math.abs(x.i - s.i) <= 3);
    if (win.length < 5 || win.some((x) => outside[x.i] > JITTER_NEAR_DEG)) return;
    wobble.push({ t: frames[s.i].t, deg: Math.hypot(yaw[s.i] - mean(win.map((x) => yaw[x.i])), pitch[s.i] - mean(win.map((x) => pitch[x.i]))) });
  });

  // Behind / ahead / on / off per frame.
  const states: (TrackState | null)[] = new Array<TrackState | null>(frames.length).fill(null);
  samples.forEach((s, n) => {
    if (s.on) {
      states[s.i] = 'on';
      return;
    }
    const v = sensKnown ? vel[n] : null;
    const speed = v ? Math.hypot(v.vx, v.vy) : 0;
    if (!v || speed < STATE_MIN_SPEED) {
      states[s.i] = 'off';
      return;
    }
    // Target relative to the crosshair, along the target's movement (+ = it is ahead of you).
    const along = (s.ex * v.vx + s.ey * v.vy) / speed;
    states[s.i] =
      Math.abs(along) < Math.max(0.3, STATE_SIDE * Math.hypot(s.ex, s.ey)) ? 'off' : along > 0 ? 'behind' : 'ahead';
  });

  // Turns and dashes, and how you dealt with each.
  const events: TrackEvent[] = [];
  const onAt = (i: number) => states[i] === 'on';
  const measure = (kind: TrackEventKind, n: number, oldDir: [number, number], dir: [number, number]): TrackEvent => {
    let s = samples[n];
    if (kind === 'turn') {
      // The velocity spans a few frames, so the turn is seen late: it happened
      // where the target was furthest along its old direction.
      const along = (x: Sample) => (yaw[x.i] + x.ex) * oldDir[0] + (pitch[x.i] + x.ey) * oldDir[1];
      for (let k = n - 1; k >= Math.max(0, n - TURN_LOOKBACK); k--) {
        const x = samples[k];
        if (x.id !== s.id) break;
        if (along(x) > along(s)) s = x;
      }
    }
    const t0 = frames[s.i].t;
    let wasOn = false;
    for (let j = s.i; j >= 0 && t0 - frames[j].t <= WAS_ON_MS; j--) if (onAt(j)) wasOn = true;
    let followMs: number | null = null;
    let dist = 0;
    let markT = t0;
    let lostMs = 0;
    const until = kind === 'turn' ? EVENT_MS : Math.max(EVENT_MS, CATCH_MS);
    for (let j = s.i + 1; j < frames.length && frames[j].t - t0 <= until; j++) {
      const f = frames[j];
      if (!tracking(f.t)) continue;
      const inWindow = f.t - t0 <= EVENT_MS;
      const tg = f.targets.find((x) => x.id === s.id) ?? nearest(f.targets);
      const on = !!tg && crosshairOn(tg);
      if (inWindow && !on) lostMs += f.t - frames[j - 1].t;
      if (kind === 'turn') {
        // Your own movement the old way since the turn.
        const d = (yaw[j] - yaw[s.i]) * oldDir[0] + (pitch[j] - pitch[s.i]) * oldDir[1];
        if (d > dist) {
          dist = d;
          markT = f.t;
        }
        if (followMs === null && f.t - t0 <= FOLLOW_MS) {
          const dt = (f.t - frames[j - 1].t) / 1000;
          const cv = dt > 0 ? ((yaw[j] - yaw[j - 1]) * dir[0] + (pitch[j] - pitch[j - 1]) * dir[1]) / dt : 0;
          if (cv > 10) followMs = f.t - t0;
        }
      } else {
        if (tg && inWindow) {
          const d = deg(tg.x) * dir[0] + deg(tg.y) * dir[1];
          if (d > dist) {
            dist = d;
            markT = f.t;
          }
        }
        if (followMs === null && on && f.t - t0 > 2 * LOST_MS) followMs = f.t - t0;
      }
    }
    return { kind, targetId: s.id, t: t0, markT, followMs, distDeg: dist, lostMs, lost: wasOn && lostMs >= LOST_MS };
  };
  if (sensKnown) {
    let lastDir: [number, number] | null = null;
    let lastId = -1;
    let lastTurn = -Infinity;
    let lastDash = -Infinity;
    let back = 0; // sample about DASH_BEFORE_MS earlier
    samples.forEach((s, n) => {
      const t0 = frames[s.i].t;
      while (back < n && frames[samples[back + 1].i].t <= t0 - DASH_BEFORE_MS) back++;
      if (s.id !== lastId) {
        lastDir = null;
        lastId = s.id;
      }
      const v = vel[n];
      if (!v) return;
      const speed = Math.hypot(v.vx, v.vy);
      if (speed < TURN_MIN_SPEED) return;
      const dir: [number, number] = [v.vx / speed, v.vy / speed];
      const b = samples[back];
      const bv = vel[back];
      const before = b && b.id === s.id && bv ? Math.hypot(bv.vx, bv.vy) : null;
      if (speed >= DASH_MIN_SPEED && before !== null && speed >= before * DASH_FACTOR) {
        if (t0 - lastDash >= DASH_GAP_MS) {
          // A turn just before is the start of this dash.
          const prev = events[events.length - 1];
          if (prev?.kind === 'turn' && t0 - prev.t <= TURN_INTO_DASH_MS) events.pop();
          events.push(measure('dash', n, dir, dir));
          lastDash = t0;
        }
      } else if (lastDir && dir[0] * lastDir[0] + dir[1] * lastDir[1] < 0) {
        if (t0 - lastTurn >= TURN_GAP_MS && t0 - lastDash >= DASH_GAP_MS) events.push(measure('turn', n, lastDir, dir));
        lastTurn = t0;
      }
      lastDir = dir;
    });
  }

  const misses: TrackMiss[] = [];
  const sp = speeds(frames, u.degPerCount);
  // Stretches that are flicks, not tracking (dash or switch → back on a target): not tracking misses.
  const windows: [number, number][] = [];
  /**
   * The fastest movement from `from` to `t0 + FLICK_SEARCH_MS`, judged where it
   * ended against target `id`: landed on it, short of it or past it. Adds the
   * miss (or landing) and the window it covers, until `catchT` at least.
   */
  const flick = (group: 'dash' | 'switch', t0: number, from: number, id: number, catchT: number) => {
    let p = -1;
    for (let j = frameAt(frames, from); j < frames.length && frames[j].t <= t0 + FLICK_SEARCH_MS; j++) if (p < 0 || sp[j] > sp[p]) p = j;
    let start = t0 - 50;
    let until = catchT;
    if (p >= 0 && sp[p] >= FLICK_MIN_SPEED) {
      let a = p;
      while (a > 0 && sp[a - 1] <= sp[a] && sp[a - 1] >= sp[p] * FLICK_END) a--;
      let b = p;
      while (b + 1 < frames.length && sp[b + 1] <= sp[b] && sp[b] >= sp[p] * FLICK_END) b++;
      const f = frames[b];
      const tg = f.targets.find((x) => x.id === id) ?? nearest(f.targets);
      const dx = yaw[b] - yaw[a];
      const dy = pitch[b] - pitch[a];
      const m = Math.hypot(dx, dy);
      if (tg && m > 0 && tracking(f.t)) {
        // Target relative to where the flick ended, along the flick (+ = still in front of it).
        const along = (deg(tg.x) * dx + deg(tg.y) * dy) / m;
        const kind: TrackMissKind = crosshairOn(tg) ? 'landed' : along > 0 ? 'undershoot' : 'overshoot';
        // Where the flick came near the target (the part that's marked).
        let near = b;
        while (near > a && frames[b].t - frames[near - 1].t <= FLICK_TAIL_MS) near--;
        for (let j = a; j <= b; j++) {
          const g = frames[j].targets.find((x) => x.id === tg.id);
          if (!g) continue;
          const edgeDeg = deg(edgeToCrosshair(g));
          if (deg(Math.hypot(g.x, g.y)) - edgeDeg <= Math.max(FLICK_NEAR_DEG, edgeDeg * FLICK_NEAR_RADII)) {
            near = Math.min(near, j);
            break;
          }
        }
        misses.push({
          group,
          kind,
          t: f.t,
          startT: frames[near].t,
          endT: f.t,
          distDeg: kind === 'landed' ? 0 : outside[b],
          reactionMs: Math.max(0, frames[a].t - t0),
        });
        start = Math.min(start, frames[a].t);
        // Correcting a flick that missed is part of it: until you're on the target after it.
        let back = f.t;
        for (let j = b; j < frames.length && frames[j].t - f.t <= CATCH_MS; j++) {
          const g = frames[j].targets.find((x) => x.id === id);
          back = frames[j].t;
          if (g && crosshairOn(g)) break;
        }
        until = Math.max(until, back);
      }
    }
    windows.push([start, until]);
  };
  // Dashes: the flick you make to get back onto the target, and where it ended.
  for (const e of events) if (e.kind === 'dash') flick('dash', e.t, e.t - 50, e.targetId, e.followMs !== null ? e.t + e.followMs : e.t + CATCH_MS);
  // Switches: the target you were on stopped being yours (it died, vanished, or you
  // went for another). Getting to the next one is a flick, not falling behind.
  for (const sw of targetSwitches(frames, samples, yaw, pitch, deg)) {
    // Until you're on the new target (or CATCH_MS without).
    let catchT = sw.t + CATCH_MS;
    for (let j = frameAt(frames, sw.t); j < frames.length && frames[j].t <= sw.t + CATCH_MS; j++) {
      const tg = frames[j].targets.find((x) => x.id === sw.id);
      if (tg && crosshairOn(tg)) {
        catchT = frames[j].t;
        break;
      }
    }
    flick('switch', sw.t, sw.t - SWITCH_LEAD_MS, sw.id, catchT);
  }
  windows.sort((a, b) => a[0] - b[0]);
  // Tracking: each stretch off the target outside dashes, by how you came off it:
  // your crosshair moving away from the target (went past it) = overshoot, the
  // target moving away from you (didn't keep up) = undershoot. View angles, frame
  // by frame: the crosshair's from the mouse, the target's = crosshair + offset.
  let w = 0;
  const inDash = (t: number) => {
    while (w < windows.length && windows[w][1] < t) w++;
    return w < windows.length && windows[w][0] <= t;
  };
  let run: number[] = [];
  const closeRun = () => {
    if (run.length > 1 && frames[run[run.length - 1]].t - frames[run[0]].t >= MISS_MIN_MS) {
      let over = 0;
      let under = 0;
      const t0 = frames[run[0]].t;
      // From the frame before the stretch (still on the target), if there is one.
      const from = run[0] > 0 && states[run[0] - 1] === 'on' ? run[0] - 1 : run[0];
      for (let i = from + 1; i <= run[run.length - 1] && frames[i].t - t0 <= MISS_ONSET_MS; i++) {
        const n = Math.hypot(errX[i], errY[i]);
        if (n < 1e-6 || states[i] === null) continue;
        const ux = errX[i] / n; // towards the target
        const uy = errY[i] / n;
        const dcx = yaw[i] - yaw[i - 1];
        const dcy = pitch[i] - pitch[i - 1];
        over += Math.max(0, -(ux * dcx + uy * dcy));
        under += Math.max(0, ux * (dcx + errX[i] - errX[i - 1]) + uy * (dcy + errY[i] - errY[i - 1]));
      }
      {
        const peak = run.reduce((x, i) => (outside[i] > outside[x] ? i : x), run[0]);
        misses.push({
          group: 'tracking',
          kind: over >= under * MISS_OVERSHOOT_RATIO ? 'overshoot' : 'undershoot',
          t: frames[peak].t,
          startT: frames[run[0]].t,
          endT: frames[run[run.length - 1]].t,
          distDeg: outside[peak],
        });
      }
    }
    run = [];
  };
  frames.forEach((f, i) => {
    const st = states[i];
    if (st === null || st === 'on' || inDash(f.t)) closeRun();
    else run.push(i);
  });
  closeRun();
  misses.sort((a, b) => a.t - b.t);
  // During a flick (after a dash, or to the next target) you're moving to a
  // target, not tracking one: not behind or ahead of it.
  w = 0;
  frames.forEach((f, i) => {
    if ((states[i] === 'behind' || states[i] === 'ahead') && inDash(f.t)) states[i] = 'off';
  });

  const shares = Object.fromEntries(TRACK_STATES.map((k) => [k, 0])) as Record<TrackState, number>;
  for (const s of samples) shares[states[s.i] ?? 'off'] += 1 / samples.length;
  const sumUp = (kind: TrackEventKind) => {
    const es = events.filter((e) => e.kind === kind);
    return {
      count: es.length,
      followMs: median(es.flatMap((e) => (e.followMs === null ? [] : [e.followMs]))),
      distDeg: median(es.map((e) => e.distDeg)),
      lost: es.filter((e) => e.lost).length,
    };
  };
  const turns = sumUp('turn');

  return {
    stats: {
      onTarget: samples.filter((s) => s.on).length / samples.length,
      lagDeg: mean(lags),
      lagMs: median(lagMs),
      jitterDeg: median(wobble.map((w) => w.deg)) ?? 0,
      errX: rms(samples.map((s) => s.ex)),
      errY: rms(samples.map((s) => s.ey)),
      reversalMs: turns.followMs,
      frames: samples.length,
      ...(sensKnown
        ? {
            states: shares,
            turns,
            dashes: sumUp('dash'),
            misses: countKinds(misses.filter((m) => m.group === 'tracking')),
            dashFlicks: {
              ...countKinds(misses.filter((m) => m.group === 'dash')),
              reactionMs: median(misses.flatMap((m) => (m.group === 'dash' && m.reactionMs !== undefined ? [m.reactionMs] : []))),
            },
            switchFlicks: countKinds(misses.filter((m) => m.group === 'switch')),
          }
        : {}),
    },
    detail: { states, events, misses },
  };
}

// ---- summary --------------------------------------------------------------

export function analyse(frames: readonly AimFrame[], clicks: readonly AimClick[], u: AimUnits, known?: KnownHits): AimAnalysis {
  const start = frames[0]?.t ?? 0;
  const end = frames[frames.length - 1]?.t ?? start;
  const durationMs = Math.max(1, end - start);
  const { downs, held } = clickStats(clicks, start, end);
  const heldShare = held / durationMs;
  const clickRate = downs / (durationMs / 1000);
  const kind: ScenarioKind =
    heldShare > 0.3 || downs === 0 ? 'tracking' : clickRate >= 0.3 && heldShare < 0.15 ? 'clicking' : 'mixed';

  const shots = kind === 'tracking' ? [] : analyseShots(frames, clicks, u, known);
  const flicks = analyseFlicks(frames, shots, u);
  const core = kind === 'clicking' ? null : trackingCore(frames, clicks, u, heldShare > 0.3);
  const shake = shakeStretches(trailSpikes(frames, u.degPerCount));
  const shakyMs = shake.reduce((a, s) => a + (s.end - s.start), 0);
  const tracking = core?.stats ?? null;

  const misses = shots.filter((s) => !s.hit);
  const missKinds = Object.fromEntries(MISS_KINDS.map((k) => [k, 0])) as Record<MissKind, number>;
  for (const m of misses) if (m.kind) missKinds[m.kind]++;

  const med = (xs: number[]) => median(xs);
  return {
    shots,
    flicks,
    // Behind/ahead and events only for pure tracking: between clicks you aren't tracking.
    track: kind === 'tracking' ? (core?.detail ?? null) : null,
    shake,
    summary: {
      kind,
      durationMs,
      fps: frames.length / (durationMs / 1000),
      shots: shots.length,
      hits: shots.length - misses.length,
      calibrated: !!known?.kills?.length || calibratable(shots.length, known),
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
      shake: { shakyMs, shakyShare: shakyMs / durationMs, stretches: shake.length },
      units: { hfov: u.hfov, fovAssumed: u.fovAssumed, degPerCount: u.degPerCount, sensSource: u.sensSource },
    },
  };
}

// ---- findings -------------------------------------------------------------

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * One observation about a recording, with a stable id so the same problem can be
 * spotted across recordings (see `src/lib/advice.ts`). `group` joins ids that
 * describe the same problem measured two ways; `value` is the measurement.
 */
export interface Check {
  id: CheckId;
  group: string;
  text: string;
  value: number;
}

export type CheckId =
  | `miss-${MissKind}`
  | 'lean-left'
  | 'lean-right'
  | 'lean-above'
  | 'lean-below'
  | 'slow-reaction'
  | 'trails-deg'
  | 'trails-ms'
  | 'leads-deg'
  | 'leads-ms'
  | 'vertical-tracking'
  | 'behind-target'
  | 'ahead-of-target'
  | 'tracking-overshoot'
  | 'tracking-undershoot'
  | 'slow-turns'
  | 'dash-flicks'
  | 'shaky-tracking'
  | 'shaky-clicking';

/** Shaky: shaking at least this share of the recording. */
const SHAKE_SHARE = 0.1;

const MISS_ADVICE: Record<MissKind, string> = {
  overshoot: 'slow down the end of each flick',
  undershoot: 'commit to the full distance; your flicks stop short',
  early: 'let the crosshair arrive before clicking',
  late: 'click as you cross the target rather than after',
  'off-axis': 'aim the flick straight at the target; the error is sideways',
  static: 'make a small correction before clicking when you are just off',
};

/** Observations about how the player aims in one recording, most important first. */
export function checks(s: AimSummary): Check[] {
  const out: Check[] = [];
  const add = (id: CheckId, text: string, value: number, group: string = id) => out.push({ id, group, text, value });
  const misses = s.shots - s.hits;
  if (s.shots >= 10 && misses >= 5) {
    const sorted = MISS_KINDS.map((k) => [k, s.missKinds[k]] as const).sort((a, b) => b[1] - a[1]);
    const [top, n] = sorted[0];
    const share = n / misses;
    if (share >= 0.35) add(`miss-${top}`, `${pct(share)} of your misses are ${MISS_LABELS[top].toLowerCase()}s: ${MISS_ADVICE[top]}.`, share);
    const bias = Math.hypot(s.biasX, s.biasY);
    if (bias > 0.15) {
      const side = Math.abs(s.biasX) > Math.abs(s.biasY) ? (s.biasX > 0 ? 'right' : 'left') : s.biasY > 0 ? 'below' : 'above';
      const dir = side === 'right' || side === 'left' ? `${side} of` : side;
      add(`lean-${side}`, `Your misses lean ${dir} the target (on average ${bias.toFixed(2)}°).`, bias);
    }
  }
  if (s.flicks && s.flicks.count >= 5 && s.flicks.reactionMs !== null && s.flicks.reactionMs > 300)
    add('slow-reaction', `You start moving ${Math.round(s.flicks.reactionMs)} ms after a target appears (median).`, s.flicks.reactionMs);
  const t = s.tracking;
  if (t) {
    if (t.lagMs === null && Math.abs(t.lagDeg) >= 0.3)
      if (t.lagDeg > 0) add('trails-deg', `While tracking you trail the target by about ${t.lagDeg.toFixed(1)}°; anticipate its movement more.`, t.lagDeg, 'trails');
      else add('leads-deg', `While tracking you run ahead of the target by about ${(-t.lagDeg).toFixed(1)}°.`, -t.lagDeg, 'leads');
    if (t.lagMs !== null && Math.abs(t.lagMs) >= 15)
      if (t.lagMs > 0) add('trails-ms', `While tracking you trail the target by about ${Math.round(t.lagMs)} ms; anticipate its movement more.`, t.lagMs, 'trails');
      else add('leads-ms', `While tracking you run ahead of the target by about ${Math.round(-t.lagMs)} ms.`, -t.lagMs, 'leads');
    if (t.errY > t.errX * 1.3 && t.errY > 0.2) add('vertical-tracking', 'Your vertical tracking error is larger than horizontal.', t.errY / t.errX);
    const st = t.states;
    if (st && st.behind >= 0.2 && st.behind >= st.ahead * 2)
      add('behind-target', `You are behind the target ${pct(st.behind)} of the time and ahead of it ${pct(st.ahead)}: keep up with it, or aim a little ahead.`, st.behind, 'trails');
    else if (st && st.ahead >= 0.15 && st.ahead >= st.behind)
      add('ahead-of-target', `You are ahead of the target ${pct(st.ahead)} of the time (behind ${pct(st.behind)}): you lead it too much.`, st.ahead, 'leads');
    const mi = t.misses;
    const nMiss = mi ? mi.overshoot + mi.undershoot : 0;
    if (mi && nMiss >= 5) {
      if (mi.overshoot / nMiss >= 0.65)
        add(
          'tracking-overshoot',
          `While tracking, ${mi.overshoot} of the ${nMiss} times you came off the target you went past it (overshoot): slow down sooner when it slows or turns.`,
          mi.overshoot / nMiss,
        );
      else if (mi.undershoot / nMiss >= 0.65)
        add(
          'tracking-undershoot',
          `While tracking, ${mi.undershoot} of the ${nMiss} times you came off the target it got away from you (undershoot): match its speed, and react sooner when it speeds up.`,
          mi.undershoot / nMiss,
        );
    }
    if (t.reversalMs !== null && t.reversalMs > 200)
      add('slow-turns', `When the target changes direction you take ${Math.round(t.reversalMs)} ms to follow.`, t.reversalMs);
    const fl = t.dashFlicks;
    const nFl = fl ? fl.overshoot + fl.undershoot + fl.landed : 0;
    if (fl && nFl >= 3 && fl.landed / nFl < 0.6) {
      const worse = fl.overshoot >= fl.undershoot ? 'overshoot' : 'undershoot';
      add(
        'dash-flicks',
        `After a dash your flick lands on the target ${fl.landed} of ${nFl} times; the misses mostly ${worse} (${fl[worse]})` +
          (worse === 'overshoot' ? ': slow the end of the flick.' : ': commit to the full distance.'),
        fl.landed / nFl,
      );
    }
  }
  const sh = s.shake;
  if (sh && sh.shakyShare >= SHAKE_SHARE) {
    const secs = `${Math.round(sh.shakyMs / 1000)} s in ${plural(sh.stretches, 'stretch', 'stretches')}`;
    if (s.kind === 'tracking') add('shaky-tracking', `Your aim shakes ${pct(sh.shakyShare)} of the time (${secs}); try a looser grip.`, sh.shakyShare);
    else add('shaky-clicking', `Your aim shakes ${pct(sh.shakyShare)} of the time (${secs}); settle before you click.`, sh.shakyShare);
  }
  return out;
}

/** Plain-language findings from a summary, most important first. */
export function findings(s: AimSummary): string[] {
  const out = checks(s).map((c) => c.text);
  if (s.units.sensSource !== 'settings')
    out.push(
      s.units.sensSource === 'estimated'
        ? 'Sensitivity was estimated from the recording; set it for this game for exact speeds.'
        : 'Sensitivity unknown: speeds are approximate.',
    );
  return out;
}
