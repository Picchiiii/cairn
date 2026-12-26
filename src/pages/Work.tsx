import { useState } from 'react';
import { WeekNav } from '../components/WeekStrip';
import { Card, Check, Empty, MoreButton, PlusButton, Segmented, showForm, toast } from '../components/ui';
import { addDays, dayName, fmtTime, longDate, parse, shortDate, today, weekDays } from '../lib/dates';
import { PRIORITIES, prioRank } from '../lib/domain';
import { useSettings } from '../lib/settings';
import { put, remove, restore, useCollection, type Rec } from '../lib/store';

const sortTasks = (a: Rec, b: Rec) =>
  Number(Boolean(a.done)) - Number(Boolean(b.done)) || String(a.time ?? '99').localeCompare(String(b.time ?? '99')) || prioRank(a.priority) - prioRank(b.priority) || (a.createdAt ?? 0) - (b.createdAt ?? 0);

const prioColor = (p?: string) => PRIORITIES.find((x) => x.key === p)?.color ?? 'var(--ink-4)';

const REPEATS = [
  { value: '', label: 'Doesn’t repeat' }, { value: 'daily', label: 'Every day' }, { value: 'weekdays', label: 'Every weekday (Mon-Fri)' },
  { value: 'weekly', label: 'Every week' }, { value: 'biweekly', label: 'Every 2 weeks' }, { value: 'monthly', label: 'Every month' }, { value: 'yearly', label: 'Every year' },
];
export const repeatLabel = (r?: string) => REPEATS.find((x) => x.value === r && r)?.label;

/** The next date of a repeating task, counted from its own date (or today). */
export function nextRepeat(date: string, repeat: string): string {
  switch (repeat) {
    case 'daily': return addDays(date, 1);
    case 'weekdays': { let d = addDays(date, 1); while ([0, 6].includes(parse(d).getDay())) d = addDays(d, 1); return d; }
    case 'weekly': return addDays(date, 7);
    case 'biweekly': return addDays(date, 14);
    case 'monthly': { const d = parse(date); const day = d.getDate(); const n = new Date(d.getFullYear(), d.getMonth() + 1, 1); n.setDate(Math.min(day, new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate())); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; }
    case 'yearly': return `${Number(date.slice(0, 4)) + 1}${date.slice(4)}`;
    default: return date;
  }
}

/** Marks a task done; a repeating task spawns its next occurrence (and undoing removes it again). */
export function completeTask(t: Rec, done: boolean) {
  put('tasks', { id: t.id, done, doneAt: done ? Date.now() : null });
  if (!t.repeat) return;
  if (done && !t.nextId) {
    const date = nextRepeat(t.date ?? today(), t.repeat);
    const nextId = put('tasks', { title: t.title, date, time: t.time ?? null, priority: t.priority, project: t.project, notes: t.notes, estimate: t.estimate, repeat: t.repeat, done: false });
    put('tasks', { id: t.id, nextId });
    toast(`Next: ${shortDate(date)}`);
  } else if (!done && t.nextId) {
    remove('tasks', t.nextId);
    put('tasks', { id: t.id, nextId: null });
  }
}

export async function editTask(t?: Partial<Rec>) {
  const v = await showForm({
    title: t?.id ? 'Edit task' : 'New task',
    fields: [
      { name: 'title', label: 'Task', type: 'text', required: true },
      { name: 'date', label: 'Date', type: 'date', hint: 'empty = inbox' },
      { name: 'time', label: 'Time', type: 'time', hint: 'optional' },
      { name: 'estimate', label: 'Estimate (minutes)', type: 'number', min: 0 },
      { name: 'priority', label: 'Priority', type: 'chips', options: PRIORITIES.map((p) => ({ value: p.key, label: p.label, color: p.color })) },
      { name: 'repeat', label: 'Repeat', type: 'select', options: REPEATS },
      { name: 'project', label: 'Project / tag', type: 'text', hint: 'optional' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    initial: { priority: 'none', ...t },
    danger: t?.id ? { label: 'Delete', onClick: () => deleteTask(t.id!) } : undefined,
  });
  if (v) put('tasks', { ...t, ...v, date: v.date || (v.repeat ? today() : null), time: v.time || null, repeat: v.repeat || null, done: t?.done ?? false });
}

function deleteTask(id: string) {
  const prev = remove('tasks', id);
  if (prev) toast('Task deleted', { label: 'Undo', onClick: () => restore('tasks', prev) });
}

export function TaskRow({ t, showDate, h24 }: { t: Rec; showDate?: boolean; h24: boolean }) {
  return (
    <div className="item">
      <Check checked={Boolean(t.done)} label={t.title} onChange={(v) => completeTask(t, v)} />
      <div className="body" onDoubleClick={() => editTask(t)}>
        <div className={`title row`} style={{ gap: 7, alignItems: 'baseline' }}>
          <i className="swatch" style={{ width: 7, height: 7, borderRadius: 9, background: prioColor(t.priority), flex: 'none', transform: 'translateY(-1px)' }} aria-label={`${t.priority ?? 'no'} priority`} />
          <span className={t.done ? 'strike' : ''}>{t.title}</span>
        </div>
        {(t.time || t.project || t.notes || showDate || t.estimate || t.repeat) && (
          <div className="note">{[showDate && t.date ? shortDate(t.date) : '', fmtTime(t.time, h24), t.repeat ? `↻ ${repeatLabel(t.repeat)}` : '', t.estimate ? `~${t.estimate} min` : '', t.project ? `#${t.project}` : '', t.notes].filter(Boolean).join(' · ')}</div>
        )}
      </div>
      <div className="trail">
        <MoreButton items={[
          { label: 'Edit', onClick: () => editTask(t) },
          { label: 'Move to today', onClick: () => put('tasks', { id: t.id, date: today() }) },
          { label: 'Move to tomorrow', onClick: () => put('tasks', { id: t.id, date: addDays(today(), 1) }) },
          { label: 'Move to inbox', onClick: () => put('tasks', { id: t.id, date: null, time: null }) },
          { label: 'Focus on this', onClick: () => { localStorage.setItem('cairn.focusTimer', JSON.stringify({ ...(JSON.parse(localStorage.getItem('cairn.focusTimer') || '{}')), taskId: t.id })); location.hash = '/focus'; } },
          'divider',
          { label: 'Delete', danger: true, onClick: () => deleteTask(t.id) },
        ]} />
      </div>
    </div>
  );
}

function QuickAdd({ date }: { date: string | null }) {
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('');
  const [prio, setPrio] = useState('medium');
  const add = () => {
    if (!title.trim()) return;
    put('tasks', { title: title.trim(), date, time: time || null, priority: prio, done: false });
    setTitle('');
    setTime('');
  };
  return (
    <form className="col" style={{ gap: 10, marginBottom: 12 }} onSubmit={(e) => { e.preventDefault(); add(); }}>
      <div className="add-row">
        <input className="input grow" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task" aria-label="Task title" />
        <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ width: 120 }} aria-label="Time (optional)" />
      </div>
      <div className="row wrap">
        {PRIORITIES.map((p) => (
          <button type="button" key={p.key} className="chip" aria-pressed={prio === p.key} onClick={() => setPrio(p.key)}>
            <i className="swatch" style={{ background: p.color }} />{p.label}
          </button>
        ))}
      </div>
      <button className="btn primary block" disabled={!title.trim()}>Add task</button>
    </form>
  );
}

export default function Work() {
  const tasks = useCollection('tasks');
  const [p] = useSettings('profile');
  const [mode, setMode] = useState<'day' | 'week'>('day');
  const [date, setDate] = useState(today());
  const t0 = today();

  const dayTasks = tasks.filter((t) => t.date === date).sort(sortTasks);
  const timed = dayTasks.filter((t) => t.time);
  const anytime = dayTasks.filter((t) => !t.time);
  const carried = date === t0 ? tasks.filter((t) => !t.done && t.date && t.date < t0).sort((a, b) => a.date.localeCompare(b.date)) : [];
  const inbox = tasks.filter((t) => !t.date && !t.done).sort(sortTasks);
  const next = tasks.filter((t) => !t.done && t.date && t.date > date && t.date <= addDays(date, 7)).sort((a, b) => a.date.localeCompare(b.date) || sortTasks(a, b));
  const doneCount = dayTasks.filter((t) => t.done).length;

  return (
    <div className="fade-in">
      <div className="page-head">
        <Segmented label="View" value={mode} onChange={setMode} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }]} />
        <WeekNav date={date} onChange={setDate} unit={mode === 'day' ? 'day' : 'week'} label={mode === 'day' ? longDate(date) : undefined} />
        <div className="right"><PlusButton label="New task" onClick={() => editTask({ date })} /></div>
      </div>

      {mode === 'day' ? (
        <div className="grid grid-main-side">
          <div className="stack">
            <Card title={date === t0 ? 'Today’s agenda' : `${dayName(date)}’s agenda`} meta={`${doneCount}/${dayTasks.length} done`}>
              <QuickAdd date={date} />
              {timed.length > 0 && (<><div className="sub-h">Scheduled</div><div className="list">{timed.map((t) => <TaskRow key={t.id} t={t} h24={p.h24} />)}</div></>)}
              {anytime.length > 0 && (<><div className="sub-h">Anytime</div><div className="list">{anytime.map((t) => <TaskRow key={t.id} t={t} h24={p.h24} />)}</div></>)}
              {!dayTasks.length && <Empty>A clear day. Add a task above; give it a time to place it on the agenda.</Empty>}
            </Card>
            <p className="small faint">Tip: press <kbd>Ctrl/⌘ K</kbd> and type <b>t call the bank 15:00</b> to add a task from anywhere.</p>
          </div>
          <div className="stack">
            {carried.length > 0 && (
              <Card title="Carried over" meta={`${carried.length}`} action={<button className="btn sm" onClick={() => { for (const t of carried) put('tasks', { id: t.id, date: t0 }); toast(`${carried.length} moved to today`); }}>Move all to today</button>}>
                <div className="list">{carried.map((t) => <TaskRow key={t.id} t={t} showDate h24={p.h24} />)}</div>
              </Card>
            )}
            <Card title="Next 7 days" meta={next.length || undefined}>
              {next.length ? <div className="list">{next.map((t) => <TaskRow key={t.id} t={t} showDate h24={p.h24} />)}</div> : <Empty>Nothing planned for the next 7 days.</Empty>}
            </Card>
            <Card title="Inbox" meta="no date" action={<PlusButton label="Add to inbox" onClick={() => editTask({ date: null })} />}>
              {inbox.length ? <div className="list">{inbox.map((t) => <TaskRow key={t.id} t={t} h24={p.h24} />)}</div> : <Empty>Ideas and someday-tasks without a date land here.</Empty>}
            </Card>
          </div>
        </div>
      ) : (
        <div className="week-cols">
          {weekDays(date, p.weekStart).map((d) => {
            const list = tasks.filter((t) => t.date === d).sort(sortTasks);
            return (
              <div key={d} className={`wcol ${d === t0 ? 'today' : ''}`}>
                <div className="wh">{dayName(d, 'short')} <span>{parse(d).getDate()}</span></div>
                {list.map((t) => (
                  <button key={t.id} className="slot" onClick={() => editTask(t)} style={{ opacity: t.done ? 0.5 : 1 }}>
                    <span className="row" style={{ gap: 6 }}><i style={{ width: 6, height: 6, borderRadius: 6, background: prioColor(t.priority), flex: 'none' }} /><span className={t.done ? 'strike' : ''}>{t.title}</span></span>
                    {t.time && <span className="small muted">{fmtTime(t.time, p.h24)}</span>}
                  </button>
                ))}
                <button className="add-step" onClick={() => editTask({ date: d })}>+ Task</button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

