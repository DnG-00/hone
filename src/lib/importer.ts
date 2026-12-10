import { db } from './db';
import { isStatsFile, parseRun } from './parser';
import type { Run } from './types';
import { errorMessage } from './format';

export interface ImportResult {
  added: number;
  skipped: number;
  failed: { name: string; error: string }[];
}

export interface StatsText {
  name: string;
  text: string;
}

/** Reads the contents of a batch of files, by name. */
export type BatchReader = (names: string[]) => Promise<(StatsText | { name: string; error: string })[]>;

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const BATCH = 200;

/**
 * Import the stats files among `names` that are not in the database yet.
 * Already-imported files are skipped before they are read.
 */
export async function importByName(names: string[], read: BatchReader): Promise<ImportResult> {
  const existing = new Set(await db.runs.toCollection().primaryKeys());
  const result: ImportResult = { added: 0, skipped: 0, failed: [] };
  const todo: string[] = [];

  for (const name of new Set(names.map(baseName))) {
    if (!isStatsFile(name)) continue;
    if (existing.has(name)) result.skipped++;
    else todo.push(name);
  }

  for (let i = 0; i < todo.length; i += BATCH) {
    const fresh: Run[] = [];
    for (const file of await read(todo.slice(i, i + BATCH))) {
      if ('error' in file) {
        result.failed.push({ name: file.name, error: file.error });
        continue;
      }
      try {
        fresh.push(parseRun(file.name, file.text));
      } catch (e) {
        result.failed.push({ name: file.name, error: errorMessage(e) });
      }
    }
    await db.runs.bulkPut(fresh);
    result.added += fresh.length;
  }
  return result;
}
