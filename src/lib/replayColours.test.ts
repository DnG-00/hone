import { describe, expect, it, vi } from 'vitest';
import { hueSat, speedColor } from './aim/replay';
import { applyTheme, BUILT_IN, cleanReplayColours, DARK, parseTheme } from './theme';

describe('replay colours', () => {
  it('keeps only replay colours with valid values', () => {
    expect(cleanReplayColours({ trail: '#ff0000', '--hit': '#00ff00', bg: '#000000', 'miss-1': 'not a colour;', junk: 1 })).toEqual({
      trail: '#ff0000',
      hit: '#00ff00',
    });
  });

  it('shades the trail in the chosen colour', () => {
    expect(hueSat('#ff0000')).toEqual([0, 100]);
    expect(hueSat('rgb(0, 255, 0)')).toEqual([120, 100]);
    expect(hueSat('#808080')[1]).toBe(0);
    // Unreadable: the default grey.
    expect(hueSat('oklch(0.5 0.1 200)')).toEqual([0, 0]);
    expect(speedColor(0, false, [0, 100])).toBe('hsl(0 100% 65%)');
  });

  it("gives themes that change the good colour matching hits", () => {
    const forest = BUILT_IN.find((t) => t.id === 'forest')!;
    expect(forest.tokens.hit).toBe(forest.tokens.good);
  });
});

describe('default replay colours', () => {
  it('are a grey trail (unlike any miss colour) and green hits', () => {
    for (const t of BUILT_IN) {
      expect(hueSat(t.tokens.trail)[1]).toBe(0);
      expect(t.tokens.hit).toBe(t.tokens.good);
    }
    expect(speedColor(0, false, hueSat(BUILT_IN[0].tokens.trail))).toBe(speedColor(0, false));
  });

  it("imported themes' hits follow their good colour", () => {
    expect(parseTheme('{"good":"#123456"}', 't.json').tokens.hit).toBe('#123456');
    expect(parseTheme('{"good":"#123456","hit":"#abcdef"}', 't.json').tokens.hit).toBe('#abcdef');
  });
});

describe('themes saved before replay colours existed', () => {
  it('get the default trail, and their good colour for hits', () => {
    const style = new Map<string, string>();
    const root = { style: { setProperty: (k: string, v: string) => style.set(k, v), removeProperty: (k: string) => style.delete(k) } };
    vi.stubGlobal('document', { documentElement: root });
    const old = BUILT_IN.find((t) => t.id === 'forest')!;
    const { trail: _t, hit: _h, ...tokens } = old.tokens;
    applyTheme({ ...old, tokens: tokens as typeof old.tokens });
    expect(style.get('--hit')).toBe(old.tokens.good);
    expect(style.get('--trail')).toBe(DARK.trail);
    vi.unstubAllGlobals();
  });
});
