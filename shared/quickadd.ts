/**
 * Quick-add grammar shared by the command palette, the Telegram bot and the
 * Android share sheet. One line becomes one record:
 *
 *   t call mum 17:30      task (today, optional time; "tomorrow" / "fri" set the date)
 *   r water plants        reminder
 *   e 250 lunch           expense
 *   g oat milk            grocery item
 *   n idea …              note
 *   j felt calm today     journal line for today
 *   w 2                   water glasses
 *   b dune                book/film/show to the "want" list
 *   ev dentist fri 15:00  calendar event
 */

export type QuickKind = 'task' | 'reminder' | 'expense' | 'grocery' | 'note' | 'journal' | 'water' | 'media' | 'event';
export type QuickResult = { kind: QuickKind; text: string; date?: string; time?: string | null; amount?: number; count?: number; error?: string };

const PREFIX: Record<string, QuickKind> = {
  t: 'task', task: 'task', r: 'reminder', remind: 'reminder', e: 'expense', expense: 'expense', g: 'grocery', grocery: 'grocery',
  n: 'note', note: 'note', j: 'journal', journal: 'journal', w: 'water', water: 'water', b: 'media', watch: 'media', read: 'media',
  ev: 'event', event: 'event',
};
const DOW = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function addDays(date: string, n: number) {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Pulls a trailing time ("17:30", "5pm") and a date word ("today", "tomorrow", "fri", "2026-01-03") out of the text. */
function extractWhen(text: string, today: string) {
  let t = ` ${text} `;
  let time: string | null = null;
  let date: string | undefined;
  const hm = t.match(/\s(\d{1,2}):(\d{2})\s/);
  const ap = t.match(/\s(\d{1,2})(?::(\d{2}))?\s?(am|pm)\s/i);
  if (hm && Number(hm[1]) < 24 && Number(hm[2]) < 60) {
    time = `${hm[1].padStart(2, '0')}:${hm[2]}`;
    t = t.replace(hm[0], ' ');
  } else if (ap && Number(ap[1]) <= 12) {
    let h = Number(ap[1]) % 12;
    if (ap[3].toLowerCase() === 'pm') h += 12;
    time = `${String(h).padStart(2, '0')}:${ap[2] ?? '00'}`;
    t = t.replace(ap[0], ' ');
  }
  const iso = t.match(/\s(\d{4}-\d{2}-\d{2})\s/);
  if (iso) {
    date = iso[1];
    t = t.replace(iso[0], ' ');
  } else {
    const w = t.match(/\s(today|tonight|tomorrow|tmrw|sun|mon|tue|wed|thu|fri|sat)[a-z]*\s/i);
    if (w) {
      const word = w[1].toLowerCase();
      if (word === 'today' || word === 'tonight') date = today;
      else if (word === 'tomorrow' || word === 'tmrw') date = addDays(today, 1);
      else {
        const target = DOW.indexOf(word);
        const cur = new Date(today + 'T12:00:00Z').getUTCDay();
        date = addDays(today, ((target - cur + 7) % 7) || 7);
      }
      t = t.replace(w[0], ' ');
    }
  }
  return { text: t.trim().replace(/\s+/g, ' '), time, date };
}

export function parseQuickAdd(input: string, today: string): QuickResult | null {
  const m = input.trim().match(/^([a-z]+)\s+(.+)$/i);
  if (!m) return null;
  const kind = PREFIX[m[1].toLowerCase()];
  if (!kind) return null;
  const raw = m[2].trim();
  switch (kind) {
    case 'expense': {
      const em = raw.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
      if (!em) return { kind, text: raw, error: 'Expenses start with an amount, e.g. "e 250 lunch".' };
      return { kind, text: em[2].trim(), amount: Number(em[1].replace(',', '.')), date: today };
    }
    case 'water': {
      const n = Number(raw.match(/\d+/)?.[0] ?? 1);
      return { kind, text: '', count: Math.min(20, Math.max(1, n)), date: today };
    }
    case 'task':
    case 'event':
    case 'reminder': {
      const w = extractWhen(raw, today);
      return { kind, text: w.text || raw, date: w.date ?? today, time: w.time };
    }
    default:
      return { kind, text: raw, date: today };
  }
}

/** Human label for a parsed result, e.g. for a confirmation message. */
export function describeQuick(q: QuickResult): string {
  const when = [q.date, q.time].filter(Boolean).join(' ');
  switch (q.kind) {
    case 'task': return `Task “${q.text}”${when ? ` · ${when}` : ''}`;
    case 'event': return `Event “${q.text}”${when ? ` · ${when}` : ''}`;
    case 'reminder': return `Reminder “${q.text}”${q.time ? ` at ${q.time}` : ''}`;
    case 'expense': return `Expense ${q.amount}${q.text ? ` · ${q.text}` : ''}`;
    case 'grocery': return `Grocery “${q.text}”`;
    case 'note': return `Note “${q.text.slice(0, 40)}”`;
    case 'journal': return `Journal line for today`;
    case 'water': return `+${q.count} glass${q.count === 1 ? '' : 'es'} of water`;
    case 'media': return `“${q.text}” added to your list`;
  }
}
