import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Pencil, Quote } from 'lucide-react';
import { WeekNav, WeekStrip } from '../components/WeekStrip';
import { Card, CairnArt, Check, Empty, MoreButton, PlusButton, confirmDialog, showForm, toast } from '../components/ui';
import { addDays, fmtTime, greeting, nowHM, shortDate, today, weekday, weekDays, WEEKDAY_LONG } from '../lib/dates';
import { activeHabits, activeTrackers, billDueDate, dayProgress, MOODS, scheduleFor, SECTIONS, stepsFor, streak } from '../lib/domain';
import { money } from '../lib/money';
import { navigate } from '../lib/router';
import { useSettings } from '../lib/settings';
import { all, get, isChecked, put, remove, restore, toggleCheck, useVersion, type Rec } from '../lib/store';

const undoable = (col: Parameters<typeof remove>[0], id: string, what: string) => {
  const prev = remove(col, id);
  if (prev) toast(`${what} deleted`, { label: 'Undo', onClick: () => restore(col, prev) });
};

export default function Today() {
  useVersion('schedule', 'checks', 'selfcareSteps', 'selfcareDays', 'trackers', 'habits', 'tasks', 'dayLogs', 'reminders', 'events', 'bills', 'rules', 'workouts', 'settings');
  const [date, setDate] = useState(today());
  const [profile] = useSettings('profile');
  const prog = dayProgress(date);
  const log = get('dayLogs', date) ?? ({} as Rec);
  const wd = weekday(date);
  const dayLabel = log.label ?? profile.dayLabels?.[wd] ?? '';
  const careName = get('selfcareDays', String(wd))?.name ?? '';
  const rules = all('rules').filter((r) => r.pinned);
  const rule = rules.length ? rules[Math.floor(Date.parse(date) / 86_400_000) % rules.length] : null;
  const isToday = date === today();

  return (
    <div className="fade-in">
      <section className="card hero">
        <div>
          <h1>
            {isToday ? greeting() : WEEKDAY_LONG[wd]}
            {isToday && profile.name ? `,` : ''}
            <br />
            {isToday ? profile.name || 'there' : shortDate(date)}
          </h1>
          <div className="sub">
            <span>{shortDate(date)}</span>
            {dayLabel && <><span>·</span><span>{dayLabel}</span></>}
            {careName && <><span>·</span><span>{careName}</span></>}
            <button className="icon-btn sm" aria-label="Rename this day" title="Rename this day" onClick={async () => {
              const v = await showForm({ title: 'Name this day', description: 'Shown under the greeting, e.g. “Office day” or “Travel”.', fields: [{ name: 'label', label: 'Label', type: 'text' }], initial: { label: dayLabel } });
              if (v) put('dayLogs', { id: date, label: v.label });
            }}><Pencil size={12} /></button>
          </div>
          {rule && <p className="rule"><Quote size={14} style={{ flex: 'none', marginTop: 2 }} />{rule.text}</p>}
        </div>
        <CairnArt sections={prog.sections} />
        <div>
          <div className="pct num">{prog.pct}%</div>
          <div className="muted">{prog.done} of {prog.total} done</div>
          <div className="legend">
            {prog.sections.map((s) => (
              <div className="lrow" key={s.key}>
                <i className="sw" style={{ background: s.color }} />
                {s.label}
                <span className="v">{s.done}/{s.total}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <WeekNav date={date} onChange={setDate} />
      <WeekStrip date={date} onChange={setDate} progress={(d) => dayProgress(d).pct / 100} />

      <FocusRow date={date} />
      {isToday && <OverdueBar />}

      <div className="grid grid-today">
        <div className="stack">
          <ScheduleCard date={date} />
        </div>
        <div className="stack">
          <TrackersCard date={date} />
          <SelfCareCard date={date} careName={careName} />
        </div>
        <div className="stack">
          <ComingUp date={date} />
          <Reminders />
          <Habits date={date} />
          <DayNotes key={date} date={date} />
        </div>
      </div>
    </div>
  );
}

/** Unfinished tasks from earlier days: roll them all onto today in one tap (undoable). */
function OverdueBar() {
  const t = today();
  const late = all('tasks').filter((x) => !x.done && x.date && x.date < t);
  if (!late.length) return null;
  const move = () => {
    const before = late.map((x) => ({ id: x.id, date: x.date }));
    for (const x of late) put('tasks', { ...x, date: t });
    toast(`Moved ${late.length} task${late.length > 1 ? 's' : ''} to today`, { label: 'Undo', onClick: () => before.forEach((b) => put('tasks', { ...get('tasks', b.id)!, date: b.date })) });
  };
  return (
    <div className="overdue-bar fade-in" role="status">
      <span><b>{late.length}</b> unfinished task{late.length > 1 ? 's' : ''} from earlier days</span>
      <span className="grow" />
      <button className="btn sm ghost" onClick={() => navigate('work')}>Review</button>
      <button className="btn sm primary" onClick={move}>Move to today <ArrowRight size={13} /></button>
    </div>
  );
}

// ─── Focus row: Work / Fitness / Self-care at a glance ──────────────────────

function FocusRow({ date }: { date: string }) {
  const tasks = all('tasks').filter((t) => t.date === date);
  const workouts = all('workouts').filter((w) => w.date === date);
  const steps = stepsFor(date);
  const cards = [
    { key: 'work', title: 'Work', done: tasks.filter((t) => t.done).length, total: tasks.length, items: tasks.filter((t) => !t.done).slice(0, 3).map((t) => t.title), empty: 'No tasks for this day' },
    { key: 'fitness', title: 'Fitness', done: workouts.filter((w) => w.status === 'done').length, total: workouts.length, items: workouts.map((w) => `${get('workoutTypes', w.typeId)?.name ?? 'Workout'}${w.duration ? ` · ${w.duration} min` : ''}${w.status === 'done' ? ' ✓' : ''}`).slice(0, 3), empty: 'Rest day' },
    { key: 'selfcare', title: 'Self-care', done: steps.filter((s) => isChecked('step', s.id, date)).length, total: steps.length, items: SECTIONS.map((s) => { const st = stepsFor(date, s.key); return `${s.label} ${st.filter((x) => isChecked('step', x.id, date)).length}/${st.length}`; }), empty: 'No routine set' },
  ];
  return (
    <div className="cat-cards">
      {cards.map((c) => {
        const pct = c.total ? Math.round((c.done / c.total) * 100) : 0;
        return (
          <section className="card" key={c.key} style={{ padding: 16 }}>
            <div className="row between"><b>{c.title}</b><span className="num" style={{ fontWeight: 600 }}>{c.total ? `${pct}%` : '-'}</span></div>
            <div className="bar" style={{ margin: '10px 0' }}><i style={{ width: `${pct}%` }} /></div>
            <div className="small muted" style={{ minHeight: 48 }}>
              {c.items.length ? c.items.map((x, i) => <div key={i} className="ellipsis">• {x}</div>) : c.empty}
            </div>
            <button className="link row" style={{ marginTop: 6 }} onClick={() => navigate(c.key)}>Open <ArrowRight size={12} /></button>
          </section>
        );
      })}
    </div>
  );
}

// ─── Schedule ───────────────────────────────────────────────────────────────

async function editSchedule(date: string, item?: Rec) {
  const v = await showForm({
    title: item ? 'Edit schedule item' : 'Add to schedule',
    fields: [
      { name: 'time', label: 'Time', type: 'time' },
      { name: 'title', label: 'What', type: 'text', required: true, autoFocus: true },
      { name: 'note', label: 'Note', type: 'text', hint: 'optional' },
      { name: 'onlyThisDay', label: 'Only on this day', type: 'switch' },
      { name: 'days', label: 'Repeats on', type: 'days', hint: 'ignored for one-off items' },
    ],
    initial: item ? { ...item, onlyThisDay: Boolean(item.date) } : { time: '', days: [0, 1, 2, 3, 4, 5, 6], onlyThisDay: false },
    danger: item ? { label: 'Delete', onClick: () => undoable('schedule', item.id, 'Item') } : undefined,
  });
  if (!v) return;
  put('schedule', {
    id: item?.id, time: v.time || null, title: v.title, note: v.note ?? '',
    date: v.onlyThisDay ? item?.date ?? date : null, days: v.days, order: item?.order ?? all('schedule').length,
  });
}

function ScheduleCard({ date }: { date: string }) {
  const items = scheduleFor(date);
  const done = items.filter((s) => isChecked('schedule', s.id, date)).length;
  const isToday = date === today();
  const now = nowHM();
  const currentId = isToday ? [...items].reverse().find((s) => s.time && s.time <= now)?.id : undefined;
  const [p] = useSettings('profile');
  return (
    <Card title={`${WEEKDAY_LONG[weekday(date)]} schedule`} meta={`${done}/${items.length}`} action={<PlusButton label="Add schedule item" onClick={() => editSchedule(date)} />}>
      <div className="list">
        {items.map((s) => {
          const checked = isChecked('schedule', s.id, date);
          return (
            <div key={s.id} className={`item ${s.id === currentId && !checked ? 'now' : ''}`}>
              <Check checked={checked} label={s.title} onChange={(v) => toggleCheck('schedule', s.id, date, v)} />
              <span className="time">{fmtTime(s.time, p.h24)}</span>
              <div className="body">
                <div className={`title ${checked ? 'strike' : ''}`}>
                  {s.title} {s.id === currentId && !checked && <span className="badge info">Now</span>} {s.date && <span className="badge">Just today</span>}
                </div>
                {s.note && <div className="note">{s.note}</div>}
              </div>
              <div className="trail">
                <MoreButton items={[
                  { label: 'Edit', onClick: () => editSchedule(date, s) },
                  ...(!s.date ? [{ label: 'Skip just this day', onClick: () => put('schedule', { id: s.id, skipDates: [...(s.skipDates ?? []), date] }) }] : []),
                  'divider',
                  { label: s.date ? 'Delete' : 'Delete from every day', danger: true, onClick: () => undoable('schedule', s.id, 'Item') },
                ]} />
              </div>
            </div>
          );
        })}
        {!items.length && <Empty>Nothing scheduled. Tap <b>+</b> to build your day: times are optional and items can repeat weekly.</Empty>}
      </div>
    </Card>
  );
}

// ─── Trackers, water, mood, energy ──────────────────────────────────────────

async function editTracker(t?: Rec) {
  const v = await showForm({
    title: t ? 'Edit tracker' : 'New tracker',
    description: 'Daily check-offs like supplements, reading or meditation. Streaks are counted automatically.',
    fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'note', label: 'Note', type: 'text', hint: 'e.g. “With dinner”' }],
    initial: t,
    danger: t ? { label: 'Archive', onClick: () => put('trackers', { id: t.id, archived: true }) } : undefined,
  });
  if (v) put('trackers', { id: t?.id, name: v.name, note: v.note ?? '', order: t?.order ?? all('trackers').length });
}

function TrackersCard({ date }: { date: string }) {
  const [p] = useSettings('profile');
  const trackers = activeTrackers();
  const log = get('dayLogs', date) ?? ({} as Rec);
  const water = Number(log.water ?? 0);
  const target = Number(p.waterTarget || 8);
  const done = trackers.filter((t) => isChecked('tracker', t.id, date)).length;
  return (
    <Card title="Trackers" meta={`${done}/${trackers.length}`} action={<PlusButton label="Add tracker" onClick={() => editTracker()} />}>
      <div className="list">
        {trackers.map((t) => {
          const checked = isChecked('tracker', t.id, date);
          const s = streak('tracker', t.id, date);
          return (
            <div className="item" key={t.id}>
              <Check checked={checked} label={t.name} onChange={(v) => toggleCheck('tracker', t.id, date, v)} />
              <div className="body">
                <div className="title">{t.name}</div>
                {(s > 1 || t.note) && <div className="note">{[s > 1 ? `Day ${s}` : '', t.note].filter(Boolean).join(' · ')}</div>}
              </div>
              <div className="trail"><MoreButton items={[{ label: 'Edit', onClick: () => editTracker(t) }, { label: 'Archive', onClick: () => put('trackers', { id: t.id, archived: true }) }, 'divider', { label: 'Delete', danger: true, onClick: () => undoable('trackers', t.id, 'Tracker') }]} /></div>
            </div>
          );
        })}
        {!trackers.length && <Empty>Add things you take or do daily, like magnesium or 20 pages of reading.</Empty>}
      </div>

      <div className="sub-h">Water <span>{water} of {target} glasses</span></div>
      <div className="water" role="group" aria-label="Glasses of water">
        {Array.from({ length: Math.max(target, water) }, (_, i) => (
          <button key={i} className={`glass ${i < water ? 'full' : ''}`} aria-label={`${i + 1} glasses`} onClick={() => put('dayLogs', { id: date, water: i + 1 === water ? i : i + 1 })} />
        ))}
      </div>

      <div className="sub-h">Mood <span>{log.mood != null ? MOODS[log.mood] : 'Not logged'}</span></div>
      <div className="scale">
        {MOODS.map((m, i) => <button key={m} aria-pressed={log.mood === i} onClick={() => put('dayLogs', { id: date, mood: log.mood === i ? null : i })}>{m}</button>)}
      </div>
      <div className="sub-h">Energy <span>{log.energy ? `${log.energy} / 5` : 'Not logged'}</span></div>
      <div className="scale">
        {[1, 2, 3, 4, 5].map((n) => <button key={n} aria-pressed={log.energy === n} onClick={() => put('dayLogs', { id: date, energy: log.energy === n ? null : n })}>{n}</button>)}
      </div>
    </Card>
  );
}

function SelfCareCard({ date, careName }: { date: string; careName: string }) {
  const steps = stepsFor(date);
  const done = steps.filter((s) => isChecked('step', s.id, date)).length;
  return (
    <Card title="Skin & hair" meta={careName || `${done}/${steps.length}`} action={<button className="btn sm ghost" onClick={() => navigate('selfcare')}>Edit</button>}>
      {SECTIONS.map((sec) => {
        const list = stepsFor(date, sec.key);
        if (!list.length) return null;
        return (
          <div key={sec.key}>
            <div className="sub-h" style={{ marginTop: 4 }}>{sec.label} <span>{list.filter((s) => isChecked('step', s.id, date)).length}/{list.length}</span></div>
            <div className="list">
              {list.map((s) => (
                <div className="item" key={s.id} style={{ minHeight: 34, padding: '6px 4px' }}>
                  <Check checked={isChecked('step', s.id, date)} label={s.title} onChange={(v) => toggleCheck('step', s.id, date, v)} />
                  <div className="body">
                    <div className="title">{s.title} {s.tag && <span className="badge peach">{s.tag}</span>}</div>
                    {s.note && <div className="note">{s.note}</div>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
      {!steps.length && <Empty>No routine for {WEEKDAY_LONG[weekday(date)]}. Set it up in Self-care.</Empty>}
    </Card>
  );
}

// ─── Right column ───────────────────────────────────────────────────────────

function ComingUp({ date }: { date: string }) {
  const end = addDays(date, 7);
  const [p] = useSettings('profile');
  const events = all('events').filter((e) => e.date >= date && e.date <= end);
  const bills = all('bills').filter((b) => b.active !== false).flatMap((b) => {
    const out: { id: string; date: string; title: string; kind: 'bill' }[] = [];
    for (const m of new Set([date.slice(0, 7), end.slice(0, 7)])) {
      const d = billDueDate(b.dueDay, m);
      if (d >= date && d <= end && !isChecked('bill', b.id, m)) out.push({ id: b.id + m, date: d, title: `${b.name} · ${money(b.amount)}`, kind: 'bill' });
    }
    return out;
  });
  const rows = [...events.map((e) => ({ id: e.id, date: e.date, title: e.title, time: e.allDay ? null : e.start, kind: 'event' as const })), ...bills]
    .sort((a, b) => (a.date + ((a as any).time ?? '')).localeCompare(b.date + ((b as any).time ?? '')))
    .slice(0, 6);
  return (
    <Card title="Coming up" action={<button className="btn sm ghost" onClick={() => navigate('calendar')}>Calendar</button>}>
      {rows.length ? (
        <div className="list">
          {rows.map((r) => (
            <div className="item" key={r.id} style={{ minHeight: 34 }}>
              <span className="time" style={{ width: 54 }}>{r.date === date ? 'Today' : shortDate(r.date)}</span>
              <div className="body"><div className="title">{r.title}</div>{'time' in r && r.time && <div className="note">{fmtTime(r.time, p.h24)}</div>}</div>
              {r.kind === 'bill' && <span className="badge warn">Bill</span>}
            </div>
          ))}
        </div>
      ) : <Empty>Nothing in the next 7 days.</Empty>}
    </Card>
  );
}

function Reminders() {
  const open = all('reminders').filter((r) => !r.done).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const add = () => {
    if (text.trim()) put('reminders', { text: text.trim(), done: false });
    setText('');
  };
  const setTime = async (r: Rec) => {
    const v = await showForm({ title: 'Remind me', description: 'You’ll get a notification at this time (see Settings → Notifications).', fields: [{ name: 'at', label: 'When', type: 'datetime-local' }], initial: { at: r.remindAt ? new Date(r.remindAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '' } });
    if (v) put('reminders', { id: r.id, remindAt: v.at ? new Date(v.at).getTime() : null });
  };
  return (
    <Card title="Reminders" meta={`${open.length} open`} action={<PlusButton label="Add reminder" onClick={() => setAdding(true)} />}>
      {adding && (
        <form className="add-row" style={{ marginBottom: 8 }} onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input className="input sm" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Remember to…" onBlur={() => { add(); setAdding(false); }} />
        </form>
      )}
      <div className="list">
        {open.map((r) => (
          <div className="item" key={r.id}>
            <Check checked={false} label={r.text} onChange={() => { put('reminders', { id: r.id, done: true, doneAt: Date.now() }); toast('Checked off', { label: 'Undo', onClick: () => put('reminders', { id: r.id, done: false }) }); }} />
            <div className="body">
              <div className="title">{r.text}</div>
              {r.remindAt && <div className="note">⏰ {new Date(r.remindAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</div>}
            </div>
            <div className="trail"><MoreButton items={[{ label: 'Set a time', onClick: () => setTime(r) }, { label: 'Delete', danger: true, onClick: () => undoable('reminders', r.id, 'Reminder') }]} /></div>
          </div>
        ))}
      </div>
      {!open.length && !adding && <Empty>Nothing to remember. Add something with <b>+</b> and it stays every day until you check it off.</Empty>}
    </Card>
  );
}

async function editHabit(h?: Rec) {
  const v = await showForm({ title: h ? 'Edit habit' : 'New habit', fields: [{ name: 'name', label: 'Habit', type: 'text', required: true }, { name: 'target', label: 'Days per week', type: 'number', min: 1 }], initial: h ?? { target: 7 } });
  if (v) put('habits', { id: h?.id, name: v.name, target: Math.min(7, Math.max(1, Number(v.target) || 7)), order: h?.order ?? all('habits').length });
}

function Habits({ date }: { date: string }) {
  const [p] = useSettings('profile');
  const habits = activeHabits();
  const week = weekDays(date, p.weekStart);
  const done = habits.filter((h) => isChecked('habit', h.id, date)).length;
  return (
    <Card title="Habits" meta={`${done}/${habits.length}`} action={<PlusButton label="Add habit" onClick={() => editHabit()} />}>
      <div className="list">
        {habits.map((h) => {
          const weekDone = week.filter((d) => isChecked('habit', h.id, d)).length;
          return (
            <div className="item" key={h.id} style={{ alignItems: 'center' }}>
              <Check checked={isChecked('habit', h.id, date)} label={h.name} onChange={(v) => toggleCheck('habit', h.id, date, v)} />
              <div className="body">
                <div className="title">{h.name}</div>
                <div className="note">{weekDone}/{h.target ?? 7} this week{streak('habit', h.id, date) > 2 ? ` · ${streak('habit', h.id, date)}-day streak` : ''}</div>
              </div>
              <div className="habit-dots" aria-label="This week">
                {week.map((d) => <button key={d} className={d === date ? 'is-sel' : ''} aria-pressed={isChecked('habit', h.id, d)} aria-label={`${h.name} on ${d}`} onClick={() => toggleCheck('habit', h.id, d)} />)}
              </div>
              <div className="trail"><MoreButton items={[{ label: 'Edit', onClick: () => editHabit(h) }, { label: 'Archive', onClick: () => put('habits', { id: h.id, archived: true }) }, 'divider', { label: 'Delete', danger: true, onClick: async () => { if (await confirmDialog(`Delete “${h.name}”?`, { detail: 'Its history stays in Insights until you delete it.', confirmLabel: 'Delete' })) undoable('habits', h.id, 'Habit'); } }]} /></div>
            </div>
          );
        })}
        {!habits.length && <Empty>Habits are things you aim for most days. Each dot is a day this week.</Empty>}
      </div>
    </Card>
  );
}

function DayNotes({ date }: { date: string }) {
  const saved = get('dayLogs', date)?.note ?? '';
  const [text, setText] = useState(saved);
  const dirty = useRef(false);
  const latest = useRef(text);
  latest.current = text;
  const flush = () => {
    if (!dirty.current) return;
    put('dayLogs', { id: date, note: latest.current });
    dirty.current = false;
  };
  useEffect(() => { if (!dirty.current) setText(saved); }, [saved]);
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(flush, 600);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => flush, []); // save pending text when switching days / leaving
  const title = useMemo(() => `${WEEKDAY_LONG[weekday(date)]} notes`, [date]);
  return (
    <Card title={title}>
      <textarea className="notes-area" value={text} placeholder={`Notes for ${shortDate(date)}…`} onBlur={flush} onChange={(e) => { dirty.current = true; setText(e.target.value); }} aria-label={title} />
    </Card>
  );
}
