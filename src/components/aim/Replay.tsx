import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TRACK_STATE_COLORS, TRACK_STATE_LABELS, TRACK_STATES, type TrackState } from '../../lib/aim/analysis';
import { indexAt, projectAim, projectDelta, smoothCamera, speedColor, trailRange, type Replay as ReplayData } from '../../lib/aim/replay';
import { ChevronLeft, ChevronRight, Loader2, Minus, Pause, Play, Plus, RotateCcw, SlidersHorizontal, StepBack, StepForward } from 'lucide-react';
import { Button, Field, IconButton, Popover, Select, Switch, Tooltip } from '../ui';

type View = 'video' | 'world' | 'crosshair' | 'overview';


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
const CAPTION_MS = 900;
/** Jumping to a miss lands this long before it, to see it happen (ms). */
const LEAD_MS = 300;
/** Where jumping to a stretch should aim, so landing LEAD_MS before it is inside it (caption showing). */
const spanJump = (sp: ReplaySpan) => Math.max(sp.at, sp.start + LEAD_MS);

/** A click on the replay: hits filled, misses as rings; colour is a CSS value. */
export interface ReplayMark {
  t: number;
  hit: boolean;
  color: string;
  /** What the shot was, shown on hover in the shot timeline. */
  label?: string;
}

function markPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

/** Legend entries for the markers (or, with shape 'line', coloured trail stretches). */
export interface LegendItem {
  label: string;
  color: string;
  /** Drawn filled, like a hit (misses are outlines). */
  hit?: boolean;
  shape?: 'line';
}

const MARKS_KEY = 'hone.replay.marks';
/** Where the caption sits, as a share of the replay's width and height (top-left corner). */
const CAPTION_KEY = 'hone.replay.caption';
type CaptionPos = { x: number; y: number };
const CAPTION_HOME: CaptionPos = { x: 0, y: 0 };

function loadCaptionPos(): CaptionPos {
  try {
    const p = JSON.parse(localStorage.getItem(CAPTION_KEY) ?? 'null') as CaptionPos | null;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) };
  } catch {
    // ignore a bad saved value
  }
  return CAPTION_HOME;
}

/** One frame at 60 fps: the step of the video timing correction. */
const SYNC_STEP = 1000 / 60;

const VIEW_HELP: Record<View, string> = {
  video: 'The recorded video, with your mouse trail and clicks drawn where they were; misses colour the trail.',
  world: 'Targets stay where they were in the game; the crosshair moves over them.',
  crosshair: 'Crosshair fixed in the centre, as you saw it.',
  overview: 'The whole recording at once.',
};

function cssVar(el: Element, value: string): string {
  const m = /^var\((--[\w-]+)\)$/.exec(value);
  return m ? getComputedStyle(el).getPropertyValue(m[1]).trim() : value;
}

/** Trail, clicks and detections projected onto the video (crosshair = centre). */
function drawOverlay(o: {
  ctx: CanvasRenderingContext2D;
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
}) {
  const { ctx, w, h, i, col, replay, shotIdx, time, trailMs, focal, screenW, showDetections, showMarks, spanColor } = o;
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
  ctx.clearRect(0, 0, w, h);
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
      ctx.strokeStyle = pass === 0 ? 'rgba(0,0,0,0.55)' : hl ? col(hl) : speedColor(replay.speed[k], true);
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


const fmt = (ms: number) => {
  const s = Math.max(0, ms) / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};

/**
 * Canvas replay with a mouse trail, reconstructed from recorded numbers.
 * `time` (ms since start) is controlled so the shot list can jump to a shot.
 */
export function Replay({
  replay,
  shots,
  legend,
  jumpLabel = 'Miss',
  states,
  spans = [],
  start,
  hfov,
  focal,
  screenW,
  video,
  onVideoOffset,
  time,
  onTime,
  loop,
  autoPlay = false,
  zoom = 1,
  compact = false,
  toolbar,
}: {
  replay: ReplayData;
  shots: ReplayMark[];
  /** What the markers mean. */
  legend: LegendItem[];
  /** What the previous/next buttons jump between (the markers that aren't hits). */
  jumpLabel?: string;
  /** Tracking: where the crosshair was relative to the target, per replay frame (shown as a strip). */
  states?: (TrackState | null)[] | null;
  /** Stretches to highlight on the trail and timeline, with captions (tracking misses). */
  spans?: ReplaySpan[];
  /** Epoch ms of the first frame (shot times are epoch ms). */
  start: number;
  hfov: number;
  /** Focal length (px) and width of the game area, to place the overlay on the video. */
  focal: number;
  screenW: number;
  /**
   * The recording's video, if there is one: playable URL, its first frame (epoch ms),
   * and a manual correction (ms) added to that when the timing is slightly off.
   */
  video?: { src: string; start: number; offset: number } | null;
  /** Save a new timing correction for the video. */
  onVideoOffset?: (ms: number) => void;
  time: number;
  onTime: (ms: number) => void;
  /** Play only this stretch (ms from the start), over and over. */
  loop?: { from: number; to: number };
  /** Start playing as soon as it's shown. */
  autoPlay?: boolean;
  /** Video view: magnify the video and its overlay around the centre (the crosshair). */
  zoom?: number;
  /**
   * Just the player, for a short clip: play, frame steps and speed, with the slider
   * and time over the loop. No view choice, display settings, miss jumps, timeline
   * or key.
   */
  compact?: boolean;
  /** More controls at the right end of the toolbar. */
  toolbar?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(video ? 'video' : 'world');
  const [showDetections, setShowDetections] = useState(false);
  // Markers can be hidden to see only the trail; remembered across recordings.
  const [showMarks, setShowMarks] = useState(() => localStorage.getItem(MARKS_KEY) !== '0');
  // The caption can be dragged out of the way of the game's own UI; remembered.
  const [captionPos, setCaptionPos] = useState(loadCaptionPos);
  const moveCaption = (p: CaptionPos, save: boolean) => {
    setCaptionPos(p);
    if (save) localStorage.setItem(CAPTION_KEY, JSON.stringify(p));
  };
  const toggleMarks = (on: boolean) => {
    setShowMarks(on);
    localStorage.setItem(MARKS_KEY, on ? '1' : '0');
  };
  const [videoSize, setVideoSize] = useState<[number, number]>([16, 9]);
  const [videoError, setVideoError] = useState(false);
  // The video is loading or stalled: not enough of it to show and play yet.
  const [buffering, setBuffering] = useState(true);
  // Paused, the current frame is enough; playing, it needs data ahead.
  const updateBuffering = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    setBuffering(v.readyState < (v.paused ? HTMLMediaElement.HAVE_CURRENT_DATA : HTMLMediaElement.HAVE_FUTURE_DATA));
  };
  // A jump into a part already loaded (a clip looping back, stepping) isn't loading,
  // even though the video briefly reports it isn't ready while it seeks.
  const onSeeking = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    const b = v.buffered;
    for (let k = 0; k < b.length; k++) if (b.start(k) <= v.currentTime && v.currentTime <= b.end(k)) return;
    setBuffering(true);
  };
  // A newly loaded video shows its first frame before it has moved to where the
  // replay is: hidden until it gets there, so the wrong moment never flashes up.
  const [placed, setPlaced] = useState(false);
  const waiting = buffering || !placed;
  // Only show the spinner when loading takes a moment, so quick hiccups don't flash it.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const id = setTimeout(() => setSlow(true), 300);
    return () => {
      clearTimeout(id);
      setSlow(false);
    };
  }, [waiting]);
  const showLoading = waiting && slow;
  // A video attached while the page is open (found in Steam's footage): show it.
  const [videoFor, setVideoFor] = useState(video?.src ?? null);
  if ((video?.src ?? null) !== videoFor) {
    setVideoFor(video?.src ?? null);
    setVideoError(false);
    if (video) setView('video');
  }
  const videoEl = useRef<HTMLVideoElement>(null);
  const isVideo = view === 'video' && !!video && !videoError;
  const vStart = video ? video.start + video.offset : 0;
  const [playing, setPlaying] = useState(autoPlay);
  // Where playback last stopped by reaching the end (ms), if it did.
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [speed, setSpeed] = useState(0.5);
  const [trailMs, setTrailMs] = useState(500);
  const [width, setWidth] = useState(800);
  const timeRef = useRef(time);
  const loopFrom = loop?.from;
  const loopTo = loop?.to;
  useEffect(() => {
    timeRef.current = time;
  }, [time]);

  const cam = useMemo(() => smoothCamera(replay, 600), [replay]);
  const shotIdx = useMemo(
    () => shots.map((s) => ({ s, i: indexAt(replay, s.t - start), rt: s.t - start })),
    [shots, replay, start],
  );
  const misses = useMemo(
    () => [...shotIdx.filter((x) => !x.s.hit).map((x) => x.rt), ...spans.map((sp) => spanJump(sp) - start)].sort((a, b) => a - b),
    [shotIdx, spans, start],
  );
  // Trail colour per frame inside a highlighted stretch.
  const spanColor = useMemo(() => {
    const out = new Array<string | null>(replay.t.length).fill(null);
    for (const sp of spans) {
      for (let k = indexAt(replay, sp.start - start); k < replay.t.length && replay.t[k] <= sp.end - start; k++) out[k] = sp.color;
    }
    return out;
  }, [spans, replay, start]);
  // Caption: the latest stretch that has started, while it plays and fading after.
  const caption = useMemo(() => {
    if (!showMarks) return null;
    const now = start + time;
    let best: ReplaySpan | null = null;
    for (const sp of spans) if (sp.start <= now && now <= sp.end + CAPTION_MS && (!best || sp.start > best.start)) best = sp;
    if (!best) return null;
    return { span: best, opacity: now <= best.end ? 1 : Math.max(0, 1 - (now - best.end) / CAPTION_MS) };
  }, [spans, start, time, showMarks]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The video's source is set here, not as a prop, so leaving can stop the download and free the decoder.
  const videoUrl = isVideo ? (video?.src ?? null) : null;
  useEffect(() => {
    const v = videoEl.current;
    if (!v || !videoUrl) return;
    if (v.getAttribute('src') !== videoUrl) v.src = videoUrl;
    return () => {
      v.removeAttribute('src');
      v.load();
    };
  }, [videoUrl]);

  // Playback of the video: the video drives the time.
  useEffect(() => {
    const v = videoEl.current;
    if (!isVideo || !v || !video) return;
    if (!playing) {
      v.pause();
      return;
    }
    v.playbackRate = speed;
    let raf = 0;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      const ms = vStart + v.currentTime * 1000 - start;
      if (loopTo !== undefined && loopFrom !== undefined && (v.ended || ms >= loopTo)) {
        if (!v.seeking) v.currentTime = Math.max(0, (start + loopFrom - vStart) / 1000);
        if (v.paused) v.play().catch(() => {});
        onTime(loopFrom);
        raf = requestAnimationFrame(tick);
        return;
      }
      if (v.ended || ms >= replay.duration) {
        const at = Math.min(ms, replay.duration);
        onTime(at);
        setEndedAt(at);
        setPlaying(false);
        return;
      }
      onTime(Math.max(0, ms));
      raf = requestAnimationFrame(tick);
    };
    // play() is interrupted if the video is still loading (autoPlay): try again once it can play.
    const tryPlay = () => v.play().then(tick, () => !stopped && (v.readyState < 3 ? v.addEventListener('canplay', tryPlay, { once: true }) : setPlaying(false)));
    tryPlay();
    return () => {
      stopped = true;
      v.removeEventListener('canplay', tryPlay);
      cancelAnimationFrame(raf);
      v.pause();
    };
  }, [isVideo, playing, speed, video, vStart, start, replay, onTime, loopFrom, loopTo]);

  // Scrubbing, stepping and jumping move the video while paused.
  useEffect(() => {
    const v = videoEl.current;
    if (!isVideo || !v || !video || playing) return;
    const target = Math.max(0, (start + time - vStart) / 1000);
    if (Math.abs(v.currentTime - target) > 0.01) v.currentTime = target;
  }, [time, isVideo, playing, video, vStart, start]);

  // Moves to `t`, playing or paused. While playing the video drives the time, so the
  // video itself has to move too, or it carries on from where it was (and at the end,
  // straight away reports the end again).
  const seek = useCallback(
    (t: number) => {
      const v = videoEl.current;
      if (isVideo && v && video) v.currentTime = Math.max(0, (start + t - vStart) / 1000);
      timeRef.current = t; // the reconstruction's playback reads it before the next render
      onTime(t);
    },
    [isVideo, video, start, vStart, onTime],
  );

  // What the slider and time cover: a compact clip, just its loop; otherwise the whole recording.
  const range = compact && loop ? { from: loop.from, to: Math.min(loop.to, replay.duration) } : { from: 0, to: replay.duration };

  // Play/pause. Playback that ran to the end (of the recording, or of the video if it
  // ends first) stops there; the button then rewinds and plays again in one press.
  // It's at the end until the time moves: the time it stopped at, remembered, as the
  // video can end a moment before the recording does.
  const atEnd = !playing && ((endedAt !== null && Math.abs(time - endedAt) < 1) || time >= replay.duration);
  const togglePlay = () => {
    if (atEnd) {
      seek(loop?.from ?? 0);
      setPlaying(true);
    } else setPlaying((p) => !p);
  };

  // Playback of the reconstruction.
  useEffect(() => {
    if (!playing || isVideo) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      let next = timeRef.current + (now - last) * speed;
      last = now;
      if (loopTo !== undefined && loopFrom !== undefined && next >= loopTo) next = loopFrom;
      if (next >= replay.duration) {
        onTime(replay.duration);
        setEndedAt(replay.duration);
        setPlaying(false);
        return;
      }
      onTime(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, replay, onTime, isVideo, loopFrom, loopTo]);

  const height = isVideo ? Math.round((width * videoSize[1]) / videoSize[0]) : Math.round((width * 9) / 16);

  // Draw.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = height * dpr;
    const ctx = c.getContext('2d');
    if (!ctx || replay.t.length === 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const col = (v: string) => cssVar(c, v);
    const w = width;
    const h = height;
    const i = indexAt(replay, time);

    if (isVideo) {
      drawOverlay({ ctx, w, h, i, col, replay, shotIdx, time, trailMs, focal, screenW, showDetections, showMarks, spanColor });
      return;
    }

    let cx: number;
    let cy: number;
    let scale: number;
    if (view === 'overview') {
      const b = replay.bounds;
      cx = (b.minX + b.maxX) / 2;
      cy = (b.minY + b.maxY) / 2;
      scale = Math.min(w / Math.max(5, b.maxX - b.minX), h / Math.max(3, b.maxY - b.minY)) * 0.9;
    } else {
      cx = view === 'crosshair' ? replay.yaw[i] : cam.x[i];
      cy = view === 'crosshair' ? replay.pitch[i] : cam.y[i];
      scale = w / Math.min(60, Math.max(20, hfov * 0.45));
    }
    const X = (x: number) => w / 2 + (x - cx) * scale;
    const Y = (y: number) => h / 2 + (y - cy) * scale;

    ctx.fillStyle = col('var(--surface-2)');
    ctx.fillRect(0, 0, w, h);

    // World-anchored grid (every 5°), so movement is visible.
    ctx.strokeStyle = col('var(--border)');
    ctx.lineWidth = 1;
    const step = scale * 5 < 24 ? 20 : 5;
    const x0 = Math.floor((cx - w / 2 / scale) / step) * step;
    const y0 = Math.floor((cy - h / 2 / scale) / step) * step;
    ctx.beginPath();
    for (let x = x0; X(x) <= w; x += step) {
      ctx.moveTo(Math.round(X(x)) + 0.5, 0);
      ctx.lineTo(Math.round(X(x)) + 0.5, h);
    }
    for (let y = y0; Y(y) <= h; y += step) {
      ctx.moveTo(0, Math.round(Y(y)) + 0.5);
      ctx.lineTo(w, Math.round(Y(y)) + 0.5);
    }
    ctx.stroke();

    // Targets at this moment.
    if (view !== 'overview') {
      for (const tg of replay.targets[i]) {
        ctx.beginPath();
        if (tg.outline) {
          tg.outline.forEach(([x, y], k) => (k ? ctx.lineTo(X(tg.x + x), Y(tg.y + y)) : ctx.moveTo(X(tg.x + x), Y(tg.y + y))));
          ctx.closePath();
        } else {
          ctx.arc(X(tg.x), Y(tg.y), Math.max(2, tg.r * scale), 0, Math.PI * 2);
        }
        ctx.fillStyle = col('var(--ink-3)');
        ctx.globalAlpha = 0.35;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = col('var(--ink-2)');
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Trail.
    const [a, b] = view === 'overview' ? [0, replay.t.length - 1] : trailRange(replay, time, trailMs);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    for (let k = Math.max(1, a); k <= b; k++) {
      const age = view === 'overview' ? 0.55 : 1 - (time - replay.t[k]) / trailMs;
      const hl = showMarks ? spanColor[k] : null;
      ctx.globalAlpha = hl ? Math.max(0.5, Math.min(1, age)) : Math.max(0.15, Math.min(1, age));
      ctx.lineWidth = hl ? 4 : 2.5;
      ctx.strokeStyle = hl ? col(hl) : speedColor(replay.speed[k], dark);
      ctx.beginPath();
      ctx.moveTo(X(replay.yaw[k - 1]), Y(replay.pitch[k - 1]));
      ctx.lineTo(X(replay.yaw[k]), Y(replay.pitch[k]));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Markers: hits filled, misses as outlines in their colour.
    const recent = view === 'overview' ? Infinity : Math.max(trailMs, 1000);
    for (const { s, i: si, rt } of showMarks ? shotIdx : []) {
      if (rt > time || time - rt > recent) continue;
      const px = X(replay.yaw[si]);
      const py = Y(replay.pitch[si]);
      if (s.hit) {
        markPath(ctx, px, py, 4);
        ctx.fillStyle = col(s.color);
        ctx.fill();
      } else {
        markPath(ctx, px, py, 5);
        ctx.strokeStyle = col(s.color);
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
    }

    // Crosshair.
    if (view !== 'overview') {
      const px = X(replay.yaw[i]);
      const py = Y(replay.pitch[i]);
      ctx.strokeStyle = col('var(--ink)');
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px - 7, py);
      ctx.lineTo(px + 7, py);
      ctx.moveTo(px, py - 7);
      ctx.lineTo(px, py + 7);
      ctx.stroke();
    }
  }, [replay, cam, shotIdx, time, view, trailMs, width, height, hfov, isVideo, showDetections, showMarks, spanColor, focal, screenW]);

  const step = useCallback(
    (dir: number) => {
      setPlaying(false);
      const i = indexAt(replay, timeRef.current);
      const j = Math.min(replay.t.length - 1, Math.max(0, i + dir));
      onTime(replay.t[j]);
    },
    [replay, onTime],
  );

  const jumpMiss = useCallback(
    (dir: number) => {
      setPlaying(false);
      const now = timeRef.current;
      // Jumps land LEAD_MS early, so "next" must look past the one just jumped to.
      const next = dir > 0 ? misses.find((t) => t > now + LEAD_MS + 1) : [...misses].reverse().find((t) => t < now - 1);
      if (next !== undefined) onTime(Math.max(0, next - LEAD_MS));
    },
    [misses, onTime],
  );

  // Zooming the video (recording page): the video and its overlay scale together
  // around the centre, moved by `pan` (px). The compact player uses the `zoom` prop.
  const [zoomView, setZoomView] = useState<{ scale: number; x: number; y: number }>({ scale: 1, x: 0, y: 0 });
  const userZoom = !compact;
  const scale = userZoom ? zoomView.scale : zoom;
  const clampPan = (sc: number, x: number, y: number) => {
    const mx = ((sc - 1) * width) / 2;
    const my = ((sc - 1) * height) / 2;
    return { scale: sc, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };
  /** Zoom by `factor`, keeping the point `at` (px from the centre) where it is. */
  const zoomBy = (factor: number, at: { x: number; y: number } = { x: 0, y: 0 }) =>
    setZoomView((z) => {
      let sc = Math.min(ZOOM_MAX, Math.max(1, z.scale * factor));
      if (sc < 1.02) sc = 1;
      return clampPan(sc, at.x - ((at.x - z.x) / z.scale) * sc, at.y - ((at.y - z.y) / z.scale) * sc);
    });
  const resetZoom = () => setZoomView({ scale: 1, x: 0, y: 0 });
  // Ctrl+scroll zooms towards the pointer (plain scrolling still scrolls the page).
  const videoBox = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoomBy);
  useEffect(() => {
    zoomRef.current = zoomBy;
  });
  useEffect(() => {
    const el = videoBox.current;
    if (!el || !userZoom) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault(); // not the browser's page zoom
      const r = el.getBoundingClientRect();
      zoomRef.current(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [userZoom, isVideo, video]);
  // Dragging moves the zoomed-in view.
  const panDrag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const [panning, setPanning] = useState(false);

  const onKey = (e: React.KeyboardEvent) => {
    if (userZoom && isVideo && (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '0')) {
      e.preventDefault();
      if (e.key === '0') resetZoom();
      else zoomBy(e.key === '-' ? 1 / ZOOM_STEP : ZOOM_STEP);
      return;
    }
    if (e.key === ' ') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (e.shiftKey) jumpMiss(1);
      else step(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (e.shiftKey) jumpMiss(-1);
      else step(-1);
    }
  };

  return (
    <div ref={box} tabIndex={0} onKeyDown={onKey} className="outline-none" aria-label="Replay (Space play/pause, arrows step, Shift+arrows previous/next miss, + and − zoom the video)">
      {isVideo && video ? (
        <div ref={videoBox} className="group/video relative overflow-hidden rounded-md bg-black" style={{ width, height }}>
          <div
            className={`absolute inset-0 ${panning ? '' : 'transition-transform duration-150'} ${placed ? '' : 'opacity-0'} ${userZoom && scale > 1 ? (panning ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
            style={scale > 1 ? { transform: `translate(${userZoom ? zoomView.x : 0}px, ${userZoom ? zoomView.y : 0}px) scale(${scale})` } : undefined}
            onPointerDown={(e) => {
              if (!userZoom || zoomView.scale <= 1 || e.button !== 0) return;
              panDrag.current = { x: e.clientX, y: e.clientY, px: zoomView.x, py: zoomView.y };
              setPanning(true);
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = panDrag.current;
              if (d) setZoomView((z) => clampPan(z.scale, d.px + e.clientX - d.x, d.py + e.clientY - d.y));
            }}
            onPointerUp={() => {
              panDrag.current = null;
              setPanning(false);
            }}
            onPointerCancel={() => {
              panDrag.current = null;
              setPanning(false);
            }}
            onDoubleClick={() => userZoom && resetZoom()}
          >
            <video
              ref={videoEl}
              preload="auto"
              muted
              playsInline
              className="absolute inset-0 size-full"
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth && v.videoHeight) setVideoSize([v.videoWidth, v.videoHeight]);
                const at = Math.max(0, (start + timeRef.current - vStart) / 1000);
                v.currentTime = at;
                if (at === 0) setPlaced(true); // already there
              }}
              onLoadStart={(e) => {
                setPlaced(false);
                updateBuffering(e);
              }}
              onWaiting={() => setBuffering(true)}
              onSeeking={onSeeking}
              onSeeked={(e) => {
                setPlaced(true);
                updateBuffering(e);
              }}
              onLoadedData={updateBuffering}
              onCanPlay={updateBuffering}
              onPlaying={updateBuffering}
              onError={() => {
                setVideoError(true);
                setView('world');
              }}
            />
            <canvas ref={canvas} style={{ width, height }} className="pointer-events-none absolute inset-0" />
          </div>
          {caption && <Caption {...caption} pos={captionPos} onMove={moveCaption} />}
          {userZoom && (
            <div
              className={`absolute top-2 right-2 flex items-center gap-0.5 rounded-md bg-black/60 p-0.5 text-white transition-opacity ${
                scale > 1 ? 'opacity-100' : 'opacity-0 group-hover/video:opacity-100 focus-within:opacity-100'
              }`}
            >
              <ZoomButton label="Zoom out (−)" onClick={() => zoomBy(1 / ZOOM_STEP)} disabled={scale <= 1}>
                <Minus className="size-3.5" />
              </ZoomButton>
              <Tooltip label="Ctrl+scroll to zoom where you point · drag to move · double-click or 0 to reset">
                <button type="button" onClick={resetZoom} className="num w-12 rounded px-1 text-center text-xs hover:bg-white/15" aria-label="Reset zoom">
                  {Math.round(scale * 100)}%
                </button>
              </Tooltip>
              <ZoomButton label="Zoom in (+)" onClick={() => zoomBy(ZOOM_STEP)} disabled={scale >= ZOOM_MAX}>
                <Plus className="size-3.5" />
              </ZoomButton>
            </div>
          )}
          {showLoading && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center" role="status">
              <span className="flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-sm text-white">
                <Loader2 className="size-4 animate-spin" aria-hidden /> Loading video…
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="relative" style={{ width, height }}>
          <canvas ref={canvas} style={{ width, height }} className="block rounded-md" />
          {caption && <Caption {...caption} pos={captionPos} onMove={moveCaption} />}
        </div>
      )}
      {videoError && <p className="mt-1 text-xs text-bad">The video for this recording couldn't be played; showing the reconstruction.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-1">
        <IconButton
          variant="primary"
          label={atEnd ? 'Replay from the start' : playing ? 'Pause' : 'Play'}
          shortcut="Space"
          onClick={togglePlay}
        >
          {atEnd ? <RotateCcw /> : playing ? <Pause /> : <Play />}
        </IconButton>
        <IconButton label="Previous frame" shortcut="←" onClick={() => step(-1)}>
          <StepBack />
        </IconButton>
        <IconButton label="Next frame" shortcut="→" onClick={() => step(1)}>
          <StepForward />
        </IconButton>
        {!compact && misses.length > 0 && (
          <>
            <span className="mx-1 h-5 w-px bg-line" aria-hidden />
            <Tooltip label={`Previous ${jumpLabel.toLowerCase()} (Shift+←)`}>
              <Button variant="ghost" size="md" onClick={() => jumpMiss(-1)}>
                <ChevronLeft /> {jumpLabel}
              </Button>
            </Tooltip>
            <Tooltip label={`Next ${jumpLabel.toLowerCase()} (Shift+→)`}>
              <Button variant="ghost" size="md" onClick={() => jumpMiss(1)}>
                {jumpLabel} <ChevronRight />
              </Button>
            </Tooltip>
          </>
        )}
        <span className="num ml-2 text-sm text-ink-2">
          {fmt(time - range.from)} <span className="text-ink-3">/ {fmt(range.to - range.from)}</span>
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!compact && (
            <Select
              aria-label="View"
              className="h-8 w-40"
              value={view}
              onChange={setView}
              options={[
                ...(video && !videoError ? [{ value: 'video' as View, label: 'Video' }] : []),
                { value: 'world' as View, label: 'World view' },
                { value: 'crosshair' as View, label: 'Crosshair view' },
                { value: 'overview' as View, label: 'Whole path' },
              ]}
            />
          )}
          <Select
            aria-label="Speed"
            className="h-8 w-20"
            value={speed}
            onChange={setSpeed}
            options={[0.25, 0.5, 1].map((v) => ({ value: v, label: `${v}×` }))}
          />
          {toolbar}
          {!compact && (
            <Popover
              className="w-72 space-y-4"
              trigger={
                <Button size="sm" className="h-8" icon={<SlidersHorizontal />}>
                  Display
                </Button>
              }
            >
              <Field label="Trail length">
                {(id) => (
                  <Select id={id} className="w-full" value={trailMs} onChange={setTrailMs} options={[250, 500, 1000, 2000].map((t) => ({ value: t, label: `${t / 1000} s` }))} />
                )}
              </Field>
              {shots.length > 0 && <Switch checked={showMarks} onChange={toggleMarks} label="Markers" description="Off: only the mouse trail." />}
              {isVideo && <Switch checked={showDetections} onChange={setShowDetections} label="Show detections" description="Outline what Hone saw as targets." />}
              {isVideo && video && onVideoOffset && (
                <Field label="Video sync" hint="If the trail and clicks don't line up with the video, shift it a frame at a time.">
                  {() => (
                    <div className="flex items-center gap-1">
                      <IconButton variant="secondary" size="icon-sm" label="Video earlier" onClick={() => onVideoOffset(video.offset - SYNC_STEP)}>
                        <Minus />
                      </IconButton>
                      <span className="num w-16 text-center text-sm">
                        {video.offset > 0 ? '+' : ''}
                        {Math.round(video.offset)} ms
                      </span>
                      <IconButton variant="secondary" size="icon-sm" label="Video later" onClick={() => onVideoOffset(video.offset + SYNC_STEP)}>
                        <Plus />
                      </IconButton>
                      {video.offset !== 0 && (
                        <Button size="sm" variant="ghost" onClick={() => onVideoOffset(0)}>
                          Reset
                        </Button>
                      )}
                    </div>
                  )}
                </Field>
              )}
            </Popover>
          )}
        </div>
      </div>
      <input
        type="range"
        min={range.from}
        max={Math.max(range.from + 1, range.to)}
        step={1}
        value={time}
        onChange={(e) => seek(+e.target.value)}
        className="mt-2 w-full accent-[var(--accent)]"
        aria-label="Position"
      />
      {!compact && (
        <>
          <Timeline
            shots={showMarks ? shotIdx : []}
            spans={showMarks ? spans : []}
            states={states}
            replay={replay}
            start={start}
            time={time}
            onTime={seek}
          />
          <Key legend={showMarks ? legend : []} states={!!states} />
          <p className="mt-1.5 text-xs text-ink-3">{VIEW_HELP[view]}</p>
        </>
      )}
    </div>
  );
}

/** How far the recording page's video zooms in, and by how much per step. */
const ZOOM_MAX = 4;
const ZOOM_STEP = 1.25;

function ZoomButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      <button type="button" onClick={onClick} disabled={disabled} aria-label={label} className="flex size-6 items-center justify-center rounded hover:bg-white/15 disabled:opacity-40">
        {children}
      </button>
    </Tooltip>
  );
}

/**
 * What the colours and marks mean, in titled groups that stay together when they
 * wrap: the trail's speed shading, the markers (clicks, or tracking stretches), and
 * the tracking position strip when there is one.
 */
function Key({ legend, states }: { legend: LegendItem[]; states: boolean }) {
  const group = (title: string, items: ReactNode) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="font-medium text-ink-2">{title}</span>
      {items}
    </div>
  );
  const item = (label: string, swatch: ReactNode) => (
    <span key={label} className="flex items-center gap-1.5">
      {swatch}
      {label}
    </span>
  );
  const marks = legend.some((l) => l.shape === 'line') ? 'Off target' : 'Shots';
  return (
    <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2 border-t border-line pt-2.5 text-xs text-ink-3">
      {group(
        'Trail',
        <span className="flex items-center gap-1.5">
          slow
          <span className="inline-block h-1.5 w-14 rounded-full" style={{ background: 'linear-gradient(90deg, hsl(212 80% 62%), hsl(212 80% 28%))' }} />
          fast
        </span>,
      )}
      {legend.length > 0 &&
        group(
          marks,
          legend.map((l) =>
            item(
              l.label,
              l.shape === 'line' ? (
                <span className="inline-block h-1 w-3.5 rounded-full" style={{ background: l.color }} />
              ) : l.hit ? (
                <span className="inline-block size-2 rounded-full" style={{ background: l.color }} />
              ) : (
                <span className="inline-block size-2.5 rounded-full border-2" style={{ borderColor: l.color }} />
              ),
            ),
          ),
        )}
      {states &&
        group(
          'Position',
          TRACK_STATES.map((k) => item(TRACK_STATE_LABELS[k], <span className="inline-block h-2 w-3 rounded-sm" style={{ background: TRACK_STATE_COLORS[k] }} />)),
        )}
    </div>
  );
}

/**
 * Tracking at a glance: where the crosshair was relative to the target over the
 * whole recording (on, behind, ahead, off), aligned with the position slider.
 * Click to jump there.
 */
function StateStrip({
  states,
  replay,
  time,
  from,
  span,
  onTime,
}: {
  states: (TrackState | null)[];
  replay: ReplayData;
  time: number;
  from: number;
  span: number;
  onTime: (ms: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);
  const H = 16;
  useEffect(() => {
    const c = ref.current;
    if (!c || !w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = H * dpr;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, H);
    const x = (t: number) => ((t - from) / span) * w;
    const color = Object.fromEntries(TRACK_STATES.map((k) => [k, cssVar(c, TRACK_STATE_COLORS[k])])) as Record<TrackState, string>;
    for (let k = 0; k < states.length; k++) {
      const st = states[k];
      if (!st) continue;
      const t1 = k + 1 < replay.t.length ? replay.t[k + 1] : replay.duration;
      if (t1 < from || replay.t[k] > from + span) continue;
      const x0 = x(replay.t[k]);
      ctx.fillStyle = color[st];
      ctx.fillRect(x0, 0, Math.max(0.5, x(t1) - x0), H);
    }
    // Current position.
    if (time >= from && time <= from + span) {
      ctx.fillStyle = cssVar(c, 'var(--ink)');
      ctx.fillRect(Math.round(x(time)) - 1, 0, 2, H);
    }
  }, [states, replay, time, w, from, span]);
  return (
    <canvas
      ref={ref}
      style={{ height: H }}
      className="block w-full flex-1 cursor-pointer rounded-sm bg-surface-2"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onTime(from + ((e.clientX - r.left) / r.width) * span);
      }}
      aria-label="Where the crosshair was relative to the target over time"
    />
  );
}

/**
 * What is happening now (a tracking miss), off to the side so it never covers the
 * target. Drag it anywhere over the replay (e.g. away from the game's own UI);
 * double-click to put it back in the top-left corner.
 */
function Caption({
  span,
  opacity,
  pos,
  onMove,
}: {
  span: ReplaySpan;
  opacity: number;
  pos: CaptionPos;
  onMove: (p: CaptionPos, save: boolean) => void;
}) {
  // Grab offset inside the caption (used in handlers only), and whether dragging.
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const place = (e: React.PointerEvent<HTMLDivElement>, save: boolean) => {
    const el = e.currentTarget;
    const box = el.parentElement?.getBoundingClientRect();
    if (!box || !drag.current) return;
    // Keep it inside the replay; store the top-left corner as a share of the free space.
    const freeX = Math.max(1, box.width - el.offsetWidth);
    const freeY = Math.max(1, box.height - el.offsetHeight);
    const x = Math.min(freeX, Math.max(0, e.clientX - box.left - drag.current.dx));
    const y = Math.min(freeY, Math.max(0, e.clientY - box.top - drag.current.dy));
    onMove({ x: x / freeX, y: y / freeY }, save);
  };
  return (
    <div
      className="absolute flex cursor-grab touch-none select-none items-center gap-1.5 rounded-md bg-black/65 px-2 py-1 text-sm font-medium text-white active:cursor-grabbing"
      style={{
        // Fully visible while dragging, so it can be placed even as it fades.
        opacity: dragging ? 1 : opacity,
        // left/top are shares of the replay, the translate the same share of the
        // caption's own size: it sits at that share of the free space, always inside.
        left: `${pos.x * 100}%`,
        top: `${pos.y * 100}%`,
        transform: `translate(${-pos.x * 100}%, ${-pos.y * 100}%)`,
      }}
      title="Drag to move; double-click to reset"
      aria-live="polite"
      onPointerDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        setDragging(true);
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => drag.current && place(e, false)}
      onPointerUp={(e) => {
        place(e, true);
        drag.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDragging(false);
      }}
      onDoubleClick={() => onMove(CAPTION_HOME, true)}
    >
      <span className="inline-block h-1 w-3.5 rounded-full" style={{ background: span.color }} />
      {span.label}
    </div>
  );
}

/** Timeline window when zoomed in (ms); longer recordings start zoomed in. */
const WINDOW_MS = 15_000;

/**
 * Everything along the recording, under the position slider, one labelled row
 * each: missed and hit clicks, tracking misses (as stretches), and where the
 * crosshair was relative to the target. Zoomed in, all rows show the same 15 s
 * window following playback, so nothing piles up; zoomed out, the whole
 * recording. Hover a mark for what it was; click to jump just before it.
 * Anything not played yet is faded.
 */
function Timeline({
  shots,
  spans,
  states,
  replay,
  start,
  time,
  onTime,
}: {
  shots: { s: ReplayMark; rt: number }[];
  spans: ReplaySpan[];
  states?: (TrackState | null)[] | null;
  replay: ReplayData;
  start: number;
  time: number;
  onTime: (t: number) => void;
}) {
  const dur = Math.max(1, replay.duration);
  const [zoomed, setZoomed] = useState(dur > WINDOW_MS);
  const span = zoomed ? Math.min(WINDOW_MS, dur) : dur;
  // Keep the playhead a third of the way in, clamped to the recording.
  const from = zoomed ? Math.min(Math.max(0, time - span / 3), dur - span) : 0;
  const x = (t: number) => `${((t - from) / span) * 100}%`;
  const inView = (t0: number, t1 = t0) => t1 >= from && t0 <= from + span;
  const jump = (t: number) => onTime(Math.max(0, t - LEAD_MS));
  const step = span > 40_000 ? 10_000 : span > 15_000 ? 5_000 : 2_000;
  const ticks: number[] = [];
  for (let t = Math.ceil(from / step) * step; t <= from + span; t += step) ticks.push(t);
  if (!shots.length && !spans.length && !states) return null;

  const misses = shots.filter((x) => !x.s.hit).length;
  const summary = [
    shots.length > 0 && `${shots.length - misses} hits · ${misses} misses`,
    spans.length > 0 && `${spans.length} times off the target`,
  ].filter(Boolean);
  const playhead = inView(time) && (
    <span className="pointer-events-none absolute inset-y-0 w-px bg-ink-3" style={{ left: x(time) }} aria-hidden />
  );
  const row = (label: string, body: ReactNode) => (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0 text-xs text-ink-3">{label}</span>
      {body}
    </div>
  );
  const shotRow = (hit: boolean) => (
    <div className="relative h-5 flex-1 rounded-sm bg-surface-2/50">
      {shots
        .filter(({ s, rt }) => s.hit === hit && inView(rt))
        .map(({ s, rt }, k) => {
          const label = `${fmt(rt)} · ${s.label ?? (s.hit ? 'Hit' : 'Miss')}`;
          return (
            <button
              key={`${s.t}:${k}`}
              type="button"
              className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[opacity,scale] hover:scale-150 ${rt > time ? 'opacity-40' : ''} ${
                hit ? 'size-2' : 'size-3 border-2 bg-surface'
              }`}
              style={{ left: x(rt), ...(hit ? { background: s.color } : { borderColor: s.color }) }}
              title={label}
              aria-label={label}
              onClick={() => jump(rt)}
            />
          );
        })}
      {playhead}
    </div>
  );

  return (
    <div className="mt-3 space-y-1.5" aria-label="Timeline">
      <div className="flex items-center justify-between text-xs text-ink-3">
        <span className="num">
          {summary.join(' · ')}
          {zoomed && `${summary.length ? ' · ' : ''}showing ${fmt(from)}–${fmt(from + span)}`}
        </span>
        {dur > WINDOW_MS && (
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setZoomed((z) => !z)}>
            {zoomed ? 'Show whole recording' : 'Zoom in'}
          </Button>
        )}
      </div>
      {shots.length > 0 && row('Misses', shotRow(false))}
      {shots.length > 0 && row('Hits', shotRow(true))}
      {spans.length > 0 &&
        row(
          'Off target',
          <div className="relative h-5 flex-1 rounded-sm bg-surface-2/50">
            {spans
              .filter((sp) => inView(sp.start - start, sp.end - start))
              .map((sp, k) => {
                const t0 = Math.max(from, sp.start - start);
                const t1 = Math.min(from + span, sp.end - start);
                const label = `${sp.label} · ${fmt(sp.at - start)}`;
                return (
                  <button
                    // A dash flick and a tracking miss can start together.
                    key={`${sp.start}:${k}`}
                    type="button"
                    className={`absolute top-1 bottom-1 min-w-1 rounded-sm transition-opacity hover:brightness-125 ${sp.start - start > time ? 'opacity-40' : ''}`}
                    style={{ left: x(t0), width: `${((t1 - t0) / span) * 100}%`, background: sp.color }}
                    title={label}
                    aria-label={label}
                    onClick={() => jump(spanJump(sp) - start)}
                  />
                );
              })}
            {playhead}
          </div>,
        )}
      {states && row('Position', <StateStrip states={states} replay={replay} time={time} from={from} span={span} onTime={onTime} />)}
      <div className="flex gap-2">
        <span className="w-20 shrink-0" />
        <div className="num relative h-4 flex-1 text-[11px] text-ink-3">
          {ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2" style={{ left: x(t) }}>
              {Math.round(t / 1000)}s
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
