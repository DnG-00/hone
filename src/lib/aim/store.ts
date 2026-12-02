// Saved aim recordings: analysis on save, linking KovaaK's recordings to runs,
// retention and storage usage.
import { db } from '../db';
import type { Run } from '../types';
import { analyse, type AimSummary } from './analysis';
import { aimUnits, horizontalFov } from './geometry';
import { linkRun, runWindow, trimTo, type Segment } from './segment';
import { isKovaaks, type AimGame, type AimSettings } from './settings';
import { decodeTrace, encodeTrace, traceBytes, type AimTrace } from './types';

export interface AimRecording {
  id: string;
  /** Process name of the game. */
  game: string;
  /** User label (e.g. the scenario in a non-KovaaK's trainer). */
  label: string | null;
  startedAt: Date;
  endedAt: Date;
  /** Linked KovaaK's run, if any. */
  runId: string | null;
  scenario: string | null;
  screenW: number;
  screenH: number;
  /** Settings the analysis used (from the run or the game's settings). */
  hfov: number | null;
  cm360: number | null;
  dpi: number | null;
  /** Replay data; null once past retention. */
  trace: AimTrace | null;
  bytes: number;
  summary: AimSummary;
}

interface Context {
  screenW: number;
  screenH: number;
  game: string;
}

function settingsFor(run: Run | null, game: AimGame | undefined, screenW: number, screenH: number) {
  if (run) {
    return {
      hfov: horizontalFov(run.fov, run.fovScale, screenW / screenH),
      cm360: run.sensCm360,
      dpi: run.dpi,
    };
  }
  return { hfov: game?.hfov ?? null, cm360: game?.cm360 ?? null, dpi: game?.dpi ?? null };
}

function build(seg: Segment, ctx: Context, run: Run | null, game: AimGame | undefined, label: string | null): AimRecording {
  const s = settingsFor(run, game, ctx.screenW, ctx.screenH);
  const units = aimUnits(seg.frames, { screenW: ctx.screenW, screenH: ctx.screenH, ...s });
  const { summary } = analyse(seg.frames, seg.clicks, units);
  const trace = encodeTrace(seg.frames, seg.clicks);
  return {
    id: `${ctx.game}-${Math.round(seg.start)}`,
    game: ctx.game,
    label,
    startedAt: new Date(seg.start),
    endedAt: new Date(seg.end),
    runId: run?.id ?? null,
    scenario: run?.scenario ?? null,
    screenW: ctx.screenW,
    screenH: ctx.screenH,
    ...s,
    trace,
    bytes: traceBytes(trace),
    summary,
  };
}

async function runsNear(start: number, end: number): Promise<Run[]> {
  return db.runs
    .where('playedAt')
    .between(new Date(start - 60_000), new Date(end + 10 * 60_000), true, true)
    .toArray();
}

/** Analyse and store a finished recording. */
export async function saveSegment(seg: Segment, ctx: Context, settings: AimSettings): Promise<AimRecording> {
  const game = settings.games.find((g) => g.exe.toLowerCase() === ctx.game.toLowerCase());
  let run: Run | null = null;
  if (isKovaaks(ctx.game)) {
    run = linkRun(seg, await runsNear(seg.start, seg.end));
    if (run) seg = trimTo(seg, runWindow(run)!);
  }
  const rec = build(seg, ctx, run, game, null);
  await db.aimRecordings.put(rec);
  return rec;
}

/**
 * Link recent KovaaK's recordings that were saved before their run's CSV was
 * imported. Re-analyses them with the run's FOV and sensitivity.
 */
export async function linkRecent(settings: AimSettings, sinceMs = 30 * 60_000): Promise<number> {
  const recent = await db.aimRecordings.where('startedAt').above(new Date(Date.now() - sinceMs)).toArray();
  let linked = 0;
  for (const r of recent) {
    if (r.runId || !r.trace || !isKovaaks(r.game)) continue;
    const run = linkRun({ start: r.startedAt.getTime(), end: r.endedAt.getTime() }, await runsNear(r.startedAt.getTime(), r.endedAt.getTime()));
    if (!run) continue;
    const { frames, clicks } = decodeTrace(r.trace);
    const seg = trimTo({ frames, clicks, start: frames[0].t, end: frames[frames.length - 1].t }, runWindow(run)!);
    const game = settings.games.find((g) => g.exe.toLowerCase() === r.game.toLowerCase());
    const next = build(seg, r, run, game, r.label);
    await db.transaction('rw', db.aimRecordings, async () => {
      await db.aimRecordings.delete(r.id);
      await db.aimRecordings.put(next);
    });
    linked++;
  }
  return linked;
}

/** Re-run the analysis (e.g. after changing a game's FOV or sensitivity). */
export async function reanalyse(rec: AimRecording, settings: AimSettings): Promise<AimRecording | null> {
  if (!rec.trace) return null;
  const run = rec.runId ? ((await db.runs.get(rec.runId)) ?? null) : null;
  const game = settings.games.find((g) => g.exe.toLowerCase() === rec.game.toLowerCase());
  const { frames, clicks } = decodeTrace(rec.trace);
  const next = { ...build({ frames, clicks, start: frames[0].t, end: frames[frames.length - 1].t }, rec, run, game, rec.label), id: rec.id };
  await db.aimRecordings.put(next);
  return next;
}

/** Drop replay traces older than the retention period; summaries stay. */
export async function pruneTraces(retentionDays: number): Promise<number> {
  if (!retentionDays) return 0;
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
  const old = await db.aimRecordings.where('startedAt').below(cutoff).toArray();
  const stale = old.filter((r) => r.trace);
  for (const r of stale) await db.aimRecordings.update(r.id, { trace: null, bytes: 0 });
  return stale.length;
}

export async function storageBytes(): Promise<number> {
  let total = 0;
  await db.aimRecordings.each((r) => {
    total += r.bytes;
  });
  return total;
}

export async function deleteAllAimData(): Promise<void> {
  await db.aimRecordings.clear();
}
