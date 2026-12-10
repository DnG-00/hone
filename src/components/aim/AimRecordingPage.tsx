import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { findings, nearest, type AimSummary } from '../../lib/aim/analysis';
import { pxToDeg } from '../../lib/aim/geometry';
import { analyseRecording } from '../../lib/aim/recordingAnalysis';
import { gameName, isKovaaks, loadAimSettings, type AimSettings } from '../../lib/aim/settings';
import { deleteRecording, findSteamVideo, loadTrace, reanalyse, setKeep, type AimRecording } from '../../lib/aim/store';
import type { SteamClip } from '../../lib/aim/videos';
import { isDesktop } from '../../lib/desktop';
import { db } from '../../lib/db';
import type { Run } from '../../lib/types';
import { href } from '../../lib/router';
import { ChevronLeft, ChevronRight, Loader2, MoreHorizontal, RefreshCw, Search, Star, Trash2, Trophy } from 'lucide-react';
import { Button, Card, CardBody, Empty, Input, Menu, MenuItem, PageHeader, Section, Stat, Tooltip as Tip, useConfirm } from '../ui';
import { fmtDuration, recordingTitle } from '../../lib/aim/format';
import { MissBreakdown } from './MissBreakdown';
import { RecordingReplay } from './RecordingReplay';

const axis = { stroke: 'var(--ink-3)', fontSize: 12 };
const ms = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${Math.round(v)} ms`);
const deg = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? '–' : `${v.toFixed(d)}°`);

export function AimRecordingPage({ id }: { id: string }) {
  // null: no such recording (undefined: still loading).
  const rec = useLiveQuery(() => db.aimRecordings.get(id).then((r) => r ?? null), [id]);
  // A KovaaK's recording waiting for its stats file is saved again under a new
  // id once linked: remember its time, then follow it to the linked one.
  const [waiting, setWaiting] = useState<{ id: string; game: string; start: number; end: number } | null>(null);
  if (rec?.pendingRun && waiting?.id !== id) setWaiting({ id, game: rec.game, start: rec.startedAt.getTime(), end: rec.endedAt.getTime() });
  const linked = useLiveQuery(async () => {
    if (rec !== null || waiting?.id !== id) return null;
    const near = await db.aimRecordings.where('startedAt').between(new Date(waiting.start - 120_000), new Date(waiting.end)).toArray();
    // The linked one is the same game's recording over the same time (trimmed to the run, or reaching back to its start).
    const same = (r: AimRecording) => r.game === waiting.game && !r.pendingRun && r.startedAt.getTime() < waiting.end && r.endedAt.getTime() > waiting.start;
    return near.find(same)?.id ?? null;
  }, [rec, waiting, id]);
  useEffect(() => {
    if (linked) location.replace(href({ page: 'aimRecording', id: linked }));
  }, [linked]);
  const run = useLiveQuery(async () => (rec?.runId ? ((await db.runs.get(rec.runId)) ?? null) : null), [rec?.runId]);
  const steps = useLiveQuery(() => (rec ? neighbours(rec) : null), [rec?.id, rec?.scenario, rec?.startedAt.getTime()]);
  // Read apart from the recording; the trace only changes when the replay data is removed.
  const trace = useLiveQuery(async () => (rec?.hasTrace ? await loadTrace(rec.id) : null), [rec?.id, rec?.hasTrace]);
  // Labels straight from the index (recordings without one aren't in it).
  const labels = useLiveQuery(async () => ((await db.aimRecordings.orderBy('label').uniqueKeys()) as string[]).filter(Boolean).sort(), []);
  const [settings, setSettings] = useState<AimSettings>();
  const [time, setTime] = useState(0);
  const onTime = useCallback((t: number) => setTime(t), []);

  useEffect(() => {
    loadAimSettings().then(setSettings);
  }, []);

  const data = useMemo(() => {
    const a = rec ? analyseRecording(rec, trace ?? null, run) : null;
    if (!a) return null;
    const { frames, units, start } = a;
    // Angle to the nearest target over time, ~600 points.
    const every = Math.max(1, Math.floor(frames.length / 600));
    const error = frames
      .filter((_, i) => i % every === 0)
      .map((f) => {
        const tg = nearest(f.targets);
        return { s: (f.t - start) / 1000, err: tg ? pxToDeg(Math.hypot(tg.x, tg.y), units.focal) : null };
      });
    return { ...a, error };
  }, [rec, trace, run]);

  const back = (
    <Button variant="secondary" asChild>
      <a href={href({ page: 'recordings' })}>Back to Recordings</a>
    </Button>
  );
  // Wait for the replay data too, so the page doesn't flash "Replay removed".
  if (rec === undefined || linked || (rec?.hasTrace && trace === undefined)) return null;
  if (!rec) {
    return (
      <Empty title="Recording not found" action={back}>
        It may have been deleted, or removed as an unfinished attempt (a KovaaK's run with no stats file).
      </Empty>
    );
  }
  if (rec.pendingRun) {
    return (
      <Empty
        title={
          <span className="inline-flex items-center gap-2">
            <Loader2 className="size-4 animate-spin text-ink-3" aria-hidden />
            Not available yet
          </span>
        }
        action={back}
      >
        This recording is waiting for KovaaK's stats file for its run. It opens here by itself once linked; if the run was restarted or
        quit, there won't be one and the attempt is removed.
      </Empty>
    );
  }

  const summary: AimSummary = data?.analysis.summary ?? rec.summary;
  const notes = findings(summary);

  return (
    <>
      <PageHeader
        back={
          <div className="flex items-center gap-2">
            <Button variant="link" className="text-ink-2" asChild>
              <a href={href({ page: 'recordings' })}>
                <ChevronLeft /> Recordings
              </a>
            </Button>
            <div className="ml-auto flex items-center gap-1.5">
              <StepButton to={steps?.prev ?? null} dir="prev" />
              <StepButton to={steps?.next ?? null} dir="next" />
            </div>
          </div>
        }
        title={
          isKovaaks(rec.game) && rec.scenario ? (
            <a className="hover:text-accent hover:underline" href={href({ page: 'scenarioRecordings', name: rec.scenario })}>
              {rec.scenario}
            </a>
          ) : (
            <LabelEditor id={rec.id} value={rec.label} title={recordingTitle(rec, settings)} suggestions={labels ?? []} />
          )
        }
        description={
          <>
            <span className="num">
              {gameName(settings, rec.game)} · {rec.startedAt.toLocaleString()} · {fmtDuration(summary.durationMs)}
            </span>
            <Setup rec={rec} s={summary} />
          </>
        }
        actions={<RecordingActions rec={rec} settings={settings} />}
      />
      <div className="space-y-6">

      {notes.length > 0 && (
        <Section title="Findings">
          <CardBody>
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2 marker:text-ink-3">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </CardBody>
        </Section>
      )}

      <Tiles s={summary} />
      {run && summary.shots > 0 && <HitCheck s={summary} run={run} />}

      {data ? (
        <Card className="p-4">
          <RecordingReplay rec={rec} data={data} time={time} onTime={onTime} />
          {!rec.video && isDesktop && settings && <NoVideo rec={rec} settings={settings} />}
        </Card>
      ) : (
        <Empty title="Replay removed">
          The replay for this recording was removed by the cleanup rules (Settings → Storage); its findings are kept.
        </Empty>
      )}

      {data && (
        <Section title="Distance to the nearest target" description="Click the chart to move the replay there.">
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
        </Section>
      )}

      {summary.shots > 0 && (
        <Section title="Why you missed">
          <CardBody>
            <MissBreakdown counts={summary.missKinds} />
          </CardBody>
        </Section>
      )}

      </div>
    </>
  );
}

/** Keep toggle, and a menu with re-analyse and delete. */
function RecordingActions({ rec, settings }: { rec: AimRecording; settings?: AimSettings }) {
  const confirm = useConfirm();
  return (
    <>
      {(rec.pb || rec.autoKeep) && (
        <Tip
          label={
            rec.autoKeep
              ? 'Your PB on this scenario: the cleanup rules leave it alone until you beat it'
              : 'Your PB on this scenario. Kept automatically only for benchmark scenarios (see Settings → Storage).'
          }
        >
          <span className="flex items-center gap-1.5 text-sm text-warn">
            <Trophy className="size-4" /> {rec.autoKeep ? 'PB, kept' : 'PB'}
          </span>
        </Tip>
      )}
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
        {settings && rec.hasTrace && (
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
            location.hash = href({ page: 'recordings' });
          }}
        >
          Delete recording
        </MenuItem>
      </Menu>
    </>
  );
}

type Tile = [label: string, value: string, hint?: string];

/** The key numbers for the scenario type up front; everything else behind "More stats". */
function Tiles({ s }: { s: AimSummary }) {
  const [more, setMore] = useState(false);
  const all = new Map<string, Tile>();
  const add = (t: Tile) => all.set(t[0], t);
  if (s.shots) {
    add(['Hit rate', `${Math.round((s.hits / s.shots) * 100)}%`, `${s.hits} of ${s.shots} clicks on a target`]);
    add(['Typical miss', s.missRadii === null ? '–' : `${s.missRadii.toFixed(1)} radii`, 'Median distance from the target centre at a miss, in target radii']);
  }
  if (s.flicks) {
    add(['Reaction', ms(s.flicks.reactionMs), 'Target appears → you start moving (median)']);
    add(['Flick time', ms(s.flicks.flickMs), 'Movement start → click (median)']);
    add(['Corrections', s.flicks.corrections === null ? '–' : s.flicks.corrections.toFixed(1), 'Extra sub-movements after the main flick (mean)']);
    add(['Settle time', ms(s.flicks.settleMs), 'Close to the target → click (median)']);
  }
  const t = s.tracking;
  if (t) {
    add(['On target', `${Math.round(t.onTarget * 100)}%`, 'Share of frames with the crosshair on the target']);
    add([
      'Lag',
      `${(t.lagMs ?? t.lagDeg) < 0 ? 'Lead ' : ''}${t.lagMs === null ? `${Math.abs(t.lagDeg).toFixed(2)}°` : `${Math.abs(Math.round(t.lagMs))} ms`}`,
      'How far behind (lag) or ahead (lead) of the moving target you are',
    ]);
    add(['Jitter', deg(t.jitterDeg), 'Shakiness: error after removing its slow part (RMS)']);
    add(['Error H / V', `${t.errX.toFixed(2)}° / ${t.errY.toFixed(2)}°`, 'Horizontal / vertical tracking error (RMS)']);
    if (t.states)
      add([
        'Behind / ahead',
        `${Math.round(t.states.behind * 100)}% / ${Math.round(t.states.ahead * 100)}%`,
        "Share of the time off the target behind it (trailing along its movement) and ahead of it (past where it's going)",
      ]);
    if (t.misses)
      add([
        'Tracking misses',
        `${t.misses.overshoot} over / ${t.misses.undershoot} under`,
        'Times off the target for 150 ms or more while it is not dashing, by how you came off it: overshoot = your crosshair went past it, undershoot = it got away from you. Coloured on the replay trail and timeline.',
      ]);
    if (t.dashFlicks && t.dashes?.count)
      add([
        'Flicks after dashes',
        `${t.dashFlicks.landed} landed · ${t.dashFlicks.overshoot} over · ${t.dashFlicks.undershoot} under`,
        `Where your flick ended after each of the ${t.dashes.count} dashes. You started it after ${ms(t.dashFlicks.reactionMs)} and were back on the target after ${ms(t.dashes.followMs)} (medians). The flick is coloured on the replay trail and timeline.`,
      ]);
    add([
      'Direction changes',
      t.turns?.count ? `${ms(t.turns.followMs)} · ${deg(t.turns.distDeg, 1)}` : ms(t.reversalMs),
      t.turns?.count
        ? 'Target turns → you turn (median), and how far you carried on the old way'
        : 'Target changes direction → you follow (median)',
    ]);
  }
  const key = KEY_TILES[s.kind].filter((l) => all.has(l));
  const shown = more ? [...key, ...[...all.keys()].filter((l) => !key.includes(l))] : key;
  const hidden = all.size - key.length;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {shown.map((l) => {
          const [, v, h] = all.get(l)!;
          return <Stat key={l} label={l} value={v} hint={h} />;
        })}
      </div>
      {hidden > 0 && (
        <Button size="sm" variant="ghost" onClick={() => setMore((m) => !m)}>
          {more ? 'Fewer stats' : `More stats (${hidden})`}
        </Button>
      )}
    </div>
  );
}

/** The numbers that matter most for each kind of scenario. */
const KEY_TILES: Record<AimSummary['kind'], string[]> = {
  clicking: ['Hit rate', 'Reaction', 'Flick time', 'Typical miss'],
  tracking: ['On target', 'Lag', 'Behind / ahead', 'Direction changes'],
  mixed: ['Hit rate', 'Reaction', 'On target', 'Lag'],
};

/**
 * The setup the recording's angles are measured with, under the title: resolution,
 * FOV and sensitivity. A value Hone had to guess is tagged, since every angle on
 * the page depends on it. Spans, as it sits in the header's description paragraph.
 */
function Setup({ rec, s }: { rec: AimRecording; s: AimSummary }) {
  const u = s.units;
  const item = (label: string, value: string, guess?: { tag: string; why: string }) => (
    <span key={label} className="flex items-baseline gap-2">
      <span className="text-xs uppercase tracking-wide text-ink-3">{label}</span>
      <span className="num text-base text-ink">{value}</span>
      {guess && (
        <Tip label={guess.why}>
          <span tabIndex={0} className="cursor-help rounded-sm bg-warn/15 px-1.5 py-0.5 text-xs text-warn">
            {guess.tag}
          </span>
        </Tip>
      )}
    </span>
  );
  const fix = "Set this game's FOV and sensitivity in Settings for exact angles.";
  // Estimated from how the view moved: mouse counts per full turn. In cm/360 when the
  // mouse's DPI (counts per inch) is known; without it there is no distance to show.
  const estimated = (counts: number) => {
    const why = `Worked out from how the view moved (${counts.toFixed(0)} mouse counts per 360°), so mouse distances are approximate.`;
    return rec.dpi
      ? [item('Sensitivity', `${((counts / rec.dpi) * 2.54).toFixed(1)} cm/360`, { tag: 'estimated', why: `${why} ${fix}` }), item('DPI', `${rec.dpi}`)]
      : item('Sensitivity', `${counts.toFixed(0)} counts/360°`, { tag: 'estimated', why: `${why} Without your mouse's DPI it can't be shown in cm/360. ${fix}` });
  };
  return (
    <span className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-2">
      {item('Resolution', `${rec.screenW}×${rec.screenH}`)}
      {item('FOV', `${u.hfov.toFixed(0)}°`, u.fovAssumed ? { tag: 'assumed', why: `Not known for this recording, so angles assume ${u.hfov.toFixed(0)}°. ${fix}` } : undefined)}
      {u.sensSource === 'settings'
        ? [item('Sensitivity', `${rec.cm360} cm/360`), item('DPI', `${rec.dpi}`)]
        : u.sensSource === 'estimated'
          ? estimated(360 / u.degPerCount)
          : item('Sensitivity', 'Unknown', { tag: 'unknown', why: `Mouse movement can't be turned into angles, so some numbers are missing. ${fix}` })}
    </span>
  );
}

type Step = { id: string; startedAt: Date };

/**
 * The recordings just before and after this one of the same scenario (or,
 * unnamed, the other unnamed ones), skipping ones still being linked. Walks the
 * startedAt index outward and stops at the first match each way, so it doesn't
 * read every recording.
 */
async function neighbours(rec: AimRecording): Promise<{ prev: Step | null; next: Step | null }> {
  const same = (r: AimRecording) => r.id !== rec.id && !r.pendingRun && (r.scenario ?? null) === (rec.scenario ?? null);
  const [prev, next] = await Promise.all([
    db.aimRecordings.where('startedAt').below(rec.startedAt).reverse().filter(same).first(),
    db.aimRecordings.where('startedAt').above(rec.startedAt).filter(same).first(),
  ]);
  const step = (r: AimRecording | undefined) => (r ? { id: r.id, startedAt: r.startedAt } : null);
  return { prev: step(prev), next: step(next) };
}

/** Previous (older) or next (newer) recording; greyed out when there is none. */
function StepButton({ to, dir }: { to: Step | null; dir: 'prev' | 'next' }) {
  const label = dir === 'prev' ? 'Previous' : 'Next';
  const content =
    dir === 'prev' ? (
      <>
        <ChevronLeft /> {label}
      </>
    ) : (
      <>
        {label} <ChevronRight />
      </>
    );
  if (!to) {
    return (
      <Button size="sm" variant="secondary" disabled>
        {content}
      </Button>
    );
  }
  const when = to.startedAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <Tip label={`${dir === 'prev' ? 'Older' : 'Newer'} recording: ${when}`}>
      <Button size="sm" variant="secondary" asChild>
        <a href={href({ page: 'aimRecording', id: to.id })}>{content}</a>
      </Button>
    </Tip>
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
