import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Papa from 'papaparse';
import { describe, expect, it } from 'vitest';
import { parseBenchmarkRows, parseCellColors, parseNumber, parseSheetUrl, rankStatus, scenarioKey } from './benchmark';

// Excerpts of the public Viscose benchmark sheet, as returned by Google's gviz CSV export.
const DIR = join(import.meta.dirname, '__fixtures__', 'benchmarks');
const csv = (name: string) => Papa.parse<string[]>(readFileSync(join(DIR, name), 'utf8')).data;

describe('parseBenchmarkRows', () => {
  const hard = parseBenchmarkRows(csv('viscose-hard.csv'), csv('viscose-hard-header.csv')[0])!;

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
    const medium = parseBenchmarkRows(csv('viscose-medium.csv'), csv('viscose-medium-header.csv')[0])!;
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
    expect(parseBenchmarkRows(rows, csv('viscose-hard-header.csv')[0])!.ranks[0]).toBe('Wool');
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
