import { Loader2, Star, Trophy } from 'lucide-react';
import { MISS_COLORS, MISS_LABELS } from '../../lib/aim/analysis';
import { fmtDuration, hitRateText, recordingTitle, topMiss } from '../../lib/aim/format';
import { gameName, type AimSettings } from '../../lib/aim/settings';
import type { AimRecording } from '../../lib/aim/store';
import { cn } from '../../lib/cn';
import { href } from '../../lib/router';
import { Badge, Tooltip } from '../ui';

const when = (r: AimRecording) => r.startedAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Recordings, newest first; each row opens the recording, except a KovaaK's
 * one still waiting for its stats file (it's saved again, under a new id, once
 * linked). With showTitle off
 * (inside a scenario's group or profile) the date leads, since the title would
 * repeat the scenario. `bare` drops the border, for use inside a Card.
 */
export function RecordingTable({
  recordings,
  settings,
  showTitle = true,
  bare = false,
}: {
  recordings: AimRecording[];
  settings?: AimSettings;
  showTitle?: boolean;
  bare?: boolean;
}) {
  const th = 'px-5 py-2 font-medium';
  return (
    <div className={cn('overflow-x-auto', !bare && 'rounded-xl border border-line bg-surface shadow-xs')}>
      <table className="w-full min-w-[600px] text-sm">
        <thead className="border-y border-line bg-surface-2/50 text-left text-xs text-ink-3">
          <tr>
            <th className={th}>{showTitle ? 'Recording' : 'When'}</th>
            <th className={th}>Game</th>
            {showTitle && <th className={th}>When</th>}
            <th className={`${th} text-right`}>Length</th>
            <th className={`${th} text-right`}>Hit rate</th>
            <th className={th}>Most misses</th>
          </tr>
        </thead>
        <tbody>
          {recordings.map((r) => {
            const top = topMiss(r);
            const to = href({ page: 'aimRecording', id: r.id });
            const linking = !!r.pendingRun;
            const name = showTitle ? recordingTitle(r, settings) : when(r);
            return (
              <tr
                key={r.id}
                className={cn('border-b border-line last:border-0', linking ? 'text-ink-3' : 'cursor-pointer hover:bg-surface-2')}
                onClick={(e) => {
                  if (!linking && !(e.target as HTMLElement).closest('a')) location.hash = to;
                }}
              >
                <td className={cn('px-5 py-2.5', !showTitle && 'num')}>
                  <span className="flex items-center gap-2">
                    {linking ? (
                      <Tooltip label="Waiting for KovaaK's stats file for this run. It opens once linked.">
                        <span className="flex items-center gap-1.5 font-medium">
                          {name}
                          <Loader2 className="size-3.5 animate-spin" aria-label="Linking" />
                          <span className="text-xs font-normal">Linking…</span>
                        </span>
                      </Tooltip>
                    ) : (
                      <a className="font-medium text-ink hover:text-accent hover:underline" href={to}>
                        {name}
                      </a>
                    )}
                    <KeptMarks rec={r} />
                    {!r.hasTrace && <Badge>no replay</Badge>}
                  </span>
                </td>
                <td className="px-5 py-2.5 text-ink-2">{gameName(settings, r.game)}</td>
                {showTitle && <td className="num px-5 py-2.5 text-ink-2">{when(r)}</td>}
                <td className="num px-5 py-2.5 text-right text-ink-2">{fmtDuration(r.summary.durationMs)}</td>
                <td className="num px-5 py-2.5 text-right">
                  {hitRateText(r)}
                </td>
                <td className="px-5 py-2.5 text-ink-2">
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

/** Star when kept by hand, trophy on the scenario's PB recording (also kept automatically, per the setting); both can show. */
export function KeptMarks({ rec }: { rec: Pick<AimRecording, 'keep' | 'pb' | 'autoKeep'> }) {
  return (
    <>
      {rec.keep && (
        <Tooltip label="Kept: never removed by the cleanup rules">
          <Star aria-label="Kept" className="size-3.5 shrink-0 fill-accent text-accent" />
        </Tooltip>
      )}
      {(rec.pb || rec.autoKeep) && (
        <Tooltip label={rec.autoKeep ? 'Your PB on this scenario: kept automatically until you beat it' : 'Your PB on this scenario'}>
          <Trophy aria-label={rec.autoKeep ? 'PB, kept automatically' : 'PB'} className="size-3.5 shrink-0 text-warn" />
        </Tooltip>
      )}
    </>
  );
}
