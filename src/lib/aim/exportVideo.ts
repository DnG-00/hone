// Export a recording's video, or part of it, as an MP4 with the replay's overlay
// (mouse trail, clicks, tracking-miss stretches and captions) drawn into every
// frame. Used by the recording page and the Advice card's clips.
//
// Each frame of the saved video is decoded, drawn onto a canvas with the overlay
// exactly as the replay draws it, and encoded again (WebCodecs, through
// Mediabunny). Drawing onto the frames means re-encoding. It's encoded at a
// quality, not a fixed bitrate, so the encoder spends bits only where the picture
// needs them: about a sixth the size of Steam's footage with no visible loss.
//
// H.264, because every player and site plays it and it's encoded in hardware.
// AV1 was ~20% smaller at the same look but is encoded in software here and many
// players can't open it; WebView2 can't encode HEVC.
import { ALL_FORMATS, BufferTarget, CanvasSource, Input, Mp4OutputFormat, Output, Quality, UrlSource, VideoSampleSink, canEncodeVideo, type VideoCodec } from 'mediabunny';
import { captionAt, cssVar, drawCaption, drawOverlay, shotIndex, shotMarks, spanColors, trackSpans } from './overlay';
import type { RecordingAnalysis } from './recordingAnalysis';
import { buildReplay, indexAt } from './replay';
import type { AimRecording } from './store';
import { holdVideo, videoSrc } from './videos';

/** The overlay is drawn as on a replay this wide (px), then scaled to the video: lines keep their on-screen weight. */
const OVERLAY_WIDTH = 960;
/** How much trail is drawn behind the crosshair (ms), as the replay's default. */
const TRAIL_MS = 500;
/** Codecs to try, most compatible first. */
const CODECS: VideoCodec[] = ['avc', 'vp9', 'av1'];

export interface VideoExport {
  rec: AimRecording;
  data: RecordingAnalysis;
  /** What to export, ms from the start of the recording (default: all of it). */
  from?: number;
  to?: number;
  /** Share done, 0–1. */
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

/** The first codec this system can encode at this size. */
async function pickCodec(width: number, height: number): Promise<VideoCodec> {
  for (const codec of CODECS) if (await canEncodeVideo(codec, { width, height })) return codec;
  throw new Error("This system can't encode video.");
}

/** The recording's video (or `from`–`to` of it) with the overlay drawn in, as an MP4. */
export async function exportRecordingVideo({ rec, data, from = 0, to, onProgress, signal }: VideoExport): Promise<Blob> {
  const v = rec.video;
  if (!v) throw new Error('This recording has no saved video.');
  const { frames, units, analysis, start } = data;
  const replay = buildReplay(frames, units);
  const shotIdx = shotIndex(shotMarks(analysis), replay, start);
  const spans = trackSpans(analysis);
  const spanColor = spanColors(spans, replay, start);
  const col = (s: string) => cssVar(document.documentElement, s);
  // Video seconds ↔ replay ms, as the replay lines them up.
  const vStart = v.start + (v.offset ?? 0);

  const input = new Input({ source: new UrlSource(videoSrc(v.path, v.compressed)), formats: ALL_FORMATS });
  const release = holdVideo(v.name);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("The saved video couldn't be read.");
    const W = track.displayWidth;
    const H = track.displayHeight;
    const duration = await input.computeDuration();
    const clampS = (s: number) => Math.min(duration, Math.max(0, s));
    const t0 = clampS((start + from - vStart) / 1000);
    const t1 = clampS((start + (to ?? replay.duration) - vStart) / 1000);
    if (t1 <= t0) throw new Error("The video doesn't cover this part of the recording.");

    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error("Couldn't draw the video.");
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const source = new CanvasSource(canvas, { codec: await pickCodec(W, H), quality: new Quality('high'), keyFrameInterval: 2 });
    output.addVideoTrack(source);
    await output.start();

    const k = W / OVERLAY_WIDTH;
    const w = OVERLAY_WIDTH;
    const h = H / k;
    const sink = new VideoSampleSink(track);
    try {
      for await (const sample of sink.samples(t0, t1)) {
        try {
          if (signal?.aborted) throw new DOMException('Export canceled.', 'AbortError');
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          sample.draw(ctx, 0, 0, W, H);
          const time = vStart + sample.timestamp * 1000 - start;
          ctx.setTransform(k, 0, 0, k, 0, 0);
          const i = indexAt(replay, time);
          drawOverlay({ ctx, w, h, i, col, replay, shotIdx, time, trailMs: TRAIL_MS, focal: units.focal, screenW: units.screenW, showDetections: false, showMarks: true, spanColor, states: analysis.track?.states, clear: false });
          const caption = captionAt(spans, start + time);
          if (caption) drawCaption(ctx, w, h, caption, col);
          // The first frame can start a little before the range: it's shown from 0.
          const at = Math.max(0, sample.timestamp - t0);
          await source.add(at, Math.max(0.001, sample.timestamp + sample.duration - t0 - at));
          onProgress?.(Math.min(1, (sample.timestamp + sample.duration - t0) / (t1 - t0)));
        } finally {
          sample.close();
        }
      }
    } catch (e) {
      await output.cancel();
      throw e;
    }
    await output.finalize();
    return new Blob([output.target.buffer!], { type: 'video/mp4' });
  } finally {
    input.dispose();
    release();
  }
}
