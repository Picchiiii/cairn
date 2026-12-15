import { addDays, weekday } from './dates';
import { all, isChecked, type Rec } from './store';

export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const byTime = (a: Rec, b: Rec) => String(a.time ?? '99').localeCompare(String(b.time ?? '99')) || (a.order ?? 0) - (b.order ?? 0);

export function scheduleFor(date: string) {
  const wd = weekday(date);
  return all('schedule')
    .filter((s) => !s.archived && (s.date ? s.date === date : (s.days ?? ALL_DAYS).includes(wd)) && !(s.skipDates ?? []).includes(date))
    .sort(byTime);
}

export const SECTIONS = [
  { key: 'morning', label: 'Morning skin' },
  { key: 'night', label: 'Night skin' },
  { key: 'hair', label: 'Hair' },
] as const;

export function stepsFor(date: string, section?: string) {
  const wd = weekday(date);
  return all('selfcareSteps')
    .filter((s) => !s.archived && (s.days ?? ALL_DAYS).includes(wd) && (!section || s.section === section))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

export const activeTrackers = () => all('trackers').filter((t) => !t.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
export const activeHabits = () => all('habits').filter((h) => !h.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
export const tasksOn = (date: string) => all('tasks').filter((t) => t.date === date);

/** Consecutive days (ending at `date`, or the day before if `date` isn't done yet). */
export function streak(kind: string, id: string, date: string) {
  let d = isChecked(kind, id, date) ? date : addDays(date, -1);
  let n = 0;
  while (isChecked(kind, id, d) && n < 3650) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

export function bestStreak(kind: string, id: string, from: string, to: string) {
  let best = 0, cur = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    cur = isChecked(kind, id, d) ? cur + 1 : 0;
    best = Math.max(best, cur);
  }
  return best;
}

export type Section = { key: string; label: string; done: number; total: number; color: string };

export function dayProgress(date: string) {
  const sch = scheduleFor(date);
  const steps = stepsFor(date);
  const trackers = activeTrackers();
  const habits = activeHabits();
  const tasks = tasksOn(date);
  const sections: Section[] = [
    { key: 'schedule', label: 'Schedule', done: sch.filter((s) => isChecked('schedule', s.id, date)).length, total: sch.length, color: 'var(--stone-1)' },
    { key: 'selfcare', label: 'Self-care', done: steps.filter((s) => isChecked('step', s.id, date)).length, total: steps.length, color: 'var(--stone-2)' },
    { key: 'trackers', label: 'Trackers', done: trackers.filter((t) => isChecked('tracker', t.id, date)).length, total: trackers.length, color: 'var(--stone-3)' },
    { key: 'habits', label: 'Habits', done: habits.filter((h) => isChecked('habit', h.id, date)).length, total: habits.length, color: 'var(--stone-4)' },
  ];
  if (tasks.length) sections.push({ key: 'work', label: 'Work', done: tasks.filter((t) => t.done).length, total: tasks.length, color: 'var(--stone-5)' });
  const done = sections.reduce((a, s) => a + s.done, 0);
  const total = sections.reduce((a, s) => a + s.total, 0);
  return { sections, done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}

export const PRIORITIES = [
  { key: 'high', label: 'High', color: 'var(--prio-high)' },
  { key: 'medium', label: 'Medium', color: 'var(--prio-med)' },
  { key: 'low', label: 'Low', color: 'var(--prio-low)' },
  { key: 'none', label: 'None', color: 'var(--ink-4)' },
] as const;
export const prioRank = (p?: string) => ({ high: 0, medium: 1, low: 2 })[p ?? ''] ?? 3;

export const MOODS = ['Heavy', 'Low', 'Okay', 'Good', 'Bright'];

export function billDueDate(dueDay: number, month: string /* YYYY-MM */) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return `${month}-${String(Math.min(Math.max(1, dueDay || 1), last)).padStart(2, '0')}`;
}
