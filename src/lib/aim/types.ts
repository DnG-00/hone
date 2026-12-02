// Data the desktop app's aim capture produces (see src-tauri/src/aim), and the
// compact form recordings are stored in.

/** A detected target, in screen pixels relative to the crosshair (+x right, +y down). */
export interface AimTarget {
  /** Stable across frames while the target is tracked. */
  id: number;
  x: number;
  y: number;
  r: number;
}

/** One processed capture frame. */
export interface AimFrame {
  /** Wall-clock ms since the Unix epoch. */
  t: number;
  targets: AimTarget[];
  /** Raw mouse counts moved since the previous frame (+y = towards you, view down). */
  dx: number;
  dy: number;
}

export interface AimClick {
  t: number;
  /** true = left button pressed, false = released. */
  down: boolean;
}

/** What `aim_take` returns. */
export interface AimBatch {
  frames: AimFrame[];
  clicks: AimClick[];
  /** Size of the game's client area, px (the crosshair is at its centre). */
  screenW: number;
  screenH: number;
  game: string | null;
}

/** A recording's frames and clicks as typed arrays (compact in IndexedDB). */
export interface AimTrace {
  /** Epoch ms of the first frame; times below are relative to it. */
  start: number;
  t: Float32Array;
  dx: Int32Array;
  dy: Int32Array;
  /** Number of targets per frame. */
  counts: Uint8Array;
  /** id, x, y, r for every target of every frame, in frame order. */
  targets: Float32Array;
  clickT: Float32Array;
  clickDown: Uint8Array;
}

export function encodeTrace(frames: readonly AimFrame[], clicks: readonly AimClick[]): AimTrace {
  const start = frames[0]?.t ?? clicks[0]?.t ?? 0;
  const n = frames.length;
  const total = frames.reduce((s, f) => s + Math.min(f.targets.length, 255), 0);
  const trace: AimTrace = {
    start,
    t: new Float32Array(n),
    dx: new Int32Array(n),
    dy: new Int32Array(n),
    counts: new Uint8Array(n),
    targets: new Float32Array(total * 4),
    clickT: new Float32Array(clicks.length),
    clickDown: new Uint8Array(clicks.length),
  };
  let k = 0;
  frames.forEach((f, i) => {
    trace.t[i] = f.t - start;
    trace.dx[i] = f.dx;
    trace.dy[i] = f.dy;
    const ts = f.targets.slice(0, 255);
    trace.counts[i] = ts.length;
    for (const tg of ts) {
      trace.targets.set([tg.id, tg.x, tg.y, tg.r], k);
      k += 4;
    }
  });
  clicks.forEach((c, i) => {
    trace.clickT[i] = c.t - start;
    trace.clickDown[i] = c.down ? 1 : 0;
  });
  return trace;
}

export function decodeTrace(trace: AimTrace): { frames: AimFrame[]; clicks: AimClick[] } {
  const frames: AimFrame[] = [];
  let k = 0;
  for (let i = 0; i < trace.t.length; i++) {
    const targets: AimTarget[] = [];
    for (let j = 0; j < trace.counts[i]; j++, k += 4) {
      const a = trace.targets;
      targets.push({ id: a[k], x: a[k + 1], y: a[k + 2], r: a[k + 3] });
    }
    frames.push({ t: trace.start + trace.t[i], targets, dx: trace.dx[i], dy: trace.dy[i] });
  }
  const clicks: AimClick[] = Array.from(trace.clickT, (t, i) => ({
    t: trace.start + t,
    down: trace.clickDown[i] === 1,
  }));
  return { frames, clicks };
}

/** Approximate stored size of a trace in bytes. */
export function traceBytes(trace: AimTrace): number {
  return (
    trace.t.byteLength +
    trace.dx.byteLength +
    trace.dy.byteLength +
    trace.counts.byteLength +
    trace.targets.byteLength +
    trace.clickT.byteLength +
    trace.clickDown.byteLength
  );
}
