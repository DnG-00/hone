import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronDown, Gauge, Play, Route, Target, TrendingUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ADVICE_WINDOW_DAYS, adviceFor, type Advice } from '../../lib/advice';
import type { AimRecording } from '../../lib/aim/store';
import { db } from '../../lib/db';
import { href } from '../../lib/router';
import { Card, CardBody, CardHeader } from '../ui';
import { EvidenceClips } from './EvidenceClips';

const ICONS: Record<Advice['kind'], typeof Target> = {
  'habit-clicking': Target,
  'habit-tracking': Route,
  plateau: TrendingUp,
  speed: Gauge,
};

const fmtDate = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** Short tips from the last two weeks of runs and recordings across every benchmark, each with the numbers behind it. */
export function AdviceCard({ recordings }: { recordings: readonly AimRecording[] }) {
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const runs = useLiveQuery(() => db.runs.toArray(), []);
  const [now] = useState(() => Date.now());
  const tips = useMemo(
    () => (benchmarks && runs ? adviceFor({ benchmarks, runs, recordings, now }) : []),
    [benchmarks, runs, recordings, now],
  );
  const [open, setOpen] = useState<string | null>(null);
  const [playing, setPlaying] = useState<Advice | null>(null);
  if (!benchmarks || !runs) return null;

  return (
    <Card>
      <CardHeader
        title="Advice"
        description={`From your last ${ADVICE_WINDOW_DAYS} days of runs and aim recordings. Each tip shows the numbers it's based on.`}
      />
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
          <p className="py-2 text-sm text-ink-3">No recent data to advise on. Play and record some benchmark scenarios.</p>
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
    </Card>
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
  const canPlay = useMemo(() => {
    if (!t.group || !t.examples?.length) return false;
    const ids = new Set(t.examples.map((e) => e.id));
    // Clips need the replay data, which is removed after the retention period.
    return recordings.some((r) => ids.has(r.id) && !!r.trace);
  }, [t, recordings]);
  const detailId = `advice-${t.id}`;

  return (
    <li className="py-3 first:pt-1 last:pb-0">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">{t.title}</p>
          <p className="text-sm text-ink-2">{t.text}</p>
          {canPlay ? (
            <button
              type="button"
              onClick={onPlay}
              aria-label={`Play evidence clips: ${t.evidence}`}
              className="num mt-0.5 flex items-center gap-1.5 text-left text-xs text-ink-3 hover:text-accent"
            >
              <Play className="size-3 shrink-0 fill-current" aria-hidden />
              <span className="underline decoration-dotted underline-offset-2">{t.evidence}</span>
            </button>
          ) : (
            <p className="num mt-0.5 text-xs text-ink-3">{t.evidence}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <a href={href({ page: 'aimScenario', name: t.scenario })} className="whitespace-nowrap text-xs text-accent hover:underline">
            See data →
          </a>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-controls={detailId}
            aria-label={expanded ? 'Hide details' : 'Show details'}
            className="-m-1 rounded-md p-1 text-ink-3 hover:bg-surface-2 hover:text-ink"
          >
            <ChevronDown className={`size-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>
      {expanded ? (
        <div id={detailId} className="ml-7 mt-2 space-y-2 rounded-md bg-surface-2 px-3 py-2.5 text-xs text-ink-2">
          <p>{t.why}</p>
          {t.trend ? <TrendLine trend={t.trend} /> : null}
          {t.examples?.length ? (
            <div>
              <p className="text-ink-3">Seen in</p>
              <ul className="mt-0.5 space-y-0.5">
                {t.examples.map((e) => (
                  <li key={e.id}>
                    <a href={href({ page: 'aimRecording', id: e.id })} className="hover:text-accent hover:underline">
                      {e.scenario} · {fmtDate(e.date)} · <span className="num">{e.value}</span>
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
