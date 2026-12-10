// Desktop-only: drives the Rust aim capture. Applies settings, follows its
// status, drains captured frames every few seconds, splits them into
// recordings and saves them.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useSyncExternalStore } from 'react';
import { backfillKillLogs, isDesktop } from '../desktop';
import { resumeFrom, splitRecordings } from './segment';
import { loadAimSettings, type AimSettings, type ColorRange } from './settings';
import { statsFolderReady } from '../statsSync';
import { cleanupVideos, clipSteamVideos, dropUnfinished, lastRecordingEnd, linkRecent, pruneRecordings, reanalyseOutdated, saveSegment, syncPbRecordings, type History } from './store';
import { listVideos, setVideoFolder } from './videos';
import type { AimBatch, AimClick, AimFrame } from './types';

export interface AimStatus {
  state: 'off' | 'idle' | 'recording' | 'warning' | 'unsupported';
  game: string | null;
  message: string | null;
  fps: number;
  processMs: number;
  color: ColorRange | null;
}

export interface WindowInfo {
  exe: string;
  title: string;
}

const DRAIN_MS = 3000;

let status: AimStatus = { state: 'off', game: null, message: null, fps: 0, processMs: 0, color: null };
let settings: AimSettings | null = null;
const listeners = new Set<() => void>();
const savedListeners = new Set<() => void>();

function setStatus(s: AimStatus) {
  status = s;
  listeners.forEach((l) => l());
}

export function useAimStatus(): AimStatus {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => status,
  );
}

/** Called after each saved recording. */
export function onRecordingSaved(cb: () => void): () => void {
  savedListeners.add(cb);
  return () => savedListeners.delete(cb);
}

// ---- draining -------------------------------------------------------------

let pending: { frames: AimFrame[]; clicks: AimClick[] } = { frames: [], clicks: [] };
let lastFrameT = 0;
let lastClickT = 0;
let ctx = { screenW: 0, screenH: 0, game: '' };
let timer: ReturnType<typeof setInterval> | null = null;
let draining = false;

async function drain() {
  if (draining || !settings) return;
  draining = true;
  try {
    const batch = await invoke<AimBatch>('aim_take', { since: lastFrameT });
    const frames = batch.frames;
    const clicks = batch.clicks.filter((c) => c.t > lastClickT);
    if (frames.length) lastFrameT = frames[frames.length - 1].t;
    if (clicks.length) lastClickT = clicks[clicks.length - 1].t;
    // A different game or screen size starts fresh.
    if (batch.game && (batch.game !== ctx.game || batch.screenW !== ctx.screenW || batch.screenH !== ctx.screenH)) {
      await flush(Infinity);
      ctx = { screenW: batch.screenW, screenH: batch.screenH, game: batch.game };
    }
    pending = { frames: [...pending.frames, ...frames], clicks: [...pending.clicks, ...clicks] };
    await flush(Date.now());
    if (await linkRecent(settings, history)) autoKeepDue = true;
    await dropUnfinishedAttempts();
    await autoKeepPbs();
    // Copy Steam's footage soon after each recording: Steam deletes old footage.
    if (settings.steamVideo && (await clipSteamVideos(settings.steamFolder))) savedListeners.forEach((l) => l());
    await cleanupVideos(await listVideos());
  } catch (e) {
    console.warn('aim drain failed', e);
  } finally {
    draining = false;
  }
}

const DROP_CHECK_MS = 60_000;
const DAY_MS = 86_400_000;
let lastDropCheck = 0;
let checkedAll = false;

/** Check the PB recordings at most this often (ms), unless a recording was just saved or linked. */
const AUTO_KEEP_MS = 60_000;
let lastAutoKeep = 0;
let autoKeepDue = true;

/** Mark PB recordings and auto-keep them (see syncPbRecordings). */
async function autoKeepPbs() {
  const now = Date.now();
  if (!autoKeepDue && now - lastAutoKeep < AUTO_KEEP_MS) return;
  autoKeepDue = false;
  lastAutoKeep = now;
  if (await syncPbRecordings(settings?.autoKeepPbs ?? 'benchmarks')) savedListeners.forEach((l) => l());
}

/**
 * Delete restarted or quit KovaaK's attempts (no stats file, so no name).
 * Waits for the stats folder: without it nothing could be linked, and every
 * recording would look unfinished. The first check covers every recording,
 * later ones (once a minute) the last day.
 */
async function dropUnfinishedAttempts() {
  if (!settings?.dropUnfinished || !statsFolderReady()) return;
  const now = Date.now();
  if (now - lastDropCheck < DROP_CHECK_MS) return;
  lastDropCheck = now;
  const dropped = await dropUnfinished(checkedAll ? DAY_MS : Infinity, now);
  checkedAll = true;
  if (dropped) savedListeners.forEach((l) => l());
}

/** The capture keeps its last 10 minutes: what it has from `since` on (for the start of a run seen late). */
const history: History = async (since) => {
  const { frames, clicks } = await invoke<AimBatch>('aim_take', { since });
  return { frames, clicks };
};

async function flush(now: number) {
  if (!settings || !ctx.game) return;
  const { done, rest } = splitRecordings(pending.frames, pending.clicks, now);
  pending = rest;
  for (const seg of done) await saveSegment(seg, ctx, settings, history);
  if (done.length) {
    autoKeepDue = true;
    await pruneRecordings(settings);
    savedListeners.forEach((l) => l());
  }
}

// ---- control --------------------------------------------------------------

/** Send settings to the capture and start/stop draining. */
export async function applyAimSettings(next: AimSettings): Promise<void> {
  // A changed PB scope applies on the next pass.
  if (settings && settings.autoKeepPbs !== next.autoKeepPbs) autoKeepDue = true;
  settings = next;
  if (!isDesktop) return;
  const s = await invoke<AimStatus>('aim_configure', {
    config: {
      enabled: next.enabled,
      games: next.games.filter((g) => g.exe.trim()).map((g) => ({ exe: g.exe.trim(), color: g.color })),
      rateHz: next.rateHz,
      crop: next.crop,
    },
  });
  setStatus(s);
  if (next.enabled && s.state !== 'unsupported') {
    if (!timer) {
      // Start the timer first (one only, even if settings arrive twice), from now
      // until the lookup below answers.
      lastFrameT = lastClickT = Date.now();
      timer = setInterval(drain, DRAIN_MS);
      // Not from now: a recording in progress when the page (re)loaded is still
      // in the capture's history, so pick it up from its start.
      const from = resumeFrom(Date.now(), await lastRecordingEnd().catch(() => null));
      if (!pending.frames.length) lastFrameT = lastClickT = from;
    }
  } else if (timer) {
    clearInterval(timer);
    timer = null;
    await flush(Infinity);
  }
}

let started = false;

/** Load settings, start capture if enabled and follow status. Desktop only, once. */
export async function startAimService(): Promise<void> {
  if (!isDesktop || started) return;
  started = true;
  await listen<AimStatus>('aim-status', (e) => setStatus(e.payload));
  // Status events only fire on changes; poll for the frame rate.
  setInterval(async () => {
    if (status.state === 'recording' || status.state === 'warning') setStatus(await invoke<AimStatus>('aim_status'));
  }, 2000);
  const s = await loadAimSettings();
  // Before anything lists, clips or plays videos.
  await setVideoFolder(s.videoFolder).catch((e) => console.warn('video folder', e));
  await pruneRecordings(s);
  await applyAimSettings(s);
  // In the background: summaries saved by an older analysis.
  // Kill logs first: they decide which clicks hit.
  void backfillKillLogs()
    .catch((e) => console.warn('kill logs', e))
    .then(() => reanalyseOutdated(s))
    .catch((e) => console.warn('reanalyse', e));
}

export async function listWindows(): Promise<WindowInfo[]> {
  return isDesktop ? invoke<WindowInfo[]>('aim_list_windows') : [];
}

/** Save the next few captured frames as images for checking detection. Returns the folder. */
export async function saveDebugFrames(count = 10): Promise<string> {
  return invoke<string>('aim_save_debug', { count });
}
