// The Advice card's evidence popup: short looping clips of the moments a habit
// showed up, across the recordings it came from.
import { ChevronLeft, ChevronRight, Loader2, ZoomIn } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AdviceExample } from '../../lib/advice';
import { MISS_COLORS, TRACK_STATE_COLORS, type MissKind, type TrackState } from '../../lib/aim/analysis';
import { evidenceTimes, gatherClips, type Clip, type Moment } from '../../lib/aim/evidence';
import { analyseRecording, type RecordingAnalysis } from '../../lib/aim/recordingAnalysis';
import type { AimRecording } from '../../lib/aim/store';
import { db } from '../../lib/db';
import { href } from '../../lib/router';
import { Button, Dialog } from '../ui';
import { RecordingReplay } from './RecordingReplay';

/** Shown either side of a moment, ms. */
const PAD_MS = 1500;

// Kept for the session: decoding and analysing a whole recording is the slow
// part. Analyses only for the last few recordings (they are large); moments for all.
const momentCache = new Map<string, Moment[]>();
const analysed = new Map<string, RecordingAnalysis | null>();
const KEEP_ANALYSED = 6;

async function analyseRec(rec: AimRecording): Promise<RecordingAnalysis | null> {
  if (analysed.has(rec.id)) return analysed.get(rec.id)!;
  const run = rec.trace && rec.runId ? await db.runs.get(rec.runId) : undefined;
  const out = analyseRecording(rec, run);
  analysed.set(rec.id, out);
  while (analysed.size > KEEP_ANALYSED) analysed.delete(analysed.keys().next().value!);
  return out;
}

async function momentsFor(rec: AimRecording, group: string): Promise<Moment[]> {
  const key = `${rec.id}:${group}`;
  const hit = momentCache.get(key);
  if (hit) return hit;
  const a = await analyseRec(rec);
  const out = a ? evidenceTimes(group, a.analysis, a.frames) : [];
  momentCache.set(key, out);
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
      // The replay uses the arrows to step frames when it has focus.
      if (e.defaultPrevented) return;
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
      className="w-[min(60rem,calc(100vw-2rem))]"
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

/** One moment in its recording's replay (video when saved), looping ±1.5 s: the same player as the recording page. */
function ClipPlayer({ rec, moment }: { rec: AimRecording; moment: Moment }) {
  const [data, setData] = useState<RecordingAnalysis | null | undefined>(() => (analysed.has(rec.id) ? analysed.get(rec.id) : undefined));
  useEffect(() => {
    if (data !== undefined) return;
    let stop = false;
    analyseRec(rec).then((a) => !stop && setData(a));
    return () => {
      stop = true;
    };
  }, [rec, data]);
  const loop = useMemo(() => {
    const at = moment.t - (data?.start ?? 0);
    return { from: Math.max(0, at - PAD_MS), to: at + PAD_MS };
  }, [data, moment]);
  const [time, setTime] = useState<number | null>(null);
  const [zoom, setZoom] = useState(true);

  if (!data)
    return (
      <div className="flex aspect-video items-center justify-center rounded-md bg-surface-2 text-sm text-ink-3">
        {data === null ? 'This recording has no replay.' : <Loader2 className="size-5 animate-spin" aria-label="Loading clip" />}
      </div>
    );
  return (
    <div>
      <RecordingReplay rec={rec} data={data} time={time ?? loop.from} onTime={setTime} loop={loop} autoPlay zoom={rec.video && zoom ? 2 : 1} />
      <div className="mt-2 flex items-center justify-between text-xs text-ink-3">
        <span>{rec.video ? 'Looping 3 s around the moment' : 'No video was saved for this recording; showing the reconstruction, looping 3 s around the moment.'}</span>
        {rec.video ? (
          <button
            type="button"
            onClick={() => setZoom((z) => !z)}
            aria-pressed={zoom}
            className={`flex items-center gap-1 rounded-md px-2 py-1 ${zoom ? 'bg-surface-2 text-ink' : 'hover:bg-surface-2'}`}
          >
            <ZoomIn className="size-3.5" /> Zoom on crosshair
          </button>
        ) : null}
      </div>
    </div>
  );
}
