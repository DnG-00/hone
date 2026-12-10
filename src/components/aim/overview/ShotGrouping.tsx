import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { analyseShots, MISS_COLORS, MISS_KINDS, MISS_LABELS, type MissKind } from '../../../lib/aim/analysis';
import { aimUnits } from '../../../lib/aim/geometry';
import type { AimRecording } from '../../../lib/aim/store';
import { decodeTrace } from '../../../lib/aim/types';
import { db } from '../../../lib/db';
import { CardBody, Section } from '../../ui';
import { axis } from '../chart';

const degTick = (v: number) => `${v.toFixed(1)}°`;

interface GroupPoint {
  x: number;
  y: number;
  kind: MissKind;
}

/**
 * Where misses land relative to the target, rotated so your movement points
 * right: right of centre = past the target, left = short of it.
 */
export function ShotGrouping({ recordings }: { recordings: AimRecording[] }) {
  const recent = useMemo(() => recordings.filter((x) => x.hasTrace && x.summary.kind !== 'tracking').slice(0, 20), [recordings]);
  // The replay data is read only for these recordings (it lives in its own table).
  const ids = recent.map((r) => r.id);
  const traces = useLiveQuery(() => db.aimTraces.bulkGet(ids), [ids.join()]);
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
            <XAxis type="number" dataKey="x" domain={[-lim, lim]} tick={axis} tickFormatter={degTick} allowDataOverflow />
            <YAxis type="number" dataKey="y" domain={[-lim, lim]} tick={axis} width={44} tickFormatter={degTick} allowDataOverflow />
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
