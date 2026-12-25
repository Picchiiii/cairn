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
    types: { reminders: true, events: true, tasks: true, schedule: false, bills: true, habits: true, brief: true, birthdays: true, journal: false },
    leadMinutes: 10,
    briefTime: '07:30',
    eveningTime: '21:00',
    journalTime: '21:30',
    quietStart: '22:30',
    quietEnd: '07:00',
  },
  fitness: { weeklyGoal: 5 },
  money: { monthlyBudget: 0 },
  nav: { hidden: [] as string[], mobile: ['today', 'work', 'calendar', 'money'] as string[] },
  focus: { focusMin: 25, shortMin: 5, longMin: 15, longEvery: 4, dailyGoal: 4, autoBreak: true, sound: true },
  health: { sleepTarget: 8, cycleLength: 28, periodLength: 5, trackCycle: false, caffeineLimit: 3 },
  journal: { prompts: true, gratitude: true },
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

