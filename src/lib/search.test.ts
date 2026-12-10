import { describe, expect, it } from 'vitest';
import { matchesSearch } from './search';

describe('matchesSearch', () => {
  it('needs every word, in any order, ignoring case', () => {
    expect(matchesSearch('1wall5targets_pasu Reload', 'reload PASU')).toBe(true);
    expect(matchesSearch('1wall5targets_pasu Reload', 'pasu smooth')).toBe(false);
  });

  it('matches everything when empty', () => {
    expect(matchesSearch('Whisphere', '  ')).toBe(true);
  });
});
