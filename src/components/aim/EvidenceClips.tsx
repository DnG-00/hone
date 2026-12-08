// The Advice card's evidence popup: short looping clips of the moments a habit
// showed up, across the recordings it came from.
import { ChevronLeft, ChevronRight, Loader2, ZoomIn } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AdviceExample } from '../../lib/advice';
import { analyse, MISS_COLORS, TRACK_STATE_COLORS, type MissKind, type TrackState } from '../../lib/aim/analysis';
import { evidenceTimes, gatherClips, type Clip, type Moment } from '../../lib/aim/evidence';
import { aimUnits } from '../../lib/aim/geometry';
import { buildReplay } from '../../lib/aim/replay';
import type { AimRecording } from '../../lib/aim/store';
import { decodeTrace } from '../../lib/aim/types';
import { videoSrc } from '../../lib/aim/videos';
import { db } from '../../lib/db';
import { href } from '../../lib/router';
import { Button, Dialog } from '../ui';
import { Replay } from './Replay';

/** Seconds shown either side of a moment. */
const PAD_S = 1.5;
/** The moment ring shows this long around the moment, s. */
const RING_S = 0.2;

// Moments per recording and habit, kept for the session: finding them means
// decoding and analysing the whole recording.
const cache = new Map<string, Moment[]>();

async function momentsFor(rec: AimRecording, group: string): Promise<Moment[]> {
  const key = `${rec.id}:${group}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let out: Moment[] = [];
  if (rec.trace) {
    const run = rec.runId ? await db.runs.get(rec.runId) : undefined;
    const { frames, clicks } = decodeTrace(rec.trace);
    if (frames.length >= 2) {
      const a = analyse(frames, clicks, aimUnits(frames, rec), run ? { hits: run.hits, shots: run.hits + run.misses } : undefined);
      out = evidenceTimes(group, a, frames);
    }
  }
  cache.set(key, out);
  return out;
}

const toneColor = (tone: string) => MISS_COLORS[tone as MissKind] ?? TRACK_STATE_COLORS[tone as TrackState] ?? 'var(--ink-3)';

export function EvidenceClips({
  open,
  onOpenChange,
  title,
  group,
  examples,
  recordings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** The habit (`Check.group`). */
  group: string;
  /** The tip's example recordings, newest first. */
  examples: readonly AdviceExample[];
  recordings: readonly AimRecording[];
}) {
  const recs = useMemo(() => {
    const byId = new Map(recordings.map((r) => [r.id, r]));
    return examples.map((e) => ({ ex: e, rec: byId.get(e.id) })).filter((x): x is { ex: AdviceExample; rec: AimRecording } => !!x.rec?.trace);
  }, [examples, recordings]);
  const [found, setFound] = useState<Map<string, Moment[]>>(new Map());
  const [index, setIndex] = useState(0);

  // One recording at a time, shown as each finishes; yields between them so the popup stays responsive.
  useEffect(() => {
    if (!open) return;
    let stop = false;
    (async () => {
      for (const { rec } of recs) {
        await new Promise((r) => setTimeout(r, 0));
        if (stop) return;
        const ms = await momentsFor(rec, group);
        if (stop) return;
        setFound((f) => new Map(f).set(rec.id, ms));
      }
    })();
    return () => {
      stop = true;
    };
  }, [open, recs, group]);

  const loading = recs.some(({ rec }) => !found.has(rec.id));
  const clips = useMemo(
    () => gatherClips(recs.filter(({ rec }) => found.has(rec.id)).map((x) => ({ rec: x, moments: found.get(x.rec.id)! }))),
    [recs, found],
  );
  const i = Math.min(index, Math.max(0, clips.length - 1));
  const clip = clips[i] as Clip<{ ex: AdviceExample; rec: AimRecording }> | undefined;
  const go = (d: number) => clips.length && setIndex((i + d + clips.length) % clips.length);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setIndex(0);
      }}
      title={title}
      description={clips.length ? `Clip ${i + 1} of ${clips.length}${loading ? '…' : ''}` : undefined}
    >
      {clip ? (
        <ClipPlayer key={`${clip.rec.rec.id}:${clip.moment.t}`} rec={clip.rec.rec} moment={clip.moment} />
      ) : (
        <div className="flex aspect-video items-center justify-center rounded-md bg-surface-2 text-sm text-ink-3">
          {loading ? (
            <span className="flex items-center gap-2">
              <Loader2 className="size-4 animate-spin" /> Finding the moments…
            </span>
          ) : (
            'No moments found in the saved recordings.'
          )}
        </div>
      )}

      {clip ? (
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <div>
            <span className="font-medium text-ink">{clip.moment.label}</span>
            <span className="text-ink-3">
              {' '}
              · {clip.rec.ex.scenario} · {fmtDate(clip.rec.ex.date)} · {clip.rec.ex.value} in this recording
            </span>
          </div>
          <a href={href({ page: 'aimRecording', id: clip.rec.rec.id })} className="text-accent hover:underline" onClick={() => onOpenChange(false)}>
            Open full recording →
          </a>
        </div>
      ) : null}

      <div className="mt-3 flex items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => go(-1)} disabled={clips.length < 2} aria-label="Previous clip">
          <ChevronLeft className="size-4" />
        </Button>
        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {clips.map((c, k) => (
            <button
              key={`${c.rec.rec.id}:${c.moment.t}`}
              type="button"
              onClick={() => setIndex(k)}
              aria-current={k === i}
              title={`${c.rec.ex.scenario} · ${fmtDate(c.rec.ex.date)} · ${c.moment.label}`}
              className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs tabular-nums ${
                k === i ? 'border-accent bg-accent/10 text-ink' : 'border-line text-ink-2 hover:bg-surface-2'
              }`}
            >
              <span className="inline-block size-2 rounded-full" style={{ background: toneColor(c.moment.tone) }} />
              {k + 1}
            </button>
          ))}
          {loading ? <Loader2 className="size-4 animate-spin self-center text-ink-3" aria-label="Loading more clips" /> : null}
        </div>
        <Button variant="secondary" size="sm" onClick={() => go(1)} disabled={clips.length < 2} aria-label="Next clip">
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </Dialog>
  );
}

const fmtDate = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** One moment: the video looping ±1.5 s at half speed, or the replay when no video was saved. */
function ClipPlayer({ rec, moment }: { rec: AimRecording; moment: Moment }) {
  const [videoError, setVideoError] = useState(false);
  if (rec.video && !videoError) return <VideoClip rec={rec} video={rec.video} moment={moment} onError={() => setVideoError(true)} />;
  return <ReplayClip rec={rec} moment={moment} />;
}

function VideoClip({
  rec,
  video,
  moment,
  onError,
}: {
  rec: AimRecording;
  video: NonNullable<AimRecording['video']>;
  moment: Moment;
  onError: () => void;
}) {
  const el = useRef<HTMLVideoElement>(null);
  const [zoom, setZoom] = useState(true);
  const [ring, setRing] = useState(false);
  const at = (moment.t - (video.start + (video.offset ?? 0))) / 1000;
  const from = Math.max(0, at - PAD_S);
  const to = at + PAD_S;

  const src = videoSrc(video.path);
  // Load the video here (not as a prop) so the cleanup can free its decoder,
  // then loop the window and show the ring at the moment.
  useEffect(() => {
    const v = el.current;
    if (!v) return;
    v.src = src;
    v.defaultPlaybackRate = 0.5;
    let raf = 0;
    const tick = () => {
      // Seeking before the video has loaded (or mid-seek) would restart the load every frame.
      if (v.readyState >= 1 && !v.seeking && (v.currentTime >= to || v.ended || v.currentTime < from - 0.25)) v.currentTime = from;
      setRing(Math.abs(v.currentTime - at) <= RING_S);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      // Free the decoder when the clip changes or the popup closes.
      v.removeAttribute('src');
      v.load();
    };
  }, [src, from, to, at]);

  return (
    <div>
      <div className="relative aspect-video overflow-hidden rounded-md bg-black">
        <video
          ref={el}
          muted
          playsInline
          autoPlay
          preload="auto"
          className="absolute inset-0 size-full object-contain transition-transform"
          style={{ transform: zoom ? 'scale(2)' : undefined }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            v.playbackRate = 0.5;
            v.currentTime = from;
          }}
          onPlay={(e) => (e.currentTarget.playbackRate = 0.5)}
          onError={onError}
        />
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 size-16 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-opacity"
          style={{ borderColor: toneColor(moment.tone), opacity: ring ? 1 : 0 }}
          aria-hidden
        />
      </div>
      <div className="mt-2 flex items-center justify-between text-xs text-ink-3">
        <span>
          {recordingTitleShort(rec)} · looping 3 s at half speed
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => !z)}
          aria-pressed={zoom}
          className={`flex items-center gap-1 rounded-md px-2 py-1 ${zoom ? 'bg-surface-2 text-ink' : 'hover:bg-surface-2'}`}
        >
          <ZoomIn className="size-3.5" /> Zoom on crosshair
        </button>
      </div>
    </div>
  );
}

const recordingTitleShort = (r: AimRecording) => r.scenario ?? r.label ?? 'Recording';

/** No video: the replay in crosshair view, starting just before the moment. */
function ReplayClip({ rec, moment }: { rec: AimRecording; moment: Moment }) {
  const data = useMemo(() => {
    if (!rec.trace) return null;
    const { frames } = decodeTrace(rec.trace);
    if (frames.length < 2) return null;
    const units = aimUnits(frames, rec);
    return { units, replay: buildReplay(frames, units), start: frames[0].t };
  }, [rec]);
  const [time, setTime] = useState(() => (data ? Math.max(0, moment.t - data.start - PAD_S * 1000) : 0));
  if (!data) return null;
  return (
    <div>
      <p className="mb-2 text-xs text-ink-3">No video was saved for this recording; showing the replay instead.</p>
      <Replay
        replay={data.replay}
        shots={[{ t: moment.t, hit: false, color: toneColor(moment.tone), label: moment.label }]}
        legend={[{ label: moment.label, color: toneColor(moment.tone) }]}
        start={data.start}
        hfov={data.units.hfov}
        focal={data.units.focal}
        screenW={rec.screenW}
        time={time}
        onTime={setTime}
      />
    </div>
  );
}
