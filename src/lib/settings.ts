import { get, put, useRecord, type Rec } from './store';

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const guessCurrency = () => (/Kolkata|Calcutta/.test(tz) ? 'INR' : /Europe\/London/.test(tz) ? 'GBP' : /Europe\//.test(tz) ? 'EUR' : 'USD');

export const DEFAULTS = {
  profile: {
    name: '',
    timezone: tz,
    currency: guessCurrency(),
    weekStart: 1,
    h24: false,
    waterTarget: 8,
    mealSlots: ['Breakfast', 'Lunch', 'Dinner', 'Snack'],
    dayLabels: { 0: 'Rest day', 1: 'Office day', 2: 'Office day', 3: 'Office day', 4: 'Office day', 5: 'Office day', 6: 'Slow day' } as Record<number, string>,
  },
  notifications: {
    enabled: true,
    channels: { device: true, ntfy: false, telegram: false },
    types: { reminders: true, events: true, tasks: true, schedule: false, bills: true, habits: true, brief: true },
    leadMinutes: 10,
    briefTime: '07:30',
    eveningTime: '21:00',
    quietStart: '22:30',
    quietEnd: '07:00',
  },
  fitness: { weeklyGoal: 5 },
  money: { monthlyBudget: 0 },
};

export type SettingsId = keyof typeof DEFAULTS;
export type Settings<K extends SettingsId> = (typeof DEFAULTS)[K];

function merge<K extends SettingsId>(id: K, rec?: Rec): Settings<K> {
  const d = DEFAULTS[id] as any;
  const out = { ...d, ...(rec ?? {}) };
  for (const k of Object.keys(d)) {
    if (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])) out[k] = { ...d[k], ...(rec?.[k] ?? {}) };
  }
  return out;
}

export function getSettings<K extends SettingsId>(id: K): Settings<K> {
  return merge(id, get('settings', id));
}

export function saveSettings<K extends SettingsId>(id: K, patch: Partial<Settings<K>>) {
  put('settings', { ...getSettings(id), ...patch, id });
}

export function useSettings<K extends SettingsId>(id: K): [Settings<K>, (patch: Partial<Settings<K>>) => void] {
  const rec = useRecord('settings', id);
  return [merge(id, rec), (patch) => saveSettings(id, patch)];
}

// ─── Theme (per device) ─────────────────────────────────────────────────────
export type Theme = 'light' | 'dark' | 'system';
export const getTheme = (): Theme => (localStorage.getItem('cairn.theme') as Theme) || 'system';
export function applyTheme(t: Theme = getTheme()) {
  localStorage.setItem('cairn.theme', t);
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0B0B0B' : '#F4F4F2');
}
