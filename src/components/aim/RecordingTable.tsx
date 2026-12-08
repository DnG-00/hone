import { MISS_COLORS, MISS_KINDS, MISS_LABELS, type MissKind } from '../../lib/aim/analysis';
import { fmtDuration, recordingTitle } from '../../lib/aim/format';
import { gameName, type AimSettings } from '../../lib/aim/settings';
import type { AimRecording } from '../../lib/aim/store';
import { href } from '../../lib/router';

const accuracy = (r: AimRecording) => (r.summary.shots ? r.summary.hits / r.summary.shots : null);

function topMiss(r: AimRecording): MissKind | null {
  let best: MissKind | null = null;
  for (const k of MISS_KINDS) if (r.summary.missKinds[k] > (best ? r.summary.missKinds[best] : 0)) best = k;
  return best;
}

const when = (r: AimRecording) => r.startedAt.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

/**
 * Recordings, newest first. With showTitle off (inside a scenario's group or
 * profile) the date is the link, since the title would repeat the scenario.
 */
export function RecordingTable({
  recordings,
  settings,
  showTitle = true,
}: {
  recordings: AimRecording[];
  settings?: AimSettings;
  showTitle?: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="text-left text-xs text-ink-3">
          <tr className="border-b border-line">
            <th className="px-3 py-2 font-normal">{showTitle ? 'Recording' : 'When'}</th>
            <th className="px-3 py-2 font-normal">Game</th>
            {showTitle && <th className="px-3 py-2 font-normal">When</th>}
            <th className="px-3 py-2 text-right font-normal">Length</th>
            <th className="px-3 py-2 text-right font-normal">Hit rate</th>
            <th className="px-3 py-2 font-normal">Most misses</th>
          </tr>
        </thead>
        <tbody>
          {recordings.map((r) => {
            const acc = accuracy(r);
            const top = topMiss(r);
            const t = r.summary.tracking;
            return (
              <tr key={r.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                <td className={showTitle ? 'px-3 py-2' : 'num px-3 py-2'}>
                  <a className="font-medium text-ink hover:underline" href={href({ page: 'aimRecording', id: r.id })}>
                    {showTitle ? recordingTitle(r, settings) : when(r)}
                  </a>
                  {r.keep && (
                    <span className="ml-1.5 text-xs text-accent" title="Kept: never removed by the cleanup rules">
                      ★
                    </span>
                  )}
                  {!r.trace && <span className="ml-2 text-xs text-ink-3">(no replay)</span>}
                </td>
                <td className="px-3 py-2 text-ink-2">{gameName(settings, r.game)}</td>
                {showTitle && <td className="num px-3 py-2 text-ink-2">{when(r)}</td>}
                <td className="num px-3 py-2 text-right text-ink-2">{fmtDuration(r.summary.durationMs)}</td>
                <td className="num px-3 py-2 text-right">
                  {acc !== null ? `${Math.round(acc * 100)}%` : t ? `${Math.round(t.onTarget * 100)}% on target` : '–'}
                </td>
                <td className="px-3 py-2 text-ink-2">
                  {top ? (
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block size-2 rounded-full" style={{ background: MISS_COLORS[top] }} />
                      {MISS_LABELS[top]}
                    </span>
                  ) : (
                    '–'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
