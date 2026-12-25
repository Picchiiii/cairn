import { randomUUID } from 'node:crypto';
import type { WireRecord } from '../shared/collections.js';
import type { QuickResult } from '../shared/quickadd.js';
import { loadLive } from './records.js';
import { zonedToUtc } from './integrations.js';

const escHtml = (s: string) => s.replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch]!);

/** Turns a quick-add result into the records to write (server side: API capture, Telegram). */
export async function quickToRecords(userId: string, q: QuickResult, tz: string, source: string): Promise<WireRecord[]> {
  const now = Date.now();
  const id = randomUUID().replace(/-/g, '').slice(0, 20);
  const rec = (collection: WireRecord['collection'], data: Record<string, unknown>, rid = id): WireRecord => ({ collection, id: rid, updatedAt: now, deleted: false, data: { createdAt: now, source, ...data } });
  switch (q.kind) {
    case 'task':
      return [rec('tasks', { title: q.text, date: q.date, time: q.time ?? null, priority: 'none', done: false })];
    case 'event':
      return [rec('events', { title: q.text, date: q.date, start: q.time ?? null, end: null, allDay: !q.time })];
    case 'reminder':
      return [rec('reminders', { text: q.text, done: false, remindAt: q.time && q.date ? zonedToUtc(q.date, q.time, tz) : null })];
    case 'expense':
      return [rec('expenses', { amount: q.amount, note: q.text, date: q.date, category: 'seed_cat_other' })];
    case 'note':
      return [rec('pages', { title: q.text.slice(0, 60), html: `<p>${escHtml(q.text)}</p>` })];
    case 'media':
      return [rec('media', { title: q.text, kind: 'book', status: 'want' })];
    case 'grocery': {
      const lists = (await loadLive(userId, ['groceryLists'])).groceryLists.sort((a, z) => (z.createdAt ?? 0) - (a.createdAt ?? 0));
      const out: WireRecord[] = [];
      let listId = lists[0]?.id;
      if (!listId) {
        listId = `list_${id}`;
        out.push(rec('groceryLists', { title: 'Groceries', date: q.date }, listId));
      }
      out.push(rec('groceryItems', { listId, name: q.text, qty: '', done: false }));
      return out;
    }
    case 'journal': {
      const cur = (await loadLive(userId, ['journal'])).journal.find((j) => j.id === q.date);
      const text = [cur?.text, q.text].filter(Boolean).join('\n');
      return [{ collection: 'journal', id: q.date!, updatedAt: now, deleted: false, data: { ...(cur ?? {}), text, date: q.date } }];
    }
    case 'water': {
      const date = q.date ?? new Date().toISOString().slice(0, 10);
      const cur = (await loadLive(userId, ['dayLogs'])).dayLogs.find((d) => d.id === date);
      return [{ collection: 'dayLogs', id: date, updatedAt: now, deleted: false, data: { ...(cur ?? {}), water: Number(cur?.water ?? 0) + (q.count ?? 1) } }];
    }
  }
}
