// Aiming categories for played scenarios, taken from imported benchmarks.
import { scenarioKey, type Benchmark } from './benchmark';

export interface ScenarioCategory {
  category: string;
  subcategory: string;
}

/**
 * Build a lookup from played scenario name to its benchmark category.
 *
 * Matches exactly first; otherwise uses the longest benchmark scenario name
 * that the played name starts with (on a word boundary), so variants such as
 * "Whisphere Small & Slow 75%" inherit the category of "Whisphere Small & Slow".
 * Earlier benchmarks win when two disagree.
 */
export function categoryLookup(benchmarks: Benchmark[]): (scenario: string) => ScenarioCategory | null {
  const byKey = new Map<string, ScenarioCategory>();
  for (const b of benchmarks) {
    for (const s of b.scenarios) {
      const key = scenarioKey(s.name);
      if (s.category && !byKey.has(key)) byKey.set(key, { category: s.category, subcategory: s.subcategory });
    }
  }
  // Longest names first, so the most specific prefix wins.
  const keys = [...byKey.keys()].filter((k) => k.length >= 4).sort((a, b) => b.length - a.length);

  return (scenario) => {
    const key = scenarioKey(scenario);
    const exact = byKey.get(key);
    if (exact) return exact;
    const prefix = keys.find((k) => key.startsWith(k) && key[k.length] === ' ');
    return prefix ? byKey.get(prefix)! : null;
  };
}

/** Category names in the order they first appear across benchmarks. */
export function categoryOrder(benchmarks: Benchmark[]): string[] {
  const seen = new Set<string>();
  for (const b of benchmarks) for (const s of b.scenarios) if (s.category) seen.add(s.category);
  return [...seen];
}

/** For each category, its subcategories in the order they first appear across benchmarks. */
export function subcategoryOrder(benchmarks: Benchmark[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const b of benchmarks) {
    for (const s of b.scenarios) {
      if (!s.category) continue;
      const list = out.get(s.category) ?? [];
      if (s.subcategory && !list.includes(s.subcategory)) list.push(s.subcategory);
      out.set(s.category, list);
    }
  }
  return out;
}
