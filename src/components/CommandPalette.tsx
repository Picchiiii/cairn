import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import { today } from '../lib/dates';
import { lockNow } from '../lib/lock';
import { ROUTES, navigate } from '../lib/router';
import { all, get, put } from '../lib/store';
import { toggleDark } from '../lib/theme';
import { describeQuick, parseQuickAdd, type QuickResult } from '../../shared/quickadd';
import { syncNow } from '../lib/sync';
import { Overlay, openCustom, toast } from './ui';
import { ShortcutsHelp } from './Consent';

type Cmd = { id: string; label: string; hint?: string; sub?: string; run: () => void; add?: boolean; found?: boolean };

const strip = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
/** Where each kind of record lives, and the text that is searched. */
const SEARCH: { col: Parameters<typeof all>[0]; kind: string; text: (r: any) => string; go: (r: any) => string }[] = [
  { col: 'tasks', kind: 'Task', text: (r) => `${r.title ?? ''} ${r.note ?? ''}`, go: () => 'work' },
  { col: 'reminders', kind: 'Reminder', text: (r) => r.text ?? '', go: () => 'today' },
  { col: 'events', kind: 'Event', text: (r) => `${r.title ?? ''} ${r.location ?? ''}`, go: () => 'calendar' },
  { col: 'pages', kind: 'Note', text: (r) => `${r.title ?? ''} ${strip(r.html ?? '')}`, go: (r) => `notebook?page=${r.id}` },
  { col: 'journal', kind: 'Journal', text: (r) => `${r.text ?? ''} ${(r.gratitude ?? []).join(' ')}`, go: (r) => `journal?date=${r.id}` },
  { col: 'goals', kind: 'Goal', text: (r) => r.title ?? '', go: () => 'focus?tab=goals' },
  { col: 'media', kind: 'List', text: (r) => `${r.title ?? ''} ${r.notes ?? ''}`, go: () => 'life?tab=lists' },
  { col: 'people', kind: 'Person', text: (r) => r.name ?? '', go: () => 'life?tab=people' },
  { col: 'countdowns', kind: 'Countdown', text: (r) => r.title ?? '', go: () => 'life?tab=countdowns' },
  { col: 'recipes', kind: 'Recipe', text: (r) => `${r.title ?? ''} ${r.ingredients ?? ''}`, go: () => 'groceries' },
  { col: 'expenses', kind: 'Expense', text: (r) => r.note ?? '', go: () => 'money' },
  { col: 'rules', kind: 'Rule', text: (r) => `${r.title ?? ''} ${r.text ?? ''}`, go: () => 'rules' },
];

/** Full-text search over everything on this device (works offline, and inside the vault). */
function searchAll(q: string): Cmd[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || q.trim().length < 2) return [];
  const out: (Cmd & { score: number })[] = [];
  for (const s of SEARCH) {
    for (const r of all(s.col)) {
      const text = s.text(r).trim();
      const low = text.toLowerCase();
      if (!text || !words.every((w) => low.includes(w))) continue;
      const i = low.indexOf(words[0]);
      const label = (r.title || r.name || r.text || text).toString().replace(/\s+/g, ' ').slice(0, 80);
      const sub = i > 40 ? `…${text.slice(i - 30, i + 60)}…` : text.length > label.length ? text.slice(0, 90) : '';
      out.push({ id: `${s.col}:${r.id}`, label: s.col === 'journal' ? `Journal · ${r.id}` : label, sub, hint: s.kind, found: true, run: () => navigate(s.go(r)), score: (low.startsWith(words[0]) ? 0 : 1) - (r.updatedAt ?? 0) / 1e14 });
    }
  }
  return out.sort((a, b) => a.score - b.score).slice(0, 12);
}

/** Applies a parsed quick-add on this device (local-first; syncs like any edit). */
export function applyQuick(q: QuickResult): string {
  switch (q.kind) {
    case 'task': put('tasks', { title: q.text, date: q.date, time: q.time ?? null, priority: 'none', done: false }); break;
    case 'event': put('events', { title: q.text, date: q.date, start: q.time ?? null, end: null, allDay: !q.time }); break;
    case 'reminder': {
      const at = q.time && q.date ? new Date(`${q.date}T${q.time}:00`).getTime() : null;
      put('reminders', { text: q.text, done: false, remindAt: at });
      break;
    }
    case 'expense': put('expenses', { amount: q.amount, note: q.text, date: q.date, category: 'seed_cat_other' }); break;
    case 'grocery': {
      const list = [...all('groceryLists')].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
      const listId = list?.id ?? put('groceryLists', { title: 'Groceries', date: today() });
      put('groceryItems', { listId, name: q.text, qty: '', done: false });
      break;
    }
    case 'note': { const id = put('pages', { title: q.text.slice(0, 60), html: `<p>${q.text.replace(/[<>&]/g, '')}</p>` }); navigate(`notebook?page=${id}`); break; }
    case 'journal': { const cur = get('journal', q.date!); put('journal', { id: q.date, date: q.date, text: [cur?.text, q.text].filter(Boolean).join('\n') }); break; }
    case 'water': { const cur = get('dayLogs', q.date!); put('dayLogs', { id: q.date, water: Number(cur?.water ?? 0) + (q.count ?? 1) }); break; }
    case 'media': put('media', { title: q.text, kind: 'book', status: 'want' }); break;
  }
  return describeQuick(q);
}

function parseQuick(input: string): Cmd | null {
  const q = parseQuickAdd(input, today());
  if (!q) return null;
  if (q.error) return { id: 'qa', label: q.error, run: () => {} };
  return { id: 'qa', add: true, label: `Add ${describeQuick(q)}`, hint: 'Quick add', run: () => toast(`Added: ${applyQuick(q)}`) };
}

export function CommandPalette({ onClose, initial = '' }: { onClose: () => void; initial?: string }) {
  const [q, setQ] = useState(initial);
  const [sel, setSel] = useState(0);
  const cmds = useMemo<Cmd[]>(() => {
    const base: Cmd[] = [
      ...ROUTES.map((r) => ({ id: r.path, label: r.label, hint: 'Go to', run: () => navigate(r.path) })),
      { id: 'focus-start', label: 'Start a focus session', hint: 'Action', run: () => navigate('focus?start=1') },
      { id: 'journal-today', label: 'Write today’s journal', hint: 'Action', run: () => navigate('journal') },
      { id: 'appearance', label: 'Themes & appearance', hint: 'Go to', run: () => navigate('settings?tab=appearance') },
      { id: 'security', label: 'Security, passkeys & vault', hint: 'Go to', run: () => navigate('settings?tab=security') },
      { id: 'settings', label: 'Settings', hint: 'Go to', run: () => navigate('settings') },
      { id: 'notif', label: 'Notification settings', hint: 'Go to', run: () => navigate('settings?tab=notifications') },
      { id: 'integ', label: 'Integrations & API', hint: 'Go to', run: () => navigate('settings?tab=integrations') },
      { id: 'sync', label: 'Sync now', hint: 'Action', run: () => syncNow().then(() => toast('Synced')) },
      { id: 'lock', label: 'Lock Cairn', hint: 'Action', run: lockNow },
      { id: 'theme', label: 'Toggle dark mode', hint: 'Action', run: toggleDark },
      { id: 'review', label: 'Weekly review', hint: 'Go to', run: () => navigate('focus?tab=review') },
      { id: 'legal', label: 'Privacy, terms & cookies', hint: 'Go to', run: () => navigate('privacy') },
      { id: 'keys', label: 'Keyboard shortcuts', hint: 'Help', run: () => openCustom((close) => <ShortcutsHelp close={close} />) },
    ];
    const quick = parseQuick(q);
    const filtered = base.filter((c) => c.label.toLowerCase().includes(q.toLowerCase().trim()));
    return [...(quick ? [quick] : []), ...filtered, ...searchAll(q)];
  }, [q]);
  useEffect(() => setSel(0), [q]);
  const run = (c?: Cmd) => {
    if (!c) return;
    onClose();
    c.run();
  };
  return (
    <Overlay onClose={onClose} className="palette">
      <input
        autoFocus value={q} onChange={(e) => setQ(e.target.value)} onFocus={(e) => { const n = e.currentTarget.value.length; e.currentTarget.setSelectionRange(n, n); }} placeholder="Search everything or quick-add…  (try: t call mum tomorrow 17:30)" aria-label="Command"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(cmds.length - 1, s + 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
          if (e.key === 'Enter') run(cmds[sel]);
        }}
      />
      <div className="results" role="listbox">
        {cmds.map((c, i) => (
          <button key={c.id + i} className="res" role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onClick={() => run(c)}>
            {c.add ? <Plus size={15} /> : <ArrowRight size={15} className="muted" />}
            <span className="grow" style={{ minWidth: 0 }}>
              <span className="ellipsis" style={{ display: 'block' }}>{c.label}</span>
              {c.sub && <span className="sub ellipsis" style={{ display: 'block' }}>{c.sub}</span>}
            </span>
            {c.hint && <span className="small muted">{c.hint}</span>}
          </button>
        ))}
        {!cmds.length && <p className="empty" style={{ padding: 12 }}>Nothing matches. Start with <b>t</b>, <b>r</b>, <b>ev</b>, <b>e</b>, <b>g</b>, <b>n</b>, <b>j</b>, <b>w</b> or <b>b</b> to quick-add.</p>}
      </div>
      <div className="hint">
        <span><kbd>t</kbd> task</span><span><kbd>r</kbd> reminder</span><span><kbd>ev</kbd> event</span><span><kbd>e</kbd> expense</span><span><kbd>g</kbd> grocery</span><span><kbd>n</kbd> note</span><span><kbd>j</kbd> journal</span><span><kbd>w</kbd> water</span><span className="right"><kbd>↵</kbd> run · <kbd>esc</kbd> close</span>
      </div>
    </Overlay>
  );
}
