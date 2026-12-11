// The overlay drawn on a recording's video: the mouse trail, clicks, tracking-miss
// stretches and their caption. Used by the replay on screen and by video export, so
// an exported video shows exactly what the replay does.
import { MISS_COLORS, MISS_LABELS, TRACK_STATE_COLORS, type AimAnalysis, type TrackMiss, type TrackState } from './analysis';
import { hueSat, indexAt, projectAim, projectDelta, speedColor, trailRange, type Replay as ReplayData } from './replay';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * A stretch of the recording to point out without covering the target (tracking
 * misses): its part of the trail is drawn in `color`, it has a tick on the
 * timeline, and a caption shows while it plays. Times are epoch ms.
 */
export interface ReplaySpan {
  start: number;
  end: number;
  /** Where to jump to, and the tick's position. */
  at: number;
  color: string;
  label: string;
}

/** How long a caption stays after its stretch ends (ms of recording time). */
export const CAPTION_MS = 900;
/** A click on the replay: hits filled, misses as rings; colour is a CSS value. */
export interface ReplayMark {
  t: number;
  hit: boolean;
  color: string;
  /** What the shot was, shown on hover in the shot timeline. */
  label?: string;
}

export function markPath(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

// ---- A recording's marks ----

const deg = (v: number) => `${v.toFixed(2)}°`;

/** One marker per click: hits filled, misses outlined in their kind's colour. */
export const shotMarks = (a: AimAnalysis): ReplayMark[] =>
  a.shots.map((s) => ({
    t: s.t,
    hit: s.hit,
    color: s.hit ? 'var(--hit)' : MISS_COLORS[s.kind ?? 'static'],
    label: `${s.hit ? 'Hit' : MISS_LABELS[s.kind ?? 'static']} · ${deg(Math.hypot(s.errX, s.errY))} off (${s.errRadii.toFixed(1)}r) · ${Math.round(s.speed)}°/s`,
  }));

/** Tracking misses use the click colours for overshoot and undershoot. */
export const TRACK_COLORS = { overshoot: MISS_COLORS.overshoot, undershoot: MISS_COLORS.undershoot, landed: 'var(--hit)' };
/** Flicks (after a dash or to the next target) have their own colours: a different skill from tracking. */
export const FLICK_COLORS = { overshoot: 'var(--flick-over)', undershoot: 'var(--flick-under)', landed: 'var(--hit)' };
const TRACK_LABELS = { overshoot: 'Overshoot', undershoot: 'Undershoot', landed: 'Landed' };

const trackSpan = (m: TrackMiss): ReplaySpan => ({
  start: m.startT,
  end: m.endT,
  at: m.t,
  color: m.group === 'tracking' ? TRACK_COLORS[m.kind] : FLICK_COLORS[m.kind],
  label:
    m.group === 'dash'
      ? `Flick after dash: ${TRACK_LABELS[m.kind].toLowerCase()}`
      : m.group === 'switch'
        ? `Flick to next target: ${TRACK_LABELS[m.kind].toLowerCase()}`
        : TRACK_LABELS[m.kind],
});

/**
 * Trail colour at replay frame `k` outside highlighted stretches: the "On target"
 * colour while tracking on the target (so it can't be mistaken for an overshoot
 * stretch, which is blue too), else shaded by speed.
 */
export const trailColor = (replay: ReplayData, k: number, dark: boolean, col: (v: string) => string, states?: readonly (TrackState | null)[] | null) =>
  states?.[k] === 'on' ? col(TRACK_STATE_COLORS.on) : speedColor(replay.speed[k], dark, hueSat(col('var(--trail)')));

/** Tracking misses are stretches, shown on the trail and timeline rather than as markers. */
export const trackSpans = (a: AimAnalysis): ReplaySpan[] => (a.track?.misses ?? []).map(trackSpan);

/** Each click with its replay frame and time (ms from the start). */
export const shotIndex = (shots: readonly ReplayMark[], replay: ReplayData, start: number) =>
  shots.map((s) => ({ s, i: indexAt(replay, s.t - start), rt: s.t - start }));

/** Trail colour per frame inside a highlighted stretch (null = shaded by speed). */
export function spanColors(spans: readonly ReplaySpan[], replay: ReplayData, start: number): (string | null)[] {
  const out = new Array<string | null>(replay.t.length).fill(null);
  for (const sp of spans) {
    for (let k = indexAt(replay, sp.start - start); k < replay.t.length && replay.t[k] <= sp.end - start; k++) out[k] = sp.color;
  }
  return out;
}

/** The caption at epoch ms `now`: the latest stretch that has started, while it plays and fading after. */
export function captionAt(spans: readonly ReplaySpan[], now: number): { span: ReplaySpan; opacity: number } | null {
  let best: ReplaySpan | null = null;
  for (const sp of spans) if (sp.start <= now && now <= sp.end + CAPTION_MS && (!best || sp.start > best.start)) best = sp;
  if (!best) return null;
  return { span: best, opacity: now <= best.end ? 1 : Math.max(0, 1 - (now - best.end) / CAPTION_MS) };
}

/** A CSS value, with `var(--x)` read from the page's theme. */
export function cssVar(el: Element, value: string): string {
  const m = /^var\((--[\w-]+)\)$/.exec(value);
  return m ? getComputedStyle(el).getPropertyValue(m[1]).trim() : value;
}

/**
 * The caption drawn onto the frame (on screen it's an element that can be dragged):
 * a dark label with the stretch's colour and name, at `pos` (shares of the free
 * space, as on screen).
 */
export function drawCaption(ctx: Ctx, w: number, h: number, caption: { span: ReplaySpan; opacity: number }, col: (v: string) => string, pos = { x: 0, y: 0 }) {
  ctx.save();
  ctx.globalAlpha = caption.opacity;
  ctx.font = '500 14px system-ui, "Segoe UI", sans-serif';
  const bw = 14 + 6 + ctx.measureText(caption.span.label).width + 16;
  const bh = 28;
  const x = pos.x * (w - bw);
  const y = pos.y * (h - bh);
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.beginPath();
  ctx.roundRect(x, y, bw, bh, 6);
  ctx.fill();
  ctx.fillStyle = col(caption.span.color);
  ctx.beginPath();
  ctx.roundRect(x + 8, y + bh / 2 - 2, 14, 4, 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(caption.span.label, x + 8 + 14 + 6, y + bh / 2 + 0.5);
  ctx.restore();
}

/** Trail, clicks and detections projected onto the video (crosshair = centre). */
export function drawOverlay(o: {
  ctx: Ctx;
  w: number;
  h: number;
  i: number;
  col: (v: string) => string;
  replay: ReplayData;
  shotIdx: { s: ReplayMark; i: number; rt: number }[];
  time: number;
  trailMs: number;
  focal: number;
  screenW: number;
  showDetections: boolean;
  showMarks: boolean;
  /** Trail colour per frame for highlighted stretches (null = shaded by speed). */
  spanColor: (string | null)[];
  /** Tracking: where the crosshair was relative to the target, per frame (on target colours the trail). */
  states?: readonly (TrackState | null)[] | null;
  /** Clear the canvas first (on screen it's a layer over the video; an export draws onto the frame). */
  clear?: boolean;
}) {
  const { ctx, w, h, i, col, replay, shotIdx, time, trailMs, focal, screenW, showDetections, showMarks, spanColor, states, clear = true } = o;
  const scale = w / Math.max(1, screenW);
  // Detections: offsets measured in the current frame itself.
  const P = (dYaw: number, dPitch: number): [number, number] | null => {
    if (Math.abs(dYaw) > 80 || Math.abs(dPitch) > 80) return null;
    const [x, y] = projectDelta(dYaw, dPitch, focal);
    return [w / 2 + x * scale, h / 2 + y * scale];
  };
  // Past aim directions, seen through the current camera.
  const A = (k: number): [number, number] | null => {
    const p = projectAim(replay.yaw[k], replay.pitch[k], replay.yaw[i], replay.pitch[i], focal);
    return p && [w / 2 + p[0] * scale, h / 2 + p[1] * scale];
  };
  if (clear) ctx.clearRect(0, 0, w, h);
  if (showDetections) {
    ctx.strokeStyle = col('var(--accent)');
    ctx.lineWidth = 2;
    for (const tg of replay.targets[i]) {
      const p = P(tg.rx, tg.ry);
      if (!p) continue;
      ctx.beginPath();
      if (tg.outline) {
        // The target's real outline (degrees around its centre → pixels).
        const px = (d: number) => focal * Math.tan((d * Math.PI) / 180) * scale;
        tg.outline.forEach(([x, y], k) => (k ? ctx.lineTo(p[0] + px(x), p[1] + px(y)) : ctx.moveTo(p[0] + px(x), p[1] + px(y))));
        ctx.closePath();
      } else {
        ctx.arc(p[0], p[1], Math.max(3, focal * Math.tan((tg.r * Math.PI) / 180) * scale), 0, Math.PI * 2);
      }
      ctx.stroke();
    }
  }
  // Trail where the crosshair was, as seen from the current view; outlined to show on any background.
  const [a, b] = trailRange(replay, time, trailMs);
  ctx.lineCap = 'round';
  for (const pass of [0, 1]) {
    for (let k = Math.max(1, a); k <= b; k++) {
      const p0 = A(k - 1);
      const p1 = A(k);
      if (!p0 || !p1) continue;
      const age = 1 - (time - replay.t[k]) / trailMs;
      ctx.globalAlpha = Math.max(0.2, Math.min(1, age));
      const hl = showMarks ? spanColor[k] : null;
      ctx.lineWidth = pass === 0 ? (hl ? 6.5 : 5) : hl ? 4 : 2.5;
      ctx.strokeStyle = pass === 0 ? 'rgba(0,0,0,0.55)' : hl ? col(hl) : trailColor(replay, k, true, col, states);
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  // No crosshair drawn: the game's own is in the video, at the centre.
  if (!showMarks) return;
  for (const { s, i: si, rt } of shotIdx) {
    if (rt > time || time - rt > Math.max(trailMs, 1000)) continue;
    const p = A(si);
    if (!p) continue;
    markPath(ctx, p[0], p[1], s.hit ? 5 : 6);
    ctx.lineWidth = 2.5;
    if (s.hit) {
      ctx.fillStyle = col(s.color);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = col(s.color);
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }
}
