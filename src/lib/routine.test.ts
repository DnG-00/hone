import { describe, expect, it } from 'vitest';
import type { Benchmark } from './benchmark';
import { generateRoutine, MINUTES_PER_RUN, routineText } from './routine';
import type { Run } from './types';

let id = 0;
function run(scenario: string, score: number, day: number, minute = 0): Run {
  return {
    id: `r${id++}`,
    scenario,
    scenarioHash: 'h',
    playedAt: new Date(2026, 9, day, 20, minute),
    score,
    hits: 0,
    misses: 0,
    accuracy: 0.5,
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
  };
}

const runs: Run[] = [
  ...Array.from({ length: 12 }, (_, i) => run('Whisphere', 5000 + i, 1 + i)),
  ...Array.from({ length: 4 }, (_, i) => run('Pasu', 140 + i, 1 + i, 30)),
  run('Bounce', 700, 2, 40),
];

const bench: Benchmark = {
  id: 'b',
  sheetId: 'b',
  gid: '0',
  title: 'Test',
  sheetTitle: 'Test',
  sourceUrl: '',
  importedAt: new Date(0),
  ranks: ['A', 'B', 'C'],
  references: [],
  scenarios: [
    { category: 'Tracking', subcategory: 'Smooth', name: 'Whisphere', thresholds: [4000, 6000, 8000], references: [] },
    { category: 'Clicking', subcategory: 'Dynamic', name: 'Pasu', thresholds: [100, 150, 200], references: [] },
    { category: 'Clicking', subcategory: 'Dynamic', name: 'Bounce', thresholds: [600, 800, 1000], references: [] },
    { category: 'Switching', subcategory: 'Speed', name: 'vox', thresholds: [50, 60, 70], references: [] },
  ],
};
const now = new Date(2026, 9, 20);

describe('generateRoutine', () => {
  it('fits the time budget', () => {
    for (const minutes of [15, 30, 45, 60]) {
      const r = generateRoutine(runs, { minutes, benchmark: bench, now });
      expect(r.totalRuns).toBe(Math.round(minutes / MINUTES_PER_RUN));
      expect(r.blocks.flatMap((b) => b.items).every((i) => i.runs >= 1)).toBe(true);
    }
  });

  it('warms up on familiar scenarios, then focuses on the weakest areas', () => {
    const r = generateRoutine(runs, { minutes: 30, benchmark: bench, now });
    expect(r.blocks.map((b) => b.kind)).toEqual(['warmup', 'focus', 'push']);
    expect(r.blocks[0].items[0].scenario).toBe('Whisphere'); // most played
    const focus = r.blocks[1].items;
    expect(focus[0]).toMatchObject({ scenario: 'vox', note: expect.stringMatching(/not played/) }); // weakest: unplayed
    expect(focus.map((i) => i.scenario)).toContain('Whisphere');
    expect(focus[0].runs).toBeGreaterThanOrEqual(focus[focus.length - 1].runs);
  });

  it('picks the scenario closest to ranking up for the PB attempt', () => {
    const r = generateRoutine(runs, { minutes: 30, benchmark: bench, now });
    // Pasu 143 -> 150 (5%) is closer than Whisphere 5011 -> 6000 or Bounce 700 -> 800.
    expect(r.blocks[2].items[0]).toMatchObject({ scenario: 'Pasu', note: '+7 to B' });
  });

  it('falls back to neglected scenarios without a benchmark', () => {
    const r = generateRoutine(runs, { minutes: 15, now });
    const focus = r.blocks.find((b) => b.kind === 'focus')!;
    expect(focus.items[0].scenario).toBe('Bounce'); // least recently played
    expect(focus.items[0].note).toMatch(/days ago/);
  });

  it('renders as text', () => {
    const text = routineText(generateRoutine(runs, { minutes: 15, benchmark: bench, now }));
    expect(text).toMatch(/^Hone routine · 12 runs · ~15 min/);
    expect(text).toContain('Warm-up:');
  });
});
