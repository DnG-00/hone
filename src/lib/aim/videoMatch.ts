// Recording video files (pure, tested).

/** A finished video file, as listed by the desktop app. */
export interface VideoFile {
  /** File name in the video folder, `<start>-<end>.mp4`. */
  name: string;
  /** Full path, for playback. */
  path: string;
  /** First and last frame, epoch ms. */
  start: number;
  end: number;
  bytes: number;
}

/** What a recording stores about its video. */
export type VideoRef = Pick<VideoFile, 'name' | 'path' | 'start' | 'bytes'> & {
  /** Timing correction, ms, added to `start`. */
  offset?: number;
  /**
   * Where `offset` came from: measured from the video, set by hand (never
   * measured over), or measuring failed (not tried again by itself). Missing:
   * not measured yet.
   */
  sync?: 'auto' | 'manual' | 'failed';
  /** Replaced by a smaller copy (see compressVideos.ts), or found not worth it: not compressed again. */
  compressed?: boolean;
  /** Compressing failed every time it was tried: not tried again unless asked (retryFailedVideos). */
  compressFailed?: boolean;
};

/**
 * Videos no recording uses, finished more than `graceMs` ago (recordings that
 * were deleted, or copies that never got attached).
 */
export function orphanVideos(
  videos: readonly VideoFile[],
  used: ReadonlySet<string>,
  now: number,
  graceMs = 120_000,
): VideoFile[] {
  return videos.filter((v) => !used.has(v.name) && now - v.end > graceMs);
}

export const toRef = (v: VideoFile): VideoRef => ({ name: v.name, path: v.path, start: v.start, bytes: v.bytes });
