import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { analyse, findings, MISS_COLORS, MISS_LABELS, nearest, type AimSummary } from '../../lib/aim/analysis';
import { aimUnits, pxToDeg } from '../../lib/aim/geometry';
import { buildReplay } from '../../lib/aim/replay';
import { gameName, isKovaaks, loadAimSettings, type AimSettings } from '../../lib/aim/settings';
import { reanalyse, type AimRecording } from '../../lib/aim/store';
import { decodeTrace } from '../../lib/aim/types';
import { db } from '../../lib/db';
import { href } from '../../lib/router';
import { btn, primary, secondary } from '../ImportBar';
import { fmtDuration, recordingTitle } from '../../lib/aim/format';
import { MissBreakdown } from './MissBreakdown';
import { Replay } from './Replay';

const axis = { stroke: 'var(--ink-3)', fontSize: 12 };
const ms = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${Math.round(v)} ms`);
const deg = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? '–' : `${v.toFixed(d)}°`);

export function AimRecordingPage({ id }: { id: string }) {
  const rec = useLiveQuery(() => db.aimRecordings.get(id), [id]);
  const labels = useLiveQuery(async () => {
    const all = await db.aimRecordings.toArray();
    return [...new Set(all.map((r) => r.label).filter((l): l is string => !!l))].sort();
  }, []);
  const [settings, setSettings] = useState<AimSettings>();
  const [time, setTime] = useState(0);
  const onTime = useCallback((t: number) => setTime(t), []);

  useEffect(() => {
    loadAimSettings().then(setSettings);
  }, []);

  const data = useMemo(() => {
    if (!rec?.trace) return null;
    const { frames, clicks } = decodeTrace(rec.trace);
    if (frames.length < 2) return null;
    const units = aimUnits(frames, rec);
    const analysis = analyse(frames, clicks, units);
    const replay = buildReplay(frames, units);
    const start = frames[0].t;
    // Angle to the nearest target over time, ~600 points.
    const every = Math.max(1, Math.floor(frames.length / 600));
    const error = frames
      .filter((_, i) => i % every === 0)
      .map((f) => {
        const tg = nearest(f.targets);
        return { s: (f.t - start) / 1000, err: tg ? pxToDeg(Math.hypot(tg.x, tg.y), units.focal) : null };
      });
    return { units, analysis, replay, start, error };
  }, [rec]);

  if (rec === undefined) return null;
  if (!rec) {
    return (
      <p className="text-ink-2">
        Recording not found. <a className="text-accent hover:underline" href={href({ page: 'aim' })}>Back to Aim</a>
      </p>
    );
  }

  const summary: AimSummary = data?.analysis.summary ?? rec.summary;
  const notes = findings(summary);

  return (
    <div className="space-y-6">
      <div>
        <a className="text-sm text-ink-3 hover:text-ink" href={href({ page: 'aim' })}>
          ← Aim
        </a>
        <div className="mt-1 flex flex-wrap items-end gap-x-4 gap-y-2">
          {isKovaaks(rec.game) && rec.scenario ? (
            <h2 className="text-2xl font-semibold">
              <a className="hover:underline" href={href({ page: 'scenario', name: rec.scenario })}>
                {rec.scenario}
              </a>
            </h2>
          ) : (
            <LabelEditor id={rec.id} value={rec.label} title={recordingTitle(rec, settings)} suggestions={labels ?? []} />
          )}
          <span className="text-sm text-ink-3">
            {gameName(settings, rec.game)} · {rec.startedAt.toLocaleString()} · {fmtDuration(summary.durationMs)}
          </span>
          <button
            className={`${btn} ml-auto text-ink-3 hover:text-bad`}
            onClick={async () => {
              if (!confirm('Delete this recording?')) return;
              await db.aimRecordings.delete(rec.id);
              location.hash = href({ page: 'aim' });
            }}
          >
            Delete
          </button>
        </div>
      </div>

      {notes.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-line bg-surface p-4 text-sm text-ink">
          {notes.map((n) => (
            <li key={n}>• {n}</li>
          ))}
        </ul>
      )}

      <Tiles s={summary} />

      {data ? (
        <div className="rounded-lg border border-line bg-surface p-4">
          <Replay
            replay={data.replay}
            shots={data.analysis.shots}
            start={data.start}
            hfov={data.units.hfov}
            time={time}
            onTime={onTime}
          />
        </div>
      ) : (
        <div className="rounded-lg border border-line bg-surface p-4 text-sm text-ink-3">
          The replay for this recording was removed after the retention period; its findings are kept.
        </div>
      )}

      {data && (
        <div className="rounded-lg border border-line bg-surface p-4">
          <h3 className="text-sm font-medium text-ink-2">Distance to the nearest target</h3>
          <p className="text-xs text-ink-3">Click the chart to move the replay there.</p>
          <ResponsiveContainer width="100%" height={180}>
            <LineChart
              data={data.error}
              margin={{ top: 12, right: 8, bottom: 0, left: 0 }}
              onClick={(e) => {
                const label = (e as { activeLabel?: number | string } | null)?.activeLabel;
                if (label !== undefined) setTime(+label * 1000);
              }}
            >
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="s" type="number" domain={[0, 'dataMax']} tick={axis} tickLine={false} tickFormatter={(v: number) => `${Math.round(v)}s`} />
              <YAxis tick={axis} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => `${v}°`} />
              <ReferenceLine x={time / 1000} stroke="var(--ink-3)" />
              <Tooltip
                content={({ active, payload }) => {
                  const p = payload?.[0]?.payload as { s: number; err: number | null } | undefined;
                  if (!active || !p) return null;
                  return (
                    <div className="num rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-lg">
                      <div className="text-ink-3">{p.s.toFixed(1)} s</div>
                      <div className="font-medium text-ink">{p.err === null ? 'No target' : `${p.err.toFixed(2)}° from target`}</div>
                    </div>
                  );
                }}
              />
              <Line dataKey="err" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {summary.shots > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-line bg-surface p-4">
            <h3 className="mb-3 text-sm font-medium text-ink-2">Why you missed</h3>
            <MissBreakdown counts={summary.missKinds} />
          </div>
          {data && (
            <div className="rounded-lg border border-line bg-surface p-4">
              <h3 className="text-sm font-medium text-ink-2">Shots</h3>
              <p className="mb-2 text-xs text-ink-3">Click a shot to see it in the replay.</p>
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-surface text-left text-xs text-ink-3">
                    <tr>
                      <th className="py-1 font-normal">Time</th>
                      <th className="py-1 font-normal">Result</th>
                      <th className="py-1 text-right font-normal">Off by</th>
                      <th className="py-1 text-right font-normal">Speed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.analysis.shots.map((s) => (
                      <tr
                        key={s.t}
                        className="cursor-pointer border-t border-line hover:bg-surface-2"
                        onClick={() => setTime(Math.max(0, s.t - data.start - 400))}
                      >
                        <td className="num py-1 text-ink-2">{((s.t - data.start) / 1000).toFixed(1)}s</td>
                        <td className="py-1">
                          {s.hit ? (
                            <span className="flex items-center gap-1.5">
                              <span className="inline-block size-2 rounded-full bg-good" /> Hit
                            </span>
                          ) : (
                            <span className="flex items-center gap-1.5">
                              <span className="inline-block size-2.5 rounded-full border-2" style={{ borderColor: MISS_COLORS[s.kind ?? 'static'] }} />
                              {MISS_LABELS[s.kind ?? 'static']}
                            </span>
                          )}
                        </td>
                        <td className="num py-1 text-right text-ink-2">
                          {deg(Math.hypot(s.errX, s.errY))} <span className="text-ink-3">({s.errRadii.toFixed(1)}r)</span>
                        </td>
                        <td className="num py-1 text-right text-ink-2">{Math.round(s.speed)}°/s</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      <Units rec={rec} s={summary} settings={settings} />
    </div>
  );
}

function Tile({ label, value, help }: { label: string; value: string; help?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-3" title={help}>
      <div className="text-xs text-ink-3">{label}</div>
      <div className="num mt-0.5 text-lg font-semibold text-ink">{value}</div>
    </div>
  );
}

function Tiles({ s }: { s: AimSummary }) {
  const tiles: [string, string, string?][] = [];
  if (s.shots) {
    tiles.push(['Hit rate', `${Math.round((s.hits / s.shots) * 100)}%`, `${s.hits} of ${s.shots} clicks on a target`]);
    tiles.push(['Typical miss', s.missRadii === null ? '–' : `${s.missRadii.toFixed(1)} radii`, 'Median distance from the target centre at a miss, in target radii']);
  }
  if (s.flicks) {
    tiles.push(['Reaction', ms(s.flicks.reactionMs), 'Target appears → you start moving (median)']);
    tiles.push(['Flick time', ms(s.flicks.flickMs), 'Movement start → click (median)']);
    tiles.push(['Corrections', s.flicks.corrections === null ? '–' : s.flicks.corrections.toFixed(1), 'Extra sub-movements after the main flick (mean)']);
    tiles.push(['Settle time', ms(s.flicks.settleMs), 'Close to the target → click (median)']);
  }
  const t = s.tracking;
  if (t) {
    tiles.push(['On target', `${Math.round(t.onTarget * 100)}%`, 'Share of frames with the crosshair on the target']);
    tiles.push([
      (t.lagMs ?? t.lagDeg) < 0 ? 'Lead' : 'Lag',
      t.lagMs === null ? `${Math.abs(t.lagDeg).toFixed(2)}°` : `${Math.abs(Math.round(t.lagMs))} ms`,
      'How far behind (lag) or ahead (lead) of the moving target you are, as time',
    ]);
    tiles.push(['Jitter', deg(t.jitterDeg), 'Shakiness: error after removing its slow part (RMS)']);
    tiles.push(['Error H / V', `${t.errX.toFixed(2)}° / ${t.errY.toFixed(2)}°`, 'Horizontal / vertical tracking error (RMS)']);
    tiles.push(['Direction changes', ms(t.reversalMs), 'Target changes direction → you follow (median)']);
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {tiles.map(([l, v, h]) => (
        <Tile key={l} label={l} value={v} help={h} />
      ))}
    </div>
  );
}

function Units({ rec, s, settings }: { rec: AimRecording; s: AimSummary; settings?: AimSettings }) {
  const u = s.units;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-3">
      <span>
        {rec.screenW}×{rec.screenH} · FOV {u.hfov.toFixed(0)}°{u.fovAssumed ? ' (assumed)' : ''} ·{' '}
        {u.sensSource === 'settings'
          ? `${rec.cm360} cm/360 at ${rec.dpi} DPI`
          : u.sensSource === 'estimated'
            ? `sensitivity estimated (${(360 / u.degPerCount).toFixed(0)} counts per 360°)`
            : 'sensitivity unknown'}
      </span>
      {settings && rec.trace && (
        <button className={`${btn} text-ink-3 hover:text-ink`} onClick={() => reanalyse(rec, settings)} title="Use the game's current FOV and sensitivity settings">
          Re-analyse
        </button>
      )}
    </div>
  );
}

function LabelEditor({ id, value, title, suggestions }: { id: string; value: string | null; title: string; suggestions: string[] }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value ?? '');
  if (!editing) {
    return (
      <h2 className="text-2xl font-semibold">
        {title}{' '}
        <button className={`${btn} align-middle text-sm font-normal text-ink-3 hover:text-ink`} onClick={() => setEditing(true)}>
          {value ? 'Rename' : 'Name it'}
        </button>
      </h2>
    );
  }
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        await db.aimRecordings.update(id, { label: text.trim() || null });
        setEditing(false);
      }}
    >
      <input
        autoFocus
        list="aim-labels"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="e.g. Gridshot"
        aria-label="Recording name"
        className="min-w-0 rounded-md border border-line bg-surface px-2 py-1 text-base outline-none focus:border-accent"
      />
      <datalist id="aim-labels">
        {suggestions.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <button className={primary}>Save</button>
      <button type="button" className={secondary} onClick={() => setEditing(false)}>
        Cancel
      </button>
    </form>
  );
}
