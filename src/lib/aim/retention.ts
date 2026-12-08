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
