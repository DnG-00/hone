import { Loader2, Star, Trophy } from 'lucide-react';
import { recordingTitle } from '../../lib/aim/format';
import { gameName, type AimSettings } from '../../lib/aim/settings';
import type { AimRecording } from '../../lib/aim/store';
import { cn } from '../../lib/cn';
import { fmtDayTime } from '../../lib/format';
import { href } from '../../lib/router';
import { Badge, Tooltip } from '../ui';
import { scoreText, useRunScores } from './useRunScores';

const when = (r: AimRecording) => r.startedAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Recordings, newest first; each row opens the recording, except a KovaaK's
 * one still waiting for its stats file (it's saved again, under a new id, once
 * linked). With showTitle off (inside a scenario's group or profile) the date
 * leads, since the title would repeat the scenario. `bare` drops the border,
 * for use inside a Card. `compact` is the narrow form for a scenario card in a
 * grid: date and score only, tighter rows, no row lines or minimum width (it
 * implies no title and no border).
 */
export function RecordingTable({
  recordings,
  settings,
  showTitle = true,
  bare = false,
  compact = false,
}: {
  recordings: AimRecording[];
  settings?: AimSettings;
  showTitle?: boolean;
  bare?: boolean;
  compact?: boolean;
}) {
  if (compact) showTitle = false;
  const pad = compact ? 'px-4 py-1.5' : 'px-5 py-2.5';
  const th = cn('font-medium', compact ? 'px-4 pt-1 pb-1' : 'px-5 py-2');
  const scores = useRunScores(recordings);
  return (
    <div className={cn('overflow-x-auto', !bare && !compact && 'rounded-xl border border-line bg-surface shadow-xs')}>
      <table className={cn('w-full text-sm', !compact && 'min-w-[600px]')}>
        <thead className={cn('text-left text-xs text-ink-3', !compact && 'border-y border-line bg-surface-2/50')}>
          <tr>
            <th className={th}>{showTitle ? 'Recording' : 'When'}</th>
            {!compact && <th className={th}>Game</th>}
            {showTitle && <th className={th}>When</th>}
            <th className={`${th} text-right`}>Score</th>
          </tr>
        </thead>
        <tbody>
          {recordings.map((r) => {
            const to = href({ page: 'aimRecording', id: r.id });
            const linking = !!r.pendingRun;
            const name = showTitle ? recordingTitle(r, settings) : compact ? fmtDayTime(r.startedAt) : when(r);
            return (
              <tr
                key={r.id}
                className={cn(!compact && 'border-b border-line last:border-0', linking ? 'text-ink-3' : 'cursor-pointer hover:bg-surface-2')}
                onClick={(e) => {
                  if (!linking && !(e.target as HTMLElement).closest('a')) location.hash = to;
                }}
              >
                <td className={cn(pad, !showTitle && 'num')}>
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
                      <a className={cn('hover:text-accent hover:underline', compact ? 'text-ink-2' : 'font-medium text-ink')} href={to}>
                        {name}
                      </a>
                    )}
                    <KeptMarks rec={r} />
                    {!r.hasTrace && !compact && <Badge>no replay</Badge>}
                  </span>
                </td>
                {!compact && <td className={cn(pad, 'text-ink-2')}>{gameName(settings, r.game)}</td>}
                {showTitle && <td className={cn(pad, 'num text-ink-2')}>{when(r)}</td>}
                <td className={cn(pad, 'num text-right')}>{scoreText(r, scores)}</td>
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
