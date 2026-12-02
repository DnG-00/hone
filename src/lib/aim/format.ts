// Display helpers shared by the aim pages.
import { MISS_KINDS, type MissKind } from './analysis';
import { gameName, type AimSettings } from './settings';
import type { AimRecording } from './store';

export const recordingTitle = (r: AimRecording, settings?: AimSettings) =>
  r.scenario ?? r.label ?? `${gameName(settings, r.game)} recording`;

export const fmtDuration = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

/** Sum miss counts over several summaries. */
export function sumMisses(list: { missKinds: Record<MissKind, number> }[]): Record<MissKind, number> {
  const out = Object.fromEntries(MISS_KINDS.map((k) => [k, 0])) as Record<MissKind, number>;
  for (const s of list) for (const k of MISS_KINDS) out[k] += s.missKinds[k] ?? 0;
  return out;
}
