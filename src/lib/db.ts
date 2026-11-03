import Dexie, { type EntityTable } from 'dexie';
import type { Run } from './types';

interface Meta {
  key: string;
  value: unknown;
}

export const db = new Dexie('hone') as Dexie & {
  runs: EntityTable<Run, 'id'>;
  meta: EntityTable<Meta, 'key'>;
};

db.version(1).stores({
  runs: 'id, scenario, playedAt, scenarioHash',
  meta: 'key',
});

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
