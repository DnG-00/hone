import Dexie, { type EntityTable } from 'dexie';
import type { AimRecording, AimTraceRow } from './aim/store';
import type { Benchmark } from './benchmark';
import type { Run } from './types';

interface Meta {
  key: string;
  value: unknown;
}

export const db = new Dexie('hone') as Dexie & {
  runs: EntityTable<Run, 'id'>;
  meta: EntityTable<Meta, 'key'>;
  benchmarks: EntityTable<Benchmark, 'id'>;
  aimRecordings: EntityTable<AimRecording, 'id'>;
  aimTraces: EntityTable<AimTraceRow, 'id'>;
};

db.version(1).stores({
  runs: 'id, scenario, playedAt, scenarioHash',
  meta: 'key',
});
db.version(2).stores({
  benchmarks: 'id, sheetId',
});
db.version(3).stores({
  aimRecordings: 'id, game, startedAt, runId',
});
// autoKeep (1 when set; IndexedDB can't index booleans) finds the auto-kept PB recordings quickly.
db.version(4).stores({
  aimRecordings: 'id, game, startedAt, runId, autoKeep',
});
// pb (1 when set) marks the recording of each scenario's PB run.
db.version(5).stores({
  aimRecordings: 'id, game, startedAt, runId, autoKeep, pb',
});
// Replay traces move to their own table: lists and live queries read every
// recording, and the traces are most of each record's size. scenario and label
// are indexed for one scenario's recordings and the list of labels.
db.version(6)
  .stores({
    aimRecordings: 'id, game, startedAt, runId, autoKeep, pb, scenario, label',
    aimTraces: 'id',
  })
  .upgrade(async (tx) => {
    const recs = tx.table('aimRecordings');
    const traces: AimTraceRow[] = [];
    await recs.each((r: { id: string; trace?: AimTraceRow['trace'] | null }) => {
      if (r.trace) traces.push({ id: r.id, trace: r.trace });
    });
    await tx.table('aimTraces').bulkPut(traces);
    await recs.toCollection().modify((r: { trace?: unknown; hasTrace?: boolean }) => {
      r.hasTrace = !!r.trace;
      delete r.trace;
    });
  });

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
