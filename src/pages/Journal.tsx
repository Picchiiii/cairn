import { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Search, Shuffle, X } from 'lucide-react';
import { Card, Empty, Segmented, toast } from '../components/ui';
import { WeekNav } from '../components/WeekStrip';
import { addDays, addMonths, dayName, longDate, monthTitle, parse, shortDate, startOfMonth, today, daysInMonth } from '../lib/dates';
import { MOODS } from '../lib/domain';
import { navigate, useRoute } from '../lib/router';
import { useSettings } from '../lib/settings';
import { all, get, put, useVersion, type Rec } from '../lib/store';

const PROMPTS = [
  'What made today feel like yours?', 'What are you carrying that you could set down?', 'Who made your day a little better?',
  'What did you notice for the first time today?', 'What would make tomorrow 1% easier?', 'When did you feel most like yourself?',
  'What are you looking forward to?', 'What drained you, and what refilled you?', 'What did you learn, about anything?',
  'What do you want to remember about this week?', 'What’s one kind thing you did for yourself?', 'What’s on your mind right now?',
  'What went better than expected?', 'If today had a title, what would it be?', 'What are you avoiding, and why?',
  'What would you tell yourself a year ago?', 'What small thing brought you joy?', 'What are you proud of lately?',
  'Where did your time go today?', 'What does rest look like for you this week?', 'What’s a worry you can let the night keep?',
];
const promptFor = (date: string, shift = 0) => PROMPTS[(Math.floor(parse(date).getTime() / 86_400_000) + shift) % PROMPTS.length];

const MAX_PHOTOS = 4;
/** Downscales a picture to a JPEG data URL small enough to sync comfortably. */
async function compress(file: File, max = 1280, quality = 0.72): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

function streakOf(date: string) {
  let d = get('journal', date)?.text ? date : addDays(date, -1);
  let n = 0;
  while (get('journal', d)?.text && n < 3650) { n++; d = addDays(d, -1); }
  return n;
}

function Entry({ date }: { date: string }) {
  const [cfg] = useSettings('journal');
  const rec = get('journal', date) ?? ({} as Rec);
  const log = get('dayLogs', date) ?? ({} as Rec);
  const [shift, setShift] = useState(0);
  const [text, setText] = useState<string>(rec.text ?? '');
  const latest = useRef(text);
  const dirty = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const prompt = rec.prompt ?? promptFor(date, shift);
  const save = (patch: Record<string, unknown>) => put('journal', { id: date, date, ...patch });
  const flush = () => {
    if (!dirty.current) return;
    dirty.current = false;
    save({ text: latest.current, prompt: latest.current ? prompt : rec.prompt ?? null, words: latest.current.trim().split(/\s+/).filter(Boolean).length });
  };
  useEffect(() => {
    const t = setTimeout(flush, 900);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => () => flush(), []);
  const gratitude: string[] = rec.gratitude ?? ['', '', ''];
  const photos: string[] = rec.photos ?? [];
  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = MAX_PHOTOS - photos.length;
    const list = await Promise.all([...files].slice(0, room).map((f) => compress(f).catch(() => null)));
    const next = [...photos, ...list.filter(Boolean) as string[]];
    if (JSON.stringify(next).length > 1_300_000) { toast('Those photos are too large together. Try fewer.'); return; }
    save({ photos: next });
    if (files.length > room) toast(`Up to ${MAX_PHOTOS} photos per day`);
  };
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return (
    <Card className="journal-card">
      {cfg.prompts && (
        <div className="prompt">
          <span className="small faint">Prompt</span>
          <p>{prompt}</p>
          {!rec.prompt && <button className="icon-btn sm" onClick={() => setShift((x) => x + 1)} aria-label="Another prompt" title="Another prompt"><Shuffle size={14} /></button>}
        </div>
      )}
      <textarea
        className="journal-text" value={text} placeholder="Write freely. It saves as you type." aria-label={`Journal for ${longDate(date)}`}
        onChange={(e) => { setText(e.target.value); latest.current = e.target.value; dirty.current = true; }} onBlur={flush}
      />
      <div className="row between small faint"><span>{words} words</span><span>Saved on this device · syncs automatically</span></div>
      {cfg.gratitude && (
        <>
          <div className="sub-h">Three good things</div>
          <div className="col" style={{ gap: 6 }}>
            {[0, 1, 2].map((i) => (
              <input key={`${date}-${i}`} className="input" defaultValue={gratitude[i] ?? ''} placeholder={['Something that made you smile', 'Someone you’re thankful for', 'A small win'][i]}
                onBlur={(e) => { const g = [...gratitude]; g[i] = e.target.value; if (g[i] !== (gratitude[i] ?? '')) save({ gratitude: g }); }} aria-label={`Good thing ${i + 1}`} />
            ))}
          </div>
        </>
      )}
      <div className="sub-h">Mood <span>{log.mood != null ? MOODS[log.mood] : 'Not logged'}</span></div>
      <div className="scale">{MOODS.map((m, i) => <button key={m} aria-pressed={log.mood === i} onClick={() => put('dayLogs', { id: date, mood: log.mood === i ? null : i })}>{m}</button>)}</div>
      <div className="sub-h">Photos <span>{photos.length} / {MAX_PHOTOS}</span></div>
      <div className="photo-row">
        {photos.map((src, i) => (
          <figure key={i} className="photo">
            <img src={src} alt={`Photo ${i + 1} from ${shortDate(date)}`} />
            <button className="icon-btn sm" aria-label="Remove photo" onClick={() => save({ photos: photos.filter((_, j) => j !== i) })}><X size={13} /></button>
          </figure>
        ))}
        {photos.length < MAX_PHOTOS && (
          <button className="photo add" onClick={() => fileRef.current?.click()} aria-label="Add photos"><ImagePlus size={18} /></button>
        )}
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
      </div>
    </Card>
  );
}

function MonthDots({ date, onPick }: { date: string; onPick: (d: string) => void }) {
  const [m, setM] = useState(startOfMonth(date));
  const first = parse(m).getDay();
  const n = daysInMonth(m);
  const [p] = useSettings('profile');
  const lead = (first - p.weekStart + 7) % 7;
  return (
    <Card title={monthTitle(m)} action={<div className="row"><button className="btn sm ghost" onClick={() => setM(addMonths(m, -1))} aria-label="Previous month">‹</button><button className="btn sm ghost" onClick={() => setM(addMonths(m, 1))} aria-label="Next month">›</button></div>}>
      <div className="jgrid">
        {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
        {Array.from({ length: n }, (_, i) => {
          const d = `${m.slice(0, 8)}${String(i + 1).padStart(2, '0')}`;
          const j = get('journal', d);
          const level = !j?.text ? 0 : (j.words ?? 0) > 250 ? 3 : (j.words ?? 0) > 80 ? 2 : 1;
          return <button key={d} className={`jday l${level} ${d === date ? 'sel' : ''} ${d === today() ? 'today' : ''}`} onClick={() => onPick(d)} aria-label={`${longDate(d)}${j?.text ? ', has an entry' : ''}`}>{i + 1}</button>;
        })}
      </div>
    </Card>
  );
}

function OnThisDay({ date, onPick }: { date: string; onPick: (d: string) => void }) {
  const items = [addMonths(date, -1), addMonths(date, -6), addMonths(date, -12), addMonths(date, -24)].map((d) => ({ d, j: get('journal', d) })).filter((x) => x.j?.text);
  if (!items.length) return null;
  return (
    <Card title="On this day">
      {items.map(({ d, j }) => (
        <button key={d} className="memory" onClick={() => onPick(d)}>
          <span className="small faint">{longDate(d)}</span>
          <span className="clamp3">{j!.text}</span>
        </button>
      ))}
    </Card>
  );
}

function SearchView({ onPick }: { onPick: (d: string) => void }) {
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = all('journal').filter((j) => j.text || j.gratitude?.some(Boolean));
    return (s ? list.filter((j) => `${j.text ?? ''} ${(j.gratitude ?? []).join(' ')}`.toLowerCase().includes(s)) : list).sort((a, b) => b.id.localeCompare(a.id)).slice(0, 60);
  }, [q]);
  return (
    <Card>
      <div className="row" style={{ marginBottom: 10 }}><Search size={16} className="muted" /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your journal" autoFocus aria-label="Search journal" /></div>
      <div className="list">
        {results.map((j) => (
          <button key={j.id} className="memory" onClick={() => onPick(j.id)}>
            <span className="small faint">{longDate(j.id)}{j.words ? ` · ${j.words} words` : ''}</span>
            <span className="clamp3">{j.text || (j.gratitude ?? []).filter(Boolean).join(' · ')}</span>
          </button>
        ))}
        {!results.length && <Empty>{q ? 'No entries match.' : 'Your entries will appear here.'}</Empty>}
      </div>
    </Card>
  );
}

export default function Journal() {
  const { query } = useRoute();
  const [date, setDate] = useState(query.get('date') ?? today());
  const [view, setView] = useState<'write' | 'search'>('write');
  useVersion('journal', 'dayLogs');
  const total = all('journal').filter((j) => j.text).length;
  const streak = streakOf(today());
  const pick = (d: string) => { setDate(d); setView('write'); navigate(`journal?date=${d}`); };
  return (
    <div className="fade-in">
      <div className="page-head">
        <h1>Journal</h1>
        <span className="sub">{streak ? `${streak}-day streak · ` : ''}{total} entr{total === 1 ? 'y' : 'ies'}</span>
        <div className="right row wrap">
          {view === 'write' && <WeekNav date={date} onChange={pick} unit="day" label={date === today() ? `Today · ${dayName(date)}` : longDate(date)} />}
          <Segmented label="View" value={view} onChange={setView} options={[{ value: 'write', label: 'Write' }, { value: 'search', label: 'Search' }]} />
        </div>
      </div>
      {view === 'search' ? <SearchView onPick={pick} /> : (
        <div className="grid grid-main-side">
          <Entry key={date} date={date} />
          <div className="stack">
            <MonthDots date={date} onPick={pick} />
            <OnThisDay date={date} onPick={pick} />
          </div>
        </div>
      )}
    </div>
  );
}
