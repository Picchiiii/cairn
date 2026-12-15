import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import { today } from '../lib/dates';
import { lockNow } from '../lib/lock';
import { ROUTES, navigate } from '../lib/router';
import { applyTheme, getTheme } from '../lib/settings';
import { all, put } from '../lib/store';
import { syncNow } from '../lib/sync';
import { Overlay, toast } from './ui';

type Cmd = { id: string; label: string; hint?: string; run: () => void; add?: boolean };

/** Quick-add grammar: "t call mum 17:30", "r water plants", "e 250 lunch", "g oat milk", "n idea…" */
function parseQuick(q: string): Cmd | null {
  const m = q.match(/^(t|task|r|remind|e|expense|g|grocery|n|note)\s+(.+)$/i);
  if (!m) return null;
  const kind = m[1].toLowerCase()[0];
  let text = m[2].trim();
  switch (kind) {
    case 't': {
      const tm = text.match(/\s(\d{1,2}:\d{2})$/);
      const time = tm ? tm[1].padStart(5, '0') : null;
      if (tm) text = text.slice(0, -tm[0].length);
      return { id: 'qa', add: true, label: `Add task “${text}”${time ? ` at ${time}` : ''}`, hint: 'Work · today', run: () => { put('tasks', { title: text, date: today(), time, priority: 'none', done: false }); toast('Task added'); } };
    }
    case 'r':
      return { id: 'qa', add: true, label: `Add reminder “${text}”`, hint: 'Stays until checked off', run: () => { put('reminders', { text, done: false }); toast('Reminder added'); } };
    case 'e': {
      const em = text.match(/^(\d+(?:[.,]\d+)?)\s*(.*)$/);
      if (!em) return { id: 'qa', label: 'Expense needs an amount first: e 250 lunch', run: () => {} };
      const amount = Number(em[1].replace(',', '.'));
      return { id: 'qa', add: true, label: `Add expense ${amount} · ${em[2] || 'no note'}`, hint: 'Money · Other', run: () => { put('expenses', { amount, note: em[2], date: today(), category: 'seed_cat_other' }); toast('Expense added'); } };
    }
    case 'g': {
      const list = [...all('groceryLists')].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
      return {
        id: 'qa', add: true, label: `Add “${text}” to ${list ? list.title : 'a new grocery list'}`, hint: 'Groceries',
        run: () => {
          const listId = list?.id ?? put('groceryLists', { title: 'Groceries', date: today() });
          put('groceryItems', { listId, name: text, qty: '', done: false });
          toast('Added to groceries');
        },
      };
    }
    case 'n':
      return { id: 'qa', add: true, label: `New note “${text.slice(0, 40)}”`, hint: 'Notebook', run: () => { const id = put('pages', { title: text.slice(0, 60), html: `<p>${text.replace(/[<>&]/g, '')}</p>` }); navigate(`notebook?page=${id}`); } };
  }
  return null;
}

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const cmds = useMemo<Cmd[]>(() => {
    const base: Cmd[] = [
      ...ROUTES.map((r) => ({ id: r.path, label: r.label, hint: 'Go to', run: () => navigate(r.path) })),
      { id: 'settings', label: 'Settings', hint: 'Go to', run: () => navigate('settings') },
      { id: 'notif', label: 'Notification settings', hint: 'Go to', run: () => navigate('settings?tab=notifications') },
      { id: 'integ', label: 'Integrations & API', hint: 'Go to', run: () => navigate('settings?tab=integrations') },
      { id: 'sync', label: 'Sync now', hint: 'Action', run: () => syncNow().then(() => toast('Synced')) },
      { id: 'lock', label: 'Lock Cairn', hint: 'Action', run: lockNow },
      { id: 'theme', label: 'Toggle dark mode', hint: 'Action', run: () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : getTheme() === 'dark' ? 'light' : 'dark') },
    ];
    const quick = parseQuick(q);
    const filtered = base.filter((c) => c.label.toLowerCase().includes(q.toLowerCase().trim()));
    return quick ? [quick, ...filtered] : filtered;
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
        autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search or quick-add…  (try: t call mum 17:30)" aria-label="Command"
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
            <span className="grow ellipsis">{c.label}</span>
            {c.hint && <span className="small muted">{c.hint}</span>}
          </button>
        ))}
        {!cmds.length && <p className="empty" style={{ padding: 12 }}>Nothing matches. Start with <b>t</b>, <b>r</b>, <b>e</b>, <b>g</b> or <b>n</b> to quick-add.</p>}
      </div>
      <div className="hint">
        <span><kbd>t</kbd> task</span><span><kbd>r</kbd> reminder</span><span><kbd>e</kbd> expense</span><span><kbd>g</kbd> grocery</span><span><kbd>n</kbd> note</span><span className="right"><kbd>↵</kbd> run · <kbd>esc</kbd> close</span>
      </div>
    </Overlay>
  );
}
