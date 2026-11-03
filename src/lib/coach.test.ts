import { describe, expect, it } from 'vitest';
import type { Benchmark } from './benchmark';
import { buildCoachContext } from './coach';
import type { Run } from './types';

let id = 0;
function run(scenario: string, score: number, day: number, minute = 0, extra: Partial<Run> = {}): Run {
  return {
    id: `r${id++}`,
    scenario,
    scenarioHash: 'h',
    playedAt: new Date(Date.UTC(2026, 9, day, 20, minute)),
    score,
    hits: 0,
    misses: 0,
    accuracy: 0.4,
    kills: 0,
    avgTtk: null,
    sensCm360: 27,
    sensScale: 'cm/360',
    horizSens: 27,
    dpi: 1600,
    fov: 103,
    fovScale: 'Overwatch',
    avgFps: 240,
    gameVersion: '3.9.3',
    mode: 'Challenge',
    challengeStart: null,
    pauseCount: 0,
    ...extra,
  };
}

const runs = [
  ...Array.from({ length: 12 }, (_, i) => run('Whisphere', 5000 + i * 50, 1 + i)),
  run('Pasu', 140, 3, 30),
  run('Pasu', 150, 14, 30, { sensCm360: 30, horizSens: 30 }),
];
const bench: Benchmark = {
  id: 'b',
  sheetId: 'b',
  gid: '0',
  title: 'Hard',
  sheetTitle: 'Viscose',
  sourceUrl: '',
  importedAt: new Date(0),
  ranks: ['Wool', 'Silk'],
  references: [],
  scenarios: [{ category: 'Control Tracking', subcategory: 'Arm', name: 'Whisphere', thresholds: [5000, 6000], references: [] }],
};

describe('buildCoachContext', () => {
  const ctx = buildCoachContext(runs, [bench], new Date(Date.UTC(2026, 9, 20)));

  it('summarises totals, settings and scenarios', () => {
    expect(ctx).toContain('Data as of 2026-10-20.');
    expect(ctx).toMatch(/Totals: 14 runs across 2 scenarios/);
    expect(ctx).toContain('Current settings: 30 cm/360');
    expect(ctx).toMatch(/Settings change on 2026-10-14: 27 cm\/360 .* -> 30 cm\/360/);
    expect(ctx).toMatch(/- Whisphere \| 12 \| 5550 \| .* \| 40\.0% \| Improving .* \| Control Tracking > Arm/);
  });

  it('includes the benchmark rating and a routine', () => {
    expect(ctx).toContain('Benchmark: Viscose - Hard. Ranks low to high: Wool, Silk.');
    expect(ctx).toMatch(/Control Tracking: Wool \+\d+%/);
    expect(ctx).toContain('Hone routine');
  });

  it('handles no data', () => {
    expect(buildCoachContext([], [])).toMatch(/not imported any runs/);
  });
});
