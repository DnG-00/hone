import { describe, expect, it } from 'vitest';
import { groupSessions, personalBestIds, rollingAverage, summarizeScenarios } from './stats';
import type { Run } from './types';

let n = 0;
function run(scenario: string, score: number, minute: number, accuracy = 0.5): Run {
  return {
    id: `r${n++}`,
    scenario,
    scenarioHash: 'h',
    playedAt: new Date(2026, 0, 1, 0, minute),
    score,
    hits: 0,
    misses: 0,
    accuracy,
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

describe('rollingAverage', () => {
  it('averages a trailing window', () => {
    expect(rollingAverage([2, 4, 6, 8], 2)).toEqual([2, 3, 5, 7]);
    expect(rollingAverage([], 5)).toEqual([]);
  });
});

describe('summarizeScenarios', () => {
  it('computes PB, plays and recent average', () => {
    const runs = [run('A', 10, 0), run('A', 30, 1), run('A', 20, 2), run('B', 5, 3)];
    const [b, a] = summarizeScenarios(runs);
    expect(b.scenario).toBe('B'); // most recently played first
    expect(a.plays).toBe(3);
    expect(a.best.score).toBe(30);
    expect(a.last.score).toBe(20);
    expect(a.recentAvg).toBe(20);
  });
});

describe('personalBestIds', () => {
  it('flags runs that beat every earlier run', () => {
    const runs = [run('A', 10, 0), run('A', 8, 1), run('A', 12, 2), run('A', 12, 3)];
    expect([...personalBestIds(runs)]).toEqual([runs[0].id, runs[2].id]);
  });
});

describe('groupSessions', () => {
  it('splits on gaps longer than 30 minutes, newest first', () => {
    const runs = [run('A', 1, 0), run('A', 1, 20), run('A', 1, 51), run('A', 1, 60)];
    const sessions = groupSessions(runs);
    expect(sessions.map((s) => s.runs.length)).toEqual([2, 2]);
    expect(sessions[1].start).toEqual(runs[0].playedAt);
  });
});
