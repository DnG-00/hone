import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronDown, Gauge, Loader2, Route, Target, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ADVICE_WINDOW_DAYS, adviceFor, type Advice } from '../../lib/advice';
import type { Moment } from '../../lib/aim/evidence';
import { momentsFor } from '../../lib/aim/evidenceCache';
import type { AimRecording } from '../../lib/aim/store';
import type { AimType } from '../../lib/analysis';
import { scenarioKey } from '../../lib/benchmark';
import { holdVideo, videoSrc } from '../../lib/aim/videos';
import { db } from '../../lib/db';
import { fmtDay } from '../../lib/format';
import { href } from '../../lib/router';
import { CardBody, Section } from '../ui';
import { EvidenceClips } from './EvidenceClips';

const ICONS: Record<Advice['kind'], typeof Target> = {
  'habit-clicking': Target,
  'habit-tracking': Route,
  plateau: TrendingUp,
  speed: Gauge,
};

/**
 * Short tips from the last two weeks of runs and recordings across every
 * benchmark, each with the numbers behind it. With `scenario`, only that
 * scenario's (pass its recordings), titled for it, with `empty` shown when
 * nothing stands out.
 */
export function AdviceCard({
  recordings,
  scenario,
  unlistedType,
  empty,
}: {
  recordings: readonly AimRecording[];
  scenario?: string;
  /** The scenario's aim type when it's in no benchmark (see adviceFor). */
  unlistedType?: AimType;
  empty?: ReactNode;
}) {
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const runs = useLiveQuery(
    () => (scenario ? db.runs.filter((r) => scenarioKey(r.scenario) === scenarioKey(scenario)).toArray() : db.runs.toArray()),
    [scenario],
  );
  const [now] = useState(() => Date.now());
  const tips = useMemo(
    () => (benchmarks && runs ? adviceFor({ benchmarks, runs, recordings, now, unlistedType }) : []),
    [benchmarks, runs, recordings, now, unlistedType],
  );
  const [open, setOpen] = useState<string | null>(null);
  const [playing, setPlaying] = useState<Advice | null>(null);
  if (!benchmarks || !runs) return null;

  return (
    <Section
      title={scenario ? 'Advice for this scenario' : 'Advice'}
      description={`From your last ${ADVICE_WINDOW_DAYS} days of ${scenario ? 'its ' : ''}runs and aim recordings. Each tip shows the numbers it's based on.`}
    >
      <CardBody className="pt-1">
        {tips.length ? (
          <ul className="divide-y divide-line">
            {tips.map((t) => (
              <Tip
                key={t.id}
                tip={t}
                recordings={recordings}
                expanded={open === t.id}
                onToggle={() => setOpen((o) => (o === t.id ? null : t.id))}
                onPlay={() => setPlaying(t)}
              />
            ))}
          </ul>
        ) : (
          (empty ?? <p className="py-2 text-sm text-ink-3">No recent data to advise on. Play and record some benchmark scenarios.</p>)
        )}
      </CardBody>
      {playing?.group && playing.examples ? (
        <EvidenceClips
          open
          onOpenChange={(o) => !o && setPlaying(null)}
          title={playing.title}
          group={playing.group}
          examples={playing.examples}
          recordings={recordings}
        />
      ) : null}
    </Section>
  );
}

function Tip({
  tip: t,
  recordings,
  expanded,
  onToggle,
  onPlay,
}: {
  tip: Advice;
  recordings: readonly AimRecording[];
  expanded: boolean;
  onToggle: () => void;
  onPlay: () => void;
}) {
  const Icon = ICONS[t.kind];
  // The example recordings that can still be replayed (the replay data is removed
  // after the retention period), newest first.
  const playable = useMemo(() => {
    if (!t.group || !t.examples?.length) return [];
    const byId = new Map(recordings.map((r) => [r.id, r]));
    return t.examples.map((e) => byId.get(e.id)).filter((r): r is AimRecording => !!r?.hasTrace);
  }, [t, recordings]);
  const detailId = `advice-${t.id}`;

  return (
    <li className="py-4 first:pt-1 last:pb-0">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0 text-ink-2" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold text-ink">{t.title}</p>
          <p className="mt-0.5 text-sm leading-relaxed text-ink">{t.text}</p>
          <p className="num mt-1.5 text-sm leading-relaxed text-ink-2">{t.evidence}</p>
        </div>
        <div className="flex shrink-0 items-start gap-2">
          {t.group && playable.length ? <EvidenceTile group={t.group} recs={playable} evidence={t.evidence} onPlay={onPlay} /> : null}
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-controls={detailId}
            aria-label={expanded ? 'Hide details' : 'Show details'}
            className="-m-1 rounded-md p-1 text-ink-3 hover:bg-surface-2 hover:text-ink"
          >
            <ChevronDown className={`size-5 transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>
      {expanded ? (
        <div id={detailId} className="ml-8 mt-3 space-y-2.5 rounded-md bg-surface-2 px-4 py-3 text-sm leading-relaxed text-ink-2">
          <p>{t.why}</p>
          {t.trend ? <TrendLine trend={t.trend} /> : null}
          {t.examples?.length ? (
            <div>
              <p className="text-ink-3">Seen in</p>
              <ul className="mt-0.5 space-y-0.5">
                {t.examples.map((e) => (
                  <li key={e.id}>
                    <a href={href({ page: 'aimRecording', id: e.id })} className="hover:text-accent hover:underline">
                      {e.scenario} · {fmtDay(e.date)} · <span className="num">{e.value}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {t.recent?.length ? (
            <p>
              <span className="text-ink-3">Last scores </span>
              <span className="num">{t.recent.map((s) => Math.round(s).toLocaleString()).join(' · ')}</span>
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** Hover to play it, a little either side. */
const TILE_PAD_S = 1.5;

/**
 * A preview of a tip's clips: the moment of its first clip (from the newest example
 * recording with a saved video), zoomed on the crosshair like the clips. Hovering
 * plays it, slowed down; clicking opens every clip.
 */
function EvidenceTile({ group, recs, evidence, onPlay }: { group: string; recs: readonly AimRecording[]; evidence: string; onPlay: () => void }) {
  const source = recs.find((r) => r.video);
  // Undefined while the recording is analysed; null if it has no such moment.
  const [moment, setMoment] = useState<Moment | null | undefined>(undefined);
  useEffect(() => {
    if (!source) return;
    let stop = false;
    momentsFor(source, group).then((ms) => !stop && setMoment(ms[0] ?? null));
    return () => {
      stop = true;
    };
  }, [source, group]);
  const v = source?.video;
  const name = v?.name;
  useEffect(() => (name ? holdVideo(name) : undefined), [name]);
  const at = v && moment ? Math.max(0, (moment.t - (v.start + (v.offset ?? 0))) / 1000) : null;
  const el = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);

  const hover = (on: boolean) => {
    const video = el.current;
    if (!video || at === null) return;
    video.currentTime = on ? Math.max(0, at - TILE_PAD_S) : at;
    if (on) {
      video.playbackRate = 0.5;
      video.play().catch(() => {});
    } else video.pause();
  };

  return (
    <button
      type="button"
      onClick={onPlay}
      onMouseEnter={() => hover(true)}
      onMouseLeave={() => hover(false)}
      aria-label={`Play evidence clips: ${evidence}`}
      className="relative aspect-video w-44 overflow-hidden rounded-md bg-surface-2 ring-accent outline-none hover:ring-2 focus-visible:ring-2 sm:w-60"
    >
      {v && at !== null ? (
        <video
          ref={el}
          src={videoSrc(v.path, v.compressed)}
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => (e.currentTarget.currentTime = at)}
          onSeeked={() => setReady(true)}
          // Loop the moment while hovered.
          onTimeUpdate={(e) => e.currentTarget.currentTime > at + TILE_PAD_S && (e.currentTarget.currentTime = Math.max(0, at - TILE_PAD_S))}
          className={`absolute inset-0 size-full scale-200 object-cover transition-opacity ${ready ? 'opacity-100' : 'opacity-0'}`}
        />
      ) : null}
      {source && (moment === undefined || (at !== null && !ready)) ? (
        <span className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="size-5 animate-spin text-ink-3" aria-label="Loading preview" />
        </span>
      ) : !v || at === null ? (
        <span className="absolute inset-0 flex items-center justify-center px-2 text-center text-xs text-ink-3">No video saved</span>
      ) : null}
    </button>
  );
}

/** "This week 4 of 5 · week before 1 of 3": fewer recordings with the habit is better. */
function TrendLine({ trend }: { trend: NonNullable<Advice['trend']> }) {
  const [a, n] = trend.thisWeek;
  const [b, m] = trend.lastWeek;
  const diff = a / n - b / m;
  const [mark, label, cls] =
    Math.abs(diff) < 0.1 ? ['=', 'about the same', 'text-ink-3'] : diff < 0 ? ['↓', 'less often', 'text-good'] : ['↑', 'more often', 'text-bad'];
  return (
    <p className="num">
      <span className="text-ink-3">This week </span>
      {a} of {n}
      <span className="text-ink-3"> · week before </span>
      {b} of {m}{' '}
      <span className={cls} title={label}>
        {mark} {label}
      </span>
    </p>
  );
}
