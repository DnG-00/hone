import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  analyse,
  findings,
  MISS_COLORS,
  MISS_KINDS,
  MISS_LABELS,
  nearest,
  type AimSummary,
  type TrackMiss,
} from '../../lib/aim/analysis';
import { aimUnits, pxToDeg } from '../../lib/aim/geometry';
import { buildReplay } from '../../lib/aim/replay';
import { gameName, isKovaaks, loadAimSettings, type AimSettings } from '../../lib/aim/settings';
import { deleteRecording, findSteamVideo, reanalyse, setKeep, type AimRecording } from '../../lib/aim/store';
import { videoSrc, type SteamClip } from '../../lib/aim/videos';
import { isDesktop } from '../../lib/desktop';
import { decodeTrace } from '../../lib/aim/types';
import { db } from '../../lib/db';
import type { Run } from '../../lib/types';
import { href } from '../../lib/router';
import { ChevronLeft, MoreHorizontal, RefreshCw, Search, Star, Trash2 } from 'lucide-react';
import { Button, Card, CardBody, CardHeader, Empty, Input, Menu, MenuItem, PageHeader, Stat, useConfirm } from '../ui';
import { fmtDuration, recordingTitle } from '../../lib/aim/format';
import { MissBreakdown } from './MissBreakdown';
import { Replay, type LegendItem, type ReplayMark, type ReplaySpan } from './Replay';

const axis = { stroke: 'var(--ink-3)', fontSize: 12 };
const ms = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${Math.round(v)} ms`);
const deg = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? '–' : `${v.toFixed(d)}°`);

export function AimRecordingPage({ id }: { id: string }) {
  const rec = useLiveQuery(() => db.aimRecordings.get(id), [id]);
  const run = useLiveQuery(async () => (rec?.runId ? ((await db.runs.get(rec.runId)) ?? null) : null), [rec?.runId]);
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
    const analysis = analyse(frames, clicks, units, run ? { hits: run.hits, shots: run.hits + run.misses } : undefined);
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
    // Clicks are points; tracking misses are stretches, shown on the trail and
    // timeline rather than as markers over the target.
    const marks: ReplayMark[] = analysis.shots.map((s) => ({
      t: s.t,
      hit: s.hit,
      color: s.hit ? 'var(--good)' : MISS_COLORS[s.kind ?? 'static'],
    }));
    const spans: ReplaySpan[] = (analysis.track?.misses ?? []).map(trackSpan);
    return { units, analysis, replay, start, error, marks, spans };
  }, [rec, run]);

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
    <>
      <PageHeader
        back={
          <Button variant="link" className="text-ink-3" asChild>
            <a href={href({ page: 'aim' })}>
              <ChevronLeft /> Aim
            </a>
          </Button>
        }
        title={
          isKovaaks(rec.game) && rec.scenario ? (
            <a className="hover:text-accent hover:underline" href={href({ page: 'aimScenario', name: rec.scenario })}>
              {rec.scenario}
            </a>
          ) : (
            <LabelEditor id={rec.id} value={rec.label} title={recordingTitle(rec, settings)} suggestions={labels ?? []} />
          )
        }
        description={
          <span className="num">
            {gameName(settings, rec.game)} · {rec.startedAt.toLocaleString()} · {fmtDuration(summary.durationMs)}
          </span>
        }
        actions={<RecordingActions rec={rec} settings={settings} />}
      />
      <div className="space-y-6">

      {notes.length > 0 && (
        <Card>
          <CardHeader title="Findings" />
          <CardBody>
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2 marker:text-ink-3">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      <Tiles s={summary} />
      {run && summary.shots > 0 && <HitCheck s={summary} run={run} />}

      {data ? (
        <Card className="p-4">
          <Replay
            replay={data.replay}
            shots={data.marks}
            legend={data.analysis.track ? TRACK_LEGEND : CLICK_LEGEND}
            jumpLabel="Miss"
            states={data.analysis.track?.states}
            spans={data.spans}
            start={data.start}
            hfov={data.units.hfov}
            focal={data.units.focal}
            screenW={data.units.screenW}
            video={rec.video ? { src: videoSrc(rec.video.path), start: rec.video.start, offset: rec.video.offset ?? 0 } : null}
            onVideoOffset={(offset) => rec.video && db.aimRecordings.update(rec.id, { video: { ...rec.video, offset } })}
            time={time}
            onTime={onTime}
          />
          {!rec.video && isDesktop && settings && <NoVideo rec={rec} settings={settings} />}
        </Card>
      ) : (
        <Empty title="Replay removed">
          The replay for this recording was removed by the cleanup rules (Settings → Storage); its findings are kept.
        </Empty>
      )}

      {data && (
        <Card>
          <CardHeader title="Distance to the nearest target" description="Click the chart to move the replay there." />
          <CardBody>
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
          </CardBody>
        </Card>
      )}

      {summary.shots > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader title="Why you missed" />
            <CardBody>
              <MissBreakdown counts={summary.missKinds} />
            </CardBody>
          </Card>
          {data && (
            <Card>
              <CardHeader title="Shots" description="Click a shot to see it in the replay." />
              <CardBody>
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
              </CardBody>
            </Card>
          )}
        </div>
      )}

      <Units rec={rec} s={summary} />
      </div>
    </>
  );
}

/** Keep toggle, and a menu with re-analyse and delete. */
function RecordingActions({ rec, settings }: { rec: AimRecording; settings?: AimSettings }) {
  const confirm = useConfirm();
  return (
    <>
      <Button
        variant={rec.keep ? 'secondary' : 'ghost'}
        aria-pressed={!!rec.keep}
        icon={<Star className={rec.keep ? 'fill-accent text-accent' : undefined} />}
        title={rec.keep ? 'Kept: the cleanup rules never remove this replay and video' : 'Keep this replay and video when the cleanup rules remove older ones'}
        onClick={() => setKeep(rec.id, !rec.keep)}
      >
        {rec.keep ? 'Kept' : 'Keep'}
      </Button>
      <Menu
        trigger={
          <Button variant="ghost" size="icon" aria-label="More actions">
            <MoreHorizontal />
          </Button>
        }
      >
        {settings && rec.trace && (
          <MenuItem icon={<RefreshCw />} onSelect={() => reanalyse(rec, settings)}>
            Re-analyse with current settings
          </MenuItem>
        )}
        <MenuItem
          danger
          icon={<Trash2 />}
          onSelect={async () => {
            if (!(await confirm({ title: 'Delete this recording?', body: 'Its replay, video and findings are deleted.', confirm: 'Delete', danger: true }))) return;
            await deleteRecording(rec);
            location.hash = href({ page: 'aim' });
          }}
        >
          Delete recording
        </MenuItem>
      </Menu>
    </>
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
    if (t.states)
      tiles.push([
        'Behind / ahead',
        `${Math.round(t.states.behind * 100)}% / ${Math.round(t.states.ahead * 100)}%`,
        "Share of the time off the target behind it (trailing along its movement) and ahead of it (past where it's going)",
      ]);
    if (t.misses)
      tiles.push([
        'Tracking misses',
        `${t.misses.overshoot} over / ${t.misses.undershoot} under`,
        'Times off the target for 150 ms or more while it is not dashing, by how you came off it: overshoot = your crosshair went past it, undershoot = it got away from you. Coloured on the replay trail and timeline.',
      ]);
    if (t.dashFlicks && t.dashes?.count)
      tiles.push([
        'Flicks after dashes',
        `${t.dashFlicks.landed} landed · ${t.dashFlicks.overshoot} over · ${t.dashFlicks.undershoot} under`,
        `Where your flick ended after each of the ${t.dashes.count} dashes. You started it after ${ms(t.dashFlicks.reactionMs)} and were back on the target after ${ms(t.dashes.followMs)} (medians). The flick is coloured on the replay trail and timeline.`,
      ]);
    tiles.push([
      'Direction changes',
      t.turns?.count ? `${ms(t.turns.followMs)} · ${deg(t.turns.distDeg, 1)}` : ms(t.reversalMs),
      t.turns?.count
        ? 'Target turns → you turn (median), and how far you carried on the old way'
        : 'Target changes direction → you follow (median)',
    ]);
  }
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {tiles.map(([l, v, h]) => (
        <Stat key={l} label={l} value={v} hint={h} />
      ))}
    </div>
  );
}

function Units({ rec, s }: { rec: AimRecording; s: AimSummary }) {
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
    </div>
  );
}

function LabelEditor({ id, value, title, suggestions }: { id: string; value: string | null; title: string; suggestions: string[] }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value ?? '');
  if (!editing) {
    return (
      <span>
        {title}{' '}
        <Button size="sm" variant="ghost" className="align-middle text-sm font-normal" onClick={() => setEditing(true)}>
          {value ? 'Rename' : 'Name it'}
        </Button>
      </span>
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
      <Input autoFocus list="aim-labels" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Gridshot" aria-label="Recording name" className="min-w-0 text-base font-normal" />
      <datalist id="aim-labels">
        {suggestions.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <Button type="submit" variant="primary">
        Save
      </Button>
      <Button variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
    </form>
  );
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString();

const CLICK_LEGEND: LegendItem[] = [
  { label: 'hit', color: 'var(--good)', hit: true },
  ...MISS_KINDS.map((k) => ({ label: MISS_LABELS[k], color: MISS_COLORS[k] })),
];
/** Tracking misses use the click colours for overshoot and undershoot. */
const TRACK_COLORS = { overshoot: MISS_COLORS.overshoot, undershoot: MISS_COLORS.undershoot, landed: 'var(--good)' };
const TRACK_LABELS = { overshoot: 'Overshoot', undershoot: 'Undershoot', landed: 'Landed' };
const trackSpan = (m: TrackMiss): ReplaySpan => ({
  start: m.startT,
  end: m.endT,
  at: m.t,
  color: TRACK_COLORS[m.kind],
  label: m.group === 'dash' ? `Flick after dash: ${TRACK_LABELS[m.kind].toLowerCase()}` : TRACK_LABELS[m.kind],
});
const TRACK_LEGEND: LegendItem[] = [
  { label: 'Overshoot', color: TRACK_COLORS.overshoot, shape: 'line' },
  { label: 'Undershoot', color: TRACK_COLORS.undershoot, shape: 'line' },
  { label: 'Flick after a dash that landed', color: TRACK_COLORS.landed, shape: 'line' },
];

/** Why a recording has no video, and a way to look for Steam's footage again. */
function NoVideo({ rec, settings }: { rec: AimRecording; settings: AimSettings }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SteamClip | { status: 'error'; reason: string } | null>(null);
  const look = useCallback(async () => {
    setBusy(true);
    try {
      const r = await findSteamVideo(rec, settings.steamFolder);
      setResult(r);
      return r;
    } catch (e) {
      setResult({ status: 'error', reason: String(e) });
      return null;
    } finally {
      setBusy(false);
    }
  }, [rec, settings.steamFolder]);

  // Look by itself once when the page opens (and again while Steam is still
  // writing the footage); the replay switches to the video when it is found.
  const looked = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!settings.steamVideo || looked.current === rec.id) return;
    looked.current = rec.id;
    const attempt = async (left: number) => {
      const r = await look();
      if (r?.status === 'pending' && left > 0)
        setTimeout(() => {
          if (mounted.current) attempt(left - 1);
        }, 5000);
    };
    attempt(12);
  }, [rec.id, settings.steamVideo, look]);
  return (
    <div className="mt-3 space-y-1 border-t border-line pt-3 text-sm text-ink-2">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {settings.steamVideo
            ? busy
              ? 'Looking for Steam’s footage of this recording…'
              : 'No video for this recording.'
            : 'No video: Steam video is off (Settings → Video).'}
        </span>
        <Button size="sm" icon={<Search />} onClick={look} loading={busy}>
          {busy ? 'Looking…' : 'Look for Steam video'}
        </Button>
      </div>
      {result?.status === 'pending' && <p className="text-xs text-ink-3">Steam is still writing that footage; try again in a few seconds.</p>}
      {(result?.status === 'none' || result?.status === 'error') && (
        <div className="text-xs text-warn">
          <p className="break-words">{result.reason}</p>
          {'spans' in result && result.spans && result.spans.length > 0 && (
            <p className="text-ink-3">
              This recording: {clock(rec.startedAt.getTime())}–{clock(rec.endedAt.getTime())}. Steam has footage from{' '}
              {result.spans.map(([a, b]) => `${clock(a)}–${clock(b)}`).join(', ')}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Hone's hit count next to the game's own, to show how well detection works. */
function HitCheck({ s, run }: { s: AimSummary; run: Run }) {
  const shots = run.hits + run.misses;
  if (!shots) return null;
  const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;
  const diff = Math.abs(s.hits / s.shots - run.hits / shots);
  if (s.calibrated)
    return (
      <p className="text-xs text-ink-3">
        KovaaK&apos;s counted {run.hits} hits of {shots} shots ({pct(run.hits, shots)}). Hone saw {s.shots} clicks and
        counts the {s.hits} closest to their target as the hits, so hits match the game; the rest are misses, typed by
        how you moved.
      </p>
    );
  return (
    <p className="text-xs text-ink-3">
      KovaaK&apos;s counted {run.hits} hits of {shots} shots ({pct(run.hits, shots)}); Hone counted {s.hits} of {s.shots} clicks (
      {pct(s.hits, s.shots)}).{' '}
      {diff > 0.1 ? (
        <span className="text-warn">
          That&apos;s quite different: target detection may be off for this scenario (check “Show detections” in the replay,
          or set the target colour in Aim settings).
        </span>
      ) : (
        'Close enough: detection looks right.'
      )}{' '}
      {s.shots < shots * 0.8 && 'Hone saw fewer clicks: only clicks with a target in the captured centre area count.'}
    </p>
  );
}
