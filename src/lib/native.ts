import { registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { fmtTime, shortDate, today } from './dates';
import { dayProgress, prioRank, scheduleFor } from './domain';
import { navigate } from './router';
import { isNative } from './platform';
import { getSettings } from './settings';
import { all, get, isChecked, subscribe } from './store';

/**
 * Bridge to the Android shell (android/app/src/main/java/app/cairn/planner/CairnBridgePlugin.java):
 *  - updateWidget: refreshes the home-screen widget with today's progress and next items;
 *  - getSharedText: text shared to Cairn from another app ("Share → Cairn");
 *  - takeWidgetActions: tasks ticked on the Tasks widget, applied here with completeTask;
 *  - getLaunchRoute / "route": a widget tap that asked to open Tasks or add a task.
 */
type Bridge = {
  updateWidget(o: { json: string }): Promise<void>;
  getSharedText(): Promise<{ text?: string | null }>;
  takeWidgetActions(): Promise<{ done: { id: string; at: number }[] }>;
  getLaunchRoute(): Promise<{ route?: string | null }>;
  addListener(ev: 'share', fn: (d: { text: string }) => void): Promise<{ remove: () => void }>;
  addListener(ev: 'route', fn: (d: { route: string }) => void): Promise<{ remove: () => void }>;
  addListener(ev: 'widgetAction', fn: () => void): Promise<{ remove: () => void }>;
};
const Cairn = registerPlugin<Bridge>('CairnBridge');

function widgetPayload() {
  const date = today();
  const p = dayProgress(date);
  const now = new Date();
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const items: { time: string; title: string }[] = [];
  for (const s of scheduleFor(date)) if (!isChecked('schedule', s.id, date) && (s.time ?? '') >= hm.slice(0, 2)) items.push({ time: s.time ?? '', title: s.title });
  for (const t of all('tasks')) if (!t.done && t.date === date) items.push({ time: t.time ?? '', title: t.title });
  for (const e of all('events')) if (e.date === date && (!e.start || e.start >= hm)) items.push({ time: e.start ?? 'All day', title: e.title });
  items.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  const profile = getSettings('profile');
  const name = profile.name;
  return { date, pct: p.pct, done: p.done, total: p.total, greeting: name ? `Hi ${name}` : 'Today', items: items.slice(0, 5), tasks: widgetTasks(date, profile.h24), updatedAt: Date.now() };
}

/** Tasks widget: open tasks for today plus overdue ones, overdue first, then by time and priority. */
export function widgetTasks(date: string, h24 = false) {
  return all('tasks')
    .filter((t) => !t.done && t.date && t.date <= date)
    .sort((a, b) => (a.date < date ? 0 : 1) - (b.date < date ? 0 : 1) || (a.date ?? '').localeCompare(b.date ?? '') || (a.time || '99').localeCompare(b.time || '99') || prioRank(a.priority) - prioRank(b.priority))
    .slice(0, 30)
    .map((t) => ({
      id: t.id,
      title: String(t.title ?? '').slice(0, 120),
      overdue: t.date < date,
      meta: t.date < date ? shortDate(t.date) : t.time ? fmtTime(t.time, h24) : t.priority === 'high' ? 'High' : '',
    }));
}

/** Applies ticks made on the Tasks widget while the app was closed (or just now). */
async function applyWidgetActions() {
  const { done } = await Cairn.takeWidgetActions();
  if (!done?.length) return;
  const { completeTask } = await import('../pages/Work');
  let n = 0;
  for (const d of done) {
    const t = get('tasks', d.id);
    if (t && !t.done) { completeTask(t, true); n++; }
  }
  if (n) (await import('../components/ui')).toast(`Ticked ${n} task${n > 1 ? 's' : ''} from the widget`);
}

function openRoute(route?: string | null) {
  if (route === 'add-task') window.dispatchEvent(new CustomEvent('cairn:palette', { detail: 't ' }));
  else if (route === 'work') navigate('work');
}

let pendingShare: string | null = null;
export const takePendingShare = () => { const t = pendingShare; pendingShare = null; return t; };

function onShare(text: string) {
  if (!text?.trim()) return;
  pendingShare = text.trim().slice(0, 2000);
  window.dispatchEvent(new CustomEvent('cairn:share', { detail: pendingShare }));
}

let started = false;
export function startNative() {
  if (!isNative || started) return;
  started = true;
  let t: number | undefined;
  const push = () => {
    clearTimeout(t);
    t = window.setTimeout(() => Cairn.updateWidget({ json: JSON.stringify(widgetPayload()) }).catch(() => {}), 1500);
  };
  subscribe(push);
  setInterval(push, 15 * 60_000);
  push();
  const checkShare = () => Cairn.getSharedText().then((r) => r.text && onShare(r.text)).catch(() => {});
  Cairn.addListener('share', (d) => onShare(d.text)).catch(() => {});
  const widget = () => applyWidgetActions().catch(() => {});
  const route = () => Cairn.getLaunchRoute().then((r) => openRoute(r.route)).catch(() => {});
  Cairn.addListener('widgetAction', widget).catch(() => {});
  Cairn.addListener('route', (d) => openRoute(d.route)).catch(() => {});
  CapApp.addListener('resume', () => { checkShare(); widget(); route(); });
  checkShare();
  widget();
  route();
}
