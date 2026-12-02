// Aim-recording summary for the AI coach: the latest findings per game and
// scenario/label. Numbers only (no traces).
import { MISS_KINDS, MISS_LABELS, findings } from './analysis';
import type { AimRecording } from './store';

export function aimCoachText(recordings: readonly AimRecording[], max = 8): string {
  if (!recordings.length) return '';
  const latest = new Map<string, AimRecording[]>();
  for (const r of [...recordings].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())) {
    const key = `${r.game} | ${r.scenario ?? r.label ?? 'unnamed'}`;
    const list = latest.get(key) ?? [];
    if (list.length < 5) list.push(r);
    latest.set(key, list);
  }
  const lines = [
    '',
    'Aim recordings (measured from screen capture: miss types, flicks, tracking; latest per game | scenario, up to 5 recordings each):',
  ];
  for (const [key, recs] of [...latest].slice(0, max)) {
    const shots = recs.reduce((s, r) => s + r.summary.shots, 0);
    const hits = recs.reduce((s, r) => s + r.summary.hits, 0);
    const misses = Object.fromEntries(MISS_KINDS.map((k) => [k, recs.reduce((s, r) => s + r.summary.missKinds[k], 0)]));
    const missTotal = shots - hits;
    const parts = [`${key}: ${recs.length} recording(s), last ${recs[0].startedAt.toISOString().slice(0, 10)}`];
    if (shots) {
      parts.push(`hit rate ${Math.round((hits / shots) * 100)}% of ${shots} clicks`);
      if (missTotal)
        parts.push(
          'misses: ' +
            MISS_KINDS.filter((k) => misses[k])
              .map((k) => `${MISS_LABELS[k].toLowerCase()} ${Math.round((misses[k] / missTotal) * 100)}%`)
              .join(', '),
        );
    }
    const f = recs[0].summary.flicks;
    if (f) parts.push(`latest flicks: reaction ${f.reactionMs ?? '?'} ms, flick ${f.flickMs ?? '?'} ms, corrections ${f.corrections?.toFixed(1) ?? '?'}`);
    const t = recs[0].summary.tracking;
    if (t)
      parts.push(
        `latest tracking: on target ${Math.round(t.onTarget * 100)}%, lag ${t.lagMs === null ? '?' : Math.round(t.lagMs)} ms, jitter ${t.jitterDeg.toFixed(2)}°, error H/V ${t.errX.toFixed(2)}°/${t.errY.toFixed(2)}°`,
      );
    lines.push(`- ${parts.join('; ')}.`);
    const notes = findings(recs[0].summary).slice(0, 3);
    if (notes.length) lines.push(`  Findings: ${notes.join(' ')}`);
  }
  return lines.join('\n');
}
