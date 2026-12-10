import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { MISS_COLORS, MISS_KINDS, MISS_LABELS, type MissKind } from '../../lib/aim/analysis';
import { weekCompare, type WeekStats } from '../../lib/aim/format';
import type { AimSettings } from '../../lib/aim/settings';
import type { AimRecording } from '../../lib/aim/store';
import { href } from '../../lib/router';
import { Card, CardBody, CardHeader } from '../ui';
import { RecordingTable } from './RecordingTable';

/** Recordings shown on the Aim page. */
const RECENT = 4;

/** The latest recordings, each opening its replay, with a way to the full list. */
export function RecentRecordings({ recordings, settings }: { recordings: AimRecording[]; settings?: AimSettings }) {
  return (
    <Card className="overflow-hidden">
      <CardHeader
        className="pb-3"
        title="Recent recordings"
        actions={
          <a href={href({ page: 'recordings' })} className="flex items-center gap-1 text-sm font-medium text-accent hover:underline">
            View all {recordings.length} <ChevronRight className="size-4" />
          </a>
        }
      />
      <RecordingTable recordings={recordings.slice(0, RECENT)} settings={settings} bare />
    </Card>
  );
}

const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)}%`);

/** Misses per 100 shots, to one decimal below 10. */
const per100 = (v: number) => {
  const n = v * 100;
  return n < 10 ? n.toFixed(1) : String(Math.round(n));
};

/**
 * Change between the weeks, coloured by whether it's good. `better`: whether a
 * rise is an improvement. Changes under `min` count as no change.
 */
function Change({ from, to, better, min, fmt }: { from: number | null; to: number | null; better: 'up' | 'down'; min: number; fmt: (v: number) => string }) {
  if (from === null || to === null) return <span className="text-ink-3">–</span>;
  const d = to - from;
  if (Math.abs(d) < min) return <span className="text-ink-3">same</span>;
  const good = (d > 0) === (better === 'up');
  const Icon = d > 0 ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 font-medium ${good ? 'text-good' : 'text-bad'}`}>
      <Icon className="size-3.5" />
      {fmt(Math.abs(d))}
    </span>
  );
}

interface Row {
  key: string;
  label: ReactNode;
  from: number | null;
  to: number | null;
  better: 'up' | 'down';
  min: number;
  fmt: (v: number) => string;
}

/** This week against last week: hit rate, time on target, and the miss types that changed most. */
export function WeekTrend({ recordings }: { recordings: AimRecording[] }) {
  const { thisWeek, lastWeek } = useMemo(() => weekCompare(recordings), [recordings]);
  const rows = trendRows(thisWeek, lastWeek);
  const compare = lastWeek.recordings > 0;

  return (
    <Card>
      <CardHeader title="This week vs last week" description="Your last 7 days against the 7 before them." />
      <CardBody>
        {thisWeek.recordings === 0 ? (
          <p className="text-sm text-ink-3">No recordings in the last 7 days.</p>
        ) : (
          <>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-ink-3">
                <tr>
                  <th className="pb-2 font-medium" />
                  {compare && <th className="pb-2 text-right font-medium">Last week</th>}
                  <th className="pb-2 text-right font-medium">This week</th>
                  {compare && <th className="pb-2 text-right font-medium">Change</th>}
                </tr>
              </thead>
              <tbody className="num">
                {rows.map((r) => (
                  <tr key={r.key} className="border-t border-line">
                    <td className="py-2 text-ink-2">{r.label}</td>
                    {compare && <td className="py-2 text-right text-ink-3">{r.from === null ? '–' : r.fmt(r.from)}</td>}
                    <td className="py-2 text-right font-semibold text-ink">{r.to === null ? '–' : r.fmt(r.to)}</td>
                    {compare && (
                      <td className="py-2 text-right">
                        <Change from={r.from} to={r.to} better={r.better} min={r.min} fmt={r.fmt} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {!compare && <p className="mt-3 text-xs text-ink-3">No recordings the week before to compare with.</p>}
          </>
        )}
      </CardBody>
    </Card>
  );
}

/** Rows to show: recordings, hit rate, on target, and up to 3 miss types (largest change first). */
function trendRows(now: WeekStats, before: WeekStats): Row[] {
  const count = (v: number) => String(Math.round(v));
  const rows: Row[] = [{ key: 'n', label: 'Recordings', from: before.recordings || null, to: now.recordings, better: 'up', min: 1, fmt: count }];
  if (now.hitRate !== null || before.hitRate !== null)
    rows.push({ key: 'hit', label: 'Hit rate', from: before.hitRate, to: now.hitRate, better: 'up', min: 0.005, fmt: pct });
  if (now.onTarget !== null || before.onTarget !== null)
    rows.push({ key: 'track', label: 'Time on target', from: before.onTarget, to: now.onTarget, better: 'up', min: 0.005, fmt: pct });
  const rate = (w: WeekStats, k: MissKind) => (w.missRate ? w.missRate[k] : null);
  const kinds = MISS_KINDS.filter((k) => (rate(now, k) ?? 0) > 0 || (rate(before, k) ?? 0) > 0)
    .sort((a, b) => Math.abs((rate(now, b) ?? 0) - (rate(before, b) ?? 0)) - Math.abs((rate(now, a) ?? 0) - (rate(before, a) ?? 0)))
    .slice(0, 3);
  for (const k of kinds)
    rows.push({
      key: k,
      label: (
        <span className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: MISS_COLORS[k] }} />
          {MISS_LABELS[k]} <span className="text-xs text-ink-3">per 100 shots</span>
        </span>
      ),
      from: rate(before, k),
      to: rate(now, k),
      better: 'down',
      min: 0.0005,
      fmt: per100,
    });
  return rows;
}
