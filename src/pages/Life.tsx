import { useState } from 'react';
import { Cake, Hourglass, Library, Star } from 'lucide-react';
import { Card, Empty, MoreButton, PlusButton, Segmented, showForm, toast } from '../components/ui';
import { diffDays, longDate, shortDate, today } from '../lib/dates';
import { navigate, useRoute } from '../lib/router';
import { put, remove, restore, useCollection, type Rec } from '../lib/store';

const KINDS = [
  { value: 'book', label: 'Book' }, { value: 'film', label: 'Film' }, { value: 'show', label: 'Show' },
  { value: 'podcast', label: 'Podcast' }, { value: 'game', label: 'Game' }, { value: 'other', label: 'Other' },
];
const STATUS = [{ value: 'want', label: 'Up next' }, { value: 'doing', label: 'In progress' }, { value: 'done', label: 'Finished' }];

const del = (col: 'media' | 'countdowns' | 'people', r: Rec, what: string) => {
  const prev = remove(col, r.id);
  if (prev) toast(`${what} deleted`, { label: 'Undo', onClick: () => restore(col, prev) });
};

async function editMedia(m?: Rec, kind = 'book') {
  const v = await showForm({
    title: m ? 'Edit' : 'Add to your list',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'creator', label: 'By', type: 'text', hint: 'author, director, host' },
      { name: 'kind', label: 'Type', type: 'chips', options: KINDS },
      { name: 'status', label: 'Status', type: 'chips', options: STATUS },
      { name: 'progress', label: 'Progress', type: 'text', hint: 'e.g. p. 120 / 340, S2E4, 40%' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    initial: m ?? { kind, status: 'want' },
    danger: m ? { label: 'Delete', onClick: () => del('media', m, 'Item') } : undefined,
  });
  if (v) put('media', { ...m, ...v, finishedAt: v.status === 'done' ? m?.finishedAt ?? today() : null });
}

function Stars({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <span className="stars" role="group" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} aria-label={`${n} stars`} aria-pressed={value >= n} onClick={() => onChange(value === n ? 0 : n)}><Star size={13} fill={value >= n ? 'currentColor' : 'none'} /></button>
      ))}
    </span>
  );
}

function Lists() {
  const items = useCollection('media');
  const [kind, setKind] = useState('all');
  const shown = items.filter((m) => kind === 'all' || m.kind === kind);
  const year = today().slice(0, 4);
  const doneThisYear = items.filter((m) => m.status === 'done' && String(m.finishedAt ?? '').startsWith(year));
  return (
    <div className="stack">
      <div className="row wrap between">
        <div className="row wrap">
          {[{ value: 'all', label: 'All' }, ...KINDS].map((k) => <button key={k.value} className="chip" aria-pressed={kind === k.value} onClick={() => setKind(k.value)}>{k.label}</button>)}
        </div>
        <div className="row"><span className="small muted">{doneThisYear.length} finished in {year}</span><PlusButton label="Add" onClick={() => editMedia(undefined, kind === 'all' ? 'book' : kind)} /></div>
      </div>
      <div className="grid grid-3">
        {STATUS.map((s) => {
          const col = shown.filter((m) => (m.status ?? 'want') === s.value).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
          return (
            <Card key={s.value} title={s.label} meta={col.length}>
              <div className="list">
                {col.map((m) => (
                  <div className="item" key={m.id}>
                    <div className="body">
                      <div className="title">{m.title}</div>
                      <div className="note">{[KINDS.find((k) => k.value === m.kind)?.label, m.creator, m.progress].filter(Boolean).join(' · ')}</div>
                      {m.status === 'done' && <Stars value={m.rating ?? 0} onChange={(n) => put('media', { id: m.id, rating: n })} />}
                    </div>
                    <div className="trail">
                      <MoreButton items={[
                        ...STATUS.filter((x) => x.value !== (m.status ?? 'want')).map((x) => ({ label: `Move to ${x.label}`, onClick: () => put('media', { id: m.id, status: x.value, finishedAt: x.value === 'done' ? today() : null }) })),
                        { label: 'Edit', onClick: () => editMedia(m) },
                        'divider' as const,
                        { label: 'Delete', danger: true, onClick: () => del('media', m, 'Item') },
                      ]} />
                    </div>
                  </div>
                ))}
                {!col.length && <Empty>{s.value === 'want' ? 'Books to read, films to watch…' : s.value === 'doing' ? 'Nothing in progress.' : 'Finished things land here.'}</Empty>}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

async function editCountdown(c?: Rec) {
  const v = await showForm({
    title: c ? 'Edit countdown' : 'New countdown',
    description: 'Count down to something, or count up from a day that matters (like a streak).',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true, placeholder: 'Trip to the mountains' },
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'emoji', label: 'Emoji', type: 'text', placeholder: '🏔️' },
      { name: 'mode', label: 'Count', type: 'chips', options: [{ value: 'down', label: 'Down to it' }, { value: 'up', label: 'Up since it' }] },
    ],
    initial: c ?? { mode: 'down', date: today() },
    danger: c ? { label: 'Delete', onClick: () => del('countdowns', c, 'Countdown') } : undefined,
  });
  if (v) put('countdowns', { ...c, ...v, emoji: String(v.emoji ?? '').slice(0, 4) });
}

function Countdowns() {
  const list = useCollection('countdowns');
  const t = today();
  const up = list.filter((c) => c.mode === 'up').sort((a, b) => a.date.localeCompare(b.date));
  const future = list.filter((c) => c.mode !== 'up' && c.date >= t).sort((a, b) => a.date.localeCompare(b.date));
  const past = list.filter((c) => c.mode !== 'up' && c.date < t).sort((a, b) => b.date.localeCompare(a.date));
  const Tile = ({ c }: { c: Rec }) => {
    const n = c.mode === 'up' ? diffDays(c.date, t) : diffDays(t, c.date);
    return (
      <button className="count-tile" onClick={() => editCountdown(c)}>
        <span className="count-emoji">{c.emoji || (c.mode === 'up' ? '🌱' : '⏳')}</span>
        <span className="count-num num">{Math.abs(n)}</span>
        <span className="small muted">{c.mode === 'up' ? `days since` : n === 0 ? 'today!' : n < 0 ? 'days ago' : n === 1 ? 'day to go' : 'days to go'}</span>
        <b className="ellipsis" style={{ maxWidth: '100%' }}>{c.title}</b>
        <span className="small faint">{longDate(c.date)}</span>
      </button>
    );
  };
  return (
    <div className="stack">
      <div className="row between"><span className="small muted">Tap a tile to edit it.</span><PlusButton label="New countdown" onClick={() => editCountdown()} /></div>
      {future.length + up.length ? <div className="count-grid">{[...future, ...up].map((c) => <Tile key={c.id} c={c} />)}</div> : <Card><Empty>Add a trip, a deadline, a birthday party, or a “days since” streak.</Empty></Card>}
      {past.length > 0 && <Card title="Passed"><div className="count-grid">{past.slice(0, 12).map((c) => <Tile key={c.id} c={c} />)}</div></Card>}
    </div>
  );
}

/** Next occurrence (YYYY-MM-DD) of a MM-DD or YYYY-MM-DD date, on or after today. */
function nextOccurrence(date: string, from = today()) {
  const md = date.slice(-5);
  let y = Number(from.slice(0, 4));
  let d = `${y}-${md}`;
  if (md === '02-29' && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) d = `${y}-02-28`;
  if (d < from) { y++; d = `${y}-${md === '02-29' ? '02-28' : md}`; }
  return d;
}

async function editPerson(p?: Rec) {
  const v = await showForm({
    title: p ? 'Edit' : 'Add a birthday or anniversary',
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true },
      { name: 'kind', label: 'Type', type: 'chips', options: [{ value: 'birthday', label: 'Birthday' }, { value: 'anniversary', label: 'Anniversary' }] },
      { name: 'date', label: 'Date', type: 'date', required: true, hint: 'year is optional: use any year if unknown' },
      { name: 'yearKnown', label: 'I know the year', type: 'switch' },
      { name: 'remind', label: 'Remind me on the day', type: 'switch' },
      { name: 'ideas', label: 'Gift ideas & notes', type: 'textarea' },
    ],
    initial: p ? { ...p, date: p.date.length === 5 ? `2000-${p.date}` : p.date, yearKnown: p.date.length > 5 } : { kind: 'birthday', remind: true, yearKnown: true },
    danger: p ? { label: 'Delete', onClick: () => del('people', p, 'Date') } : undefined,
  });
  if (!v) return;
  const { yearKnown, ...rest } = v;
  put('people', { ...p, ...rest, date: yearKnown ? v.date : String(v.date).slice(5) });
}

function People() {
  const list = useCollection('people');
  const t = today();
  const sorted = list.map((p) => ({ p, next: nextOccurrence(p.date, t) })).sort((a, b) => a.next.localeCompare(b.next));
  return (
    <div className="grid grid-main-side">
      <Card title="Coming up" action={<PlusButton label="Add" onClick={() => editPerson()} />}>
        <div className="list">
          {sorted.map(({ p, next }) => {
            const days = diffDays(t, next);
            const turning = p.date.length > 5 ? Number(next.slice(0, 4)) - Number(p.date.slice(0, 4)) : null;
            return (
              <div className="item" key={p.id}>
                <span className="time">{shortDate(next)}</span>
                <div className="body">
                  <div className="title">{p.kind === 'anniversary' ? '💍' : '🎂'} {p.name}{turning ? <span className="muted"> · {turning}{p.kind === 'anniversary' ? ' years' : ''}</span> : null}</div>
                  <div className="note">{days === 0 ? 'Today!' : days === 1 ? 'Tomorrow' : `in ${days} days`}{p.ideas ? ` · ${p.ideas.split('\n')[0]}` : ''}</div>
                </div>
                <div className="trail">
                  {days <= 14 && <span className={`badge ${days <= 2 ? 'warn' : ''}`}>{days === 0 ? 'today' : `${days}d`}</span>}
                  <MoreButton items={[{ label: 'Edit', onClick: () => editPerson(p) }, { label: 'Delete', danger: true, onClick: () => del('people', p, 'Date') }]} />
                </div>
              </div>
            );
          })}
          {!sorted.length && <Empty>Never miss a birthday: add the people who matter. With reminders on, you’ll get a nudge that morning.</Empty>}
        </div>
      </Card>
      <Card title="This month">
        {sorted.filter(({ next }) => next.slice(0, 7) === t.slice(0, 7)).map(({ p, next }) => <div key={p.id} className="row between" style={{ padding: '6px 0' }}><span>{p.name}</span><span className="small muted">{shortDate(next)}</span></div>)}
        {!sorted.some(({ next }) => next.slice(0, 7) === t.slice(0, 7)) && <Empty>Nothing this month.</Empty>}
      </Card>
    </div>
  );
}

export default function Life() {
  const { query } = useRoute();
  const tab = (query.get('tab') ?? 'lists') as 'lists' | 'countdowns' | 'people';
  return (
    <div className="fade-in">
      <div className="page-head">
        <h1>Lists & dates</h1>
        <span className="sub">The things you’ll want to remember.</span>
        <div className="right">
          <Segmented label="Section" value={tab} onChange={(v) => navigate(`life?tab=${v}`)} options={[
            { value: 'lists', label: <><Library size={13} /> Lists</> }, { value: 'countdowns', label: <><Hourglass size={13} /> Countdowns</> }, { value: 'people', label: <><Cake size={13} /> Birthdays</> },
          ]} />
        </div>
      </div>
      {tab === 'lists' && <Lists />}
      {tab === 'countdowns' && <Countdowns />}
      {tab === 'people' && <People />}
    </div>
  );
}
