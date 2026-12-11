// Saved aim recordings: analysis on save, linking KovaaK's recordings to runs,
// retention and storage usage.
import { scenarioKey } from '../benchmark';
import { db, getMeta, setMeta } from '../db';
import type { Run } from '../types';
import { analyse, type AimSummary } from './analysis';
import { aimUnits, horizontalFov } from './geometry';
import { runsIn, runWindow, trimTo, withEarlier, type Segment } from './segment';
import { isKovaaks, type AimGame, type AimSettings } from './settings';
import { decodeTrace, encodeTrace, traceBytes, type AimClick, type AimFrame, type AimTrace } from './types';
import { pbRuns, toPrune, unfinishedToDrop, type CleanupRules } from './retention';
import { orphanVideos, toRef, type VideoFile, type VideoRef } from './videoMatch';
import { deleteAllVideos, deleteVideo, steamClip, type SteamClip } from './videos';
import { defaultVideoOffset } from './videoSyncRun';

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
  /** Its replay data (in the aimTraces table) is kept; false once past retention. */
  hasTrace: boolean;
  bytes: number;
  summary: AimSummary;
  /** Saved video of the recording (desktop app, if video is on); removed with the replay. */
  video?: VideoRef | null;
  /** Kept by the user: never removed by the cleanup rules. */
  keep?: boolean;
  /** Its run holds the PB of its scenario (1; absent otherwise). Cleared when a higher score takes over. */
  pb?: 1;
  /**
   * Kept automatically while it's a PB recording (of a benchmark scenario, or
   * of any scenario, per the autoKeepPbs setting): 1, absent otherwise.
   * Cleared with `pb`; `keep` is never touched by that.
   */
  autoKeep?: 1;
  /**
   * A KovaaK's recording still waiting for its run's stats file. Cleared once
   * linked; one that never links was a restarted or quit attempt.
   */
  pendingRun?: boolean;
}

/** A recording's replay data, stored apart from the recording (see db.ts). */
export interface AimTraceRow {
  id: string;
  trace: AimTrace;
}

/** A recording's replay data; null once it was removed. */
export async function loadTrace(id: string): Promise<AimTrace | null> {
  return (await db.aimTraces.get(id))?.trace ?? null;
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

function build(
  seg: Segment,
  ctx: Context,
  run: Run | null,
  game: AimGame | undefined,
  label: string | null,
  video: VideoRef | null = null,
): { rec: AimRecording; trace: AimTraceRow } {
  const s = settingsFor(run, game, ctx.screenW, ctx.screenH);
  const units = aimUnits(seg.frames, { screenW: ctx.screenW, screenH: ctx.screenH, ...s });
  const { summary } = analyse(seg.frames, seg.clicks, units, run ? { hits: run.hits, shots: run.hits + run.misses, kills: run.killLog } : undefined);
  const trace = encodeTrace(seg.frames, seg.clicks);
  const id = `${ctx.game}-${Math.round(seg.start)}`;
  const rec: AimRecording = {
    id,
    game: ctx.game,
    label,
    startedAt: new Date(seg.start),
    endedAt: new Date(seg.end),
    runId: run?.id ?? null,
    scenario: run?.scenario ?? null,
    screenW: ctx.screenW,
    screenH: ctx.screenH,
    ...s,
    hasTrace: true,
    bytes: traceBytes(trace),
    summary,
    video,
  };
  return { rec, trace: { id, trace } };
}

type Built = ReturnType<typeof build>;

/** Store recordings with their replay data. */
async function putBuilt(built: readonly Built[]) {
  await db.transaction('rw', db.aimRecordings, db.aimTraces, async () => {
    await db.aimTraces.bulkPut(built.map((b) => b.trace));
    await db.aimRecordings.bulkPut(built.map((b) => b.rec));
  });
}

async function runsNear(start: number, end: number): Promise<Run[]> {
  return db.runs
    .where('playedAt')
    .between(new Date(start - 60_000), new Date(end + 10 * 60_000), true, true)
    .toArray();
}

/** Analyse and store a finished recording. */
/** End of the most recent saved recording (epoch ms), or null when there is none. */
export async function lastRecordingEnd(): Promise<number | null> {
  const last = await db.aimRecordings.orderBy('startedAt').last();
  return last ? last.endedAt.getTime() : null;
}

/** Frames and clicks the capture still has from `since` (epoch ms) on. */
export type History = (since: number) => Promise<{ frames: AimFrame[]; clicks: AimClick[] }>;

/** A recording cut to one run: from the run's start (reaching back through `history`) to its end. */
async function fitRun(seg: Segment, run: Run, history?: History): Promise<Segment> {
  const w = runWindow(run)!;
  if (history && w.start < seg.start - 300) {
    const earlier = await history(w.start - 300).catch(() => null);
    if (earlier) seg = withEarlier(seg, earlier);
  }
  return trimTo(seg, w);
}

/** Save a finished recording: one per KovaaK's run it covers, or as it is when it covers none. */
export async function saveSegment(seg: Segment, ctx: Context, settings: AimSettings, history?: History): Promise<AimRecording[]> {
  const game = settings.games.find((g) => g.exe.toLowerCase() === ctx.game.toLowerCase());
  const runs = isKovaaks(ctx.game) ? runsIn(seg, await runsNear(seg.start, seg.end)) : [];
  if (!runs.length) {
    const b = build(seg, ctx, null, game, null);
    if (isKovaaks(ctx.game)) b.rec.pendingRun = true;
    await putBuilt([b]);
    return [b.rec];
  }
  const built: Built[] = [];
  for (const run of runs) built.push(build(await fitRun(seg, run, history), ctx, run, game, null));
  await putBuilt(built);
  return built.map((b) => b.rec);
}

/**
 * Link recent KovaaK's recordings that were saved before their run's CSV was
 * imported. Re-analyses them with the run's FOV and sensitivity.
 */
export async function linkRecent(settings: AimSettings, history?: History, sinceMs = 30 * 60_000): Promise<number> {
  const recent = await db.aimRecordings.where('startedAt').above(new Date(Date.now() - sinceMs)).toArray();
  let linked = 0;
  for (const r of recent) {
    if (r.runId || !r.hasTrace || !isKovaaks(r.game)) continue;
    const runs = runsIn({ start: r.startedAt.getTime(), end: r.endedAt.getTime() }, await runsNear(r.startedAt.getTime(), r.endedAt.getTime()));
    if (!runs.length) continue;
    const trace = await loadTrace(r.id);
    if (!trace) continue;
    const { frames, clicks } = decodeTrace(trace);
    const whole = { frames, clicks, start: frames[0].t, end: frames[frames.length - 1].t };
    const game = settings.games.find((g) => g.exe.toLowerCase() === r.game.toLowerCase());
    // The video stays with the first: deleting a recording deletes its video file.
    const next: Built[] = [];
    for (const [i, run] of runs.entries()) next.push(build(await fitRun(whole, run, history), r, run, game, r.label, i === 0 ? (r.video ?? null) : null));
    // A starred recording stays starred (every part, if it held several runs).
    // PB marks follow the runs and are worked out again.
    if (r.keep) for (const b of next) b.rec.keep = true;
    await db.transaction('rw', db.aimRecordings, db.aimTraces, async () => {
      await db.aimRecordings.delete(r.id);
      await db.aimTraces.delete(r.id);
      await putBuilt(next);
    });
    linked++;
  }
  return linked;
}

/** Re-run the analysis (e.g. after changing a game's FOV or sensitivity). */
export async function reanalyse(rec: AimRecording, settings: AimSettings): Promise<AimRecording | null> {
  const trace = rec.hasTrace ? await loadTrace(rec.id) : null;
  if (!trace) return null;
  const run = rec.runId ? ((await db.runs.get(rec.runId)) ?? null) : null;
  const game = settings.games.find((g) => g.exe.toLowerCase() === rec.game.toLowerCase());
  const { frames, clicks } = decodeTrace(trace);
  const built = build({ frames, clicks, start: frames[0].t, end: frames[frames.length - 1].t }, rec, run, game, rec.label, rec.video ?? null);
  // Same id, flags and replay data: only the analysis changes.
  const next: AimRecording = { ...built.rec, id: rec.id, keep: rec.keep, pb: rec.pb, autoKeep: rec.autoKeep, pendingRun: rec.pendingRun };
  await db.aimRecordings.put(next);
  return next;
}

/**
 * Bump when the analysis changes what it stores in a summary; saved recordings
 * are then analysed again once. 2: jitter measured only near the target.
 * 3: hits from the KovaaK's kill log. 4: shaking from spikes in the mouse trail.
 * 5: flicks to the next target (and after dashes) aren't tracking misses.
 */
const ANALYSIS_VERSION = 5;

/** Re-analyse saved recordings (those with a replay) after an analysis change. */
export async function reanalyseOutdated(settings: AimSettings): Promise<void> {
  if (((await getMeta<number>('aimAnalysisVersion')) ?? 1) >= ANALYSIS_VERSION) return;
  const ids = await db.aimRecordings.filter((r) => r.hasTrace).primaryKeys();
  for (const id of ids) {
    const rec = await db.aimRecordings.get(id);
    if (rec) await reanalyse(rec, settings).catch((e) => console.warn('reanalyse', id, e));
    // One at a time, giving the page a moment between them.
    await new Promise((r) => setTimeout(r, 0));
  }
  await setMeta('aimAnalysisVersion', ANALYSIS_VERSION);
}

/**
 * Apply the cleanup rules: drop the replay and video of recordings past the
 * age, storage or count limit; summaries stay. Returns how many were cleaned.
 */
export async function pruneRecordings(rules: CleanupRules, now = Date.now()): Promise<number> {
  const ids = new Set(toPrune(await db.aimRecordings.toArray(), rules, now));
  if (!ids.size) return 0;
  const recs = await db.aimRecordings.bulkGet([...ids]);
  for (const r of recs) {
    if (!r) continue;
    await db.transaction('rw', db.aimRecordings, db.aimTraces, async () => {
      await db.aimTraces.delete(r.id);
      await db.aimRecordings.update(r.id, { hasTrace: false, bytes: 0, video: null });
    });
    if (r.video) await deleteVideoIfUnused(r.video.name);
  }
  return ids.size;
}

/**
 * Delete KovaaK's attempts that never got a stats file (restarted or quit),
 * with their video. `sinceMs` limits the check to recent recordings, so the
 * capture loop doesn't read the whole table; at startup everything is checked.
 * Returns how many went.
 */
export async function dropUnfinished(sinceMs = Infinity, now = Date.now()): Promise<number> {
  const recs = Number.isFinite(sinceMs)
    ? await db.aimRecordings.where('startedAt').above(new Date(now - sinceMs)).toArray()
    : await db.aimRecordings.toArray();
  const ids = unfinishedToDrop(recs.filter((r) => isKovaaks(r.game)), now);
  for (const r of await db.aimRecordings.bulkGet(ids)) if (r) await deleteRecording(r);
  return ids.length;
}

/**
 * Mark the recordings of every scenario's PB run (`pb`) and auto-keep those in
 * `scope` (benchmark scenarios, all, or none: then PBs are only marked); clear both from recordings whose run
 * no longer holds the PB, or that fell out of scope. `keep` is never touched.
 * Returns how many recordings changed.
 */
export async function syncPbRecordings(scope: AimSettings['autoKeepPbs']): Promise<number> {
  const [benchmarks, runs] = await Promise.all([db.benchmarks.toArray(), db.runs.toArray()]);
  const pbs = pbRuns(runs);
  const keys = new Set(benchmarks.flatMap((b) => b.scenarios.map((s) => scenarioKey(s.name))));
  const keep = scope === 'off' ? new Set<string>() : scope === 'all' ? pbs : pbRuns(runs, keys);
  return db.transaction('rw', db.aimRecordings, async () => {
    const [marked, kept, current] = await Promise.all([
      db.aimRecordings.where('pb').equals(1).toArray(),
      db.aimRecordings.where('autoKeep').equals(1).toArray(),
      db.aimRecordings.where('runId').anyOf([...pbs]).toArray(),
    ]);
    let changed = 0;
    for (const r of new Map([...marked, ...kept, ...current].map((r) => [r.id, r])).values()) {
      const pb = r.runId && pbs.has(r.runId) ? 1 : undefined;
      const autoKeep = r.runId && keep.has(r.runId) ? 1 : undefined;
      if (r.pb === pb && r.autoKeep === autoKeep) continue;
      await db.aimRecordings.update(r.id, { pb, autoKeep });
      changed++;
    }
    return changed;
  });
}

/** Recordings filed under `name` (their scenario, else their label; see recordingName), from the indexes. */
export async function recordingsNamed(name: string): Promise<AimRecording[]> {
  const recs = await db.aimRecordings.where('scenario').equals(name).or('label').equals(name).toArray();
  return recs.filter((r) => (r.scenario ?? r.label) === name);
}

export async function setKeep(id: string, keep: boolean): Promise<void> {
  await db.aimRecordings.update(id, { keep });
}

/** Point recordings at their videos' new paths after the folder moved. */
export async function relinkVideos(videos: readonly VideoFile[]): Promise<void> {
  const byName = new Map(videos.map((v) => [v.name, v.path]));
  await db.transaction('rw', db.aimRecordings, async () => {
    await db.aimRecordings.toCollection().modify((r) => {
      const path = r.video && byName.get(r.video.name);
      if (r.video && path) r.video = { ...r.video, path };
    });
  });
}

export async function storageBytes(): Promise<number> {
  let total = 0;
  await db.aimRecordings.each((r) => {
    total += r.bytes + (r.video?.bytes ?? 0);
  });
  return total;
}

export async function deleteAllAimData(): Promise<void> {
  await db.transaction('rw', db.aimRecordings, db.aimTraces, async () => {
    await db.aimRecordings.clear();
    await db.aimTraces.clear();
  });
  await deleteAllVideos();
}

export async function deleteRecording(rec: AimRecording): Promise<void> {
  await db.transaction('rw', db.aimRecordings, db.aimTraces, async () => {
    await db.aimRecordings.delete(rec.id);
    await db.aimTraces.delete(rec.id);
  });
  if (rec.video) await deleteVideoIfUnused(rec.video.name);
}

/**
 * Delete a video file unless a recording still uses it. Two recordings can share
 * one: a clip is named after the Steam footage it covers, so short recordings
 * close together can get the same file.
 */
async function deleteVideoIfUnused(name: string): Promise<void> {
  if (await db.aimRecordings.filter((r) => r.video?.name === name).count()) return;
  await deleteVideo(name).catch(() => {});
}

/** Recordings Steam has no footage of (no need to ask again this session). */
const noFootage = new Set<string>();

/**
 * Copy Steam's footage of recent recordings that have no video yet. Recordings
 * older than `sinceMs` are skipped: Steam has likely deleted their footage.
 * Returns how many got a video.
 */
/** Look for Steam footage of one recording now; attaches it when found. */
export async function findSteamVideo(rec: AimRecording, folder: string): Promise<SteamClip> {
  const clip = await steamClip(folder, rec.startedAt.getTime(), rec.endedAt.getTime());
  if (clip.status === 'ready' && clip.video) {
    await db.aimRecordings.update(rec.id, { video: { ...toRef(clip.video), offset: defaultVideoOffset() } });
    noFootage.delete(rec.id);
  }
  return clip;
}

export async function clipSteamVideos(folder: string, now = Date.now(), sinceMs = 15 * 60_000): Promise<number> {
  const recent = await db.aimRecordings.where('startedAt').above(new Date(now - sinceMs)).toArray();
  let attached = 0;
  for (const r of recent) {
    if (r.video || !r.hasTrace || noFootage.has(r.id)) continue;
    const clip = await steamClip(folder, r.startedAt.getTime(), r.endedAt.getTime());
    if (clip.status === 'ready' && clip.video) {
      await db.aimRecordings.update(r.id, { video: { ...toRef(clip.video), offset: defaultVideoOffset() } });
      attached++;
    } else if (clip.status === 'none' && now - r.endedAt.getTime() > 30_000) {
      noFootage.add(r.id);
    }
  }
  return attached;
}

/** Delete videos no recording uses (too-short attempts, deleted recordings). */
export async function cleanupVideos(videos: readonly VideoFile[], now = Date.now()): Promise<void> {
  if (!videos.length) return;
  const used = new Set((await db.aimRecordings.toArray()).flatMap((r) => (r.video ? [r.video.name] : [])));
  for (const v of orphanVideos(videos, used, now)) await deleteVideo(v.name).catch(() => {});
}
