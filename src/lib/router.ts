import { useSyncExternalStore } from 'react';

export const ROUTES = [
  { path: 'today', label: 'Today' },
  { path: 'work', label: 'Work' },
  { path: 'calendar', label: 'Calendar' },
  { path: 'groceries', label: 'Groceries' },
  { path: 'selfcare', label: 'Self-care' },
  { path: 'fitness', label: 'Fitness' },
  { path: 'notebook', label: 'Notebook' },
  { path: 'money', label: 'Money' },
  { path: 'rules', label: 'Rules' },
  { path: 'insights', label: 'Insights' },
] as const;

export type RoutePath = (typeof ROUTES)[number]['path'] | 'settings';

const read = () => {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { path: (path || 'today') as RoutePath, query: new URLSearchParams(query) };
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
