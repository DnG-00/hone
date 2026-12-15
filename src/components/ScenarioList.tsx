import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowUp, Star } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { MISS_COLORS, MISS_LABELS, MISS_KINDS, type MissKind } from '../lib/aim/analysis';
import { closestRankUps, type RankUp } from '../lib/analysis';
import { rankStatus, scenarioKey, type Benchmark } from '../lib/benchmark';
import { db } from '../lib/db';
import { fmtScore, plural } from '../lib/format';
import type { BenchmarkRating } from '../lib/rating';
import { href } from '../lib/router';
import { groupBy } from '../lib/stats';
import { RankLabel } from './RankLabel';
import { Card, Section, Tooltip as Tip } from './ui';

/**
 * Scenario rows as a grid, by the card's own width (it's a container): one
 * column, two from 48rem, three from 80rem, so names keep room to read. Every
 * cell draws its own top and left lines; the list is pulled up and left by a
 * pixel so the outer ones hide under the card's edge (it clips).
 */
const GRID = 'grid -mt-px -ml-px @3xl:grid-cols-2 @7xl:grid-cols-3 [&>li]:border-t [&>li]:border-l [&>li]:border-line';

/** How many of the closest rank-ups get a marker. */
const RANK_UP_MARKS = 8;

/** A scenario's aim recordings: the name they're saved under (what its profile matches), how many, and the most common miss. */
interface Recorded {
  name: string;
  count: number;
  last: number;
  top: MissKind | null;
}

/** Recorded scenarios by benchmark key (case and spacing ignored, as benchmarks match names). */
function useRecorded(): Map<string, Recorded> | undefined {
  const recs = useLiveQuery(() => db.aimRecordings.toArray(), []);
  return useMemo(() => {
    if (!recs) return undefined;
    const out = new Map<string, Recorded & { misses: Record<MissKind, number> }>();
    for (const r of recs) {
      if (!r.scenario || r.pendingRun) continue;
      const k = scenarioKey(r.scenario);
      const cur = out.get(k) ?? { name: r.scenario, count: 0, last: 0, top: null, misses: Object.fromEntries(MISS_KINDS.map((m) => [m, 0])) as Record<MissKind, number> };
      cur.count++;
      cur.last = Math.max(cur.last, r.startedAt.getTime());
      for (const m of MISS_KINDS) cur.misses[m] += r.summary.missKinds[m] ?? 0;
      out.set(k, cur);
    }
    for (const v of out.values()) v.top = MISS_KINDS.reduce<MissKind | null>((a, m) => (v.misses[m] > (a ? v.misses[a] : 0) ? m : a), null);
    return out;
  }, [recs]);
}

/** A benchmark's scenarios by category: each opens its aim profile; the closest rank-ups are marked. */
export function ScenarioList({ b, bests, rating }: { b: Benchmark; bests: Map<string, number>; rating: BenchmarkRating }) {
  const recorded = useRecorded();
  const ups = useMemo(
    () => new Map(closestRankUps(b, bests, rating).slice(0, RANK_UP_MARKS).map((u) => [u.scenario, u])),
    [b, bests, rating],
  );
  if (!recorded) return null;
  return (
    <Section
      title="Scenarios"
      description={
        <>
          Open one for its aim trend and misses (it needs aim recordings). <ArrowUp className="inline size-3 text-accent" /> marks the
          closest rank-ups; <Star className="inline size-3 fill-accent text-accent" /> ones lift a subcategory that's holding your rank back.
        </>
      }
    >
      <Card className="@container overflow-hidden">
        {[...groupBy(b.scenarios, (s) => s.category)].map(([category, list]) => (
          <div key={category}>
            <div className="border-b border-line bg-surface-2/50 px-4 py-1.5 text-xs font-semibold tracking-wide text-ink-3 uppercase">
              {category}
            </div>
            <ul className={GRID}>
              {list.map((s) => {
                const pb = bests.get(scenarioKey(s.name)) ?? null;
                const { rank } = pb === null ? { rank: -1 } : rankStatus(pb, s.thresholds);
                return (
                  <ScenarioRow
                    key={s.name}
                    name={s.name}
                    detail={s.subcategory}
                    rec={recorded.get(scenarioKey(s.name))}
                    mark={ups.get(s.name) && <RankUpMark u={ups.get(s.name)!} b={b} />}
                    right={
                      // PB over its rank, one narrow column, so the name keeps the width.
                      <span className="flex w-24 shrink-0 flex-col items-end gap-0.5">
                        <span className="num text-sm font-medium text-ink">{pb === null ? '—' : fmtScore(pb)}</span>
                        <span className="text-xs">
                          {rank >= 0 ? (
                            <RankLabel name={b.ranks[rank]} index={rank} ranks={b.ranks} colors={b.rankColors} />
                          ) : (
                            <span className="text-ink-3">{pb === null ? 'Not played' : 'Unranked'}</span>
                          )}
                        </span>
                      </span>
                    }
                  />
                );
              })}
            </ul>
          </div>
        ))}
      </Card>
    </Section>
  );
}

/** Recorded scenarios that are in no imported benchmark, most recently recorded first. */
export function OtherScenarioList({ benchmarks, bests }: { benchmarks: Benchmark[]; bests: Map<string, number> }) {
  const recorded = useRecorded();
  if (!recorded) return null;
  const inBenchmarks = new Set(benchmarks.flatMap((b) => b.scenarios.map((s) => scenarioKey(s.name))));
  const others = [...recorded].filter(([k]) => !inBenchmarks.has(k)).sort(([, a], [, b]) => b.last - a.last);
  return (
    <Section title="Scenarios" description="Scenarios you've recorded that aren't in any imported benchmark. Open one for its aim trend and misses.">
      {others.length === 0 ? (
        <Card className="px-4 py-6 text-center text-sm text-ink-3">Every scenario you've recorded is in a benchmark.</Card>
      ) : (
        <Card className="@container overflow-hidden">
          <ul className={GRID}>
            {others.map(([k, r]) => {
              const pb = bests.get(k) ?? null;
              return (
                <ScenarioRow
                  key={k}
                  name={r.name}
                  rec={r}
                  right={<span className="num w-20 text-right text-sm font-medium text-ink">{pb === null ? '—' : fmtScore(pb)}</span>}
                />
              );
            })}
          </ul>
        </Card>
      )}
    </Section>
  );
}

/** Name (a link to the profile when recorded), what's recorded, then the row's own columns. */
function ScenarioRow({ name, detail, rec, mark, right }: { name: string; detail?: string; rec?: Recorded; mark?: ReactNode; right: ReactNode }) {
  const what = rec ? `${plural(rec.count, 'recording')}` : 'No recordings';
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className={rec ? 'block truncate text-sm font-medium text-ink' : 'block truncate text-sm text-ink-3'} title={name}>
          {name}
        </span>
        <span className="flex items-center gap-1.5 truncate text-xs text-ink-3">
          {detail && <span>{detail} ·</span>}
          {what}
          {rec?.top && (
            <span
              className="inline-block size-2 shrink-0 rounded-full"
              style={{ background: MISS_COLORS[rec.top] }}
              title={`Most misses: ${MISS_LABELS[rec.top]}`}
            />
          )}
        </span>
      </span>
      {mark}
      {right}
    </>
  );
  const row = 'flex items-center gap-3 px-4 py-2';
  return (
    <li>
      {rec ? (
        <a href={href({ page: 'aimScenario', name: rec.name })} className={`${row} hover:bg-surface-2`}>
          {body}
        </a>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}

/** "+2.1%" chip for a scenario close to its next rank; a star when it lifts the subcategory holding the rank back. */
function RankUpMark({ u, b }: { u: RankUp; b: Benchmark }) {
  const gap = u.pb === null ? `${fmtScore(u.target)} to reach` : u.gapPct < 0.001 ? '<0.1%' : `+${(u.gapPct * 100).toFixed(1)}%`;
  const label = `${u.pb === null ? `Not played: ${fmtScore(u.target)}` : `+${fmtScore(Math.ceil(u.gap))} points (${gap})`} for ${b.ranks[u.nextRank]}${
    u.bottleneck ? '. Raising it lifts a subcategory that holds your rank back.' : ''
  }`;
  return (
    <Tip label={label}>
      <span className="num flex shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">
        {u.bottleneck ? <Star aria-label="Raises your rank" className="size-3 fill-accent" /> : <ArrowUp aria-label="Close to the next rank" className="size-3" />}
        {u.pb === null ? 'New' : gap}
      </span>
    </Tip>
  );
}
