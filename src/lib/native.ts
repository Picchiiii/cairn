import { registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { today } from './dates';
import { dayProgress, scheduleFor } from './domain';
import { isNative } from './platform';
import { getSettings } from './settings';
import { all, isChecked, subscribe } from './store';

/**
 * Bridge to the Android shell (android/app/src/main/java/app/cairn/planner/CairnBridgePlugin.java):
 *  - updateWidget: refreshes the home-screen widget with today's progress and next items;
 *  - getSharedText: text shared to Cairn from another app ("Share → Cairn").
 */
type Bridge = {
  updateWidget(o: { json: string }): Promise<void>;
  getSharedText(): Promise<{ text?: string | null }>;
  addListener(ev: 'share', fn: (d: { text: string }) => void): Promise<{ remove: () => void }>;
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
  const name = getSettings('profile').name;
  return { date, pct: p.pct, done: p.done, total: p.total, greeting: name ? `Hi ${name}` : 'Today', items: items.slice(0, 5), updatedAt: Date.now() };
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
  CapApp.addListener('resume', checkShare);
  checkShare();
}
