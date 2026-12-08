import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { findings } from '../../lib/aim/analysis';
import { aimTrend, fmtDuration, scenarioKey, sumMisses, type AimTrendPoint } from '../../lib/aim/format';
import { loadAimSettings, type AimSettings } from '../../lib/aim/settings';
import { db } from '../../lib/db';
import { fmtScore } from '../../lib/format';
import { href } from '../../lib/router';
import { ChevronLeft } from 'lucide-react';
import { Button, Card, CardBody, CardHeader, Empty, Heading, PageHeader, Stat } from '../ui';
import { MissBreakdown } from './MissBreakdown';
import { RecordingTable } from './RecordingTable';

type Metric = Exclude<keyof AimTrendPoint, 'id' | 't' | 'score'>;

interface Series {
  key: Metric;
  label: string;
  color: string;
}

const CLICKING: Series[] = [
  { key: 'hitRate', label: 'Hit rate', color: 'var(--good)' },
  { key: 'overshoot', label: 'Overshoots (of misses)', color: 'var(--miss-1)' },
  { key: 'undershoot', label: 'Undershoots (of misses)', color: 'var(--miss-2)' },
];

const TRACKING: Series[] = [
  { key: 'onTarget', label: 'On target', color: 'var(--good)' },
  { key: 'behind', label: 'Behind', color: 'var(--miss-2)' },
  { key: 'ahead', label: 'Ahead', color: 'var(--miss-1)' },
  { key: 'dashLanded', label: 'Flicks after dashes landed', color: 'var(--miss-6)' },
];

const SCORE_COLOR = 'var(--ink-3)';
const axis = { stroke: 'var(--ink-3)', fontSize: 12 };
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** One scenario's aim over time: findings, metric trends, misses and every recording. */
export function AimScenarioPage({ name }: { name: string }) {
  const recordings = useLiveQuery(
    async () => (await db.aimRecordings.toArray()).filter((r) => scenarioKey(r) === name),
    [name],
  );
  const runs = useLiveQuery(() => db.runs.where('scenario').equals(name).toArray(), [name]);
  const [settings, setSettings] = useState<AimSettings>();
  useEffect(() => void loadAimSettings().then(setSettings), []);

  const sorted = useMemo(
    () => [...(recordings ?? [])].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()),
    [recordings],
  );
  const trend = useMemo(() => {
    const scores = new Map((runs ?? []).map((r) => [r.id, r.score]));
    return aimTrend(sorted, scores).map((p, i) => ({ ...p, n: i + 1 }));
  }, [sorted, runs]);

  if (!recordings || !runs) return null;

  const latest = sorted[0];
  const tracking = sorted.filter((r) => r.summary.kind === 'tracking').length > sorted.length / 2;
  const series = (tracking ? TRACKING : CLICKING).filter((s) => trend.some((p) => p[s.key] !== null));
  const hasScore = trend.some((p) => p.score !== null);
  const shots = sorted.reduce((n, r) => n + r.summary.shots, 0);
  const best = runs.length ? Math.max(...runs.map((r) => r.score)) : null;
  const lastRun = runs.length ? runs.reduce((a, b) => (b.playedAt > a.playedAt ? b : a)) : null;
  const total = sorted.reduce((n, r) => n + r.summary.durationMs, 0);

  return (
    <>
      <PageHeader
        back={
          <Button variant="link" className="text-ink-3" asChild>
            <a href={href({ page: 'recordings' })}>
              <ChevronLeft /> Recordings
            </a>
          </Button>
        }
        title={name}
        description="How your aim on this scenario changes across recordings."
      />

      {sorted.length === 0 ? (
        <Empty title="No aim recordings of this scenario yet">Play it with aim capture on and it appears here.</Empty>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Recordings" value={String(sorted.length)} sub={fmtDuration(total)} />
            <Stat
              label="Last recorded"
              value={latest.startedAt.toLocaleDateString(undefined, { dateStyle: 'medium' })}
              sub={latest.startedAt.toLocaleTimeString(undefined, { timeStyle: 'short' })}
            />
            <Stat label="Best score" value={best !== null ? fmtScore(best) : '–'} sub={runs.length ? `${runs.length} runs` : 'No KovaaK’s runs'} />
            <Stat label="Last score" value={lastRun ? fmtScore(lastRun.score) : '–'} />
          </div>

          <LatestFindings notes={findings(latest.summary)} />

          {trend.length > 1 && series.length > 0 && <TrendChart data={trend} series={series} hasScore={hasScore} />}

          {shots > 0 && (
            <Card>
              <CardHeader title="Why you miss" description="All misses in these recordings." />
              <CardBody>
                <MissBreakdown counts={sumMisses(sorted.map((r) => r.summary))} />
              </CardBody>
            </Card>
          )}

          <Card className="overflow-hidden">
            <CardHeader className="pb-3" title="Recordings" />
            <RecordingTable recordings={sorted} settings={settings} showTitle={false} bare />
          </Card>
        </div>
      )}
    </>
  );
}

function LatestFindings({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <Card>
      <CardHeader title="From your latest recording" />
      <CardBody>
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2 marker:text-ink-3">
          {notes.slice(0, 4).map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

type TrendRow = AimTrendPoint & { n: number };

/** Aim metrics per recording (left axis, %) with the run's score as faint context (right axis). */
function TrendChart({ data, series, hasScore }: { data: TrendRow[]; series: Series[]; hasScore: boolean }) {
  return (
    <Card>
      <CardBody className="pt-4">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <Heading level="card">Trend</Heading>
        <ul className="ml-auto flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="inline-block w-4 border-t-2" style={{ borderColor: s.color }} />
              {s.label}
            </li>
          ))}
          {hasScore && (
            <li className="flex items-center gap-1.5">
              <span className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: SCORE_COLOR }} />
              Score
            </li>
          )}
        </ul>
      </div>
      <ResponsiveContainer width="100%" height={280}>
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="n"
            type="number"
            domain={[1, Math.max(2, data.length)]}
            allowDecimals={false}
            tick={axis}
            tickLine={false}
            axisLine={{ stroke: 'var(--border)' }}
          />
          <YAxis yAxisId="pct" domain={[0, 1]} tick={axis} tickLine={false} axisLine={false} width={44} tickFormatter={pct} />
          {hasScore && (
            <YAxis
              yAxisId="score"
              orientation="right"
              domain={['auto', 'auto']}
              tick={axis}
              tickLine={false}
              axisLine={false}
              width={56}
              tickFormatter={(v: number) => fmtScore(v)}
            />
          )}
          <Tooltip
            cursor={{ stroke: 'var(--ink-3)', strokeDasharray: '3 3' }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as TrendRow | undefined;
              if (!active || !p) return null;
              return (
                <div className="num rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-lg">
                  <div className="font-medium text-ink">
                    #{p.n} · {new Date(p.t).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}
                  </div>
                  {series.map((s) =>
                    p[s.key] === null ? null : (
                      <div key={s.key} className="text-ink-2">
                        {s.label}: {pct(p[s.key]!)}
                      </div>
                    ),
                  )}
                  {p.score !== null && <div className="text-ink-2">Score: {fmtScore(p.score)}</div>}
                </div>
              );
            }}
          />
          {series.map((s) => (
            <Line
              key={s.key}
              yAxisId="pct"
              dataKey={s.key}
              stroke={s.color}
              strokeWidth={2}
              dot={{ r: 2.5, fill: s.color, strokeWidth: 0 }}
              activeDot={{ r: 4, stroke: 'var(--surface)', strokeWidth: 2 }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
          {hasScore && (
            <Line
              yAxisId="score"
              dataKey="score"
              stroke={SCORE_COLOR}
              strokeOpacity={0.6}
              strokeWidth={1.5}
              strokeDasharray="5 4"
              dot={false}
              activeDot={false}
              connectNulls
              isAnimationActive={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
      </CardBody>
    </Card>
  );
}
