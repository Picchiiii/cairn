import { useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { BarChart } from '../components/charts';
import { Card, Check, Empty, MoreButton, PlusButton, Segmented, openCustom, Overlay, showForm, toast } from '../components/ui';
import { addDays, addMonths, endOfMonth, monthTitle, shortDate, startOfMonth, startOfWeek, today, weekLabel } from '../lib/dates';
import { billDueDate } from '../lib/domain';
import { money, seriesVar } from '../lib/money';
import { useSettings } from '../lib/settings';
import { all, isChecked, put, putMany, remove, restore, toggleCheck, useVersion, type Rec } from '../lib/store';

const cats = () => [...all('moneyCategories')].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const catOf = (id?: string) => all('moneyCategories').find((c) => c.id === id);
const catName = (id?: string) => catOf(id)?.name ?? 'Other';
const catColor = (id?: string) => seriesVar(catOf(id)?.slot ?? 99);

async function editBill(b?: Rec) {
  const v = await showForm({
    title: b ? 'Edit bill' : 'New monthly bill',
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Rent + parking' },
      { name: 'amount', label: 'Amount', type: 'number', min: 0, required: true },
      { name: 'dueDay', label: 'Due day of month', type: 'number', min: 1 },
      { name: 'category', label: 'Category', type: 'chips', options: cats().map((c) => ({ value: c.id, label: c.name, color: seriesVar(c.slot) })) },
      { name: 'active', label: 'Active', type: 'switch' },
    ],
    initial: b ?? { dueDay: 1, active: true, category: cats().find((c) => /bill/i.test(c.name))?.id },
    danger: b ? { label: 'Delete', onClick: () => { const prev = remove('bills', b.id); if (prev) toast('Bill deleted', { label: 'Undo', onClick: () => restore('bills', prev) }); } } : undefined,
  });
  if (v) put('bills', { ...b, ...v, dueDay: Math.min(31, Math.max(1, Number(v.dueDay) || 1)) });
}

async function editIncome(i?: Partial<Rec>) {
  const sources = [...new Set(all('incomes').map((x) => x.source).filter(Boolean))];
  const v = await showForm({
    title: i?.id ? 'Edit income' : 'Add income',
    fields: [
      { name: 'label', label: 'What', type: 'text', placeholder: 'Paycheck' },
      { name: 'source', label: 'Whose / source', type: 'text', hint: sources.length ? `e.g. ${sources.slice(0, 3).join(', ')}` : 'e.g. your name, partner, freelance' },
      { name: 'amount', label: 'Amount', type: 'number', min: 0, required: true },
      { name: 'date', label: 'Date', type: 'date', required: true },
    ],
    initial: { label: 'Paycheck', date: today(), ...i },
    danger: i?.id ? { label: 'Delete', onClick: () => { const prev = remove('incomes', i.id!); if (prev) toast('Income deleted', { label: 'Undo', onClick: () => restore('incomes', prev) }); } } : undefined,
  });
  if (v) put('incomes', { ...i, ...v });
}

function CategoriesDialog({ close }: { close: () => void }) {
  useVersion('moneyCategories');
  return (
    <Overlay onClose={close} className="wide">
      <h2>Categories & budgets</h2>
      <p className="desc">Colours come from a colour-blind-safe palette, used in a fixed order. A monthly budget is optional.</p>
      <div className="list">
        {cats().map((c) => (
          <div className="item" key={c.id} style={{ alignItems: 'center' }}>
            <i style={{ width: 10, height: 10, borderRadius: 3, background: seriesVar(c.slot), flex: 'none' }} />
            <div className="body"><div className="title">{c.name}</div><div className="note">{c.budget ? `Budget ${money(c.budget)} / month` : 'No budget'}</div></div>
            <button className="btn sm" onClick={async () => {
              const v = await showForm({ title: 'Edit category', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'budget', label: 'Monthly budget', type: 'number', min: 0 }, { name: 'slot', label: 'Colour', type: 'slot' }], initial: c });
              if (v) put('moneyCategories', { id: c.id, ...v });
            }}>Edit</button>
          </div>
        ))}
      </div>
      <div className="actions">
        <button className="btn" onClick={async () => {
          const v = await showForm({ title: 'New category', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'budget', label: 'Monthly budget', type: 'number', min: 0 }, { name: 'slot', label: 'Colour', type: 'slot' }], initial: { slot: 99 } });
          if (v) put('moneyCategories', { ...v, order: cats().length });
        }}>Add category</button>
        <button className="btn primary" onClick={close}>Done</button>
      </div>
    </Overlay>
  );
}

export default function Money() {
  useVersion('expenses', 'incomes', 'bills', 'moneyCategories', 'checks', 'settings');
  const [p] = useSettings('profile');
  const [mode, setMode] = useState<'month' | 'week'>('month');
  const [anchor, setAnchor] = useState(today());
  const from = mode === 'month' ? startOfMonth(anchor) : startOfWeek(anchor, p.weekStart);
  const to = mode === 'month' ? endOfMonth(anchor) : addDays(from, 6);
  const months = [...new Set([from.slice(0, 7), to.slice(0, 7)])];
  const inRange = (d?: string) => Boolean(d && d >= from && d <= to);

  const expenses = all('expenses').filter((e) => inRange(e.date)).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const incomes = all('incomes').filter((i) => inRange(i.date)).sort((a, b) => a.date.localeCompare(b.date));
  const bills = all('bills').filter((b) => b.active !== false).map((b) => ({ ...b, due: billDueDate(b.dueDay, months.find((m) => inRange(billDueDate(b.dueDay, m))) ?? months[0]) }) as Rec & { due: string })
    .filter((b) => mode === 'month' || inRange(b.due)).sort((a, b) => a.due.localeCompare(b.due));

  const income = incomes.reduce((a, i) => a + Number(i.amount || 0), 0);
  const billTotal = bills.reduce((a, b) => a + Number(b.amount || 0), 0);
  const spendTotal = expenses.reduce((a, e) => a + Number(e.amount || 0), 0);
  const spent = billTotal + spendTotal;
  const left = income - spent;
  const paidBills = bills.filter((b) => isChecked('bill', b.id, b.due.slice(0, 7)));

  // Where it went: bills + expenses by category.
  const byCat = new Map<string, number>();
  for (const b of bills) byCat.set(b.category ?? 'seed_cat_other', (byCat.get(b.category ?? 'seed_cat_other') ?? 0) + Number(b.amount || 0));
  for (const e of expenses) byCat.set(e.category ?? 'seed_cat_other', (byCat.get(e.category ?? 'seed_cat_other') ?? 0) + Number(e.amount || 0));
  const catRows = [...byCat.entries()].map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
  const sources = new Map<string, number>();
  for (const i of incomes) sources.set(i.source || 'Income', (sources.get(i.source || 'Income') ?? 0) + Number(i.amount || 0));
  const barTotal = Math.max(income, spent) || 1;

  // Spending by week (expenses only) for month view; by day for week view.
  const buckets = mode === 'month'
    ? Array.from({ length: 5 }, (_, i) => ({ s: addDays(from, i * 7), e: addDays(from, i * 7 + 6) })).filter((b) => b.s <= to).map((b, i) => ({ label: `Wk ${i + 1}`, detail: `${shortDate(b.s)} – ${shortDate(b.e > to ? to : b.e)}`, value: all('expenses').filter((e) => e.date >= b.s && e.date <= b.e && e.date <= to).reduce((a, e) => a + Number(e.amount || 0), 0) }))
    : Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => ({ label: shortDate(d).split(' ').reverse()[0], detail: shortDate(d), value: all('expenses').filter((e) => e.date === d).reduce((a, e) => a + Number(e.amount || 0), 0) }));

  const exportCsv = () => {
    const rows = [['type', 'date', 'amount', 'category', 'note'], ...all('expenses').map((e) => ['expense', e.date, e.amount, catName(e.category), e.note ?? '']), ...all('incomes').map((i) => ['income', i.date, i.amount, i.source ?? '', i.label ?? ''])];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `cairn-money-${today()}.csv`;
    a.click();
  };

  return (
    <div className="fade-in">
      <div className="page-head">
        <Segmented label="Period" value={mode} onChange={setMode} options={[{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }]} />
        <button className="icon-btn" aria-label="Previous" onClick={() => setAnchor(mode === 'month' ? addMonths(anchor, -1) : addDays(anchor, -7))}><ChevronLeft size={16} /></button>
        <h1>{mode === 'month' ? monthTitle(anchor) : weekLabel(anchor, p.weekStart)}</h1>
        <button className="icon-btn" aria-label="Next" onClick={() => setAnchor(mode === 'month' ? addMonths(anchor, 1) : addDays(anchor, 7))}><ChevronRight size={16} /></button>
        <div className="right row">
          <button className="btn sm ghost" onClick={exportCsv}><Download size={13} /> CSV</button>
          <button className="btn sm" onClick={() => openCustom((close) => <CategoriesDialog close={close} />)}>Categories</button>
        </div>
      </div>

      <section className="card money-hero" style={{ marginBottom: 14 }}>
        <div>
          <div className="small muted">Left this {mode}</div>
          <div className="big-num" style={{ color: left < 0 ? 'var(--danger)' : undefined }}>{money(left)}</div>
          <div className="small muted">Income {money(income)} · spent {money(spent)}</div>
        </div>
        <div>
          <div className="tiles">
            {[...sources.entries()].map(([s, v]) => <div className="tile" key={s}><div className="k">{s}</div><div className="v">{money(v)}</div></div>)}
            <div className="tile"><div className="k">Bills</div><div className="v">{money(billTotal)}</div></div>
            <div className="tile"><div className="k">Spending</div><div className="v">{money(spendTotal)}</div></div>
          </div>
          <div className="stackbar" role="img" aria-label={`Spent by category versus income: ${catRows.map((c) => `${catName(c.id)} ${money(c.v)}`).join(', ')}, left ${money(Math.max(0, left))}`}>
            {catRows.map((c) => <div key={c.id} style={{ width: `${(c.v / barTotal) * 100}%`, background: catColor(c.id) }} title={`${catName(c.id)} · ${money(c.v)}`} />)}
            {left > 0 && <div className="left" style={{ width: `${(left / barTotal) * 100}%` }} title={`Left · ${money(left)}`} />}
          </div>
          <div className="legend-row">
            {catRows.map((c) => <span key={c.id}><i style={{ background: catColor(c.id) }} />{catName(c.id)} {money(c.v)}</span>)}
            <span className="right">Left {money(Math.max(0, left))}</span>
          </div>
        </div>
      </section>

      <div className="grid grid-3">
        <div className="stack">
          <AddExpense />
          <Card title="Expenses" meta={`${expenses.length} · ${money(spendTotal)}`}>
            <div className="list">
              {expenses.slice(0, 30).map((e) => (
                <div className="item" key={e.id} style={{ alignItems: 'center' }}>
                  <i style={{ width: 8, height: 8, borderRadius: 2, background: catColor(e.category), flex: 'none' }} />
                  <div className="body"><div className="title">{e.note || catName(e.category)}</div><div className="note">{shortDate(e.date)} · {catName(e.category)}</div></div>
                  <span className="num" style={{ fontWeight: 600 }}>{money(e.amount, false)}</span>
                  <div className="trail"><MoreButton items={[
                    { label: 'Edit', onClick: async () => { const v = await showForm({ title: 'Edit expense', fields: [{ name: 'amount', label: 'Amount', type: 'number', min: 0 }, { name: 'note', label: 'What for', type: 'text' }, { name: 'date', label: 'Date', type: 'date' }, { name: 'category', label: 'Category', type: 'chips', options: cats().map((c) => ({ value: c.id, label: c.name, color: seriesVar(c.slot) })) }], initial: e }); if (v) put('expenses', { id: e.id, ...v }); } },
                    { label: 'Delete', danger: true, onClick: () => { const prev = remove('expenses', e.id); if (prev) toast('Expense deleted', { label: 'Undo', onClick: () => restore('expenses', prev) }); } },
                  ]} /></div>
                </div>
              ))}
              {!expenses.length && <Empty>No expenses this {mode} yet.</Empty>}
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card title="Monthly bills" meta={`${paidBills.length}/${bills.length} paid · ${money(billTotal)}`} action={<PlusButton label="Add bill" onClick={() => editBill()} />}>
            <div className="list">
              {bills.map((b) => {
                const paid = isChecked('bill', b.id, b.due.slice(0, 7));
                return (
                  <div className="item" key={b.id}>
                    <Check checked={paid} label={`${b.name} paid`} onChange={(v) => toggleCheck('bill', b.id, b.due.slice(0, 7), v)} />
                    <div className="body" onDoubleClick={() => editBill(b)}>
                      <div className={`title ${paid ? 'strike' : ''}`}>{b.name}</div>
                      <div className="note row" style={{ gap: 6 }}><i style={{ width: 7, height: 7, borderRadius: 2, background: catColor(b.category) }} />{catName(b.category)} · Due {shortDate(b.due)}{!paid && b.due < today() && <span className="badge danger">Overdue</span>}</div>
                    </div>
                    <span className="num" style={{ fontWeight: 600 }}>{money(b.amount)}</span>
                    <div className="trail"><MoreButton items={[{ label: 'Edit', onClick: () => editBill(b) }, { label: 'Pause (inactive)', onClick: () => put('bills', { id: b.id, active: false }) }]} /></div>
                  </div>
                );
              })}
              {!bills.length && <Empty>Add recurring bills like rent, phone or subscriptions. They repeat every month and remind you a day before.</Empty>}
            </div>
          </Card>
          <Card title="Income" meta={money(income)} action={<PlusButton label="Add income" onClick={() => editIncome()} />}>
            <div className="list">
              {incomes.map((i) => (
                <div className="item" key={i.id} style={{ alignItems: 'center' }}>
                  <span className="badge">{i.source || 'Income'}</span>
                  <div className="body" onDoubleClick={() => editIncome(i)}><div className="title">{i.label || 'Income'}</div><div className="note">{shortDate(i.date)}</div></div>
                  <span className="num" style={{ fontWeight: 600 }}>{money(i.amount)}</span>
                  <div className="trail"><MoreButton items={[{ label: 'Edit', onClick: () => editIncome(i) }]} /></div>
                </div>
              ))}
              {!incomes.length && (
                <Empty>
                  No income logged.{' '}
                  {mode === 'month' && all('incomes').some((i) => i.date?.startsWith(addMonths(from, -1).slice(0, 7))) && (
                    <button className="link" onClick={() => {
                      const prev = all('incomes').filter((i) => i.date?.startsWith(addMonths(from, -1).slice(0, 7)));
                      putMany('incomes', prev.map((i) => ({ label: i.label, source: i.source, amount: i.amount, date: billDueDate(Number(i.date.slice(8)), addMonths(i.date, 1).slice(0, 7)) })));
                      toast(`Copied ${prev.length} entries`);
                    }}>Copy last month’s income</button>
                  )}
                </Empty>
              )}
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card title="Where it went" action={<button className="btn sm ghost" onClick={() => openCustom((close) => <CategoriesDialog close={close} />)}>Categories</button>}>
            <div className="col" style={{ gap: 12 }}>
              {catRows.map((c) => {
                const budget = Number(catOf(c.id)?.budget || 0);
                const pct = spent ? Math.round((c.v / spent) * 100) : 0;
                return (
                  <div key={c.id}>
                    <div className="money-row"><span className="row" style={{ gap: 7 }}><i style={{ width: 8, height: 8, borderRadius: 2, background: catColor(c.id) }} />{catName(c.id)}</span><span className="amt">{money(c.v)}</span><span className="small muted num" style={{ width: 34, textAlign: 'right' }}>{pct}%</span></div>
                    <div className="hbar"><i style={{ width: `${budget && mode === 'month' ? Math.min(100, (c.v / budget) * 100) : pct}%`, background: catColor(c.id) }} /></div>
                    {budget > 0 && mode === 'month' && <div className={`small ${c.v > budget ? '' : 'muted'}`} style={{ marginTop: 3, color: c.v > budget ? 'var(--danger)' : undefined }}>{c.v > budget ? `${money(c.v - budget)} over` : `${money(budget - c.v)} left`} of {money(budget)} budget</div>}
                  </div>
                );
              })}
              {!catRows.length && <Empty>Nothing spent yet.</Empty>}
            </div>
          </Card>
          <Card title={mode === 'month' ? 'Spending by week' : 'Spending by day'}>
            <BarChart data={buckets} format={(v) => money(v)} label="Spending over the period" />
          </Card>
        </div>
      </div>
    </div>
  );
}

function AddExpense() {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(today());
  const [cat, setCat] = useState(cats()[0]?.id ?? 'seed_cat_other');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount.replace(',', '.'));
    if (!n || n <= 0) return;
    put('expenses', { amount: n, note: note.trim(), date, category: cat });
    setAmount('');
    setNote('');
    toast(`Added ${money(n, false)} · ${catName(cat)}`);
  };
  return (
    <Card title="Spending">
      <form className="col" style={{ gap: 10 }} onSubmit={submit}>
        <div className="add-row">
          <input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" style={{ width: 110 }} aria-label="Amount" />
          <input className="input grow" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What for (optional)" aria-label="What for" />
        </div>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
        <div className="row wrap">
          {cats().map((c) => (
            <button type="button" key={c.id} className="chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>
              <i className="swatch" style={{ background: seriesVar(c.slot) }} />{c.name}
            </button>
          ))}
        </div>
        <button className="btn primary block" disabled={!Number(amount.replace(',', '.'))}>Add expense</button>
      </form>
    </Card>
  );
}
