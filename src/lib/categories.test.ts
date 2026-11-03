import { describe, expect, it } from 'vitest';
import type { Benchmark, BenchmarkScenario } from './benchmark';
import { categoryLookup, categoryOrder, subcategoryOrder } from './categories';

const sc = (category: string, subcategory: string, name: string): BenchmarkScenario => ({
  category,
  subcategory,
  name,
  thresholds: [1],
  references: [],
});

const bench = (scenarios: BenchmarkScenario[]): Benchmark => ({
  id: 'x',
  sheetId: 'x',
  gid: '0',
  title: 't',
  sheetTitle: 's',
  sourceUrl: '',
  importedAt: new Date(0),
  ranks: ['A'],
  references: [],
  scenarios,
});

const benchmarks = [
  bench([
    sc('Control Tracking', 'Arm', 'Whisphere'),
    sc('Control Tracking', 'Arm', 'Whisphere Small & Slow'),
    sc('Dynamic Clicking', 'Reading', 'Pasu Reload Goated'),
  ]),
  bench([sc('Flick Tech', 'Speed', 'Whisphere'), sc('Reactive Tracking', 'Speed', 'Air Pure')]),
];
const lookup = categoryLookup(benchmarks);

describe('categoryLookup', () => {
  it('matches exactly, ignoring case and spacing', () => {
    expect(lookup('air  pure')).toEqual({ category: 'Reactive Tracking', subcategory: 'Speed' });
  });

  it('gives variants the category of the longest matching prefix', () => {
    expect(lookup('Whisphere Small & Slow 75%')).toEqual({ category: 'Control Tracking', subcategory: 'Arm' });
    expect(lookup('Whisphere 80%')).toEqual({ category: 'Control Tracking', subcategory: 'Arm' });
  });

  it('only matches prefixes on a word boundary', () => {
    expect(lookup('WhisphereRawControl')).toBeNull();
  });

  it('prefers the first benchmark when two disagree', () => {
    expect(lookup('Whisphere')?.category).toBe('Control Tracking');
  });

  it('returns null for unknown scenarios', () => {
    expect(lookup('Tile Frenzy')).toBeNull();
  });
});

describe('categoryOrder', () => {
  it('lists categories in first-seen order', () => {
    expect(categoryOrder(benchmarks)).toEqual(['Control Tracking', 'Dynamic Clicking', 'Flick Tech', 'Reactive Tracking']);
  });
});

describe('subcategoryOrder', () => {
  it('lists each category\'s subcategories in first-seen order', () => {
    const order = subcategoryOrder(benchmarks);
    expect(order.get('Control Tracking')).toEqual(['Arm']);
    expect(order.get('Reactive Tracking')).toEqual(['Speed']);
    expect(order.get('Flick Tech')).toEqual(['Speed']);
  });
});
