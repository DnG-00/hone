// Shrinking saved videos. Steam records at a high fixed bitrate (HEVC, ~12 Mbit/s
// at 1080p), far more than a replay needs. Each video is re-encoded once as H.264
// at a quality, not a bitrate (WebCodecs, through Mediabunny, as exportVideo.ts):
// on real footage "medium" came out 8× smaller and "high" 4×, both looking the
// same as the original, every frame at the same time. Then the app swaps the
// smaller file in under the same name, so recordings keep pointing at it.
//
// It runs one video at a time and only while you're not playing (see service.ts):
// decoding and encoding use the graphics card.
import { ALL_FORMATS, BufferSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, Quality, UrlSource, canEncodeVideo } from 'mediabunny';
import type { AimSettings } from './settings';
import { db } from '../db';
import { alreadyCompressed, MIN_SAVING, type VideoFile, type VideoRef } from './videoMatch';
import { holdVideo, replaceVideo, videoOpen, videoSrc } from './videos';

export type CompressQuality = Exclude<AimSettings['compressVideos'], 'off'>;

/** A video that couldn't be compressed is tried again after this long (ms), up to this many times in all. */
const RETRY_MS = 10 * 60_000;
const MAX_TRIES = 3;
/** Failed tries by video name: how many, and the last one (ms). */
const failed = new Map<string, { tries: number; at: number }>();
/** This system can't encode H.264: stop trying until the app restarts. */
let unsupported = false;

/**
 * A smaller copy of the video, or null when it isn't worth it (the copy isn't
 * much smaller). Throws if it can't be made, or when `signal` aborts.
 */
export async function compressVideo(
  v: VideoRef,
  quality: CompressQuality,
  signal?: AbortSignal,
  onProgress?: (done: number) => void,
): Promise<ArrayBuffer | null> {
  const release = holdVideo(v.name);
  const input = new Input({ source: new UrlSource(videoSrc(v.path, v.compressed)), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("The video couldn't be read.");
    const bitrate = new Quality(quality);
    if (!(await canEncodeVideo('avc', { width: track.displayWidth, height: track.displayHeight, bitrate }))) {
      unsupported = true;
      throw new Error("This PC can't encode H.264 video.");
    }
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    // A key frame every second keeps seeking in the replay quick.
    const conv = await Conversion.init({ input, output, video: { codec: 'avc', bitrate, keyFrameInterval: 1, hardwareAcceleration: 'prefer-hardware' } });
    if (!conv.isValid) throw new Error("The video can't be converted.");
    if (onProgress) conv.onProgress = (done) => onProgress(done);
    const cancel = () => void conv.cancel();
    signal?.addEventListener('abort', cancel);
    try {
      await conv.execute();
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    signal?.throwIfAborted();
    const out = output.target.buffer!;
    // The same length of video (frames keep their times), and worth the swap.
    const check = new Input({ source: new BufferSource(out), formats: ALL_FORMATS });
    try {
      const [a, b] = await Promise.all([input.computeDuration(), check.computeDuration()]);
      if (Math.abs(a - b) > 0.1) throw new Error(`The copy is ${b.toFixed(2)} s long, not ${a.toFixed(2)} s.`);
    } finally {
      check.dispose();
    }
    return out.byteLength <= v.bytes * (1 - MIN_SAVING) ? out : null;
  } finally {
    input.dispose();
    release();
  }
}

/**
 * Compress the newest saved video not compressed yet; returns whether there was
 * one to do (false: nothing left, or nothing can be done now). Recordings that
 * share the video are all updated.
 */
export async function compressNextVideo(quality: CompressQuality, signal?: AbortSignal, onProgress?: (done: number) => void): Promise<boolean> {
  if (unsupported) return false;
  const now = Date.now();
  let next: VideoRef | undefined;
  await db.aimRecordings
    .orderBy('startedAt')
    .reverse()
    .until(() => !!next)
    .each((r) => {
      const v = r.video;
      if (v && !v.compressed && !v.compressFailed && !videoOpen(v.name) && now - (failed.get(v.name)?.at ?? -Infinity) > RETRY_MS) next = v;
    });
  if (!next) return false;
  const v = next;
  try {
    const out = await compressVideo(v, quality, signal, onProgress);
    // Opened meanwhile (e.g. you started watching it): leave it for later.
    if (videoOpen(v.name)) return true;
    const bytes = out ? await replaceVideo(v.name, out) : v.bytes;
    await setVideo(v.name, { bytes, compressed: true, compressFailed: undefined });
  } catch (e) {
    if (signal?.aborted || unsupported) return false;
    console.warn('compress video', v.name, e);
    const tries = (failed.get(v.name)?.tries ?? 0) + 1;
    failed.set(v.name, { tries, at: now });
    // Likely damaged: leave it as it is rather than spend time on it every few
    // minutes (until asked to try again: retryFailedVideos).
    if (tries >= MAX_TRIES) await setVideo(v.name, { compressFailed: true });
  }
  return true;
}

/**
 * Mark videos whose file was already swapped for its compressed copy but not
 * marked (Hone closed in between), with their real size, so they aren't
 * compressed again. `files` are the videos as listed now. Returns how many.
 */
export async function markSwappedVideos(files: readonly VideoFile[]): Promise<number> {
  const size = new Map(files.map((f) => [f.name, f.bytes]));
  let n = 0;
  await db.aimRecordings.toCollection().modify((r) => {
    const bytes = r.video && size.get(r.video.name);
    if (r.video && bytes && alreadyCompressed(r.video, bytes)) {
      r.video = { ...r.video, bytes, compressed: true };
      n++;
    }
  });
  return n;
}

/** Videos still to compress (not done, not given up on). */
export async function videosToCompress(): Promise<number> {
  const names = new Set<string>();
  await db.aimRecordings.each((r) => {
    if (r.video && !r.video.compressed && !r.video.compressFailed) names.add(r.video.name);
  });
  return names.size;
}

/** Update a video's entry in every recording that uses it. */
async function setVideo(name: string, change: Partial<VideoRef>): Promise<void> {
  await db.aimRecordings
    .filter((r) => r.video?.name === name)
    .modify((r) => {
      r.video = { ...r.video!, ...change };
    });
}

/** Try the videos given up on again (each gets its tries afresh); returns how many. */
export async function retryFailedVideos(): Promise<number> {
  failed.clear();
  unsupported = false;
  return db.aimRecordings
    .filter((r) => !!r.video?.compressFailed)
    .modify((r) => {
      r.video = { ...r.video!, compressFailed: undefined };
    });
}
