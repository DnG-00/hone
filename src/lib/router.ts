import { useEffect, useState } from 'react';

export type Route =
  | { page: 'scenarios' }
  | { page: 'scenario'; name: string }
  | { page: 'sessions' }
  | { page: 'benchmarks'; id?: string }
  | { page: 'analysis'; id?: string }
  | { page: 'train' }
  | { page: 'coach' }
  | { page: 'aim' }
  | { page: 'aimRecording'; id: string };

export function parseHash(hash: string): Route {
  const [, page, arg] = hash.replace(/^#/, '').split('/');
  if (page === 'scenario' && arg) return { page: 'scenario', name: decodeURIComponent(arg) };
  if (page === 'sessions') return { page: 'sessions' };
  if (page === 'train') return { page: 'train' };
  if (page === 'coach') return { page: 'coach' };
  if (page === 'aim') return arg ? { page: 'aimRecording', id: decodeURIComponent(arg) } : { page: 'aim' };
  if (page === 'analysis') return { page: 'analysis', id: arg ? decodeURIComponent(arg) : undefined };
  if (page === 'benchmarks') return { page: 'benchmarks', id: arg ? decodeURIComponent(arg) : undefined };
  return { page: 'scenarios' };
}

export function href(route: Route): string {
  switch (route.page) {
    case 'scenario':
      return `#/scenario/${encodeURIComponent(route.name)}`;
    case 'sessions':
      return '#/sessions';
    case 'train':
      return '#/train';
    case 'coach':
      return '#/coach';
    case 'aim':
      return '#/aim';
    case 'aimRecording':
      return `#/aim/${encodeURIComponent(route.id)}`;
    case 'analysis':
      return route.id ? `#/analysis/${encodeURIComponent(route.id)}` : '#/analysis';
    case 'benchmarks':
      return route.id ? `#/benchmarks/${encodeURIComponent(route.id)}` : '#/benchmarks';
    default:
      return '#/';
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
