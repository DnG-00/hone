import { describe, expect, it } from 'vitest';
import {
  pearson,
  robustSlope,
  scenarioTrend,
  settingsChanges,
  settingsKey,
  settingsPeriods,
  slope,
  speedAccuracyText,
  warmup,
} from './insights';
import type { Run } from './types';

let id = 0;
function run(scenario: string, score: number, minute: number, extra: Partial<Run> = {}): Run {
  return {
    id: `r${id++}`,
    scenario,
    scenarioHash: 'h',
    playedAt: new Date(2026, 0, 1, 0, minute),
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
    ...extra,
  };
}
const series = (scores: number[], start = 0) => scores.map((s, i) => run('A', s, start + i));

describe('slope', () => {
  it('fits a line', () => {
    expect(slope([1, 2, 3, 4])).toBeCloseTo(1);
    expect(slope([5, 5, 5])).toBe(0);
    expect(slope([7])).toBe(0);
  });
});

describe('robustSlope', () => {
  it('ignores a single outlier', () => {
    expect(robustSlope([120, 100, 102, 100, 102, 100, 102])).toBeCloseTo(0, 0);
    expect(robustSlope([1, 2, 3, 4])).toBe(1);
  });
});

describe('scenarioTrend', () => {
  it('needs enough runs', () => {
    expect(scenarioTrend(series([1, 2, 3])).status).toBe('new');
  });

  it('detects improvement and decline', () => {
    expect(scenarioTrend(series(Array.from({ length: 15 }, (_, i) => 100 + i * 2))).status).toBe('improving');
    expect(scenarioTrend(series(Array.from({ length: 15 }, (_, i) => 200 - i * 3))).status).toBe('declining');
  });

  it('calls a flat run without PBs a plateau', () => {
    // PB early, then 14 flat runs below it.
    const t = scenarioTrend(series([120, ...Array.from({ length: 14 }, (_, i) => (i % 2 ? 100 : 102))]));
    expect(t.status).toBe('plateau');
    expect(t.runsSincePb).toBe(14);
  });

  it('calls a flat run with a recent PB steady', () => {
    const scores = Array.from({ length: 14 }, (_, i) => (i % 2 ? 100 : 102));
    expect(scenarioTrend(series([...scores, 103])).status).toBe('steady');
  });
});

describe('warmup', () => {
  it('measures how many runs it takes to reach normal performance', () => {
    // 6 sessions of 10 runs; the first two runs of each are 10% and 5% worse.
    const runs: Run[] = [];
    for (let s = 0; s < 6; s++) {
      for (let i = 0; i < 10; i++) {
        const factor = i === 0 ? 0.9 : i === 1 ? 0.95 : 1;
        runs.push(run('A', 100 * factor, s * 120 + i));
      }
    }
    const w = warmup(runs);
    expect(w.curve).toHaveLength(10);
    expect(w.runs).toBe(2);
    expect(w.firstRunDelta).toBeCloseTo(-0.1, 2);
  });

  it('returns null with too little data', () => {
    expect(warmup(series([100, 100, 100])).runs).toBeNull();
  });
});

describe('settings', () => {
  const runs = [
    ...series([100, 102, 101]),
    ...[105, 107, 106].map((s, i) => run('A', s, 10 + i, { sensCm360: 30, horizSens: 30 })),
  ];

  it('labels settings', () => {
    expect(settingsKey(runs[0])).toBe('27 cm/360 · 103 FOV (Overwatch)');
    expect(settingsKey(run('A', 1, 0, { sensCm360: null, horizSens: 0.4, sensScale: 'Valorant' }))).toBe(
      '0.4 Valorant · 103 FOV (Overwatch)',
    );
  });

  it('splits periods and measures the change', () => {
    const periods = settingsPeriods(runs);
    expect(periods.map((p) => p.runs.length)).toEqual([3, 3]);
    const [change] = settingsChanges(periods);
    expect(change.from).toContain('27 cm/360');
    expect(change.to).toContain('30 cm/360');
    expect(change.effect).toBeCloseTo(106 / 101 - 1);
  });

  it('discounts the improvement trend that was already happening', () => {
    // Steady +2/run before the change; afterwards the trend simply continues.
    const before = series([100, 102, 104, 106, 108, 110]);
    const after = [112, 114, 116].map((s, i) => run('A', s, 20 + i, { sensCm360: 30, horizSens: 30 }));
    const [change] = settingsChanges(settingsPeriods([...before, ...after]));
    expect(change.effect).toBeCloseTo(0, 5);
  });

  it('has no effect when no scenario is played on both sides', () => {
    const other = [...series([100, 100]), run('B', 50, 10, { fov: 90 }), run('B', 50, 11, { fov: 90 })];
    expect(settingsChanges(settingsPeriods(other))[0].effect).toBeNull();
  });
});

describe('pearson', () => {
  it('measures correlation', () => {
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(pearson([1, 2, 3], [6, 4, 2])).toBeCloseTo(-1);
    expect(pearson([1, 2], [1, 2])).toBeNull();
    expect(pearson([1, 1, 1], [1, 2, 3])).toBeNull();
  });

  it('explains the speed/accuracy trade-off', () => {
    expect(speedAccuracyText(0.6)).toMatch(/trade speed for accuracy/);
    expect(speedAccuracyText(-0.6)).toMatch(/go together/);
    expect(speedAccuracyText(0.1)).toMatch(/No clear/);
  });
});
