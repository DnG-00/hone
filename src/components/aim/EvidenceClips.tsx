// The Advice card's evidence popup: short looping clips of the moments a habit
// showed up, across the recordings it came from.
import { ChevronLeft, ChevronRight, Loader2, ZoomIn } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AdviceExample } from '../../lib/advice';
import { MISS_COLORS, TRACK_STATE_COLORS, type MissKind, type TrackState } from '../../lib/aim/analysis';
import { gatherClips, type Clip, type Moment } from '../../lib/aim/evidence';
import { analyseRec, cachedAnalysis, momentsFor } from '../../lib/aim/evidenceCache';
import type { RecordingAnalysis } from '../../lib/aim/recordingAnalysis';
import type { AimRecording } from '../../lib/aim/store';
import { href } from '../../lib/router';
import { Button, Dialog } from '../ui';
import { ExportVideoButton } from './ExportVideoButton';
import { RecordingReplay } from './RecordingReplay';

/** Shown either side of a moment, ms. */
const PAD_MS = 1500;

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

  const current = clip ? (
    <ClipPlayer
      key={`${clip.rec.rec.id}:${clip.moment.t}`}
      rec={clip.rec.rec}
      moment={clip.moment}
      extra={
        <a href={href({ page: 'aimRecording', id: clip.rec.rec.id })} className="px-1 text-sm text-accent hover:underline" onClick={() => onOpenChange(false)}>
          Open full recording →
        </a>
      }
    />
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
  );
  const arrow = (d: number) => (
    <Button variant="ghost" size="sm" className="h-16 shrink-0 self-center px-1.5" onClick={() => go(d)} disabled={clips.length < 2} aria-label={d < 0 ? 'Previous clip' : 'Next clip'}>
      {d < 0 ? <ChevronLeft className="size-6" /> : <ChevronRight className="size-6" />}
    </Button>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setIndex(0);
      }}
      title={title}
      className="w-[min(64rem,calc(100vw-2rem))]"
      description={clips.length ? `Clip ${i + 1} of ${clips.length}${loading ? '…' : ''}` : undefined}
    >
      {/* What this clip shows, first: the moment, then where it's from. */}
      {clip ? (
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="flex items-center gap-2 text-base font-medium text-ink">
            <span className="inline-block size-2.5 rounded-full" style={{ background: toneColor(clip.moment.tone) }} />
            {clip.moment.label}
          </span>
          <span className="text-sm text-ink-3">
            {clip.rec.ex.scenario} · {fmtDate(clip.rec.ex.date)} · {clip.rec.ex.value} in this recording
          </span>
        </div>
      ) : null}

      <div className="flex gap-1">
        {arrow(-1)}
        <div className="min-w-0 flex-1">{current}</div>
        {arrow(1)}
      </div>

      {/* Every clip as a dot in its kind's colour; the current one ringed. */}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {clips.map((c, k) => {
          const label = `Clip ${k + 1}: ${c.moment.label} · ${c.rec.ex.scenario} · ${fmtDate(c.rec.ex.date)}`;
          return (
            <button
              key={`${c.rec.rec.id}:${c.moment.t}`}
              type="button"
              onClick={() => setIndex(k)}
              aria-current={k === i}
              aria-label={label}
              title={label}
              className={`size-3 rounded-full transition-transform hover:scale-125 ${k === i ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : 'opacity-60 hover:opacity-100'}`}
              style={{ background: toneColor(c.moment.tone) }}
            />
          );
        })}
        {loading ? <Loader2 className="size-4 animate-spin text-ink-3" aria-label="Loading more clips" /> : null}
      </div>
    </Dialog>
  );
}

const fmtDate = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** One moment in its recording's replay (video when saved), looping ±1.5 s: the same player as the recording page. */
function ClipPlayer({ rec, moment, extra }: { rec: AimRecording; moment: Moment; extra?: ReactNode }) {
  const [data, setData] = useState<RecordingAnalysis | null | undefined>(() => cachedAnalysis(rec.id));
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
      <RecordingReplay
        rec={rec}
        data={data}
        time={time ?? loop.from}
        onTime={setTime}
        loop={loop}
        autoPlay
        zoom={rec.video && zoom ? 2 : 1}
        compact
        toolbar={
          <>
            {rec.video ? (
              <Button size="sm" className="h-8" variant={zoom ? 'secondary' : 'ghost'} icon={<ZoomIn />} onClick={() => setZoom((z) => !z)} aria-pressed={zoom}>
                Zoom
              </Button>
            ) : null}
            <ExportVideoButton rec={rec} data={data} range={loop} />
            {extra}
          </>
        }
      />
      {!rec.video ? <p className="mt-2 text-xs text-ink-3">No video was saved for this recording; showing the reconstruction.</p> : null}
    </div>
  );
}
