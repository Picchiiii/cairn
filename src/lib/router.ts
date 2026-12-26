import { useSyncExternalStore } from 'react';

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

const read = () => {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { path: (path || 'today') as string, query: new URLSearchParams(query) };
};
let current = read();
const subs = new Set<() => void>();
window.addEventListener('hashchange', () => {
  current = read();
  subs.forEach((f) => f());
  window.scrollTo({ top: 0 });
});

export function navigate(path: string) {
  location.hash = `/${path}`;
}

export function useRoute() {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => current);
}
