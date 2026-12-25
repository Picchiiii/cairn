import { useState } from 'react';
import { Coffee, Droplets, Moon } from 'lucide-react';
import { BarChart, LineChart } from '../components/charts';
import { Card, Empty, MoreButton, Segmented, Switch, showForm } from '../components/ui';
import { WeekNav } from '../components/WeekStrip';
import { addDays, dayName, diffDays, longDate, minutesLabel, parse, shortDate, today } from '../lib/dates';
import { MOODS } from '../lib/domain';
import { navigate, useRoute } from '../lib/router';
import { useSettings } from '../lib/settings';
import { all, get, put, remove, useVersion, type Rec } from '../lib/store';

const SYMPTOMS = ['Headache', 'Cramps', 'Bloating', 'Tired', 'Anxious', 'Acne', 'Back pain', 'Cravings', 'Nausea', 'Tender'];
const FLOW = ['Spotting', 'Light', 'Medium', 'Heavy'];

const hoursBetween = (bed?: string, wake?: string) => {
  if (!bed || !wake) return null;
  const [bh, bm] = bed.split(':').map(Number);
  const [wh, wm] = wake.split(':').map(Number);
  let m = wh * 60 + wm - (bh * 60 + bm);
  if (m <= 0) m += 1440;
  return m / 60;
};

function Scale({ value, onChange, labels, label }: { value?: number | null; onChange: (v: number | null) => void; labels: string[]; label: string }) {
  return (
    <div className="scale" role="group" aria-label={label}>
      {labels.map((l, i) => <button key={l} aria-pressed={value === i} onClick={() => onChange(value === i ? null : i)}>{l}</button>)}
    </div>
  );
}

function DayCheckIn({ date }: { date: string }) {
  const [p] = useSettings('profile');
  const [h] = useSettings('health');
  const log = get('dayLogs', date) ?? ({} as Rec);
  const set = (patch: Record<string, unknown>) => put('dayLogs', { id: date, ...patch });
  const water = Number(log.water ?? 0);
  const target = Number(p.waterTarget || 8);
  const caffeine = Number(log.caffeine ?? 0);
  const symptoms: string[] = log.symptoms ?? [];
  return (
    <Card title="Check-in" meta={longDate(date)}>
      <div className="sub-h" style={{ marginTop: 0 }}><span className="row" style={{ color: 'var(--ink-2)', fontWeight: 600 }}><Droplets size={14} /> Water</span><span>{water} of {target} glasses</span></div>
      <div className="water" role="group" aria-label="Glasses of water">
        {Array.from({ length: Math.max(target, water) + 1 }, (_, i) => (
          <button key={i} className={`glass ${i < water ? 'full' : ''}`} aria-label={`${i + 1} glasses`} onClick={() => set({ water: i + 1 === water ? i : i + 1 })} />
        ))}
      </div>
      <div className="sub-h"><span className="row" style={{ color: 'var(--ink-2)', fontWeight: 600 }}><Coffee size={14} /> Caffeine</span><span>{caffeine} cup{caffeine === 1 ? '' : 's'}{caffeine > h.caffeineLimit ? ' · over your limit' : ''}</span></div>
      <div className="row">
        <button className="btn sm" onClick={() => set({ caffeine: Math.max(0, caffeine - 1) })} aria-label="One fewer">−</button>
        <div className="bar grow"><i style={{ width: `${Math.min(100, (caffeine / Math.max(1, h.caffeineLimit)) * 100)}%`, background: caffeine > h.caffeineLimit ? 'var(--danger)' : 'var(--ink)' }} /></div>
        <button className="btn sm" onClick={() => set({ caffeine: caffeine + 1 })} aria-label="One more">+</button>
      </div>
      <div className="sub-h">Mood <span>{log.mood != null ? MOODS[log.mood] : 'Not logged'}</span></div>
      <Scale value={log.mood} onChange={(v) => set({ mood: v })} labels={MOODS} label="Mood" />
      <div className="sub-h">Energy <span>{log.energy ? `${log.energy} / 5` : 'Not logged'}</span></div>
      <Scale value={log.energy ? log.energy - 1 : null} onChange={(v) => set({ energy: v == null ? null : v + 1 })} labels={['1', '2', '3', '4', '5']} label="Energy" />
      <div className="sub-h">Stress <span>{log.stress ? ['Calm', 'Mild', 'Some', 'High', 'Very high'][log.stress - 1] : 'Not logged'}</span></div>
      <Scale value={log.stress ? log.stress - 1 : null} onChange={(v) => set({ stress: v == null ? null : v + 1 })} labels={['Calm', 'Mild', 'Some', 'High', 'Max']} label="Stress" />
      <div className="sub-h">How the body feels</div>
      <div className="row wrap">
        {SYMPTOMS.map((s) => <button key={s} className="chip" aria-pressed={symptoms.includes(s)} onClick={() => set({ symptoms: symptoms.includes(s) ? symptoms.filter((x) => x !== s) : [...symptoms, s] })}>{s}</button>)}
      </div>
      <div className="grid grid-2" style={{ marginTop: 14 }}>
        <label className="field">Weight <span className="hint">optional</span>
          <input className="input" type="number" step="0.1" min="0" defaultValue={log.weight ?? ''} key={`w${date}`} onBlur={(e) => set({ weight: e.target.value ? Number(e.target.value) : null })} placeholder="kg" />
        </label>
        <label className="field">Steps <span className="hint">optional</span>
          <input className="input" type="number" min="0" defaultValue={log.steps ?? ''} key={`s${date}`} onBlur={(e) => set({ steps: e.target.value ? Number(e.target.value) : null })} placeholder="0" />
        </label>
      </div>
    </Card>
  );
}

async function editSleep(date: string, rec?: Rec) {
  const v = await showForm({
    title: `Sleep · night before ${shortDate(date)}`,
    fields: [
      { name: 'bed', label: 'Went to bed', type: 'time', required: true },
      { name: 'wake', label: 'Woke up', type: 'time', required: true },
      { name: 'quality', label: 'Quality', type: 'chips', options: ['Poor', 'Restless', 'Okay', 'Good', 'Great'].map((l, i) => ({ value: String(i + 1), label: l })) },
      { name: 'note', label: 'Note', type: 'text', hint: 'dreams, wake-ups, naps' },
    ],
    initial: rec ? { ...rec, quality: rec.quality ? String(rec.quality) : undefined } : { bed: '22:30', wake: '06:30', quality: '3' },
    danger: rec ? { label: 'Delete', onClick: () => remove('sleep', date) } : undefined,
  });
  if (v) put('sleep', { id: date, date, bed: v.bed, wake: v.wake, quality: v.quality ? Number(v.quality) : null, note: v.note ?? '', hours: hoursBetween(v.bed, v.wake) });
}

function Sleep({ date }: { date: string }) {
  const [h, saveH] = useSettings('health');
  useVersion('sleep');
  const days = Array.from({ length: 14 }, (_, i) => addDays(date, i - 13));
  const recs = days.map((d) => get('sleep', d));
  const hours = recs.map((r) => (r ? Number(r.hours ?? hoursBetween(r.bed, r.wake) ?? 0) : 0));
  const logged = hours.filter((x) => x > 0);
  const avg = logged.length ? logged.reduce((a, b) => a + b, 0) / logged.length : 0;
  const last = get('sleep', date);
  const debt = logged.reduce((a, x) => a + Math.max(0, h.sleepTarget - x), 0);
  return (
    <div className="grid grid-main-side">
      <Card title="Last 14 nights" meta={logged.length ? `avg ${minutesLabel(Math.round(avg * 60))}` : undefined} action={<button className="btn sm" onClick={() => editSleep(date, last)}><Moon size={14} /> {last ? 'Edit last night' : 'Log last night'}</button>}>
        <BarChart data={days.map((d, i) => ({ label: dayName(d, 'short').slice(0, 2), value: Math.round(hours[i] * 10) / 10, detail: shortDate(d) }))} label="Hours slept" format={(v) => `${v}h`} color="var(--series-7)" />
        <div className="tiles" style={{ marginTop: 14 }}>
          <div className="tile"><div className="k">Average</div><div className="v">{logged.length ? `${avg.toFixed(1)}h` : '–'}</div></div>
          <div className="tile"><div className="k">Target</div><div className="v">{h.sleepTarget}h</div></div>
          <div className="tile"><div className="k">Sleep debt (14d)</div><div className="v">{debt ? `${debt.toFixed(1)}h` : '0h'}</div></div>
          <div className="tile"><div className="k">Nights logged</div><div className="v">{logged.length} / 14</div></div>
        </div>
      </Card>
      <Card title="Nights">
        <div className="list">
          {days.slice().reverse().map((d) => {
            const r = get('sleep', d);
            return (
              <div className="item" key={d}>
                <span className="time">{shortDate(d)}</span>
                <div className="body">{r ? <><div className="title">{r.bed} → {r.wake} · {Number(r.hours ?? 0).toFixed(1)}h</div><div className="note">{['', 'Poor', 'Restless', 'Okay', 'Good', 'Great'][r.quality ?? 0]}{r.note ? ` · ${r.note}` : ''}</div></> : <span className="faint">Not logged</span>}</div>
                <div className="trail"><button className="btn sm ghost" onClick={() => editSleep(d, r)}>{r ? 'Edit' : 'Log'}</button></div>
              </div>
            );
          })}
        </div>
        <div className="setting" style={{ borderTop: '1px solid var(--border)', marginTop: 8 }}>
          <div className="label"><b>Sleep target</b><span>Hours per night</span></div>
          <input className="input" style={{ width: 90 }} type="number" min={4} max={12} step={0.5} defaultValue={h.sleepTarget} onBlur={(e) => saveH({ sleepTarget: Number(e.target.value) || 8 })} />
        </div>
      </Card>
    </div>
  );
}

function cycleInfo() {
  const cycles = all('cycles').filter((c) => c.start).sort((a, b) => b.start.localeCompare(a.start));
  const lengths: number[] = [];
  for (let i = 0; i < cycles.length - 1 && i < 6; i++) {
    const len = diffDays(cycles[i + 1].start, cycles[i].start);
    if (len >= 18 && len <= 45) lengths.push(len);
  }
  return { cycles, lengths };
}

function Cycle({ date }: { date: string }) {
  const [h, saveH] = useSettings('health');
  useVersion('cycles', 'dayLogs');
  const { cycles, lengths } = cycleInfo();
  const avgLen = lengths.length ? Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length) : h.cycleLength;
  const last = cycles[0];
  const ongoing = last && !last.end;
  const dayOf = last ? diffDays(last.start, date) + 1 : null;
  const next = last ? addDays(last.start, avgLen) : null;
  const ovulation = next ? addDays(next, -14) : null;
  const fertile = ovulation ? [addDays(ovulation, -5), addDays(ovulation, 1)] : null;
  const log = get('dayLogs', date) ?? ({} as Rec);
  const strip = Array.from({ length: 35 }, (_, i) => addDays(date, i - 7));
  const kindOf = (d: string) => {
    if (cycles.some((c) => d >= c.start && d <= (c.end ?? (c === last ? date : addDays(c.start, h.periodLength - 1))))) return 'period';
    if (next && d >= next && d < addDays(next, h.periodLength)) return 'predicted';
    if (fertile && d >= fertile[0] && d <= fertile[1]) return 'fertile';
    return '';
  };
  if (!h.trackCycle) return (
    <Card title="Cycle tracking">
      <p className="muted">Log periods, flow and symptoms, and see predictions for your next period and fertile window. Off by default; everything stays in your account (and encrypted if you use the vault).</p>
      <button className="btn primary" onClick={() => saveH({ trackCycle: true })}>Turn on cycle tracking</button>
    </Card>
  );
  return (
    <div className="grid grid-main-side">
      <Card title="Your cycle" meta={dayOf && dayOf > 0 ? `Day ${dayOf}` : undefined}>
        <div className="cycle-strip">
          {strip.map((d) => <div key={d} className={`cday ${kindOf(d)} ${d === date ? 'sel' : ''}`} title={`${shortDate(d)} ${kindOf(d)}`}><small>{dayName(d, 'short')[0]}</small>{parse(d).getDate()}</div>)}
        </div>
        <div className="legend-row"><span><i style={{ background: 'var(--series-8)' }} />Period</span><span><i style={{ background: 'color-mix(in srgb, var(--series-8) 35%, transparent)' }} />Predicted</span><span><i style={{ background: 'var(--series-3)' }} />Fertile window (estimate)</span></div>
        <div className="tiles" style={{ marginTop: 14 }}>
          <div className="tile"><div className="k">Next period</div><div className="v">{next ? `${shortDate(next)} · in ${Math.max(0, diffDays(date, next))}d` : '–'}</div></div>
          <div className="tile"><div className="k">Average cycle</div><div className="v">{avgLen} days</div></div>
          <div className="tile"><div className="k">Cycles logged</div><div className="v">{cycles.length}</div></div>
        </div>
        <div className="row wrap" style={{ marginTop: 14 }}>
          {ongoing
            ? <button className="btn primary" onClick={() => put('cycles', { id: last.id, end: date })}>Period ended {date === today() ? 'today' : shortDate(date)}</button>
            : <button className="btn primary" onClick={() => put('cycles', { start: date })}>Period started {date === today() ? 'today' : shortDate(date)}</button>}
        </div>
        <div className="sub-h">Flow on {shortDate(date)}</div>
        <div className="scale">{FLOW.map((f, i) => <button key={f} aria-pressed={log.flow === i} onClick={() => put('dayLogs', { id: date, flow: log.flow === i ? null : i })}>{f}</button>)}</div>
        <p className="small muted" style={{ marginTop: 14 }}>Predictions are estimates from your own history and are not a method of contraception or medical advice.</p>
      </Card>
      <Card title="History" action={<div className="row"><span className="small muted">Track</span><Switch checked={h.trackCycle} onChange={(v) => saveH({ trackCycle: v })} label="Track cycle" /></div>}>
        <div className="list">
          {cycles.slice(0, 12).map((c, i) => (
            <div className="item" key={c.id}>
              <span className="time">{shortDate(c.start)}</span>
              <div className="body"><div className="title">{c.end ? `${diffDays(c.start, c.end) + 1} days` : 'Ongoing'}</div><div className="note">{cycles[i + 1] ? `Cycle ${diffDays(cycles[i + 1].start, c.start)} days` : 'First logged'}</div></div>
              <div className="trail"><MoreButton items={[
                { label: 'Edit dates', onClick: async () => { const v = await showForm({ title: 'Edit period', fields: [{ name: 'start', label: 'Started', type: 'date', required: true }, { name: 'end', label: 'Ended', type: 'date' }], initial: c }); if (v) put('cycles', { id: c.id, start: v.start, end: v.end || null }); } },
                { label: 'Delete', danger: true, onClick: () => remove('cycles', c.id) },
              ]} /></div>
            </div>
          ))}
          {!cycles.length && <Empty>Tap “Period started” on the first day of your next period.</Empty>}
        </div>
        <div className="setting" style={{ borderTop: '1px solid var(--border)' }}>
          <div className="label"><b>Typical cycle length</b><span>Used until there’s history</span></div>
          <input className="input" style={{ width: 90 }} type="number" min={18} max={45} defaultValue={h.cycleLength} onBlur={(e) => saveH({ cycleLength: Number(e.target.value) || 28 })} />
        </div>
      </Card>
    </div>
  );
}

function Trends({ date }: { date: string }) {
  useVersion('dayLogs', 'sleep');
  const days = Array.from({ length: 30 }, (_, i) => addDays(date, i - 29));
  const line = (fn: (d: string) => number | null | undefined) => days.map((d) => ({ x: shortDate(d), y: fn(d) ?? null }));
  const mood = line((d) => { const m = get('dayLogs', d)?.mood; return m == null ? null : m + 1; });
  const energy = line((d) => get('dayLogs', d)?.energy);
  const sleep = line((d) => { const h = get('sleep', d)?.hours; return h == null ? null : Math.round(Number(h) * 10) / 10; });
  const weight = line((d) => get('dayLogs', d)?.weight);
  const water = days.map((d) => ({ label: dayName(d, 'short').slice(0, 1), value: Number(get('dayLogs', d)?.water ?? 0), detail: shortDate(d) }));
  const has = (pts: { y: number | null }[], n = 1) => pts.filter((p) => p.y != null).length >= n;
  return (
    <div className="grid grid-2">
      <Card title="Mood" meta="30 days, 1–5">{has(mood) ? <LineChart points={mood} max={5} label="Mood over 30 days" color="var(--series-1)" /> : <Empty>Log mood on the check-in to see a trend.</Empty>}</Card>
      <Card title="Energy" meta="30 days, 1–5">{has(energy) ? <LineChart points={energy} max={5} label="Energy over 30 days" color="var(--series-2)" /> : <Empty>Log energy to see a trend.</Empty>}</Card>
      <Card title="Sleep" meta="hours">{has(sleep) ? <LineChart points={sleep} label="Hours slept" format={(v) => `${v}h`} color="var(--series-7)" /> : <Empty>Log a few nights to see a trend.</Empty>}</Card>
      <Card title="Water" meta="glasses per day"><BarChart data={water} label="Water per day" color="var(--series-3)" height={150} /></Card>
      <Card title="Weight" meta="optional">{has(weight, 2) ? <LineChart points={weight} label="Weight" format={(v) => `${v} kg`} color="var(--series-4)" /> : <Empty>Add weight on a few check-ins to see a line.</Empty>}</Card>
    </div>
  );
}

export default function Health() {
  const { query } = useRoute();
  const tab = (query.get('tab') ?? 'today') as 'today' | 'sleep' | 'cycle' | 'trends';
  const [date, setDate] = useState(today());
  useVersion('dayLogs', 'sleep', 'cycles', 'settings');
  const log = get('dayLogs', date);
  const sleep = get('sleep', date);
  return (
    <div className="fade-in">
      <div className="page-head">
        <h1>Health</h1>
        <span className="sub">{[log?.water ? `${log.water} glasses` : null, sleep?.hours ? `${Number(sleep.hours).toFixed(1)}h sleep` : null, log?.mood != null ? MOODS[log.mood] : null].filter(Boolean).join(' · ') || 'How you’re doing, gently tracked.'}</span>
        <div className="right row wrap">
          <WeekNav date={date} onChange={setDate} unit="day" label={date === today() ? 'Today' : longDate(date)} />
          <Segmented label="Section" value={tab} onChange={(v) => navigate(`health?tab=${v}`)} options={[{ value: 'today', label: 'Check-in' }, { value: 'sleep', label: 'Sleep' }, { value: 'cycle', label: 'Cycle' }, { value: 'trends', label: 'Trends' }]} />
        </div>
      </div>
      {tab === 'today' && <div className="grid grid-main-side"><DayCheckIn date={date} /><QuickSleep date={date} /></div>}
      {tab === 'sleep' && <Sleep date={date} />}
      {tab === 'cycle' && <Cycle date={date} />}
      {tab === 'trends' && <Trends date={date} />}
    </div>
  );
}

function QuickSleep({ date }: { date: string }) {
  const r = get('sleep', date);
  const { cycles } = cycleInfo();
  const [h] = useSettings('health');
  return (
    <div className="stack">
      <Card title="Last night" action={<button className="btn sm" onClick={() => editSleep(date, r)}>{r ? 'Edit' : 'Log sleep'}</button>}>
        {r ? (
          <div className="row" style={{ gap: 18 }}>
            <div className="big-num" style={{ fontSize: 40, lineHeight: '44px' }}>{Number(r.hours ?? 0).toFixed(1)}h</div>
            <div className="small muted">{r.bed} → {r.wake}<br />{['', 'Poor', 'Restless', 'Okay', 'Good', 'Great'][r.quality ?? 0]} sleep</div>
          </div>
        ) : <Empty>How did you sleep? Logging takes five seconds.</Empty>}
      </Card>
      {h.trackCycle && cycles[0] && (
        <Card title="Cycle">
          <p className="muted" style={{ margin: 0 }}>Day {diffDays(cycles[0].start, date) + 1}{cycles[0].end ? '' : ' · period ongoing'}</p>
          <button className="link" onClick={() => navigate('health?tab=cycle')}>Open cycle</button>
        </Card>
      )}
      <Card title="Tip">
        <p className="small muted" style={{ margin: 0 }}>Type <kbd>w 2</kbd> in quick add (Ctrl/⌘ K) or message the Telegram bot to log water from anywhere.</p>
      </Card>
    </div>
  );
}

