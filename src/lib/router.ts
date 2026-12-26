import { useSyncExternalStore } from 'react';
import { isNative } from './platform';

export type Group = 'Plan' | 'Body' | 'Mind' | 'Life';

/** Every section of the app, grouped for the sidebar. Users can hide any of them (Settings → Sections). */
export const ROUTES = [
  { path: 'today', label: 'Today', group: 'Plan' },
  { path: 'work', label: 'Tasks', group: 'Plan' },
  { path: 'calendar', label: 'Calendar', group: 'Plan' },
  { path: 'focus', label: 'Focus & goals', group: 'Plan' },
  { path: 'health', label: 'Health', group: 'Body' },
  { path: 'fitness', label: 'Fitness', group: 'Body' },
  { path: 'selfcare', label: 'Self-care', group: 'Body' },
  { path: 'groceries', label: 'Kitchen', group: 'Body' },
  { path: 'journal', label: 'Journal', group: 'Mind' },
  { path: 'notebook', label: 'Notebook', group: 'Mind' },
  { path: 'rules', label: 'Rules', group: 'Mind' },
  { path: 'money', label: 'Money', group: 'Life' },
  { path: 'life', label: 'Lists & dates', group: 'Life' },
  { path: 'insights', label: 'Insights', group: 'Life' },
] as const;

export type RoutePath = (typeof ROUTES)[number]['path'] | 'settings';
/** Pages anyone can open without an account. */
export const PUBLIC_ROUTES = ['welcome', 'login', 'signup', 'forgot', 'reset', 'verify', 'download', 'privacy', 'terms', 'cookies'] as const;
export type PublicPath = (typeof PUBLIC_ROUTES)[number];
export const isPublic = (p: string): p is PublicPath => (PUBLIC_ROUTES as readonly string[]).includes(p);

/**
 * Public pages people share. On the website they live at clean URLs (/privacy,
 * /download …) so link previews work: each has its own HTML with its own title,
 * description and image (built by scripts/share-pages.mjs). Everything else uses
 * hash routes (#/today). The Android app always uses hash routes.
 */
export const SHAREABLE = ['download', 'privacy', 'terms', 'cookies', 'signup', 'login'] as const;

const read = () => {
  const hash = location.hash.replace(/^#\/?/, '');
  if (hash) {
    const [path, query = ''] = hash.split('?');
    return { path: path || 'today', query: new URLSearchParams(query) };
  }
  const fromPath = location.pathname.replace(/^\/+|\/+$/g, '').replace(/\.html$/, '');
  return { path: isPublic(fromPath) ? fromPath : 'today', query: new URLSearchParams(location.search) };
};

/** Keep the address bar canonical on the web: clean URL for shareable pages, "/#/…" for the rest. */
function canonicalize() {
  if (isNative) return;
  const { path, query } = current;
  const q = query.toString() ? `?${query}` : '';
  const shareable = (SHAREABLE as readonly string[]).includes(path);
  const want = shareable ? `/${path}${q}` : location.pathname !== '/' ? `/#/${path}${q}` : null;
  if (want && want !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', want);
}

let current = read();
canonicalize();
const subs = new Set<() => void>();
const onChange = () => {
  current = read();
  canonicalize();
  subs.forEach((f) => f());
  window.scrollTo({ top: 0 });
};
window.addEventListener('hashchange', onChange);
window.addEventListener('popstate', onChange);

export function navigate(path: string) {
  location.hash = `/${path}`;
}

export function useRoute() {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => current);
}
