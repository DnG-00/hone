import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { analyseShots, MISS_COLORS, MISS_KINDS, MISS_LABELS, type MissKind } from '../../lib/aim/analysis';
import { aimUnits } from '../../lib/aim/geometry';
import { loadAimSettings, type AimSettings as Settings, gameName } from '../../lib/aim/settings';
import type { AimRecording } from '../../lib/aim/store';
import { decodeTrace } from '../../lib/aim/types';
import { db } from '../../lib/db';
import { isDesktop } from '../../lib/desktop';
import { href } from '../../lib/router';
import { btn } from '../ImportBar';
import { AimSettings } from './AimSettings';
import { MissBreakdown } from './MissBreakdown';
import { fmtDuration, recordingTitle, sumMisses } from '../../lib/aim/format';

const axis = { stroke: 'var(--ink-3)', fontSize: 12 };

const accuracy = (r: AimRecording) => (r.summary.shots ? r.summary.hits / r.summary.shots : null);

function topMiss(r: AimRecording): MissKind | null {
  let best: MissKind | null = null;
  for (const k of MISS_KINDS) if (r.summary.missKinds[k] > (best ? r.summary.missKinds[best] : 0)) best = k;
  return best;
}

/** Recordings list, miss-type overview, shot grouping and settings. */
export function AimPage() {
  const recordings = useLiveQuery(() => db.aimRecordings.orderBy('startedAt').reverse().toArray(), []);
  const [settings, setSettings] = useState<Settings>();
  const [game, setGame] = useState<string>('all');
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    loadAimSettings().then((s) => {
      setSettings(s);
      if (!s.enabled) setShowSettings(true);
    });
  }, []);

  const filtered = useMemo(
    () => (recordings ?? []).filter((r) => game === 'all' || r.game === game),
    [recordings, game],
  );
  const games = useMemo(() => [...new Set((recordings ?? []).map((r) => r.game))], [recordings]);

  if (!recordings) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h2 className="text-2xl font-semibold">Aim</h2>
          <p className="text-sm text-ink-3">How you miss, measured from recordings of your aim trainer.</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {games.length > 1 && (
            <select
              className="rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
              value={game}
              onChange={(e) => setGame(e.target.value)}
              aria-label="Game"
            >
              <option value="all">All games</option>
              {games.map((g) => (
                <option key={g} value={g}>
                  {gameName(settings, g)}
                </option>
              ))}
            </select>
          )}
          {isDesktop && (
            <button className={`${btn} text-ink-2 hover:text-ink`} onClick={() => setShowSettings((s) => !s)}>
              {showSettings ? 'Hide settings' : 'Settings'}
            </button>
          )}
        </div>
      </div>

      {(showSettings || !isDesktop) && <AimSettings />}

      {filtered.length === 0 ? (
        <div className="rounded-lg border border-line bg-surface p-6 text-sm text-ink-2">
          No recordings yet. With recording turned on, play a scenario in one of your aim trainers; the recording
          appears here a few seconds after the targets stop.
        </div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-line bg-surface p-4">
              <h3 className="text-sm font-medium text-ink-2">Why you miss</h3>
              <p className="mb-3 text-xs text-ink-3">All misses in these recordings. Hover a row for what it means.</p>
              <MissBreakdown counts={sumMisses(filtered.map((r) => r.summary))} />
            </div>
            <ShotGrouping recordings={filtered} />
          </div>
          <RecordingList recordings={filtered} settings={settings} />
        </>
      )}
    </div>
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
      <div className="rounded-lg border border-line bg-surface p-4 text-sm text-ink-3">
        Shot grouping appears after a few misses in clicking scenarios.
      </div>
    );
  }
  const lim = Math.min(6, Math.max(1, ...points.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))) * 1.05;
  const byKind = MISS_KINDS.filter((k) => k !== 'static').map((k) => ({ k, data: points.filter((p) => p.kind === k) }));

  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-sm font-medium text-ink-2">Shot grouping</h3>
      <p className="text-xs text-ink-3">
        Your crosshair at each miss relative to the target (centre), rotated so your movement points right.
      </p>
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
    </div>
  );
}

function RecordingList({ recordings, settings }: { recordings: AimRecording[]; settings?: Settings }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="text-left text-xs text-ink-3">
          <tr className="border-b border-line">
            <th className="px-3 py-2 font-normal">Recording</th>
            <th className="px-3 py-2 font-normal">Game</th>
            <th className="px-3 py-2 font-normal">When</th>
            <th className="px-3 py-2 text-right font-normal">Length</th>
            <th className="px-3 py-2 text-right font-normal">Hit rate</th>
            <th className="px-3 py-2 font-normal">Most misses</th>
          </tr>
        </thead>
        <tbody>
          {recordings.map((r) => {
            const acc = accuracy(r);
            const top = topMiss(r);
            const t = r.summary.tracking;
            return (
              <tr key={r.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                <td className="px-3 py-2">
                  <a className="font-medium text-ink hover:underline" href={href({ page: 'aimRecording', id: r.id })}>
                    {recordingTitle(r, settings)}
                  </a>
                  {!r.trace && <span className="ml-2 text-xs text-ink-3">(no replay)</span>}
                </td>
                <td className="px-3 py-2 text-ink-2">{gameName(settings, r.game)}</td>
                <td className="num px-3 py-2 text-ink-2">{r.startedAt.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}</td>
                <td className="num px-3 py-2 text-right text-ink-2">{fmtDuration(r.summary.durationMs)}</td>
                <td className="num px-3 py-2 text-right">
                  {acc !== null ? `${Math.round(acc * 100)}%` : t ? `${Math.round(t.onTarget * 100)}% on target` : '–'}
                </td>
                <td className="px-3 py-2 text-ink-2">
                  {top ? (
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block size-2 rounded-full" style={{ background: MISS_COLORS[top] }} />
                      {MISS_LABELS[top]}
                    </span>
                  ) : (
                    '–'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
