import { useLiveQuery } from 'dexie-react-hooks';
import { BarChart3, ChevronLeft } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { fmtDuration, scenarioKey } from '../../lib/aim/format';
import { loadAimSettings, type AimSettings } from '../../lib/aim/settings';
import { db } from '../../lib/db';
import { href } from '../../lib/router';
import { Button, Card, Empty, PageHeader } from '../ui';
import { RecordingTable } from './RecordingTable';

/** Every recording of one scenario (or label), newest first: just the list. The analysis is on the scenario's Analysis page. */
export function ScenarioRecordingsPage({ name }: { name: string }) {
  const recordings = useLiveQuery(
    async () => (await db.aimRecordings.toArray()).filter((r) => scenarioKey(r) === name),
    [name],
  );
  const [settings, setSettings] = useState<AimSettings>();
  useEffect(() => void loadAimSettings().then(setSettings), []);
  const sorted = useMemo(
    () => [...(recordings ?? [])].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()),
    [recordings],
  );
  if (!recordings) return null;

  const total = sorted.reduce((n, r) => n + r.summary.durationMs, 0);
  return (
    <>
      <PageHeader
        back={
          <Button variant="link" className="text-ink-2" asChild>
            <a href={href({ page: 'recordings' })}>
              <ChevronLeft /> Recordings
            </a>
          </Button>
        }
        title={name}
        description={
          sorted.length ? `${sorted.length} recording${sorted.length === 1 ? '' : 's'} · ${fmtDuration(total)} in all` : undefined
        }
        actions={
          <Button variant="secondary" asChild>
            <a href={href({ page: 'aimScenario', name })}>
              <BarChart3 /> See analysis
            </a>
          </Button>
        }
      />
      {sorted.length === 0 ? (
        <Empty title="No recordings of this scenario">Play it with aim capture on and its recordings appear here.</Empty>
      ) : (
        <Card className="overflow-hidden">
          <RecordingTable recordings={sorted} settings={settings} showTitle={false} bare />
        </Card>
      )}
    </>
  );
}
