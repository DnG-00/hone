import { describe, expect, it } from 'vitest';
import type { Benchmark, BenchmarkScenario } from './benchmark';
import { bestScores, rateBenchmark, scenarioValue, valueRank } from './rating';

const sc = (category: string, subcategory: string, name: string, thresholds: number[]): BenchmarkScenario => ({
  category,
  subcategory,
  name,
  thresholds,
  references: [],
});

const bench: Benchmark = {
  id: 'x',
  sheetId: 'x',
  gid: '0',
  title: 'Test',
  sheetTitle: 'Test',
  sourceUrl: '',
  importedAt: new Date(0),
  ranks: ['A', 'B', 'C'],
  references: [],
  scenarios: [
    sc('Clicking', 'Dynamic', 'Pasu', [100, 200, 300]),
    sc('Clicking', 'Dynamic', 'Bounce', [10, 20, 30]),
    sc('Clicking', 'Static', 'Wall', [1000, 2000, 3000]),
    sc('Tracking', 'Precise', 'Smooth', [50, 60, 70]),
  ],
};

describe('scenarioValue', () => {
  const t = [100, 200, 300];
  it('maps a score onto the rank ladder', () => {
    expect(scenarioValue(null, t)).toBe(0);
    expect(scenarioValue(50, t)).toBe(0.5); // half of the first threshold
    expect(scenarioValue(100, t)).toBe(1); // reached rank A
    expect(scenarioValue(250, t)).toBe(2.5); // B, halfway to C
    expect(scenarioValue(999, t)).toBe(3); // top rank
  });
});

describe('rateBenchmark', () => {
  const r = rateBenchmark(bench, bestScores([
    { scenario: 'Pasu', score: 150 }, // 1.5
    { scenario: 'bounce', score: 25 }, // 2.5 (best in Dynamic)
    { scenario: 'Bounce', score: 12 }, // lower run is ignored
    { scenario: 'Wall', score: 500 }, // 0.5
  ]));

  it('takes the best scenario per subcategory', () => {
    const dyn = r.subcategories.find((s) => s.subcategory === 'Dynamic')!;
    expect(dyn.value).toBe(2.5);
    expect(dyn.best?.name).toBe('Bounce');
    expect(dyn.played).toBe(2);
  });

  it('averages subcategories into categories and overall', () => {
    expect(r.categories.map((c) => [c.category, c.value])).toEqual([
      ['Clicking', 1.5], // (2.5 + 0.5) / 2
      ['Tracking', 0], // nothing played
    ]);
    expect(r.overall).toBe(1); // (2.5 + 0.5 + 0) / 3
    expect([r.played, r.total]).toEqual([3, 4]);
  });
});

describe('valueRank', () => {
  it('splits a value into rank and progress', () => {
    expect(valueRank(0.4, 3)).toEqual({ rank: -1, progress: 0.4 });
    expect(valueRank(2.25, 3)).toEqual({ rank: 1, progress: 0.25 });
    expect(valueRank(3, 3)).toEqual({ rank: 2, progress: 1 });
  });
});
