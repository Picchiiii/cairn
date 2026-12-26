import { useEffect, useMemo, useState } from 'react';
import { Pause, Play, RotateCcw, SkipForward, Target, Flag } from 'lucide-react';
import { LocalNotifications } from '@capacitor/local-notifications';
import { BarChart } from '../components/charts';
import { Card, Check, Empty, MoreButton, PlusButton, Ring, Segmented, confirmDialog, showForm, toast } from '../components/ui';
import { WeekNav } from '../components/WeekStrip';
import { completeTask } from './Work';
import { dayName, minutesLabel, shortDate, startOfWeek, today, weekDays } from '../lib/dates';
import { activeHabits } from '../lib/domain';
import { money } from '../lib/money';
import { isNative } from '../lib/platform';
import { navigate, useRoute } from '../lib/router';
import { useSettings } from '../lib/settings';
import { all, get, isChecked, put, remove, restore, uid, useCollection, useVersion, type Rec } from '../lib/store';

// ─── Timer state (survives navigation and reloads) ─────────────────────────

type Phase = 'focus' | 'short' | 'long';
type Timer = { phase: Phase; endsAt: number | null; remaining: number; startedAt: number | null; taskId: string | null; label: string; count: number };
const KEY = 'cairn.focusTimer';
const load = (): Timer | null => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
const save = (t: Timer) => localStorage.setItem(KEY, JSON.stringify(t));
const NOTIF_ID = 424242;

function beep() {
  try {
    const ctx = new AudioContext();
    for (const [i, f] of [660, 880, 990].entries()) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.2);
    }
  } catch { /* no audio */ }
}

async function scheduleEnd(at: number, title: string) {
  if (isNative) {
    await LocalNotifications.cancel({ notifications: [{ id: NOTIF_ID }] }).catch(() => {});
    await LocalNotifications.schedule({ notifications: [{ id: NOTIF_ID, title, body: 'Tap to open Cairn.', schedule: { at: new Date(at), allowWhileIdle: true } }] }).catch(() => {});
  }
}
const cancelEnd = () => isNative && LocalNotifications.cancel({ notifications: [{ id: NOTIF_ID }] }).catch(() => {});

function FocusTimer() {
  const [cfg] = useSettings('focus');
  const mins = (p: Phase) => (p === 'focus' ? cfg.focusMin : p === 'short' ? cfg.shortMin : cfg.longMin);
  const [t, setT] = useState<Timer>(() => load() ?? { phase: 'focus', endsAt: null, remaining: mins('focus') * 60_000, startedAt: null, taskId: null, label: '', count: 0 });
  const [, tick] = useState(0);
  const tasks = useCollection('tasks').filter((x) => !x.done).sort((a, b) => String(a.date ?? '9').localeCompare(String(b.date ?? '9')));
  const { query } = useRoute();
  const update = (n: Timer) => { setT(n); save(n); };
  const left = t.endsAt ? Math.max(0, t.endsAt - Date.now()) : t.remaining;
  const total = mins(t.phase) * 60_000;

  const start = () => {
    const endsAt = Date.now() + left;
    update({ ...t, endsAt, startedAt: t.startedAt ?? Date.now() });
    scheduleEnd(endsAt, t.phase === 'focus' ? 'Focus session done. Time for a break.' : 'Break over. Ready to focus?');
  };
  const pause = () => { cancelEnd(); update({ ...t, endsAt: null, remaining: left }); };
  const reset = (phase: Phase = t.phase) => { cancelEnd(); update({ ...t, phase, endsAt: null, remaining: mins(phase) * 60_000, startedAt: null }); };

  const complete = (skipped = false) => {
    cancelEnd();
    if (t.phase === 'focus' && !skipped) {
      const minutes = Math.round((total - left) / 60_000) || mins('focus');
      put('focus', { date: today(), minutes, startedAt: t.startedAt ?? Date.now() - minutes * 60_000, endedAt: Date.now(), taskId: t.taskId, label: t.label || get('tasks', t.taskId ?? '')?.title || '' });
      if (cfg.sound) beep();
      toast(`Focused ${minutesLabel(minutes)}. Nice.`);
      if (!isNative && 'Notification' in window && Notification.permission === 'granted') new Notification('Focus session done', { body: 'Time for a break.' });
    }
    const count = t.phase === 'focus' && !skipped ? t.count + 1 : t.count;
    const next: Phase = t.phase === 'focus' ? (count % cfg.longEvery === 0 ? 'long' : 'short') : 'focus';
    const n: Timer = { ...t, phase: next, count, endsAt: null, remaining: mins(next) * 60_000, startedAt: null };
    if (cfg.autoBreak && t.phase === 'focus' && !skipped) {
      n.endsAt = Date.now() + n.remaining;
      n.startedAt = Date.now();
      scheduleEnd(n.endsAt, 'Break over. Ready to focus?');
    }
    update(n);
  };

  useEffect(() => {
    const i = setInterval(() => {
      tick((x) => x + 1);
      const cur = load();
      if (cur?.endsAt && cur.endsAt <= Date.now()) complete();
    }, 500);
    return () => clearInterval(i);
  });
  useEffect(() => { if (query.get('start') === '1' && !t.endsAt) { start(); navigate('focus'); } }, []);
  useEffect(() => { document.title = t.endsAt ? `${fmt(left)} · ${t.phase === 'focus' ? 'Focus' : 'Break'} · Cairn` : 'Cairn'; return () => { document.title = 'Cairn'; }; });

  const fmt = (ms: number) => { const s = Math.ceil(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const todays = all('focus').filter((f) => f.date === today());
  const todayMin = todays.reduce((a, f) => a + Number(f.minutes || 0), 0);

  return (
    <Card className="focus-card">
      <div className="row between wrap" style={{ gap: 10 }}>
        <Segmented label="Timer mode" value={t.phase} onChange={(p) => reset(p)} options={[{ value: 'focus', label: `Focus ${cfg.focusMin}` }, { value: 'short', label: `Short ${cfg.shortMin}` }, { value: 'long', label: `Long ${cfg.longMin}` }]} />
        <span className="small muted">{todays.length} of {cfg.dailyGoal} sessions · {minutesLabel(todayMin)} today</span>
      </div>
      <div className="focus-ring">
        <Ring pct={1 - left / total} size={240} stroke={6} color={t.phase === 'focus' ? 'var(--accent)' : 'var(--done)'} />
        <div className="focus-time">
          <span className="num">{fmt(left)}</span>
          <small>{t.phase === 'focus' ? (t.endsAt ? 'Focusing' : 'Ready to focus') : t.endsAt ? 'On a break' : 'Break'}</small>
        </div>
      </div>
      <div className="row" style={{ justifyContent: 'center', gap: 10 }}>
        <button className="icon-btn" onClick={() => reset()} aria-label="Reset"><RotateCcw size={18} /></button>
        {t.endsAt
          ? <button className="btn primary lg focus-main" onClick={pause}><Pause size={18} /> Pause</button>
          : <button className="btn primary lg focus-main" onClick={start}><Play size={18} /> {left < total ? 'Resume' : 'Start'}</button>}
        <button className="icon-btn" onClick={() => complete(t.phase === 'focus' && left > 60_000)} aria-label="Skip to next"><SkipForward size={18} /></button>
      </div>
      <div className="row wrap" style={{ marginTop: 16, gap: 8 }}>
        <select className="select grow" value={t.taskId ?? ''} onChange={(e) => update({ ...t, taskId: e.target.value || null })} aria-label="Task to focus on">
          <option value="">No task: just focus</option>
          {tasks.slice(0, 80).map((x) => <option key={x.id} value={x.id}>{x.title}{x.date ? ` · ${shortDate(x.date)}` : ''}</option>)}
        </select>
        {t.taskId && <button className="btn" onClick={() => { { const task = get('tasks', t.taskId!); if (task) completeTask(task, true); } toast('Task done ✓'); update({ ...t, taskId: null }); }}>Mark task done</button>}
      </div>
    </Card>
  );
}

function FocusStats() {
  useVersion('focus');
  const [p] = useSettings('profile');
  const days = weekDays(today(), p.weekStart);
  const sessions = all('focus');
  const data = days.map((d) => ({ label: dayName(d, 'short'), value: sessions.filter((f) => f.date === d).reduce((a, f) => a + Number(f.minutes || 0), 0) }));
  const recent = [...sessions].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)).slice(0, 6);
  return (
    <Card title="This week" meta={minutesLabel(data.reduce((a, d) => a + d.value, 0))}>
      <BarChart data={data} label="Focus minutes per day" format={(v) => minutesLabel(v)} color="var(--accent)" height={150} />
      <div className="list" style={{ marginTop: 10 }}>
        {recent.map((f) => (
          <div className="item" key={f.id}>
            <span className="time">{minutesLabel(Number(f.minutes))}</span>
            <div className="body"><div className="title ellipsis">{f.label || 'Focus session'}</div><div className="note">{shortDate(f.date)}</div></div>
            <div className="trail"><MoreButton items={[{ label: 'Delete', danger: true, onClick: () => remove('focus', f.id) }]} /></div>
          </div>
        ))}
        {!recent.length && <Empty>Finished sessions appear here.</Empty>}
      </div>
    </Card>
  );
}

// ─── Goals ──────────────────────────────────────────────────────────────────

async function editGoal(g?: Rec) {
  const v = await showForm({
    title: g ? 'Edit goal' : 'New goal',
    description: 'Something that matters over weeks or months. Break it into milestones.',
    fields: [
      { name: 'title', label: 'Goal', type: 'text', required: true, placeholder: 'Run a 10k' },
      { name: 'why', label: 'Why it matters', type: 'textarea' },
      { name: 'area', label: 'Area', type: 'select', options: ['Health', 'Work', 'Learning', 'Money', 'Relationships', 'Home', 'Creative', 'Other'].map((x) => ({ value: x, label: x })) },
      { name: 'due', label: 'Target date', type: 'date' },
      { name: 'milestonesText', label: 'Milestones', type: 'textarea', hint: 'one per line', placeholder: 'Run 3k without stopping\nRun 5k\nSign up for a race' },
    ],
    initial: g ? { ...g, milestonesText: (g.milestones ?? []).map((m: any) => m.title).join('\n') } : { area: 'Health' },
    danger: g ? { label: 'Delete', onClick: () => { const prev = remove('goals', g.id); if (prev) toast('Goal deleted', { label: 'Undo', onClick: () => restore('goals', prev) }); } } : undefined,
  });
  if (!v) return;
  const prevMs: any[] = g?.milestones ?? [];
  const milestones = String(v.milestonesText ?? '').split('\n').map((s) => s.trim()).filter(Boolean).map((title) => prevMs.find((m) => m.title === title) ?? { id: uid(), title, done: false });
  const { milestonesText: _m, ...rest } = v;
  put('goals', { ...g, ...rest, milestones, status: g?.status ?? 'active' });
}

function Goals() {
  const goals = useCollection('goals');
  const [show, setShow] = useState<'active' | 'done'>('active');
  const list = goals.filter((g) => (show === 'done' ? g.status === 'done' : g.status !== 'done')).sort((a, b) => String(a.due ?? '9').localeCompare(String(b.due ?? '9')));
  const setMs = (g: Rec, id: string, done: boolean) => {
    const milestones = (g.milestones ?? []).map((m: any) => (m.id === id ? { ...m, done } : m));
    const all = milestones.length && milestones.every((m: any) => m.done);
    put('goals', { id: g.id, milestones });
    if (all && g.status !== 'done') confirmDialog('All milestones done. Mark the goal complete?', { confirmLabel: 'Complete goal' }).then((ok) => ok && put('goals', { id: g.id, status: 'done', doneAt: Date.now() }));
  };
  return (
    <div className="stack">
      <div className="row between">
        <Segmented label="Goal filter" value={show} onChange={setShow} options={[{ value: 'active', label: 'Active' }, { value: 'done', label: 'Achieved' }]} />
        <PlusButton label="New goal" onClick={() => editGoal()} />
      </div>
      <div className="grid grid-2">
        {list.map((g) => {
          const ms: any[] = g.milestones ?? [];
          const done = ms.filter((m) => m.done).length;
          const pct = ms.length ? done / ms.length : g.status === 'done' ? 1 : 0;
          const daysLeft = g.due ? Math.round((new Date(g.due).getTime() - Date.now()) / 86_400_000) : null;
          return (
            <section className="card" key={g.id}>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <div className="ring-wrap" style={{ width: 44, height: 44 }}><Ring pct={pct} size={44} stroke={3.5} color="var(--done)" /><span>{Math.round(pct * 100)}</span></div>
                <div className="grow">
                  <b style={{ fontSize: 15 }}>{g.title}</b>
                  <div className="small muted">{[g.area, g.due ? (daysLeft! >= 0 ? `${daysLeft} days left` : `${-daysLeft!} days past target`) : null].filter(Boolean).join(' · ')}</div>
                </div>
                <MoreButton items={[
                  { label: 'Edit', onClick: () => editGoal(g) },
                  { label: g.status === 'done' ? 'Reopen' : 'Mark achieved', onClick: () => put('goals', { id: g.id, status: g.status === 'done' ? 'active' : 'done', doneAt: Date.now() }) },
                  'divider',
                  { label: 'Delete', danger: true, onClick: () => { const prev = remove('goals', g.id); if (prev) toast('Goal deleted', { label: 'Undo', onClick: () => restore('goals', prev) }); } },
                ]} />
              </div>
              {g.why && <p className="small muted" style={{ margin: '10px 0 0' }}>{g.why}</p>}
              <div className="list" style={{ marginTop: 8 }}>
                {ms.map((m) => (
                  <div className="item" key={m.id} style={{ minHeight: 34, padding: '6px 2px' }}>
                    <Check checked={m.done} onChange={(v) => setMs(g, m.id, v)} label={m.title} square />
                    <div className={`body ${m.done ? 'strike' : ''}`}>{m.title}</div>
                  </div>
                ))}
              </div>
              <button className="add-step" onClick={async () => {
                const v = await showForm({ title: 'Add milestone', fields: [{ name: 'title', label: 'Milestone', type: 'text', required: true }] });
                if (v?.title) put('goals', { id: g.id, milestones: [...ms, { id: uid(), title: v.title, done: false }] });
              }}><Flag size={13} /> Add milestone</button>
            </section>
          );
        })}
      </div>
      {!list.length && <Card><Empty>{show === 'active' ? <>No active goals. Add one, like <b>“Read 12 books this year”</b>, and break it into milestones.</> : 'Achieved goals show up here.'}</Empty></Card>}
    </div>
  );
}

// ─── Weekly review ──────────────────────────────────────────────────────────

function Review() {
  const [p] = useSettings('profile');
  const [date, setDate] = useState(today());
  const ws = startOfWeek(date, p.weekStart);
  const days = weekDays(ws, p.weekStart);
  useVersion('reviews', 'tasks', 'focus', 'checks', 'habits', 'workouts', 'expenses', 'dayLogs', 'journal');
  const rec = get('reviews', ws) ?? ({} as Rec);
  const stats = useMemo(() => {
    const inWeek = (d?: string) => Boolean(d && d >= days[0] && d <= days[6]);
    const tasksDone = all('tasks').filter((t) => t.done && (inWeek(t.date) || (t.doneAt && inWeek(new Date(t.doneAt).toISOString().slice(0, 10))))).length;
    const focusMin = all('focus').filter((f) => inWeek(f.date)).reduce((a, f) => a + Number(f.minutes || 0), 0);
    const habits = activeHabits();
    const possible = habits.length * 7;
    const hits = habits.reduce((a, h) => a + days.filter((d) => isChecked('habit', h.id, d)).length, 0);
    const workouts = all('workouts').filter((w) => inWeek(w.date) && w.status === 'done').length;
    const spent = all('expenses').filter((e) => inWeek(e.date)).reduce((a, e) => a + Number(e.amount || 0), 0);
    const moods = days.map((d) => get('dayLogs', d)?.mood).filter((m) => m != null) as number[];
    const journaled = days.filter((d) => get('journal', d)?.text).length;
    return { tasksDone, focusMin, habitPct: possible ? Math.round((hits / possible) * 100) : null, workouts, spent, mood: moods.length ? (moods.reduce((a, b) => a + b, 0) / moods.length + 1).toFixed(1) : null, journaled };
  }, [ws, rec.updatedAt]);
  const field = (k: string, label: string, ph: string) => (
    <label className="field" key={k}>
      {label}
      <textarea className="textarea" defaultValue={rec[k] ?? ''} placeholder={ph} key={`${ws}-${k}`} onBlur={(e) => e.target.value !== (rec[k] ?? '') && put('reviews', { id: ws, week: ws, [k]: e.target.value })} />
    </label>
  );
  return (
    <div className="grid grid-main-side">
      <Card title="Reflect" action={<WeekNav date={date} onChange={setDate} />}>
        <div className="col" style={{ gap: 14 }}>
          {field('wins', 'What went well?', 'Small wins count.')}
          {field('hard', 'What was hard?', 'No judgement, just notes.')}
          {field('learned', 'What did you learn?', '')}
          {field('next', 'One focus for next week', '')}
          <div className="field">
            <span>How was the week?</span>
            <div className="scale">{[1, 2, 3, 4, 5].map((n) => <button key={n} aria-pressed={rec.rating === n} onClick={() => put('reviews', { id: ws, week: ws, rating: rec.rating === n ? null : n })}>{['Rough', 'Meh', 'Okay', 'Good', 'Great'][n - 1]}</button>)}</div>
          </div>
        </div>
      </Card>
      <Card title="The week in numbers" meta={`${shortDate(days[0])} - ${shortDate(days[6])}`}>
        <div className="tiles">
          <div className="tile"><div className="k">Tasks done</div><div className="v">{stats.tasksDone}</div></div>
          <div className="tile"><div className="k">Focus</div><div className="v">{minutesLabel(stats.focusMin)}</div></div>
          <div className="tile"><div className="k">Habits</div><div className="v">{stats.habitPct == null ? '-' : `${stats.habitPct}%`}</div></div>
          <div className="tile"><div className="k">Workouts</div><div className="v">{stats.workouts}</div></div>
          <div className="tile"><div className="k">Spent</div><div className="v">{money(stats.spent)}</div></div>
          <div className="tile"><div className="k">Mood</div><div className="v">{stats.mood ? `${stats.mood} / 5` : '-'}</div></div>
          <div className="tile"><div className="k">Journal days</div><div className="v">{stats.journaled} / 7</div></div>
        </div>
        <p className="small muted" style={{ marginTop: 14 }}>Reviews are saved per week. Looking back every Sunday is the easiest way to steer.</p>
        <div className="list">
          {all('reviews').filter((r) => r.id !== ws).sort((a, b) => b.id.localeCompare(a.id)).slice(0, 5).map((r) => (
            <button key={r.id} className="item" style={{ textAlign: 'left', width: '100%' }} onClick={() => setDate(r.id)}>
              <span className="time">{shortDate(r.id)}</span>
              <div className="body"><div className="title ellipsis">{r.next || r.wins || 'Review'}</div></div>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}

export default function Focus() {
  const { query } = useRoute();
  const tab = (query.get('tab') ?? 'timer') as 'timer' | 'goals' | 'review';
  useVersion('focus', 'goals');
  const activeGoals = all('goals').filter((g) => g.status !== 'done').length;
  return (
    <div className="fade-in">
      <div className="page-head">
        <h1>Focus & goals</h1>
        <span className="sub">{activeGoals ? `${activeGoals} active goal${activeGoals === 1 ? '' : 's'}` : 'Deep work, one block at a time.'}</span>
        <div className="right">
          <Segmented label="Section" value={tab} onChange={(v) => navigate(`focus?tab=${v}`)} options={[{ value: 'timer', label: <><Target size={13} /> Timer</> }, { value: 'goals', label: 'Goals' }, { value: 'review', label: 'Weekly review' }]} />
        </div>
      </div>
      {tab === 'timer' && <div className="grid grid-main-side"><FocusTimer /><FocusStats /></div>}
      {tab === 'goals' && <Goals />}
      {tab === 'review' && <Review />}
    </div>
  );
}

