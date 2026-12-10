/**
 * Whether a name matches a search: every word of the query appears in it, in
 * any order, ignoring case ("pasu reload" finds "1wall5targets_pasu Reload").
 * An empty query matches everything.
 */
export function matchesSearch(name: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = name.toLowerCase();
  return words.every((w) => hay.includes(w));
}
