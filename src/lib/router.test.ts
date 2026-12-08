import { describe, expect, it } from 'vitest';
import { href, parseHash, type Route } from './router';

describe('router', () => {
  it('round-trips every page', () => {
    const routes: Route[] = [
      { page: 'aim' },
      { page: 'recordings' },
      { page: 'aimRecording', id: 'a/b c' },
      { page: 'aimScenario', name: '1w4ts reload' },
      { page: 'benchmarks' },
      { page: 'benchmarks', id: 'x' },
      { page: 'analysis' },
      { page: 'analysis', id: 'y' },
      { page: 'settings' },
      { page: 'settings', tab: 'storage' },
      { page: 'ui' },
    ];
    for (const r of routes) expect(parseHash(href(r))).toEqual(r.page === 'benchmarks' || r.page === 'analysis' ? { id: undefined, ...r } : r.page === 'settings' ? { tab: undefined, ...r } : r);
  });

  it('sends retired pages to Aim', () => {
    for (const h of ['', '#/', '#/sessions', '#/train', '#/coach', '#/nope', '#/scenario']) expect(parseHash(h)).toEqual({ page: 'aim' });
  });

  it('opens old scenario links as aim profiles', () => {
    expect(parseHash('#/scenario/Ground%20Plaza%20Sparky%20v3')).toEqual({ page: 'aimScenario', name: 'Ground Plaza Sparky v3' });
  });
});
