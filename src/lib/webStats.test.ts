import { describe, expect, it } from 'vitest';
import { checkStatsFolder, isStatsName } from './webStats';

const run = 'A - Challenge - 2026.01.02-03.04.05 Stats.csv';

describe('picking the stats folder in the browser', () => {
  it('accepts a folder with stats files, or an empty "stats" folder', () => {
    expect(() => checkStatsFolder('stats', [run])).not.toThrow();
    expect(() => checkStatsFolder('My runs', [run, 'notes.txt'])).not.toThrow();
    expect(() => checkStatsFolder('stats', [])).not.toThrow();
  });

  it('refuses any other folder, saying why', () => {
    expect(() => checkStatsFolder('Documents', ['notes.txt', 'photo.jpg'])).toThrow(/isn't KovaaK's stats folder/);
  });

  it('only takes plain stats file names', () => {
    expect(isStatsName(run)).toBe(true);
    expect(isStatsName('notes.txt')).toBe(false);
    expect(isStatsName('../x Stats.csv')).toBe(false);
    expect(isStatsName('D:x Stats.csv')).toBe(false);
  });
});
