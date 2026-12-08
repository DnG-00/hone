import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILT_IN, cleanTokens, DARK, exportTheme, guessMode, LIGHT, parseCssTokens, parseTheme } from './theme';

const css = readFileSync(join(__dirname, '..', 'index.css'), 'utf8');

describe('themes', () => {
  it('built-in themes match index.css', () => {
    const dark = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'));
    const light = css.slice(css.indexOf(':root'), css.indexOf('@media'));
    expect(parseCssTokens(light)).toEqual(LIGHT);
    expect(parseCssTokens(dark.slice(0, dark.indexOf('@theme')))).toEqual(DARK);
  });

  it('keeps only known tokens with valid values', () => {
    expect(
      cleanTokens({ '--bg': '#000', accent: 'rgb(1, 2, 3)', nope: '#fff', ink: 'url(x)', 'ink-2': 'red; }', radius: '4px', 'ink-3': 5 }),
    ).toEqual({ bg: '#000', accent: 'rgb(1, 2, 3)', radius: '4px' });
    expect(cleanTokens({ radius: 'red' })).toEqual({});
  });

  it('imports CSS custom properties, filling the rest from the matching base', () => {
    const t = parseTheme(':root { --bg: #fafafa; /* --accent: #000; */ --accent: #ff0066; color: red; }', 'Pink.css');
    expect(t).toMatchObject({ name: 'Pink', mode: 'light' });
    expect(t.tokens.accent).toBe('#ff0066');
    expect(t.tokens.ink).toBe(LIGHT.ink);
  });

  it('imports exported JSON and plain token maps', () => {
    const t = parseTheme(exportTheme({ id: 'x', name: 'Night', mode: 'dark', tokens: { ...DARK, accent: '#00ff88' } }), 'whatever.json');
    expect(t).toMatchObject({ name: 'Night', mode: 'dark' });
    expect(t.tokens).toEqual({ ...DARK, accent: '#00ff88' });
    expect(parseTheme('{"bg": "#101010"}', 'plain.json').mode).toBe('dark');
  });

  it('rejects files without usable tokens', () => {
    expect(() => parseTheme('{"foo": 1}', 'a.json')).toThrow(/No theme colours/);
    expect(() => parseTheme('{nope', 'a.json')).toThrow(/not valid JSON/);
    expect(() => parseTheme('body { color: red; }', 'a.css')).toThrow(/No theme colours/);
  });

  it('every built-in theme is complete, valid and matches its mode', () => {
    expect(new Set(BUILT_IN.map((t) => t.id)).size).toBe(BUILT_IN.length);
    for (const t of BUILT_IN) {
      expect(cleanTokens(t.tokens)).toEqual(t.tokens);
      expect(guessMode(t.tokens.bg)).toBe(t.mode);
    }
  });

  it('guesses the mode from the background', () => {
    expect(guessMode('#fff')).toBe('light');
    expect(guessMode('#111111')).toBe('dark');
    expect(guessMode(undefined)).toBe('dark');
  });
});
