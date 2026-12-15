import { useState } from 'react';
import { ChevronLeft, ChevronRight, Star } from 'lucide-react';
import { Card, Empty, MoreButton, PlusButton, showForm, toast } from '../components/ui';
import { addDays, addMonths, fmtTime, longDate, monthTitle, orderedWeekdays, parse, shortDate, startOfMonth, startOfWeek, today, WEEKDAY_SHORT, endOfMonth } from '../lib/dates';
import { billDueDate } from '../lib/domain';
import { money } from '../lib/money';
import { navigate } from '../lib/router';
import { useSettings } from '../lib/settings';
import { all, put, remove, restore, useVersion, type Rec } from '../lib/store';
import { editTask } from './Work';

export async function editEvent(e?: Partial<Rec>) {
  if (e?.readonly) return toast(`Imported from “${e.feedName ?? 'a calendar feed'}”: edit it there.`);
  const v = await showForm({
    title: e?.id ? 'Edit event' : 'New event',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'allDay', label: 'All day', type: 'switch' },
      { name: 'start', label: 'Starts', type: 'time' },
      { name: 'end', label: 'Ends', type: 'time' },
      { name: 'location', label: 'Where', type: 'text', hint: 'optional' },
      { name: 'highlight', label: 'Highlight of the month', type: 'switch' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    initial: { allDay: !e?.start, ...e },
    danger: e?.id ? { label: 'Delete', onClick: () => { const prev = remove('events', e.id!); if (prev) toast('Event deleted', { label: 'Undo', onClick: () => restore('events', prev) }); } } : undefined,
  });
  if (v) put('events', { ...e, ...v, start: v.allDay ? null : v.start || null, end: v.allDay ? null : v.end || null });
}

type Entry = { id: string; kind: 'event' | 'task' | 'bill' | 'workout'; title: string; time?: string | null; rec?: Rec; color?: string };

function entriesFor(date: string): Entry[] {
  const out: Entry[] = [];
  for (const e of all('events')) if (e.date === date) out.push({ id: e.id, kind: 'event', title: e.title, time: e.allDay ? null : e.start, rec: e, color: e.color ?? undefined });
  for (const t of all('tasks')) if (t.date === date && !t.done) out.push({ id: t.id, kind: 'task', title: t.title, time: t.time, rec: t });
  for (const b of all('bills')) if (b.active !== false && billDueDate(b.dueDay, date.slice(0, 7)) === date) out.push({ id: b.id, kind: 'bill', title: `${b.name} · ${money(b.amount)}`, rec: b });
  for (const w of all('workouts')) if (w.date === date) out.push({ id: w.id, kind: 'workout', title: all('workoutTypes').find((x) => x.id === w.typeId)?.name ?? 'Workout', time: w.time, rec: w });
  return out.sort((a, b) => String(a.time ?? '').localeCompare(String(b.time ?? '')));
}

export default function Calendar() {
  useVersion('events', 'tasks', 'bills', 'workouts', 'workoutTypes');
  const [p] = useSettings('profile');
  const [month, setMonth] = useState(startOfMonth(today()));
  const [sel, setSel] = useState(today());
  const t0 = today();
  const first = startOfWeek(month, p.weekStart);
  const last = endOfMonth(month);
  const cells: string[] = [];
  for (let d = first; d <= last || cells.length % 7; d = addDays(d, 1)) cells.push(d);
  const monthEvents = all('events').filter((e) => e.date?.startsWith(month.slice(0, 7))).sort((a, b) => (a.date + (a.start ?? '')).localeCompare(b.date + (b.start ?? '')));
  const highlights = monthEvents.filter((e) => e.highlight);
  const selEntries = entriesFor(sel);

  return (
    <div className="fade-in">
      <div className="page-head">
        <h1>{monthTitle(month)}</h1>
        <div className="row">
          <button className="icon-btn" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={16} /></button>
          <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={16} /></button>
          <button className="btn sm" onClick={() => { setMonth(startOfMonth(t0)); setSel(t0); }}>This month</button>
        </div>
        <div className="right row">
          <button className="btn sm ghost" onClick={() => navigate('settings?tab=integrations')}>Connect calendars</button>
          <PlusButton label="New event" onClick={() => editEvent({ date: sel })} />
        </div>
      </div>

      <div className="grid grid-cal">
        <section className="card" style={{ padding: 12 }}>
          <div className="month" role="grid" aria-label={monthTitle(month)}>
            {orderedWeekdays(p.weekStart).map((d) => <div className="dow" key={d}>{WEEKDAY_SHORT[d]}</div>)}
            {cells.map((d) => {
              const ents = entriesFor(d);
              return (
                <button
                  key={d} role="gridcell" aria-selected={d === sel}
                  className={`mcell ${d.slice(0, 7) !== month.slice(0, 7) ? 'out' : ''} ${d === t0 ? 'today' : ''} ${d === sel ? 'sel' : ''}`}
                  onClick={() => setSel(d)} onDoubleClick={() => editEvent({ date: d })}
                  aria-label={`${longDate(d)}, ${ents.length} items`}
                >
                  <span className="dn">{parse(d).getDate()}</span>
                  {ents.slice(0, 3).map((e) => (
                    <span key={e.kind + e.id} className={`ev ${e.kind === 'task' ? 'task' : e.kind === 'bill' ? 'bill' : ''} ${e.rec?.source === 'feed' ? 'feed' : ''}`} style={e.color ? ({ ['--feed' as any]: e.color }) : undefined}>
                      {e.rec?.highlight ? '★ ' : ''}{e.time ? fmtTime(e.time, p.h24).replace(' ', '') + ' ' : ''}{e.title}
                    </span>
                  ))}
                  {ents.length > 3 && <span className="small faint">+{ents.length - 3} more</span>}
                  {ents.length > 0 && <span className="dots">{ents.slice(0, 4).map((e) => <i key={e.kind + e.id} />)}</span>}
                </button>
              );
            })}
          </div>
        </section>

        <div className="stack">
          <Card title={longDate(sel)} action={<PlusButton label="Add event on this day" onClick={() => editEvent({ date: sel })} />}>
            {selEntries.length ? (
              <div className="list">
                {selEntries.map((e) => (
                  <div className="item" key={e.kind + e.id}>
                    <span className="time" style={{ width: 54 }}>{e.time ? fmtTime(e.time, p.h24) : 'All day'}</span>
                    <div className="body">
                      <div className="title">{e.title}</div>
                      <div className="note">{e.kind === 'event' ? e.rec?.location || (e.rec?.source === 'feed' ? e.rec.feedName : 'Event') : e.kind === 'task' ? 'Task' : e.kind === 'bill' ? 'Bill due' : 'Workout'}</div>
                    </div>
                    <div className="trail">
                      {e.kind === 'event' && <MoreButton items={[{ label: e.rec?.readonly ? 'Imported (read-only)' : 'Edit', onClick: () => editEvent(e.rec) }, { label: e.rec?.highlight ? 'Remove highlight' : 'Mark as highlight', onClick: () => !e.rec?.readonly && put('events', { id: e.id, highlight: !e.rec?.highlight }) }]} />}
                      {e.kind === 'task' && <MoreButton items={[{ label: 'Edit task', onClick: () => editTask(e.rec) }]} />}
                    </div>
                  </div>
                ))}
              </div>
            ) : <Empty>Free day. Double-click a date to add an event.</Empty>}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn sm" onClick={() => editTask({ date: sel })}>+ Task</button>
              <button className="btn sm" onClick={() => editEvent({ date: sel })}>+ Event</button>
            </div>
          </Card>
          <Card title="This month’s highlights" meta={highlights.length ? undefined : `${monthEvents.length} events`}>
            {(highlights.length ? highlights : monthEvents).slice(0, 8).map((e) => (
              <button key={e.id} className="item" style={{ width: '100%', textAlign: 'left' }} onClick={() => { setSel(e.date); }}>
                <span className="time" style={{ width: 54 }}>{shortDate(e.date)}</span>
                <span className="body"><span className="title">{e.highlight && <Star size={12} style={{ marginRight: 4 }} />}{e.title}</span></span>
              </button>
            ))}
            {!monthEvents.length && <Empty>No events this month yet. Mark special ones as highlights to collect them here.</Empty>}
          </Card>
        </div>
      </div>
    </div>
  );
}
