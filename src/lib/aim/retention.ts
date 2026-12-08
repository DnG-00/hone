// Which recordings lose their replay and video under the cleanup rules.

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
  trace: unknown;
  video?: { bytes: number } | null;
  keep?: boolean;
}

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
    .filter((r) => !r.keep && (r.trace || r.video))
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
  label?: string | null;
}

/**
 * Ids of KovaaK's attempts that never got a stats file: restarted or quit
 * challenges, which can't be named. Only recordings flagged when saved
 * (`pendingRun`) qualify, and not ones the user kept or labelled.
 */
export function unfinishedToDrop(recs: readonly Pending[], now: number, graceMs = UNFINISHED_GRACE_MS): string[] {
  return recs.filter((r) => r.pendingRun && !r.keep && !r.label && now - r.endedAt.getTime() > graceMs).map((r) => r.id);
}
