// Which recordings lose their replay and video under the cleanup rules, and
// which are kept automatically (the recording of a benchmark scenario's PB).
import { scenarioKey } from '../benchmark';

export interface CleanupRules {
  /** 0 = no age limit. */
  retentionDays: number;
  /** 0 = no storage limit. */
  maxStorageGB: number;
  /** 0 = no count limit. */
  maxRecordings: number;
}

interface Prunable {
  id: string;
  startedAt: Date;
  bytes: number;
  hasTrace: boolean;
  video?: { bytes: number } | null;
  keep?: boolean;
  autoKeep?: 1;
}

/** Kept by the user, or automatically as a PB's recording: the cleanup rules leave it alone. */
export const isKept = (r: { keep?: boolean; autoKeep?: 1 }) => !!r.keep || !!r.autoKeep;

const GB = 1024 ** 3;

/** Replay plus video size. */
export const recordingBytes = (r: Pick<Prunable, 'bytes' | 'video'>) => r.bytes + (r.video?.bytes ?? 0);

/**
 * Ids of recordings whose replay and video should go. Kept recordings are
 * never removed and don't count toward the limits; the rest are taken newest
 * first, and one goes once it is too old, past the count limit, or would push
 * the total over the storage limit.
 */
export function toPrune(recs: readonly Prunable[], rules: CleanupRules, now: number): string[] {
  const cutoff = rules.retentionDays > 0 ? now - rules.retentionDays * 86_400_000 : -Infinity;
  const maxBytes = rules.maxStorageGB > 0 ? rules.maxStorageGB * GB : Infinity;
  const maxCount = rules.maxRecordings > 0 ? rules.maxRecordings : Infinity;
  const candidates = recs
    .filter((r) => !isKept(r) && (r.hasTrace || r.video))
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const out: string[] = [];
  let count = 0;
  let bytes = 0;
  for (const r of candidates) {
    const size = recordingBytes(r);
    if (r.startedAt.getTime() < cutoff || count >= maxCount || bytes + size > maxBytes) {
      out.push(r.id);
      continue;
    }
    count++;
    bytes += size;
  }
  return out;
}

/** How long an unlinked KovaaK's attempt waits for its stats file before it counts as unfinished. */
export const UNFINISHED_GRACE_MS = 3 * 60_000;

interface Pending {
  id: string;
  endedAt: Date;
  pendingRun?: boolean;
  keep?: boolean;
  autoKeep?: 1;
  label?: string | null;
}

/**
 * Ids of KovaaK's attempts that never got a stats file: restarted or quit
 * challenges, which can't be named. Only recordings flagged when saved
 * (`pendingRun`) qualify, and not ones the user kept or labelled.
 */
export function unfinishedToDrop(recs: readonly Pending[], now: number, graceMs = UNFINISHED_GRACE_MS): string[] {
  return recs.filter((r) => r.pendingRun && !isKept(r) && !r.label && now - r.endedAt.getTime() > graceMs).map((r) => r.id);
}

/**
 * The run holding the PB of each scenario (only those in `scenarioKeys`, when
 * given): its highest score, the earliest such run on a tie, so only a
 * strictly higher score takes over.
 */
export function pbRuns(
  runs: readonly { id: string; scenario: string; score: number; playedAt: Date }[],
  scenarioKeys?: ReadonlySet<string>,
): Set<string> {
  const best = new Map<string, { id: string; score: number; at: number }>();
  for (const r of runs) {
    const k = scenarioKey(r.scenario);
    if (scenarioKeys && !scenarioKeys.has(k)) continue;
    const cur = best.get(k);
    const at = r.playedAt.getTime();
    if (!cur || r.score > cur.score || (r.score === cur.score && at < cur.at)) best.set(k, { id: r.id, score: r.score, at });
  }
  return new Set([...best.values()].map((b) => b.id));
}
