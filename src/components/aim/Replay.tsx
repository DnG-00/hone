import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MISS_COLORS, MISS_LABELS, type Shot } from '../../lib/aim/analysis';
import { indexAt, smoothCamera, speedColor, trailRange, type Replay as ReplayData } from '../../lib/aim/replay';
import { secondary } from '../ImportBar';

type View = 'world' | 'crosshair' | 'overview';

const VIEW_HELP: Record<View, string> = {
  world: 'Targets stay where they were in the game; the crosshair moves over them.',
  crosshair: 'Crosshair fixed in the centre, as you saw it.',
  overview: 'The whole recording at once.',
};

function cssVar(el: Element, value: string): string {
  const m = /^var\((--[\w-]+)\)$/.exec(value);
  return m ? getComputedStyle(el).getPropertyValue(m[1]).trim() : value;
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
  start,
  hfov,
  time,
  onTime,
}: {
  replay: ReplayData;
  shots: Shot[];
  /** Epoch ms of the first frame (shot times are epoch ms). */
  start: number;
  hfov: number;
  time: number;
  onTime: (ms: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>('world');
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.5);
  const [trailMs, setTrailMs] = useState(500);
  const [width, setWidth] = useState(800);
  const timeRef = useRef(time);
  useEffect(() => {
    timeRef.current = time;
  }, [time]);

  const cam = useMemo(() => smoothCamera(replay, 600), [replay]);
  const shotIdx = useMemo(
    () => shots.map((s) => ({ s, i: indexAt(replay, s.t - start), rt: s.t - start })),
    [shots, replay, start],
  );
  const misses = useMemo(() => shotIdx.filter((x) => !x.s.hit).map((x) => x.rt), [shotIdx]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Playback.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const next = timeRef.current + (now - last) * speed;
      last = now;
      if (next >= replay.duration) {
        onTime(replay.duration);
        setPlaying(false);
        return;
      }
      onTime(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, replay, onTime]);

  const height = Math.round((width * 9) / 16);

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
        ctx.arc(X(tg.x), Y(tg.y), Math.max(2, tg.r * scale), 0, Math.PI * 2);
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
      ctx.globalAlpha = Math.max(0.15, Math.min(1, age));
      ctx.strokeStyle = speedColor(replay.speed[k], dark);
      ctx.beginPath();
      ctx.moveTo(X(replay.yaw[k - 1]), Y(replay.pitch[k - 1]));
      ctx.lineTo(X(replay.yaw[k]), Y(replay.pitch[k]));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Shots: hits filled, misses as rings in the miss type's colour.
    const recent = view === 'overview' ? Infinity : Math.max(trailMs, 1000);
    for (const { s, i: si, rt } of shotIdx) {
      if (rt > time || time - rt > recent) continue;
      const px = X(replay.yaw[si]);
      const py = Y(replay.pitch[si]);
      ctx.beginPath();
      if (s.hit) {
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fillStyle = col('var(--good)');
        ctx.fill();
      } else {
        ctx.arc(px, py, 5, 0, Math.PI * 2);
        ctx.strokeStyle = col(MISS_COLORS[s.kind ?? 'static']);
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
  }, [replay, cam, shotIdx, time, view, trailMs, width, height, hfov]);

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
      const next = dir > 0 ? misses.find((t) => t > now + 1) : [...misses].reverse().find((t) => t < now - 1);
      if (next !== undefined) onTime(Math.max(0, next - 300));
    },
    [misses, onTime],
  );

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === ' ') {
      e.preventDefault();
      if (!playing && timeRef.current >= replay.duration) onTime(0);
      setPlaying((p) => !p);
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

  const select = 'rounded-md border border-line bg-surface px-2 py-1 text-sm';

  return (
    <div ref={box} tabIndex={0} onKeyDown={onKey} className="outline-none" aria-label="Replay (Space play/pause, arrows step, Shift+arrows previous/next miss)">
      <canvas ref={canvas} style={{ width, height }} className="block rounded-md" />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          className={secondary}
          onClick={() => {
            if (!playing && time >= replay.duration) onTime(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <button className={secondary} onClick={() => step(-1)} title="Previous frame (←)" aria-label="Previous frame">
          ‹
        </button>
        <button className={secondary} onClick={() => step(1)} title="Next frame (→)" aria-label="Next frame">
          ›
        </button>
        <button className={secondary} onClick={() => jumpMiss(-1)} title="Previous miss (Shift+←)">
          ‹ Miss
        </button>
        <button className={secondary} onClick={() => jumpMiss(1)} title="Next miss (Shift+→)">
          Miss ›
        </button>
        <span className="num text-sm text-ink-2">
          {fmt(time)} / {fmt(replay.duration)}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <select className={select} value={view} onChange={(e) => setView(e.target.value as View)} aria-label="View">
            <option value="world">World view</option>
            <option value="crosshair">Crosshair view</option>
            <option value="overview">Whole path</option>
          </select>
          <select className={select} value={speed} onChange={(e) => setSpeed(+e.target.value)} aria-label="Speed">
            <option value={0.25}>0.25×</option>
            <option value={0.5}>0.5×</option>
            <option value={1}>1×</option>
          </select>
          <select className={select} value={trailMs} onChange={(e) => setTrailMs(+e.target.value)} aria-label="Trail length">
            {[250, 500, 1000, 2000].map((t) => (
              <option key={t} value={t}>
                Trail {t / 1000}s
              </option>
            ))}
          </select>
        </div>
      </div>
      <input
        type="range"
        min={0}
        max={Math.max(1, replay.duration)}
        step={1}
        value={time}
        onChange={(e) => {
          setPlaying(false);
          onTime(+e.target.value);
        }}
        className="mt-2 w-full accent-[var(--accent)]"
        aria-label="Position"
      />
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-3">
        <span>{VIEW_HELP[view]}</span>
        <span className="flex items-center gap-1.5">
          Trail: slow
          <span className="inline-block h-1.5 w-16 rounded-full" style={{ background: 'linear-gradient(90deg, hsl(212 80% 62%), hsl(212 80% 28%))' }} />
          fast
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block size-2 rounded-full bg-good" /> hit
        </span>
        {Object.entries(MISS_LABELS).map(([k, label]) => (
          <span key={k} className="flex items-center gap-1">
            <span className="inline-block size-2.5 rounded-full border-2" style={{ borderColor: MISS_COLORS[k as keyof typeof MISS_COLORS] }} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}
