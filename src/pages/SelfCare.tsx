import { useState } from 'react';
import { ArrowLeftRight, Pencil } from 'lucide-react';
import { Card, Check, Empty, MoreButton, PlusButton, Segmented, confirmDialog, openCustom, Overlay, showForm, toast } from '../components/ui';
import { addDays, orderedWeekdays, shortDate, startOfWeek, today, weekday, WEEKDAY_LONG, WEEKDAY_SHORT, diffDays } from '../lib/dates';
import { SECTIONS, stepsFor } from '../lib/domain';
import { money } from '../lib/money';
import { seedSelfcareSteps } from '../lib/seed';
import { useSettings } from '../lib/settings';
import { all, get, isChecked, put, remove, restore, toggleCheck, useCollection, useVersion, type Rec } from '../lib/store';

const CATS = ['Cleanser', 'Toner', 'Serum', 'Treatment', 'Eye', 'Moisturiser', 'SPF', 'Mask', 'Hair', 'Body', 'Tool', 'Other'];
const STATUS = [
  { value: 'in-use', label: 'In use' },
  { value: 'backup', label: 'Backup' },
  { value: 'wishlist', label: 'Wishlist' },
  { value: 'finished', label: 'Finished' },
];

const expiry = (p: Rec): string | null => {
  if (p.expiresAt) return p.expiresAt;
  if (p.openedAt && p.paoMonths) {
    const d = new Date(p.openedAt + 'T12:00:00');
    d.setMonth(d.getMonth() + Number(p.paoMonths));
    return d.toISOString().slice(0, 10);
  }
  return null;
};

export default function SelfCare() {
  const products = useCollection('products');
  const [tab, setTab] = useState<'routine' | 'products'>('routine');
  return (
    <div className="fade-in">
      <div className="page-head" style={{ justifyContent: 'center' }}>
        <Segmented label="Self-care view" value={tab} onChange={setTab} options={[{ value: 'routine', label: 'Routine' }, { value: 'products', label: <>Products <span className="faint">{products.filter((p) => p.status !== 'finished').length}</span></> }]} />
      </div>
      {tab === 'routine' ? <Routine /> : <Products />}
    </div>
  );
}

async function editStep(s: Partial<Rec>) {
  const products = all('products').filter((p) => p.status !== 'finished');
  const v = await showForm({
    title: s.id ? 'Edit step' : 'Add step',
    fields: [
      { name: 'title', label: 'Step or product', type: 'text', required: true },
      { name: 'note', label: 'How', type: 'text', hint: 'e.g. “2–3 drops, dry skin”' },
      { name: 'tag', label: 'Tag', type: 'text', hint: 'optional, e.g. Retinol' },
      { name: 'section', label: 'Part of routine', type: 'chips', options: SECTIONS.map((x) => ({ value: x.key, label: x.label })) },
      { name: 'days', label: 'On these days', type: 'days' },
      ...(products.length ? [{ name: 'productId', label: 'Linked product', type: 'select' as const, options: [{ value: '', label: 'None' }, ...products.map((p) => ({ value: p.id, label: `${p.brand ? p.brand + ' ' : ''}${p.name}` }))] }] : []),
    ],
    initial: { days: [0, 1, 2, 3, 4, 5, 6], section: 'morning', ...s },
    danger: s.id ? { label: 'Delete step', onClick: () => { const prev = remove('selfcareSteps', s.id!); if (prev) toast('Step deleted', { label: 'Undo', onClick: () => restore('selfcareSteps', prev) }); } } : undefined,
  });
  if (v) put('selfcareSteps', { ...s, ...v, order: s.order ?? all('selfcareSteps').length });
}

function swapProduct(step: Rec) {
  openCustom((close) => <SwapDialog step={step} close={close} />);
}

function SwapDialog({ step, close }: { step: Rec; close: () => void }) {
  const products = all('products').filter((p) => p.status !== 'finished' && p.status !== 'wishlist');
  return (
    <Overlay onClose={close}>
      <h2>Swap product</h2>
      <p className="desc">Replace “{step.title}” with something from your shelf.</p>
      <div className="list">
        {products.map((p) => (
          <button key={p.id} className="item" style={{ width: '100%', textAlign: 'left' }} onClick={() => { put('selfcareSteps', { id: step.id, productId: p.id, title: `${p.brand ? p.brand + ' ' : ''}${p.name}` }); close(); }}>
            <div className="body"><div className="title">{p.brand} {p.name}</div><div className="note">{p.category}</div></div>
          </button>
        ))}
        {!products.length && <Empty>Add products in the Products tab first.</Empty>}
      </div>
    </Overlay>
  );
}

function Routine() {
  useVersion('selfcareSteps', 'selfcareDays', 'checks', 'products');
  const [p] = useSettings('profile');
  const [wd, setWd] = useState(weekday(today()));
  // The date in the current week that matches the selected weekday: that's the one we tick for.
  const date = addDays(startOfWeek(today(), p.weekStart), (wd - p.weekStart + 7) % 7);
  const dayName = get('selfcareDays', String(wd))?.name ?? '';
  const t0 = today();

  return (
    <>
      <div className="page-head">
        <h1>{WEEKDAY_LONG[wd]}</h1>
        <span className="sub">{dayName}</span>
        <button className="btn sm" onClick={async () => {
          const v = await showForm({ title: `Rename ${WEEKDAY_LONG[wd]}`, description: 'Give the day a routine name, e.g. “Retinol night” or “Wash day”.', fields: [{ name: 'name', label: 'Name', type: 'text' }], initial: { name: dayName } });
          if (v) put('selfcareDays', { id: String(wd), name: v.name });
        }}><Pencil size={12} /> Rename day</button>
        {date !== t0 && <span className="badge">{diffDays(t0, date) > 0 ? `Upcoming: ${shortDate(date)}` : `Past: ${shortDate(date)}`}</span>}
      </div>
      <div className="day-pills" role="group" aria-label="Weekday">
        {orderedWeekdays(p.weekStart).map((d) => (
          <button key={d} className="day-pill" aria-pressed={d === wd} onClick={() => setWd(d)}>
            <b>{WEEKDAY_SHORT[d]}</b>
            <small>{get('selfcareDays', String(d))?.name || '—'}</small>
          </button>
        ))}
      </div>
      <div className="grid grid-3">
        {SECTIONS.map((sec) => {
          const steps = stepsFor(date, sec.key);
          const done = steps.filter((s) => isChecked('step', s.id, date)).length;
          return (
            <Card key={sec.key} title={<span className="row"><i className="dot" style={{ background: sec.key === 'morning' ? 'var(--stone-2)' : sec.key === 'night' ? 'var(--stone-3)' : 'var(--stone-1)' }} />{sec.label}</span>} meta={`${done}/${steps.length}`}>
              <div className="list">
                {steps.map((s) => (
                  <div className="item" key={s.id}>
                    <Check checked={isChecked('step', s.id, date)} label={s.title} onChange={(v) => toggleCheck('step', s.id, date, v)} />
                    <div className="body" onDoubleClick={() => editStep(s)}>
                      <div className="title">{s.title} {s.tag && <span className="badge peach">{s.tag}</span>}</div>
                      {(s.note || (s.days?.length ?? 7) < 7) && <div className="note">{[s.note, (s.days?.length ?? 7) < 7 ? (s.days as number[]).map((d) => WEEKDAY_SHORT[d]).join(', ') : ''].filter(Boolean).join(' · ')}</div>}
                    </div>
                    <div className="trail">
                      <button className="icon-btn sm" aria-label="Swap product" title="Swap product" onClick={() => swapProduct(s)}><ArrowLeftRight size={14} /></button>
                      <MoreButton items={[
                        { label: 'Edit', onClick: () => editStep(s) },
                        { label: `Skip on ${WEEKDAY_SHORT[wd]}s`, onClick: () => put('selfcareSteps', { id: s.id, days: (s.days ?? [0, 1, 2, 3, 4, 5, 6]).filter((x: number) => x !== wd) }) },
                        { label: 'Move up', onClick: () => put('selfcareSteps', { id: s.id, order: (s.order ?? 0) - 1.5 }) },
                        'divider',
                        { label: 'Delete', danger: true, onClick: () => { const prev = remove('selfcareSteps', s.id); if (prev) toast('Step deleted', { label: 'Undo', onClick: () => restore('selfcareSteps', prev) }); } },
                      ]} />
                    </div>
                  </div>
                ))}
                {!steps.length && <Empty>No {sec.label.toLowerCase()} steps on {WEEKDAY_LONG[wd]}s.</Empty>}
              </div>
              <button className="add-step" onClick={() => editStep({ section: sec.key, days: [wd] })}>+ Add step</button>
            </Card>
          );
        })}
      </div>
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn sm ghost" onClick={async () => {
          if (!(await confirmDialog('Reset skin & hair routine to the example?', { detail: 'Your steps are replaced by the example routine. Products and history stay.', confirmLabel: 'Reset' }))) return;
          for (const s of all('selfcareSteps')) remove('selfcareSteps', s.id);
          seedSelfcareSteps();
          toast('Routine reset');
        }}>Reset skin & hair routine to example</button>
      </div>
    </>
  );
}

async function editProduct(p?: Rec) {
  const v = await showForm({
    title: p ? 'Edit product' : 'Add product',
    fields: [
      { name: 'name', label: 'Product', type: 'text', required: true },
      { name: 'brand', label: 'Brand', type: 'text' },
      { name: 'category', label: 'Category', type: 'select', options: CATS.map((c) => ({ value: c, label: c })) },
      { name: 'status', label: 'Status', type: 'chips', options: STATUS },
      { name: 'openedAt', label: 'Opened on', type: 'date' },
      { name: 'paoMonths', label: 'Use within (months after opening)', type: 'number', min: 0, hint: 'the jar symbol, e.g. 12M' },
      { name: 'expiresAt', label: 'Or a fixed expiry date', type: 'date' },
      { name: 'price', label: 'Price', type: 'number', min: 0 },
      { name: 'rating', label: 'Rating (1–5)', type: 'number', min: 0 },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    initial: p ?? { category: 'Serum', status: 'in-use' },
    danger: p ? { label: 'Delete', onClick: () => { const prev = remove('products', p.id); if (prev) toast('Product deleted', { label: 'Undo', onClick: () => restore('products', prev) }); } } : undefined,
  });
  if (v) put('products', { ...p, ...v });
}

function Products() {
  const products = useCollection('products');
  const [status, setStatus] = useState('in-use');
  const [cat, setCat] = useState('All');
  const t0 = today();
  const list = products
    .filter((p) => (status === 'all' || (p.status ?? 'in-use') === status) && (cat === 'All' || p.category === cat))
    .sort((a, b) => (expiry(a) ?? '9999').localeCompare(expiry(b) ?? '9999'));
  const soon = products.filter((p) => p.status !== 'finished' && expiry(p) && diffDays(t0, expiry(p)!) <= 30);
  return (
    <div className="stack">
      {soon.length > 0 && (
        <div className="card tint row wrap" style={{ padding: 14 }}>
          <b>Use soon:</b>
          {soon.map((p) => <span key={p.id} className={`badge ${diffDays(t0, expiry(p)!) < 0 ? 'danger' : 'warn'}`}>{p.name} · {diffDays(t0, expiry(p)!) < 0 ? 'expired' : `${diffDays(t0, expiry(p)!)} days`}</span>)}
        </div>
      )}
      <Card title="Your shelf" meta={`${list.length} shown`} action={<PlusButton label="Add product" onClick={() => editProduct()} />}>
        <div className="row wrap" style={{ marginBottom: 12 }}>
          {[{ value: 'all', label: 'All' }, ...STATUS].map((s) => <button key={s.value} className="chip" aria-pressed={status === s.value} onClick={() => setStatus(s.value)}>{s.label}</button>)}
          <select className="select" style={{ width: 160, height: 30 }} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
            {['All', ...CATS].map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Product</th><th>Category</th><th>Opened</th><th>Use by</th><th>Price</th><th /></tr></thead>
            <tbody>
              {list.map((p) => {
                const ex = expiry(p);
                const left = ex ? diffDays(t0, ex) : null;
                return (
                  <tr key={p.id}>
                    <td><b style={{ fontWeight: 500 }}>{p.name}</b><div className="small muted">{p.brand}{p.rating ? ` · ${'★'.repeat(Math.min(5, p.rating))}` : ''}</div></td>
                    <td>{p.category}</td>
                    <td className="num">{p.openedAt ? shortDate(p.openedAt) : '—'}</td>
                    <td>{ex ? <span className={`badge ${left! < 0 ? 'danger' : left! <= 30 ? 'warn' : ''}`}>{shortDate(ex)}</span> : '—'}</td>
                    <td className="num">{p.price ? money(p.price) : '—'}</td>
                    <td style={{ textAlign: 'right' }}>
                      <MoreButton items={[
                        { label: 'Edit', onClick: () => editProduct(p) },
                        ...(!p.openedAt ? [{ label: 'Open today', onClick: () => put('products', { id: p.id, openedAt: t0, status: 'in-use' }) }] : []),
                        { label: 'Mark finished', onClick: () => put('products', { id: p.id, status: 'finished', finishedAt: t0 }) },
                        { label: 'Add to routine', onClick: () => editStep({ title: `${p.brand ? p.brand + ' ' : ''}${p.name}`, productId: p.id, section: p.category === 'Hair' ? 'hair' : 'morning' }) },
                      ]} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!list.length && <Empty>No products here. Track what you own, when you opened it, and get warned before it expires.</Empty>}
        </div>
      </Card>
    </div>
  );
}
