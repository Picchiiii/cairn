import { useMemo, useState } from 'react';
import { BarChart, LineChart } from '../components/charts';
import { Card, Empty, Segmented } from '../components/ui';
import { addDays, addMonths, monthTitle, range, shortDate, startOfMonth, startOfWeek, today } from '../lib/dates';
import { activeHabits, activeTrackers, bestStreak, dayProgress, MOODS, streak } from '../lib/domain';
import { money } from '../lib/money';
import { useSettings } from '../lib/settings';
import { all, get, isChecked, useVersion } from '../lib/store';

export default function Insights() {
  const v = useVersion('checks', 'dayLogs', 'schedule', 'selfcareSteps', 'trackers', 'habits', 'tasks', 'expenses', 'workouts');
  const [p] = useSettings('profile');
  const [span, setSpan] = useState<'30' | '90'>('30');
  const [table, setTable] = useState(false);
  const t0 = today();
  const from = addDays(t0, -(Number(span) - 1));
  const days = range(from, t0);

  const daily = useMemo(() => days.map((d) => {
    const pr = dayProgress(d);
    const log = get('dayLogs', d);
    return { d, pct: pr.total ? pr.pct : null, mood: log?.mood ?? null, energy: log?.energy ?? null, water: log?.water ?? null, done: pr.done, total: pr.total };
  }), [v, span]);

  const tracked = daily.filter((x) => x.pct != null && x.done > 0);
  const avg = tracked.length ? Math.round(tracked.reduce((a, x) => a + (x.pct ?? 0), 0) / tracked.length) : 0;
  const best = tracked.reduce<(typeof daily)[number] | null>((b, x) => (!b || (x.pct ?? 0) > (b.pct ?? 0) ? x : b), null);
  const workouts = all('workouts').filter((w) => w.status === 'done' && w.date >= from && w.date <= t0);
  const spent = all('expenses').filter((e) => e.date >= from && e.date <= t0).reduce((a, e) => a + Number(e.amount || 0), 0);

  const habits = activeHabits();
  const trackers = activeTrackers();
  const heatDays = days.slice(-30);

  const months = Array.from({ length: 6 }, (_, i) => startOfMonth(addMonths(t0, i - 5)));
  const spendByMonth = months.map((m) => ({
    label: monthTitle(m).slice(0, 3), detail: monthTitle(m),
    value: all('expenses').filter((e) => e.date?.startsWith(m.slice(0, 7))).reduce((a, e) => a + Number(e.amount || 0), 0) + all('bills').filter((b) => isChecked('bill', b.id, m.slice(0, 7))).reduce((a, b) => a + Number(b.amount || 0), 0),
  }));
  const weeks = Array.from({ length: 12 }, (_, i) => startOfWeek(addDays(t0, (i - 11) * 7), p.weekStart));
  const workoutsByWeek = weeks.map((w) => ({ label: shortDate(w).split(' ').reverse().join(' '), detail: `Week of ${shortDate(w)}`, value: all('workouts').filter((x) => x.status === 'done' && x.date >= w && x.date <= addDays(w, 6)).length }));

  return (
    <div className="fade-in">
      <div className="page-head">
        <h1>Insights</h1>
        <span className="sub">How the last {span} days went.</span>
        <div className="right row">
          <Segmented label="Range" value={span} onChange={setSpan} options={[{ value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />
          <button className="btn sm" onClick={() => setTable(!table)}>{table ? 'Charts' : 'Table view'}</button>
        </div>
      </div>

      <section className="card" style={{ marginBottom: 14 }}>
        <div className="tiles">
          <div className="tile"><div className="k">Average day</div><div className="v">{avg}%</div></div>
          <div className="tile"><div className="k">Best day</div><div className="v">{best ? `${best.pct}% · ${shortDate(best.d)}` : '–'}</div></div>
          <div className="tile"><div className="k">Days logged</div><div className="v">{tracked.length}/{days.length}</div></div>
          <div className="tile"><div className="k">Workouts</div><div className="v">{workouts.length}</div></div>
          <div className="tile"><div className="k">Spent (expenses)</div><div className="v">{money(spent)}</div></div>
        </div>
      </section>

      {table ? (
        <Card title="Daily log">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Date</th><th>Done</th><th>Completion</th><th>Mood</th><th>Energy</th><th>Water</th></tr></thead>
              <tbody>
                {[...daily].reverse().map((x) => (
                  <tr key={x.d}><td>{shortDate(x.d)}</td><td className="num">{x.done}/{x.total}</td><td className="num">{x.pct ?? '–'}%</td><td>{x.mood != null ? MOODS[x.mood] : '–'}</td><td className="num">{x.energy ?? '–'}</td><td className="num">{x.water ?? '–'}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <div className="grid grid-2">
          <Card title="Daily completion" meta="% of everything planned">
            <LineChart points={daily.map((x) => ({ x: x.d, y: x.done > 0 ? x.pct : null }))} max={100} format={(v) => `${v}%`} label="Daily completion percentage" xLabel={shortDate} />
          </Card>
          <Card title="Mood" meta="Heavy → Bright">
            {daily.some((x) => x.mood != null)
              ? <LineChart points={daily.map((x) => ({ x: x.d, y: x.mood }))} max={4} format={(v) => MOODS[v]} label="Mood over time" xLabel={shortDate} color="var(--series-1)" />
              : <Empty>Log your mood on Today to see the pattern.</Empty>}
          </Card>
          <Card title="Energy" meta="1 → 5">
            {daily.some((x) => x.energy != null)
              ? <LineChart points={daily.map((x) => ({ x: x.d, y: x.energy }))} max={5} format={(v) => `${v}/5`} label="Energy over time" xLabel={shortDate} color="var(--series-3)" />
              : <Empty>Log your energy on Today to see the pattern.</Empty>}
          </Card>
          <Card title="Habits" meta="last 30 days">
            {habits.length ? (
              <div className="col" style={{ gap: 8 }}>
                {habits.map((h) => (
                  <div key={h.id} className="row" style={{ gap: 10 }}>
                    <span className="small ellipsis" style={{ width: 120, flex: 'none' }} title={h.name}>{h.name}</span>
                    <div className="heat grow" style={{ gridTemplateColumns: `repeat(${heatDays.length}, 1fr)` }}>
                      {heatDays.map((d) => <i key={d} className={isChecked('habit', h.id, d) ? 'on' : ''} title={`${h.name} · ${shortDate(d)}`} />)}
                    </div>
                  </div>
                ))}
              </div>
            ) : <Empty>No habits yet.</Empty>}
          </Card>
          <Card title="Streaks">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Item</th><th>Current</th><th>Best ({span}d)</th></tr></thead>
                <tbody>
                  {[...habits.map((h) => ({ kind: 'habit', x: h })), ...trackers.map((t) => ({ kind: 'tracker', x: t }))].map(({ kind, x }) => (
                    <tr key={x.id}><td>{x.name} <span className="badge">{kind}</span></td><td className="num">{streak(kind, x.id, t0)} d</td><td className="num">{bestStreak(kind, x.id, from, t0)} d</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Money out" meta="expenses + bills marked paid, 6 months">
            <BarChart data={spendByMonth} format={(v) => money(v)} label="Money spent per month" />
          </Card>
          <Card title="Workouts per week" meta="12 weeks">
            <BarChart data={workoutsByWeek} label="Completed workouts per week" color="var(--done)" />
          </Card>
        </div>
      )}
    </div>
  );
}
