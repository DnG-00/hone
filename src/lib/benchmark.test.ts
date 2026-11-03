import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Papa from 'papaparse';
import type { Benchmark } from './benchmark';
import { describe, expect, it } from 'vitest';
import { keepLabels, linkEnergyTabs, missingTabs, parseBenchmarkRows, parseCellColors, parseNumber, tabNames, parseSheetUrl, rankStatus, scenarioKey } from './benchmark';

// Excerpts of the public Viscose benchmark sheet, as returned by Google's gviz CSV export.
const DIR = join(import.meta.dirname, '__fixtures__', 'benchmarks');
const csv = (name: string) => Papa.parse<string[]>(readFileSync(join(DIR, name), 'utf8')).data;

describe('parseBenchmarkRows', () => {
  const hard = parseBenchmarkRows(csv('viscose-hard.csv'), { row: csv('viscose-hard-header.csv')[0] })!;

  it('reads title, rank names and reference players', () => {
    expect(hard.title).toBe('Viscose Hard Scenarios');
    expect(hard.ranks).toEqual(['Wool', 'Linen', 'Velvet', 'Chiffon', 'Satin', 'Silk']);
    expect(hard.references).toEqual(['Viscose']);
  });

  it('fills categories down and parses thresholds', () => {
    expect(hard.scenarios).toHaveLength(7);
    expect(hard.scenarios[0]).toEqual({
      category: 'Control Tracking',
      subcategory: 'Arm',
      name: 'WhisphereRawControl 30% Small',
      thresholds: [7100, 7700, 8300, 8900, 9900, 11000],
      references: [11872],
    });
    expect(hard.scenarios[3]).toMatchObject({ category: 'Control Tracking', subcategory: 'Wrist' });
    expect(hard.scenarios[5]).toMatchObject({
      category: 'Dynamic Clicking',
      subcategory: 'Reading',
      name: 'VT Bounceshot Advanced', // trailing space trimmed
    });
  });

  it('handles more ranks and several reference columns', () => {
    const medium = parseBenchmarkRows(csv('viscose-medium.csv'), { row: csv('viscose-medium-header.csv')[0] })!;
    expect(medium.ranks).toEqual(['Cinnabar', 'Vermillion', 'Saffron', 'Celadon', 'Cerulean', 'Lavender', 'Indigo', 'Fuchsia']);
    expect(medium.references).toEqual(['MissColourz', 'Viscose']);
    expect(medium.scenarios[0].thresholds).toHaveLength(8);
  });

  it('needs the separately fetched header for rank names', () => {
    // Without the separate header fetch, gviz blanks the rank names: no named rank columns.
    expect(parseBenchmarkRows(csv('viscose-hard.csv'))).toBeNull();
  });

  it('ignores a filled-in High Score column', () => {
    const rows = csv('viscose-hard.csv').map((r, i) => (i >= 2 ? r.map((c, j) => (j === 4 ? '9,000' : c)) : r));
    expect(parseBenchmarkRows(rows, { row: csv('viscose-hard-header.csv')[0] })!.ranks[0]).toBe('Wool');
  });

  it('reads Voltaic: rank names above the header, energy in it', () => {
    const [above, row] = csv('voltaic-s4-intermediate-header.csv');
    const v = parseBenchmarkRows(csv('voltaic-s4-intermediate.csv'), { row, above })!;
    expect(v.title).toBe('Voltaic KvKs Intermediate Benchmarks S4');
    expect(v.ranks).toEqual(['Platinum', 'Diamond', 'Jade', 'Master']);
    expect(v.rankPoints).toEqual([500, 600, 700, 800]);
    expect(v.references).toEqual([]);
    expect(v.scenarios[0]).toEqual({
      category: 'Clicking',
      subcategory: 'Dynamic',
      name: 'VT Pasu Rasp Intermediate',
      thresholds: [750, 850, 950, 1050],
      references: [],
    });
    expect(v.scenarios.map((s) => s.subcategory)).toEqual([
      'Dynamic', 'Dynamic', 'Static', 'Static', 'Strafe', 'Strafe', 'Precise', 'Precise', 'Reactive', 'Reactive', 'Strafe',
    ]);
    expect(v.scenarios.at(-1)).toMatchObject({ category: 'Tracking', name: 'VT PatStrafe Intermediate' });
    expect(v.scenarios[6].category).toBe('Tracking');
  });

  it('has no rank points for Viscose', () => {
    expect(hard.rankPoints).toBeUndefined();
  });

  it('rejects tabs without a Scenario column', () => {
    expect(parseBenchmarkRows([['hi!'], ['welcome']])).toBeNull();
  });
});

describe('parseCellColors', () => {
  const html = readFileSync(join(DIR, 'viscose-hard-sheet.html'), 'utf8');
  it('reads each rank header cell colours', () => {
    const colors = parseCellColors(html, ['Wool', 'Linen', 'Velvet', 'Chiffon', 'Satin', 'Silk']);
    expect(colors[0]).toEqual({ background: '#f1eceb', text: '#928583' });
    expect(colors[5]).toEqual({ background: '#468da3', text: '#beecfa' });
    expect(colors.every(Boolean)).toBe(true);
  });
  it('returns null for names not in the sheet', () => {
    expect(parseCellColors(html, ['Nope'])).toEqual([null]);
  });
});

describe('rankStatus', () => {
  const t = [100, 200, 300];
  it('finds the highest rank reached and progress to the next', () => {
    expect(rankStatus(50, t)).toEqual({ rank: -1, progress: 0.5, toNext: 50 });
    expect(rankStatus(250, t)).toEqual({ rank: 1, progress: 0.5, toNext: 50 });
    expect(rankStatus(300, t)).toEqual({ rank: 2, progress: 1, toNext: null });
  });
  it('skips empty thresholds', () => {
    expect(rankStatus(150, [100, null, 300])).toEqual({ rank: 0, progress: 0.25, toNext: 150 });
  });
});

describe('helpers', () => {
  it('parses numbers with thousands separators', () => {
    expect(parseNumber('7,100')).toBe(7100);
    expect(parseNumber('901.5')).toBe(901.5);
    expect(parseNumber('0%')).toBeNull();
    expect(parseNumber('')).toBeNull();
  });

  it('parses sheet links', () => {
    expect(
      parseSheetUrl('https://docs.google.com/spreadsheets/d/1bFAlt6g_Gm8P9RBkcAoObpbIGFwVS5gXIdIK9B_YyZE/edit?pli=1&gid=734094475#gid=734094475'),
    ).toEqual({ sheetId: '1bFAlt6g_Gm8P9RBkcAoObpbIGFwVS5gXIdIK9B_YyZE', gid: '734094475' });
    expect(parseSheetUrl('https://docs.google.com/spreadsheets/d/abc/edit')).toEqual({ sheetId: 'abc', gid: null });
    expect(parseSheetUrl('https://example.com')).toBeNull();
  });

  it('matches scenario names loosely', () => {
    expect(scenarioKey('Whisphere  ')).toBe(scenarioKey('whisphere'));
  });
});

describe('names', () => {
  const tab = (id: string, title: string, extra: Partial<Benchmark> = {}): Benchmark => ({
    id,
    sheetId: 'sheet',
    gid: id,
    title,
    sheetTitle: 'Viscose Benchmarks Beta',
    sourceUrl: '',
    importedAt: new Date(0),
    ranks: [],
    references: [],
    scenarios: [],
    ...extra,
  });

  it('drops words shared by every tab title', () => {
    const tabs = [tab('1', 'Viscose Easier Scenarios'), tab('2', 'Viscose Medium Scenarios'), tab('3', 'Viscose Hard Scenarios')];
    expect([...tabNames(tabs).values()]).toEqual(['Easier', 'Medium', 'Hard']);
  });

  it('keeps full titles for a single tab or nothing in common', () => {
    expect([...tabNames([tab('1', 'Viscose Hard Scenarios')]).values()]).toEqual(['Viscose Hard Scenarios']);
    expect([...tabNames([tab('1', 'Clicking'), tab('2', 'Tracking')]).values()]).toEqual(['Clicking', 'Tracking']);
  });

  it('never shortens a title to nothing', () => {
    expect([...tabNames([tab('1', 'Voltaic S5'), tab('2', 'Voltaic S5 Advanced')]).values()]).toEqual(['S5', 'S5 Advanced']);
  });

  it('prefers the user label', () => {
    const tabs = [tab('1', 'Viscose Easier Scenarios', { label: 'Warm-up' }), tab('2', 'Viscose Hard Scenarios')];
    expect([...tabNames(tabs).values()]).toEqual(['Warm-up', 'Hard']);
  });

  it('links energy tabs into a difficulty chain', () => {
    const novice = tab('n', 'Novice', { rankPoints: [100, 200, 300, 400] });
    const inter = tab('i', 'Intermediate', { rankPoints: [500, 600, 700, 800] });
    const adv = tab('a', 'Advanced', { rankPoints: [900, 1000, 1100, 1200] });
    const viscose = tab('v', 'Hard');
    linkEnergyTabs([adv, viscose, inter, novice]);
    expect([novice.energyFloor, novice.energyCap]).toEqual([undefined, 500]);
    expect([inter.energyFloor, inter.energyCap]).toEqual([400, 900]);
    expect([adv.energyFloor, adv.energyCap]).toEqual([800, 1200]);
    expect(viscose.energyCap).toBeUndefined();
  });

  it('finds tabs a re-import no longer contains', () => {
    const existing = [tab('1', 'A'), tab('2', 'B'), tab('9', 'Other', { sheetId: 'other' })];
    expect(missingTabs([tab('1', 'A'), tab('3', 'C')], existing).map((b) => b.id)).toEqual(['2']);
    expect(missingTabs([tab('1', 'A'), tab('2', 'B')], existing)).toEqual([]);
  });

  it('keeps renames across a re-import', () => {
    const existing = [tab('1', 'A', { label: 'Mine', sheetLabel: 'My Viscose' }), tab('2', 'B')];
    const merged = keepLabels([tab('1', 'A'), tab('2', 'B'), tab('3', 'C')], existing);
    expect(merged.map((b) => [b.label, b.sheetLabel])).toEqual([
      ['Mine', 'My Viscose'],
      [undefined, 'My Viscose'],
      [undefined, 'My Viscose'],
    ]);
  });
});
