import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { AimRecording } from '../../../lib/aim/store';
import { db } from '../../../lib/db';
import { href } from '../../../lib/router';
import { Button, Tooltip as Tip } from '../../ui';

/** Previous and Next buttons: the recordings either side of `rec`. */
export function RecordingSteps({ rec }: { rec: AimRecording }) {
  const steps = useLiveQuery(() => neighbours(rec), [rec.id, rec.scenario, rec.startedAt.getTime()]);
  return (
    <div className="ml-auto flex items-center gap-1.5">
      <StepButton to={steps?.prev ?? null} dir="prev" />
      <StepButton to={steps?.next ?? null} dir="next" />
    </div>
  );
}

type Step = { id: string; startedAt: Date };

/**
 * The recordings just before and after this one of the same scenario (or,
 * unnamed, the other unnamed ones), skipping ones still being linked. Walks the
 * startedAt index outward and stops at the first match each way, so it doesn't
 * read every recording.
 */
async function neighbours(rec: AimRecording): Promise<{ prev: Step | null; next: Step | null }> {
  const same = (r: AimRecording) => r.id !== rec.id && !r.pendingRun && (r.scenario ?? null) === (rec.scenario ?? null);
  const [prev, next] = await Promise.all([
    db.aimRecordings.where('startedAt').below(rec.startedAt).reverse().filter(same).first(),
    db.aimRecordings.where('startedAt').above(rec.startedAt).filter(same).first(),
  ]);
  const step = (r: AimRecording | undefined) => (r ? { id: r.id, startedAt: r.startedAt } : null);
  return { prev: step(prev), next: step(next) };
}

/** Previous (older) or next (newer) recording; greyed out when there is none. */
function StepButton({ to, dir }: { to: Step | null; dir: 'prev' | 'next' }) {
  const label = dir === 'prev' ? 'Previous' : 'Next';
  const content =
    dir === 'prev' ? (
      <>
        <ChevronLeft /> {label}
      </>
    ) : (
      <>
        {label} <ChevronRight />
      </>
    );
  if (!to) {
    return (
      <Button size="sm" variant="secondary" disabled>
        {content}
      </Button>
    );
  }
  const when = to.startedAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <Tip label={`${dir === 'prev' ? 'Older' : 'Newer'} recording: ${when}`}>
      <Button size="sm" variant="secondary" asChild>
        <a href={href({ page: 'aimRecording', id: to.id })}>{content}</a>
      </Button>
    </Tip>
  );
}
