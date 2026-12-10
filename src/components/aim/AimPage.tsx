import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { analyseShots, MISS_COLORS, MISS_KINDS, MISS_LABELS, TRACK_STATE_COLORS, TRACK_STATE_LABELS, TRACK_STATES, type MissKind } from '../../lib/aim/analysis';
import { sumMisses } from '../../lib/aim/format';
import { aimUnits } from '../../lib/aim/geometry';
import type { AimRecording } from '../../lib/aim/store';
import { decodeTrace } from '../../lib/aim/types';
import { missesByCategory, trackingShares, type TrackingShares } from '../../lib/analysis';
import { db } from '../../lib/db';
import { href } from '../../lib/router';
import { CardBody, PageHeader, Section, Segmented } from '../ui';
import { AdviceCard } from './AdviceCard';
import { RecentRecordings, WeekTrend } from './AimRecent';
import { AimEmpty, GameSelect } from './AimShared';
import { MissBreakdown } from './MissBreakdown';
import { useAimRecordings } from './useAimRecordings';

const axis = { stroke: 'var(--ink-3)', fontSize: 12 };

/** Home: miss-type overview and shot grouping. The recordings themselves are on the Recordings page. */
export function AimPage() {
  const { recordings, settings, game, setGame, games, filtered } = useAimRecordings();
  if (!recordings) return null;

  return (
    <>
      <PageHeader
        title="Aim"
        description="How you miss, measured from recordings of your aim trainer."
        actions={<GameSelect games={games} game={game} onChange={setGame} settings={settings} />}
      />

      {filtered.length === 0 ? (
        <AimEmpty settings={settings} />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <WhyYouMiss recordings={filtered} />
            <ShotGrouping recordings={filtered} />
          </div>
          <AdviceCard recordings={recordings} />
          <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
            <RecentRecordings recordings={filtered} settings={settings} />
            <WeekTrend recordings={filtered} />
          </div>
        </div>
      )}
    </>
  );
}

/** Every miss in these recordings, in total or split by benchmark category. */
function WhyYouMiss({ recordings }: { recordings: AimRecording[] }) {
  const [view, setView] = useState<'all' | 'category'>('all');
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const cats = useMemo(
    () => (benchmarks ? missesByCategory(recordings.map((r) => ({ scenario: r.scenario ?? r.label, summary: r.summary })), benchmarks) : []),
    [recordings, benchmarks],
  );
  const allTracking = useMemo(() => trackingShares(recordings.map((r) => r.summary)), [recordings]);
  const inCategories = cats.reduce((n, c) => n + c.recordings, 0);
  const outside = recordings.length - inCategories;
  return (
    <Section
      title="Why you miss"
      description={
        view === 'all'
          ? 'Clicking misses in these recordings (hover a row for what it means), and where your crosshair was while tracking.'
          : 'Per benchmark category: clicking misses, or where your crosshair was while tracking. A scenario in several benchmarks uses the first.'
      }
      actions={
        <Segmented
          label="Group misses"
          value={view}
          onChange={setView}
          options={[
            { value: 'all', label: 'All' },
            { value: 'category', label: 'By category' },
          ]}
        />
      }
    >
      <CardBody className={view === 'category' ? 'pt-0' : undefined}>
        {view === 'all' ? (
          <>
            <MissBreakdown counts={sumMisses(recordings.map((r) => r.summary))} />
            {allTracking && (
              <div className="mt-4 border-t border-line pt-3">
                <p className="mb-1.5 text-sm font-medium text-ink">
                  While tracking{' '}
                  <span className="num text-xs font-normal text-ink-3">
                    · {allTracking.recordings} recording{allTracking.recordings === 1 ? '' : 's'}
                  </span>
                </p>
                <TrackingBar t={allTracking} />
              </div>
            )}
          </>
        ) : cats.length === 0 ? (
          <p className="pt-4 text-sm text-ink-3">
            None of these recordings are of benchmark scenarios.{' '}
            <a className="text-accent hover:underline" href={href({ page: 'benchmarks' })}>
              Import a benchmark
            </a>
          </p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {cats.map((c) => (
                <li key={c.category} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2.5">
                  <span className="w-36 shrink-0">
                    <span className="block text-sm font-medium text-ink">{c.category}</span>
                    <span className="num text-xs text-ink-3">
                      {c.recordings} recording{c.recordings === 1 ? '' : 's'}
                    </span>
                  </span>
                  {c.total === 0 && !c.tracking ? (
                    <span className="text-sm text-ink-3">No misses classified</span>
                  ) : (
                    <span className="flex min-w-0 flex-1 flex-col gap-2.5">
                      {c.total > 0 && (
                        <ShareBar parts={c.kinds.map((k) => ({ key: k.kind, label: MISS_LABELS[k.kind], color: MISS_COLORS[k.kind], share: k.share }))} />
                      )}
                      {c.tracking && <TrackingBar t={c.tracking} />}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {outside > 0 && (
              <p className="pt-2 text-xs text-ink-3">
                {outside} recording{outside === 1 ? ' is' : 's are'} of scenarios in no benchmark, so not shown here.
              </p>
            )}
          </>
        )}
      </CardBody>
    </Section>
  );
}

/** On target / behind / ahead / off as one stacked bar. */
function TrackingBar({ t }: { t: TrackingShares }) {
  return (
    <ShareBar
      parts={TRACK_STATES.filter((k) => t.states[k] > 0).map((k) => ({ key: k, label: TRACK_STATE_LABELS[k], color: TRACK_STATE_COLORS[k], share: t.states[k] }))}
      keepOrder
    />
  );
}

/** Shares as one stacked bar, then the largest three named (in order given with `keepOrder`, else largest first). */
function ShareBar({ parts, keepOrder }: { parts: { key: string; label: string; color: string; share: number }[]; keepOrder?: boolean }) {
  const named = (keepOrder ? parts : [...parts].sort((a, b) => b.share - a.share)).slice(0, 3);
  return (
    <span className="flex min-w-0 flex-col gap-1.5">
      <span className="flex h-2 overflow-hidden rounded-full bg-surface-2">
        {parts.map((p) => (
          <span key={p.key} style={{ width: `${p.share * 100}%`, background: p.color }} title={p.label} />
        ))}
      </span>
      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-2">
        {named.map((p) => (
          <span key={p.key} className="num flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-full" style={{ background: p.color }} />
            {p.label} {Math.round(p.share * 100)}%
          </span>
        ))}
      </span>
    </span>
  );
}

interface GroupPoint {
  x: number;
  y: number;
  kind: MissKind;
}

/**
 * Where misses land relative to the target, rotated so your movement points
 * right: right of centre = past the target, left = short of it.
 */
function ShotGrouping({ recordings }: { recordings: AimRecording[] }) {
  const recent = useMemo(() => recordings.filter((x) => x.hasTrace && x.summary.kind !== 'tracking').slice(0, 20), [recordings]);
  // The replay data is read only for these recordings (it lives in its own table).
  const traces = useLiveQuery(() => db.aimTraces.bulkGet(recent.map((r) => r.id)), [recent.map((r) => r.id).join()]);
  const points = useMemo(() => {
    const out: GroupPoint[] = [];
    for (const [i, r] of recent.entries()) {
      const row = traces?.[i];
      if (row?.id !== r.id) continue;
      const { frames, clicks } = decodeTrace(row.trace);
      const u = aimUnits(frames, r);
      for (const s of analyseShots(frames, clicks, u)) {
        if (s.hit || !s.kind || s.kind === 'static') continue;
        // Crosshair relative to target, in the movement frame.
        out.push({ x: -s.along, y: -s.across, kind: s.kind });
      }
    }
    return out;
  }, [recent, traces]);

  if (traces === undefined) return null;
  if (points.length < 5) {
    return (
      <Section title="Shot grouping">
        <CardBody className="text-sm text-ink-3">Appears after a few misses in clicking scenarios.</CardBody>
      </Section>
    );
  }
  const lim = Math.min(6, Math.max(1, ...points.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))) * 1.05;
  const byKind = MISS_KINDS.filter((k) => k !== 'static').map((k) => ({ k, data: points.filter((p) => p.kind === k) }));

  return (
    <Section title="Shot grouping" description="Your crosshair at each miss relative to the target (centre), rotated so your movement points right.">
      <CardBody>
      <ResponsiveContainer width="100%" height={260}>
        <ScatterChart margin={{ top: 12, right: 12, bottom: 8, left: 0 }}>
          <CartesianGrid stroke="var(--border)" />
          <XAxis type="number" dataKey="x" domain={[-lim, lim]} tick={axis} tickFormatter={(v: number) => `${v.toFixed(1)}°`} allowDataOverflow />
          <YAxis type="number" dataKey="y" domain={[-lim, lim]} tick={axis} width={44} tickFormatter={(v: number) => `${v.toFixed(1)}°`} allowDataOverflow />
          <ZAxis range={[36, 36]} />
          <ReferenceLine x={0} stroke="var(--ink-3)" />
          <ReferenceLine y={0} stroke="var(--ink-3)" />
          <Tooltip
            cursor={false}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as GroupPoint | undefined;
              if (!active || !p) return null;
              return (
                <div className="num rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-lg">
                  <div className="font-medium text-ink">{MISS_LABELS[p.kind]}</div>
                  <div className="text-ink-2">
                    {p.x >= 0 ? `${p.x.toFixed(2)}° past` : `${(-p.x).toFixed(2)}° short`}, {Math.abs(p.y).toFixed(2)}° to the side
                  </div>
                </div>
              );
            }}
          />
          {byKind.map(({ k, data }) => (
            <Scatter key={k} data={data} fill={MISS_COLORS[k]} stroke="var(--surface)" strokeWidth={1} isAnimationActive={false} />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
      <div className="flex justify-between text-xs text-ink-3">
        <span>← short of the target</span>
        <span>past the target →</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-ink-2">
        {byKind
          .filter((x) => x.data.length)
          .map(({ k }) => (
            <span key={k} className="flex items-center gap-1">
              <span className="inline-block size-2 rounded-full" style={{ background: MISS_COLORS[k] }} />
              {MISS_LABELS[k]}
            </span>
          ))}
      </div>
      </CardBody>
    </Section>
  );
}
