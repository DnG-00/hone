import { ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { analyseShots, MISS_COLORS, MISS_KINDS, MISS_LABELS, type MissKind } from '../../lib/aim/analysis';
import { sumMisses } from '../../lib/aim/format';
import { aimUnits } from '../../lib/aim/geometry';
import type { AimRecording } from '../../lib/aim/store';
import { decodeTrace } from '../../lib/aim/types';
import { href } from '../../lib/router';
import { Card, CardBody, CardHeader, PageHeader } from '../ui';
import { AdviceCard } from './AdviceCard';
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
          <AdviceCard recordings={recordings} />
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader title="Why you miss" description="All misses in these recordings. Hover a row for what it means." />
              <CardBody>
                <MissBreakdown counts={sumMisses(filtered.map((r) => r.summary))} />
              </CardBody>
            </Card>
            <ShotGrouping recordings={filtered} />
          </div>
          <a
            href={href({ page: 'recordings' })}
            className="flex items-center justify-between rounded-xl border border-line bg-surface px-5 py-3 text-sm shadow-xs hover:border-line-strong hover:text-accent"
          >
            <span className="num text-ink-2">
              {filtered.length} recording{filtered.length === 1 ? '' : 's'}
            </span>
            <span className="flex items-center gap-1 font-medium">
              View all <ChevronRight className="size-4" />
            </span>
          </a>
        </div>
      )}
    </>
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
  const points = useMemo(() => {
    const out: GroupPoint[] = [];
    for (const r of recordings.filter((x) => x.trace && x.summary.kind !== 'tracking').slice(0, 20)) {
      const { frames, clicks } = decodeTrace(r.trace!);
      const u = aimUnits(frames, r);
      for (const s of analyseShots(frames, clicks, u)) {
        if (s.hit || !s.kind || s.kind === 'static') continue;
        // Crosshair relative to target, in the movement frame.
        out.push({ x: -s.along, y: -s.across, kind: s.kind });
      }
    }
    return out;
  }, [recordings]);

  if (points.length < 5) {
    return (
      <Card>
        <CardHeader title="Shot grouping" description="Appears after a few misses in clicking scenarios." />
      </Card>
    );
  }
  const lim = Math.min(6, Math.max(1, ...points.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))) * 1.05;
  const byKind = MISS_KINDS.filter((k) => k !== 'static').map((k) => ({ k, data: points.filter((p) => p.kind === k) }));

  return (
    <Card>
      <CardHeader title="Shot grouping" description="Your crosshair at each miss relative to the target (centre), rotated so your movement points right." />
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
    </Card>
  );
}
