import { useEffect, useState } from 'react';

export type Route =
  | { page: 'aim' }
  | { page: 'recordings' }
  /** One scenario's (or label's) recordings, as a plain list. */
  | { page: 'scenarioRecordings'; name: string }
  | { page: 'aimRecording'; id: string }
  /** One scenario's aim analysis (trend, misses), under Analysis. */
  | { page: 'aimScenario'; name: string }
  | { page: 'benchmarks'; id?: string }
  | { page: 'analysis'; id?: string }
  | { page: 'settings'; tab?: string }
  /** Component gallery (development only). */
  | { page: 'ui' };

/** Unknown and retired pages (scenarios, sessions, train, coach) land on Aim. */
export function parseHash(hash: string): Route {
  const [, page, arg] = hash.replace(/^#/, '').split('/');
  const id = arg ? decodeURIComponent(arg) : undefined;
  if (page === 'aim' && id) return { page: 'aimRecording', id };
  if (page === 'recordings') return id ? { page: 'scenarioRecordings', name: id } : { page: 'recordings' };
  if (page === 'scenario' && id) return { page: 'aimScenario', name: id };
  if (page === 'analysis') return { page: 'analysis', id };
  if (page === 'benchmarks') return { page: 'benchmarks', id };
  if (page === 'settings') return { page: 'settings', tab: id };
  if (page === 'ui') return { page: 'ui' };
  return { page: 'aim' };
}

export function href(route: Route): string {
  switch (route.page) {
    case 'recordings':
      return '#/recordings';
    case 'scenarioRecordings':
      return `#/recordings/${encodeURIComponent(route.name)}`;
    case 'aimRecording':
      return `#/aim/${encodeURIComponent(route.id)}`;
    case 'aimScenario':
      return `#/scenario/${encodeURIComponent(route.name)}`;
    case 'analysis':
      return route.id ? `#/analysis/${encodeURIComponent(route.id)}` : '#/analysis';
    case 'benchmarks':
      return route.id ? `#/benchmarks/${encodeURIComponent(route.id)}` : '#/benchmarks';
    case 'settings':
      return route.tab ? `#/settings/${encodeURIComponent(route.tab)}` : '#/settings';
    case 'ui':
      return '#/ui';
    default:
      return '#/';
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(location.hash));
      // A new page starts at the top (the page scrolls in its own area, under the title bar).
      document.getElementById('page-scroll')?.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
