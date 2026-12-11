// Measuring a recording's video offset in the page (see videoSync.ts for the
// method). Plays a few short stretches of the video, hidden and muted, at normal
// speed (faster would skip frames) and reads a small square at the centre of each
// frame.
import type { ColorRange } from './settings';
import type { AimFrame } from './types';
import { holdVideo, videoSrc } from './videos';
import {
  atEdge,
  bestOffset,
  centreShare,
  colourCandidates,
  learnedOffset,
  onTargetSeries,
  searchRange,
  syncMoments,
  typicalRadius,
  WIDE_RANGE_MS,
  type SyncResult,
} from './videoSync';
import type { VideoRef } from './videoMatch';

/** Stretches looked at. (How far the offset is searched depends on this PC: see `searchRange`.) */
const MOMENTS = 6;
/** Video looked at either side of a moment, beyond the search range (ms). */
const AROUND_MS = 500;
/** Longest wait (ms) for the video to load or seek before giving up. */
const LOAD_MS = 10_000;

/** `p`, or an error once `ms` pass (so a video that never loads can't hang the measurement). */
const within = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} took too long`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });

/** Lowest correlation trusted. */
const MIN_SCORE = 0.5;

/** This PC's recent measured offsets (newest last): its learned delay and search range. */
const DEFAULT_KEY = 'hone.videoOffsets';
const KEEP = 10;

const remembered = (): number[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(DEFAULT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : [];
  } catch {
    return [];
  }
};

/**
 * Offset (ms) a new video starts with: learned from the offsets measured on this
 * PC (Steam's delay depends on the PC and its encoder), else a first guess.
 */
export function defaultVideoOffset(): number {
  return learnedOffset(typeof localStorage === 'undefined' ? [] : remembered());
}

/** Remember a measured offset for `defaultVideoOffset`. */
export function rememberVideoOffset(ms: number): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(DEFAULT_KEY, JSON.stringify([...remembered(), ms].slice(-KEEP)));
}

interface Crop {
  m: number;
  px: Uint8ClampedArray;
}

/**
 * The video offset (ms) that lines the replay up with the video, or null when it
 * can't be told (too few moments, the target colour not found, or no clear match).
 * `colour` is the game's target colour when set (else it is worked out from the video).
 */
export async function measureVideoOffset(
  frames: readonly AimFrame[],
  screenW: number,
  video: VideoRef,
  colour: ColorRange | null,
  signal?: AbortSignal,
): Promise<SyncResult | null> {
  const measured = remembered();
  const prior = video.offset ?? learnedOffset(measured);
  const range = searchRange(measured);
  const res = await measureWithin(frames, screenW, video, colour, prior, range, signal);
  // Narrowed to where this PC's videos usually are, but this one isn't there
  // (e.g. Steam or a driver changed the delay): look again, wide.
  if (range < WIDE_RANGE_MS && (!res || atEdge(res.offset, prior, range)) && !signal?.aborted) {
    return measureWithin(frames, screenW, video, colour, prior, WIDE_RANGE_MS, signal);
  }
  return res;
}

/** The offset searched within `prior` ± `range` (ms). */
async function measureWithin(
  frames: readonly AimFrame[],
  screenW: number,
  video: VideoRef,
  colour: ColorRange | null,
  prior: number,
  range: number,
  signal?: AbortSignal,
): Promise<SyncResult | null> {
  const series = onTargetSeries(frames);
  const moments = syncMoments(series, MOMENTS);
  const radius = typicalRadius(frames);
  if (moments.length < 3 || radius === null) return null;

  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  // Needed to read the pixels: the video comes from another origin (the asset protocol).
  v.crossOrigin = 'anonymous';
  v.src = videoSrc(video.path, video.compressed);
  const release = holdVideo(video.name);
  try {
    await within(
      new Promise<void>((resolve, reject) => {
        v.onloadeddata = () => resolve();
        v.onerror = () => reject(new Error('video failed to load'));
      }),
      LOAD_MS,
      'loading the video',
    );
    const scale = v.videoWidth / screenW;
    // A disk well inside a typical target, but more than the game's own crosshair.
    const r = Math.max(3, Math.min(24, radius * scale * 0.5));
    const size = Math.ceil(r) * 2 + 1;
    const sx = Math.round(v.videoWidth / 2 - size / 2);
    const sy = Math.round(v.videoHeight / 2 - size / 2);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

    // Stretches of the video (s), merged where they overlap.
    const half = (range + AROUND_MS) / 1000;
    const stretches: [number, number][] = [];
    for (const t of moments) {
      const m = (t - video.start - prior) / 1000;
      const a = Math.max(0, m - half);
      const b = Math.min(v.duration, m + half);
      if (b <= a) continue;
      const last = stretches[stretches.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else stretches.push([a, b]);
    }

    const crops: Crop[] = [];
    for (const [a, b] of stretches) {
      if (signal?.aborted) return null;
      crops.push(...(await readStretch(v, a, b, ctx, sx, sy, size, signal)));
    }
    if (crops.length < 30) return null;

    const colours = colour ? [colour] : colourCandidates(crops.map((c) => c.px));
    let best: SyncResult | null = null;
    for (const c of colours) {
      const samples = crops.map((cr) => ({ m: cr.m, share: centreShare(cr.px, size, r, c) }));
      const res = bestOffset(series, samples, video.start, { min: prior - range, max: prior + range });
      if (res && (!best || res.score > best.score)) best = res;
    }
    return best && best.score >= MIN_SCORE ? best : null;
  } finally {
    release();
    v.pause();
    v.removeAttribute('src');
    v.load();
  }
}

/** Play `a`..`b` (s) and read the centre square of every frame shown. */
async function readStretch(
  v: HTMLVideoElement,
  a: number,
  b: number,
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  size: number,
  signal?: AbortSignal,
): Promise<Crop[]> {
  v.currentTime = a;
  await within(
    new Promise<void>((resolve) => {
      v.onseeked = () => resolve();
    }),
    LOAD_MS,
    'seeking the video',
  );
  const out: Crop[] = [];
  await new Promise<void>((resolve) => {
    // Give up on a stretch that stalls (e.g. the window is minimised and frames stop).
    const timer = setTimeout(resolve, (b - a) * 1000 * 3 + 3000);
    const done = () => {
      clearTimeout(timer);
      v.pause();
      resolve();
    };
    const step = (_now: number, meta: VideoFrameCallbackMetadata) => {
      ctx.drawImage(v, sx, sy, size, size, 0, 0, size, size);
      out.push({ m: meta.mediaTime, px: ctx.getImageData(0, 0, size, size).data });
      if (meta.mediaTime >= b || signal?.aborted || v.ended) done();
      else v.requestVideoFrameCallback(step);
    };
    v.requestVideoFrameCallback(step);
    v.play().catch(done);
  });
  return out;
}
