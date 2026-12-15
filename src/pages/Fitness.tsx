import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { WeekNav } from '../components/WeekStrip';
import { Card, Check, Empty, MoreButton, Overlay, PlusButton, openCustom, showForm, toast } from '../components/ui';
import { addDays, addMonths, dayName, endOfMonth, fmtTime, minutesLabel, monthTitle, orderedWeekdays, parse, startOfMonth, startOfWeek, today, weekDays, WEEKDAY_SHORT } from '../lib/dates';
import { useSettings } from '../lib/settings';
import { all, put, putMany, remove, restore, useVersion, type Rec } from '../lib/store';

const typeName = (id?: string) => all('workoutTypes').find((t) => t.id === id)?.name ?? 'Workout';

async function editWorkout(w: Partial<Rec>) {
  const types = [...all('workoutTypes')].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const v = await showForm({
    title: w.id ? 'Edit workout' : 'Plan a workout',
    fields: [
      { name: 'typeId', label: 'Activity', type: 'chips', options: types.map((t) => ({ value: t.id, label: t.name })) },
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'time', label: 'Time', type: 'time' },
      { name: 'duration', label: 'Length (minutes)', type: 'number', min: 0 },
      { name: 'status', label: 'Status', type: 'chips', options: [{ value: 'planned', label: 'Planned' }, { value: 'done', label: 'Done' }, { value: 'skipped', label: 'Skipped' }] },
      { name: 'effort', label: 'Effort (1–10)', type: 'number', min: 0, hint: 'optional' },
      { name: 'notes', label: 'Notes', type: 'text', hint: 'sets, distance, how it felt' },
    ],
    initial: { status: 'planned', typeId: types[0]?.id, duration: types[0]?.defaultMinutes, ...w },
    danger: w.id ? { label: 'Delete', onClick: () => { const prev = remove('workouts', w.id!); if (prev) toast('Workout deleted', { label: 'Undo', onClick: () => restore('workouts', prev) }); } } : undefined,
  });
  if (v) put('workouts', { ...w, ...v });
}

function TypesDialog({ close }: { close: () => void }) {
  useVersion('workoutTypes');
  const types = [...all('workoutTypes')].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const [name, setName] = useState('');
  return (
    <Overlay onClose={close}>
      <h2>Workout types</h2>
      <p className="desc">The activities you choose from when planning.</p>
      <div className="list">
        {types.map((t) => (
          <div className="item" key={t.id} style={{ alignItems: 'center' }}>
            <div className="body"><div className="title">{t.name}</div><div className="note">{t.defaultMinutes ? `${t.defaultMinutes} min default` : ''}</div></div>
            <MoreButton items={[
              { label: 'Rename / default length', onClick: async () => { const v = await showForm({ title: 'Edit type', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'defaultMinutes', label: 'Default minutes', type: 'number', min: 0 }], initial: t }); if (v) put('workoutTypes', { id: t.id, ...v }); } },
              { label: 'Delete', danger: true, onClick: () => remove('workoutTypes', t.id) },
            ]} />
          </div>
        ))}
      </div>
      <form className="add-row" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); if (name.trim()) put('workoutTypes', { name: name.trim(), order: types.length, defaultMinutes: 30 }); setName(''); }}>
        <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} placeholder="New type, e.g. Swim" />
        <button className="btn primary">Add</button>
      </form>
      <div className="actions"><button className="btn" onClick={close}>Done</button></div>
    </Overlay>
  );
}

export default function Fitness() {
  useVersion('workouts', 'workoutTypes', 'settings');
  const [p] = useSettings('profile');
  const [fs, saveFs] = useSettings('fitness');
  const [date, setDate] = useState(today());
  const days = weekDays(date, p.weekStart);
  const t0 = today();
  const workouts = all('workouts');
  const week = workouts.filter((w) => days.includes(w.date));
  const done = week.filter((w) => w.status === 'done');
  const goal = Number(fs.weeklyGoal || 5);
  const minutes = done.reduce((a, w) => a + Number(w.duration || 0), 0);
  const activeDays = new Set(done.map((w) => w.date)).size;
  const counts = new Map<string, number>();
  for (const w of done) counts.set(w.typeId, (counts.get(w.typeId) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];

  // Week streak: consecutive weeks (ending with the last completed or current week) that met the goal.
  let streakWeeks = 0;
  for (let ws = startOfWeek(t0, p.weekStart), i = 0; i < 104; i++, ws = addDays(ws, -7)) {
    const n = workouts.filter((w) => w.status === 'done' && w.date >= ws && w.date <= addDays(ws, 6)).length;
    if (n >= goal) streakWeeks++;
    else if (i > 0) break;
  }

  const copyLastWeek = () => {
    const prev = workouts.filter((w) => w.date >= addDays(days[0], -7) && w.date < days[0]);
    if (!prev.length) return toast('Nothing logged last week');
    putMany('workouts', prev.map((w) => ({ typeId: w.typeId, date: addDays(w.date, 7), time: w.time, duration: w.duration, status: 'planned' })));
    toast(`Planned ${prev.length} workouts`);
  };

  return (
    <div className="fade-in">
      <div className="page-head">
        <WeekNav date={date} onChange={setDate} />
        <div className="right row">
          <button className="btn sm" onClick={copyLastWeek}>Copy last week</button>
          <PlusButton label="Plan workout" onClick={() => editWorkout({ date })} />
        </div>
      </div>

      <section className="card" style={{ marginBottom: 14, display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) 2fr', gap: 20, alignItems: 'center' }} data-fit-head>
        <div>
          <div className="small muted">Workouts this week</div>
          <div className="big-num">{done.length}<span style={{ fontSize: 22, color: 'var(--ink-3)' }}>/{goal}</span></div>
          <button className="link" onClick={async () => { const v = await showForm({ title: 'Weekly goal', fields: [{ name: 'weeklyGoal', label: 'Workouts per week', type: 'number', min: 1 }], initial: fs }); if (v) saveFs({ weeklyGoal: Number(v.weeklyGoal) || 5 }); }}>Goal: {goal} a week</button>
          <div className="small muted">Planned {week.filter((w) => w.status === 'done').length}/{week.length} done</div>
        </div>
        <div>
          <div className="tiles">
            <div className="tile"><div className="k">Total time</div><div className="v">{minutes ? minutesLabel(minutes) : '–'}</div></div>
            <div className="tile"><div className="k">Week streak</div><div className="v">{streakWeeks} {streakWeeks === 1 ? 'week' : 'weeks'}</div></div>
            <div className="tile"><div className="k">Active days</div><div className="v">{activeDays}/7</div></div>
            <div className="tile"><div className="k">Top activity</div><div className="v">{top ? typeName(top[0]) : '–'}</div></div>
          </div>
          <div className="bar" style={{ marginTop: 14 }}><i style={{ width: `${Math.min(100, (done.length / goal) * 100)}%`, background: 'var(--done)' }} /></div>
        </div>
      </section>

      <div className="grid grid-main-side">
        <Card title="Workout log" meta={`${week.length} this week`} action={<button className="btn sm" onClick={() => openCustom((close) => <TypesDialog close={close} />)}>Edit types</button>}>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Day</th><th>Activity</th><th>Time</th><th>Length</th><th>Notes</th><th aria-label="Done" /></tr></thead>
              <tbody>
                {days.map((d) => {
                  const ws = workouts.filter((w) => w.date === d).sort((a, b) => String(a.time ?? '').localeCompare(String(b.time ?? '')));
                  return ws.length ? ws.map((w, i) => (
                    <tr key={w.id} style={{ opacity: w.status === 'skipped' ? 0.5 : 1 }}>
                      <td>{i === 0 && <span className={d === t0 ? 'badge' : ''} style={{ fontWeight: 600 }}>{dayName(d, 'short')} {parse(d).getDate()}</span>}</td>
                      <td><button className="link" style={{ color: 'var(--ink)', fontSize: 13 }} onClick={() => editWorkout(w)}>{typeName(w.typeId)}</button><div className="small muted">{w.status === 'done' ? 'Done' : w.status === 'skipped' ? 'Skipped' : 'Planned'}</div></td>
                      <td className="num">{fmtTime(w.time, p.h24) || '—'}</td>
                      <td className="num">{w.duration ? `${w.duration} min` : '—'}</td>
                      <td className="small muted" style={{ maxWidth: 180 }}>{w.notes}</td>
                      <td><Check checked={w.status === 'done'} label={`Mark ${typeName(w.typeId)} done`} onChange={(v) => put('workouts', { id: w.id, status: v ? 'done' : 'planned' })} /></td>
                    </tr>
                  )) : (
                    <tr key={d}>
                      <td><span className={d === t0 ? 'badge' : ''} style={{ fontWeight: 600 }}>{dayName(d, 'short')} {parse(d).getDate()}</span></td>
                      <td colSpan={4} className="faint">Rest</td>
                      <td><button className="icon-btn sm" aria-label={`Plan workout on ${dayName(d)}`} onClick={() => editWorkout({ date: d })}>+</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
        <div className="stack">
          <Card title="Today’s workouts" meta={`${workouts.filter((w) => w.date === t0).length} planned`}>
            {workouts.filter((w) => w.date === t0).map((w) => (
              <div className="item" key={w.id}>
                <Check checked={w.status === 'done'} label={typeName(w.typeId)} onChange={(v) => put('workouts', { id: w.id, status: v ? 'done' : 'planned' })} />
                <span className="time">{fmtTime(w.time, p.h24)}</span>
                <div className="body"><div className="title">{typeName(w.typeId)}</div>{w.duration && <div className="note">{w.duration} min</div>}</div>
                <div className="trail"><MoreButton items={[{ label: 'Edit', onClick: () => editWorkout(w) }, { label: 'Skip', onClick: () => put('workouts', { id: w.id, status: 'skipped' }) }]} /></div>
              </div>
            ))}
            {!workouts.some((w) => w.date === t0) && <Empty>Rest day, or <button className="link" onClick={() => editWorkout({ date: t0 })}>plan something</button>.</Empty>}
          </Card>
          <TrainingDays />
        </div>
      </div>
    </div>
  );
}

function TrainingDays() {
  const [p] = useSettings('profile');
  const [month, setMonth] = useState(startOfMonth(today()));
  const t0 = today();
  const workouts = all('workouts');
  const first = startOfWeek(month, p.weekStart);
  const last = endOfMonth(month);
  const cells: string[] = [];
  for (let d = first; d <= last || cells.length % 7; d = addDays(d, 1)) cells.push(d);
  const inMonth = (w: Rec, m: string) => w.date?.startsWith(m.slice(0, 7)) && w.status === 'done';
  const doneM = workouts.filter((w) => inMonth(w, month));
  const prevM = workouts.filter((w) => inMonth(w, addMonths(month, -1)));
  const mins = doneM.reduce((a, w) => a + Number(w.duration || 0), 0);
  const delta = doneM.length - prevM.length;
  return (
    <section className="card dark">
      <header className="card-head">
        <h2>Training days</h2>
        <span className="meta" style={{ color: '#a3a3a3' }}>{monthTitle(month)}</span>
        <button className="icon-btn sm" style={{ color: '#ccc' }} aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={14} /></button>
        <button className="icon-btn sm" style={{ color: '#ccc' }} aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={14} /></button>
      </header>
      <div className="train">
        {orderedWeekdays(p.weekStart).map((d) => <span className="dow" key={d}>{WEEKDAY_SHORT[d].slice(0, 2)}</span>)}
        {cells.map((d) => {
          const ws = workouts.filter((w) => w.date === d);
          const st = ws.some((w) => w.status === 'done') ? 'done' : ws.some((w) => w.status === 'planned') ? (d < t0 ? 'missed' : 'planned') : '';
          return <span key={d} style={{ visibility: d.slice(0, 7) === month.slice(0, 7) ? 'visible' : 'hidden' }}><i className={`${st} ${d === t0 ? 'today' : ''}`} title={ws.map((w) => typeName(w.typeId)).join(', ')}>{parse(d).getDate()}</i></span>;
        })}
      </div>
      <div className="train-legend"><span className="d">Done</span><span className="p">Planned</span><span className="m">Missed</span></div>
      <div className="small" style={{ marginTop: 10, color: '#cfcfcf' }}>
        {doneM.length} workouts · {mins ? minutesLabel(mins) : '0m'} · {delta >= 0 ? '+' : ''}{delta} vs last month
      </div>
    </section>
  );
}
