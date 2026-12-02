import { useLiveQuery } from 'dexie-react-hooks';
import { findings } from '../../lib/aim/analysis';
import { fmtDuration, sumMisses } from '../../lib/aim/format';
import { db } from '../../lib/db';
import { href } from '../../lib/router';
import { MissBreakdown } from './MissBreakdown';

/** Aim recordings linked to a KovaaK's scenario's runs. Hidden when there are none. */
export function ScenarioAimCard({ scenario }: { scenario: string }) {
  const recs = useLiveQuery(
    async () => (await db.aimRecordings.where('runId').above('').toArray()).filter((r) => r.scenario === scenario),
    [scenario],
  );
  if (!recs?.length) return null;
  const sorted = [...recs].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const notes = findings(sorted[0].summary).slice(0, 3);
  const shots = sorted.reduce((s, r) => s + r.summary.shots, 0);
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-sm font-medium text-ink-2">Aim recordings</h3>
      <div className="mt-2 grid gap-4 md:grid-cols-2">
        <div>
          {notes.length > 0 && (
            <ul className="mb-3 space-y-1 text-sm">
              {notes.map((n) => (
                <li key={n}>• {n}</li>
              ))}
            </ul>
          )}
          <ul className="space-y-1 text-sm">
            {sorted.slice(0, 6).map((r) => (
              <li key={r.id}>
                <a className="text-accent hover:underline" href={href({ page: 'aimRecording', id: r.id })}>
                  {r.startedAt.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}
                </a>{' '}
                <span className="num text-ink-3">
                  {fmtDuration(r.summary.durationMs)}
                  {r.summary.shots ? ` · ${Math.round((r.summary.hits / r.summary.shots) * 100)}% hits` : ''}
                  {r.summary.tracking ? ` · ${Math.round(r.summary.tracking.onTarget * 100)}% on target` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
        {shots > 0 && <MissBreakdown counts={sumMisses(sorted.map((r) => r.summary))} />}
      </div>
    </div>
  );
}
