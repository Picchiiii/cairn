import { LocalNotifications } from '@capacitor/local-notifications';
import { addDays, toKey } from './dates';
import { activeHabits, billDueDate, scheduleFor } from './domain';
import { money } from './money';
import { isNative } from './platform';
import { getSettings } from './settings';
import { all, isChecked, subscribe } from './store';

/**
 * Device notifications. On Android they are scheduled with the OS, so they fire
 * even when the app is closed and the phone is offline. On the web they fire
 * while a Cairn tab is open (use ntfy/Telegram for reliable server-side pushes).
 */

export type Upcoming = { key: string; at: number; title: string; body: string };

const at = (date: string, hm: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = hm.split(':').map(Number);
  return new Date(y, m - 1, d, h, min).getTime();
};
const inQuiet = (hm: string, s?: string, e?: string) => (!s || !e || s === e ? false : s < e ? hm >= s && hm < e : hm >= s || hm < e);
const hmOf = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function computeUpcoming(fromMs: number, toMs: number): Upcoming[] {
  const ns = getSettings('notifications');
  const profile = getSettings('profile');
  if (!ns.enabled || !ns.channels.device) return [];
  const t = ns.types;
  const lead = Number(ns.leadMinutes) * 60_000;
  const out: Upcoming[] = [];
  const add = (u: Upcoming) => u.at > fromMs && u.at <= toMs && out.push(u);
  const days: string[] = [];
  for (let d = toKey(new Date(fromMs)); d <= toKey(new Date(toMs)); d = addDays(d, 1)) days.push(d);

  if (t.reminders) for (const r of all('reminders')) if (!r.done && r.remindAt) add({ key: `rem:${r.id}:${r.remindAt}`, at: Number(r.remindAt), title: 'Reminder', body: r.text });
  if (t.events) for (const e of all('events')) if (e.date && e.start && !e.allDay && days.includes(e.date)) add({ key: `ev:${e.id}`, at: at(e.date, e.start) - lead, title: `${e.start} · ${e.title}`, body: e.location || 'Coming up' });
  if (t.tasks) for (const k of all('tasks')) if (!k.done && k.date && k.time && days.includes(k.date)) add({ key: `task:${k.id}`, at: at(k.date, k.time) - lead, title: `Task at ${k.time}`, body: k.title });
  for (const d of days) {
    if (t.schedule) for (const s of scheduleFor(d)) if (s.time && !isChecked('schedule', s.id, d)) add({ key: `sch:${s.id}:${d}`, at: at(d, s.time) - lead, title: s.time, body: s.title });
    if (t.brief) {
      const tasks = all('tasks').filter((x) => !x.done && x.date && x.date <= d).length;
      const evs = all('events').filter((x) => x.date === d).length;
      add({ key: `brief:${d}`, at: at(d, ns.briefTime), title: `Good morning${profile.name ? ', ' + profile.name : ''}`, body: `${tasks} tasks · ${evs} events today. Open Cairn to plan the day.` });
    }
    if (t.habits) {
      const left = activeHabits().filter((h) => !isChecked('habit', h.id, d));
      if (left.length) add({ key: `habits:${d}`, at: at(d, ns.eveningTime), title: 'Evening check-in', body: `${left.length} habits left: ${left.slice(0, 3).map((h) => h.name).join(', ')}` });
    }
    if (t.bills) {
      const tomorrow = addDays(d, 1);
      for (const b of all('bills')) {
        if (b.active === false || billDueDate(b.dueDay, tomorrow.slice(0, 7)) !== tomorrow) continue;
        if (isChecked('bill', b.id, tomorrow.slice(0, 7))) continue;
        add({ key: `bill:${b.id}:${tomorrow}`, at: at(d, ns.briefTime), title: 'Bill due tomorrow', body: `${b.name} · ${money(b.amount)}` });
      }
    }
  }
  return out.filter((u) => u.key.startsWith('brief') || !inQuiet(hmOf(u.at), ns.quietStart, ns.quietEnd)).sort((a, b) => a.at - b.at);
}

const hashId = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return Math.abs(h) % 2_000_000_000 || 1;
};

export async function permissionState(): Promise<'granted' | 'denied' | 'prompt' | 'unsupported'> {
  if (isNative) {
    const p = await LocalNotifications.checkPermissions();
    return p.display === 'granted' ? 'granted' : p.display === 'denied' ? 'denied' : 'prompt';
  }
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission === 'default' ? 'prompt' : (Notification.permission as 'granted' | 'denied');
}

export async function requestPermission() {
  if (isNative) {
    const p = await LocalNotifications.requestPermissions();
    return p.display === 'granted';
  }
  if (!('Notification' in window)) return false;
  return (await Notification.requestPermission()) === 'granted';
}

async function showWeb(title: string, body: string) {
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg) await reg.showNotification(title, { body, icon: '/icon-192.png', badge: '/icon-192.png', tag: title + body });
  else new Notification(title, { body });
}

export async function testNotification() {
  if (isNative) {
    await LocalNotifications.schedule({ notifications: [{ id: 1, title: 'Cairn', body: 'Notifications are working.', schedule: { at: new Date(Date.now() + 2000) } }] });
  } else await showWeb('Cairn', 'Notifications are working.');
}

let webTimers: number[] = [];
const firedWeb = new Set<string>();

export async function reschedule() {
  const now = Date.now();
  if (isNative) {
    if ((await permissionState()) !== 'granted') return;
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    const items = computeUpcoming(now, now + 3 * 86_400_000).slice(0, 60);
    if (items.length) {
      await LocalNotifications.schedule({
        notifications: items.map((u) => ({ id: hashId(u.key), title: u.title, body: u.body, schedule: { at: new Date(u.at), allowWhileIdle: true }, extra: { key: u.key } })),
      });
    }
    return;
  }
  webTimers.forEach(clearTimeout);
  webTimers = [];
  if ((await permissionState()) !== 'granted') return;
  for (const u of computeUpcoming(now, now + 86_400_000)) {
    if (firedWeb.has(u.key)) continue;
    webTimers.push(window.setTimeout(() => {
      firedWeb.add(u.key);
      showWeb(u.title, u.body);
    }, u.at - now));
  }
}

let started = false;
export function startNotifications() {
  if (started) return;
  started = true;
  let t: number | undefined;
  const kick = () => {
    clearTimeout(t);
    t = window.setTimeout(() => reschedule().catch(() => {}), 2500);
  };
  subscribe(kick);
  setInterval(kick, 30 * 60_000);
  kick();
}

