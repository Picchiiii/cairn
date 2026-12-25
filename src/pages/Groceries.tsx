import { useState } from 'react';
import { ShoppingBasket } from 'lucide-react';
import { WeekNav } from '../components/WeekStrip';
import { Card, Check, Empty, MoreButton, PlusButton, confirmDialog, showForm, toast } from '../components/ui';
import { addDays, dayName, parse, shortDate, today, weekDays } from '../lib/dates';
import { useSettings } from '../lib/settings';
import { all, put, putMany, remove, restore, useCollection, type Rec } from '../lib/store';

const AISLES = ['Produce', 'Dairy & eggs', 'Protein', 'Bakery', 'Pantry', 'Frozen', 'Drinks', 'Household', 'Other'];

async function editList(l?: Rec) {
  const v = await showForm({
    title: l ? 'Edit list' : 'New grocery list',
    fields: [{ name: 'title', label: 'Name', type: 'text', required: true, placeholder: 'Weekly shop' }, { name: 'date', label: 'Shopping day', type: 'date' }, { name: 'note', label: 'Note', type: 'text', placeholder: 'Grocery trip with Art' }],
    initial: l ?? { date: today() },
  });
  if (v) return put('groceryLists', { ...l, ...v });
}

export default function Groceries() {
  const lists = [...useCollection('groceryLists')].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const items = useCollection('groceryItems');
  const [selId, setSelId] = useState<string | null>(null);
  const sel = lists.find((l) => l.id === selId) ?? lists[0];

  return (
    <div className="fade-in">
      <div className="grid grid-side-main" style={{ marginBottom: 14 }}>
        <Card title="Lists" action={<PlusButton label="New list" onClick={async () => { const id = await editList(); if (id) setSelId(id); }} />}>
          <div className="page-list col" style={{ gap: 4 }}>
            {lists.map((l) => {
              const its = items.filter((i) => i.listId === l.id);
              return (
                <button key={l.id} className="pg" aria-pressed={l.id === sel?.id} onClick={() => setSelId(l.id)}>
                  <div className="row between"><b>{l.title}</b><span className="small num">{its.filter((i) => i.done).length}/{its.length}</span></div>
                  <div className="small muted ellipsis">{[l.date ? shortDate(l.date) : '', l.note].filter(Boolean).join(' · ') || 'No date'}</div>
                </button>
              );
            })}
            {!lists.length && <Empty>Create a list for your next shop.</Empty>}
          </div>
        </Card>
        {sel ? <ListDetail list={sel} items={items.filter((i) => i.listId === sel.id)} /> : (
          <Card><Empty><ShoppingBasket size={16} style={{ verticalAlign: -3 }} /> No list yet. Create one on the left, or quick-add with <kbd>Ctrl/⌘ K</kbd> → <b>g oat milk</b>.</Empty></Card>
        )}
      </div>
      <Meals targetList={sel} />
      <div style={{ height: 14 }} />
      <Recipes targetList={sel} />
    </div>
  );
}

async function editRecipe(r?: Rec) {
  const v = await showForm({
    title: r ? 'Edit recipe' : 'New recipe',
    wide: true,
    fields: [
      { name: 'title', label: 'Name', type: 'text', required: true, placeholder: 'Lemon dal' },
      { name: 'minutes', label: 'Time (minutes)', type: 'number', min: 0 },
      { name: 'servings', label: 'Servings', type: 'number', min: 1 },
      { name: 'tags', label: 'Tags', type: 'text', hint: 'comma separated, e.g. quick, vegetarian' },
      { name: 'ingredients', label: 'Ingredients', type: 'textarea', hint: 'one per line', placeholder: '1 cup red lentils\n1 lemon\n2 cloves garlic' },
      { name: 'steps', label: 'Method', type: 'textarea' },
      { name: 'url', label: 'Source link', type: 'url', hint: 'optional' },
    ],
    initial: r ?? { servings: 2 },
    danger: r ? { label: 'Delete', onClick: () => { const prev = remove('recipes', r.id); if (prev) toast('Recipe deleted', { label: 'Undo', onClick: () => restore('recipes', prev) }); } } : undefined,
  });
  if (v) put('recipes', { ...r, ...v });
}

function Recipes({ targetList }: { targetList?: Rec }) {
  const recipes = [...useCollection('recipes')].sort((a, b) => a.title.localeCompare(b.title));
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const shown = recipes.filter((r) => !q || `${r.title} ${r.tags ?? ''} ${r.ingredients ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const toList = (r: Rec) => {
    const ing = String(r.ingredients ?? '').split(/\n/).map((s) => s.trim()).filter(Boolean);
    if (!ing.length) return toast('This recipe has no ingredients yet');
    const listId = targetList?.id ?? put('groceryLists', { title: 'Groceries', date: today() });
    putMany('groceryItems', ing.map((name) => ({ listId, name, qty: '', done: false, aisle: guessAisle(name) })));
    toast(`${ing.length} ingredients added`);
  };
  return (
    <Card title="Recipes" meta={recipes.length || undefined} action={<PlusButton label="New recipe" onClick={() => editRecipe()} />}>
      {recipes.length > 4 && <input className="input" style={{ marginBottom: 10 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search recipes or ingredients" aria-label="Search recipes" />}
      <div className="recipe-grid">
        {shown.map((r) => (
          <div key={r.id} className="recipe">
            <button className="recipe-head" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
              <b>{r.title}</b>
              <span className="small muted">{[r.minutes ? `${r.minutes} min` : '', r.servings ? `serves ${r.servings}` : '', r.tags].filter(Boolean).join(' · ')}</span>
            </button>
            {open === r.id && (
              <div className="recipe-body">
                {r.ingredients && <ul>{String(r.ingredients).split('\n').filter(Boolean).map((x, i) => <li key={i}>{x}</li>)}</ul>}
                {r.steps && <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{r.steps}</p>}
                {r.url && <a className="link" href={r.url} target="_blank" rel="noreferrer">Source</a>}
              </div>
            )}
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn sm" onClick={() => toList(r)}>Ingredients → list</button>
              <button className="btn sm ghost" onClick={() => editRecipe(r)}>Edit</button>
            </div>
          </div>
        ))}
      </div>
      {!shown.length && <Empty>{q ? 'No recipes match.' : 'Save the dishes you cook often. Pick them in the meal planner and send ingredients to your list in one tap.'}</Empty>}
    </Card>
  );
}

function ListDetail({ list, items }: { list: Rec; items: Rec[] }) {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [group, setGroup] = useState(false);
  const add = () => {
    if (!name.trim()) return;
    put('groceryItems', { listId: list.id, name: name.trim(), qty, done: false, aisle: guessAisle(name) });
    setName('');
    setQty('');
  };
  const sorted = [...items].sort((a, b) => Number(Boolean(a.done)) - Number(Boolean(b.done)) || (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const groups = group ? AISLES.map((a) => ({ a, its: sorted.filter((i) => (i.aisle ?? 'Other') === a) })).filter((g) => g.its.length) : [{ a: '', its: sorted }];
  const doneN = items.filter((i) => i.done).length;
  return (
    <Card
      title={<div><h2>{list.title}{list.date ? `, ${dayName(list.date, 'short')} ${shortDate(list.date)}` : ''}</h2>{list.note && <div className="small muted">{list.note}</div>}</div>}
      meta={`${doneN}/${items.length}`}
      action={<MoreButton items={[
        { label: 'Edit list', onClick: () => editList(list) },
        { label: group ? 'Ungroup' : 'Group by aisle', onClick: () => setGroup(!group) },
        { label: 'Uncheck all', onClick: () => putMany('groceryItems', items.map((i) => ({ id: i.id, done: false }))) },
        { label: 'Clear checked items', onClick: () => { for (const i of items.filter((x) => x.done)) remove('groceryItems', i.id); } },
        { label: 'Duplicate list', onClick: () => { const id = put('groceryLists', { title: `${list.title} (copy)`, date: today(), note: list.note }); putMany('groceryItems', items.map((i) => ({ listId: id, name: i.name, qty: i.qty, aisle: i.aisle, done: false }))); toast('List duplicated'); } },
        'divider',
        { label: 'Delete list', danger: true, onClick: async () => { if (await confirmDialog(`Delete “${list.title}”?`, { detail: `${items.length} items will be removed.`, confirmLabel: 'Delete' })) { for (const i of items) remove('groceryItems', i.id); remove('groceryLists', list.id); } } },
      ]} />}
    >
      <form className="add-row" style={{ marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} placeholder="Add item" aria-label="Item" />
        <input className="input" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Qty" style={{ width: 90 }} aria-label="Quantity" />
        <button className="btn primary" disabled={!name.trim()}>Add</button>
      </form>
      {groups.map((g) => (
        <div key={g.a}>
          {g.a && <div className="sub-h">{g.a} <span>{g.its.length}</span></div>}
          <div className="list">
            {g.its.map((i) => (
              <div className="item" key={i.id}>
                <Check checked={Boolean(i.done)} label={i.name} onChange={(v) => put('groceryItems', { id: i.id, done: v })} />
                <div className="body">
                  <div className={`title ${i.done ? 'strike' : ''}`}>{i.name}</div>
                  {i.qty && <div className="note">{i.qty}</div>}
                </div>
                <div className="trail">
                  <MoreButton items={[
                    { label: 'Edit', onClick: async () => { const v = await showForm({ title: 'Edit item', fields: [{ name: 'name', label: 'Item', type: 'text', required: true }, { name: 'qty', label: 'Quantity', type: 'text' }, { name: 'aisle', label: 'Aisle', type: 'select', options: AISLES.map((a) => ({ value: a, label: a })) }], initial: i }); if (v) put('groceryItems', { id: i.id, ...v }); } },
                    { label: 'Delete', danger: true, onClick: () => { const prev = remove('groceryItems', i.id); if (prev) toast('Item removed', { label: 'Undo', onClick: () => restore('groceryItems', prev) }); } },
                  ]} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
      {!items.length && <Empty>Empty list. Add items above; they’re grouped by aisle automatically when you ask.</Empty>}
    </Card>
  );
}

function guessAisle(name: string) {
  const n = name.toLowerCase();
  const map: [RegExp, string][] = [
    [/apple|banana|berr|tomato|cucumber|onion|garlic|lettuce|spinach|carrot|potato|lemon|lime|avocado|herb|coriander|ginger|pepper|fruit|veg/, 'Produce'],
    [/milk|yog|curd|cheese|butter|egg|paneer|cream/, 'Dairy & eggs'],
    [/chicken|fish|tofu|tempeh|beef|lamb|prawn|lentil|dal|bean|chickpea|protein/, 'Protein'],
    [/bread|bun|bagel|tortilla|roti|pita/, 'Bakery'],
    [/rice|pasta|oat|flour|oil|salt|sugar|spice|sauce|honey|nut|seed|cereal|tea|coffee/, 'Pantry'],
    [/frozen|ice/, 'Frozen'],
    [/juice|water|soda|kombucha|drink/, 'Drinks'],
    [/soap|detergent|tissue|paper|bin bag|sponge|shampoo/, 'Household'],
  ];
  return map.find(([r]) => r.test(n))?.[1] ?? 'Other';
}

// ─── Meals this week ────────────────────────────────────────────────────────

function Meals({ targetList }: { targetList?: Rec }) {
  const [p] = useSettings('profile');
  const meals = useCollection('meals');
  const [date, setDate] = useState(today());
  const days = weekDays(date, p.weekStart);
  const slots: string[] = p.mealSlots?.length ? p.mealSlots : ['Breakfast', 'Lunch', 'Dinner'];
  const t0 = today();

  const recipes = useCollection('recipes');
  const edit = async (d: string, slot: string, m?: Rec) => {
    const v = await showForm({
      title: `${slot} · ${dayName(d)}`,
      fields: [
        ...(recipes.length ? [{ name: 'recipeId', label: 'From a recipe', type: 'select' as const, options: [{ value: '', label: 'No recipe' }, ...recipes.map((r) => ({ value: r.id, label: r.title }))], hint: 'fills the meal and ingredients' }] : []),
        { name: 'text', label: 'Meal', type: 'text', placeholder: 'Overnight oats + protein bar' },
        { name: 'notes', label: 'Notes', type: 'text', hint: 'e.g. “Art: chicken instead of tofu”' },
        { name: 'ingredients', label: 'Ingredients', type: 'textarea', hint: 'comma or line separated, sent to your grocery list' },
      ],
      initial: m,
      danger: m ? { label: 'Clear', onClick: () => remove('meals', m.id) } : undefined,
    });
    if (!v) return;
    const r = v.recipeId && v.recipeId !== m?.recipeId ? recipes.find((x) => x.id === v.recipeId) : null;
    put('meals', { id: m?.id ?? `${d}:${slot}`, date: d, slot, ...v, ...(r ? { text: v.text || r.title, ingredients: v.ingredients || (r.ingredients ?? '') } : {}) });
  };

  const copyLastWeek = () => {
    const prev = meals.filter((m) => m.date >= addDays(days[0], -7) && m.date < days[0]);
    if (!prev.length) return toast('Nothing planned last week');
    putMany('meals', prev.map((m) => ({ id: `${addDays(m.date, 7)}:${m.slot}`, date: addDays(m.date, 7), slot: m.slot, text: m.text, notes: m.notes, ingredients: m.ingredients })));
    toast(`Copied ${prev.length} meals`);
  };

  const toList = () => {
    const ing = meals.filter((m) => days.includes(m.date) && m.ingredients).flatMap((m) => String(m.ingredients).split(/[,\n]/).map((s) => s.trim()).filter(Boolean));
    if (!ing.length) return toast('Add ingredients to meals first');
    const listId = targetList?.id ?? put('groceryLists', { title: 'Meal plan shop', date: today() });
    const have = new Set(all('groceryItems').filter((i) => i.listId === listId).map((i) => i.name.toLowerCase()));
    const fresh = [...new Set(ing)].filter((x) => !have.has(x.toLowerCase()));
    putMany('groceryItems', fresh.map((name) => ({ listId, name, qty: '', done: false, aisle: guessAisle(name) })));
    toast(`${fresh.length} ingredients added to ${targetList?.title ?? 'a new list'}`);
  };

  return (
    <Card
      title="Meals this week"
      action={<div className="row"><button className="btn sm" onClick={toList}>Ingredients → list</button><button className="btn sm" onClick={copyLastWeek}>Copy last week</button></div>}
    >
      <WeekNav date={date} onChange={setDate} />
      <div className="week-cols">
        {days.map((d) => {
          const extra = meals.filter((m) => m.date === d && !slots.includes(m.slot));
          return (
            <div key={d} className={`wcol ${d === t0 ? 'today' : ''}`}>
              <div className="wh">{dayName(d, 'short')} <span>{parse(d).getDate()}</span></div>
              {[...slots, ...extra.map((m) => m.slot)].map((slot) => {
                const m = meals.find((x) => x.date === d && x.slot === slot);
                return (
                  <button key={slot} className="slot" onClick={() => edit(d, slot, m)}>
                    <div className="sl">{slot}</div>
                    {m?.text ? <div>{m.text}</div> : <div className="placeholder">Tap to plan</div>}
                    {m?.notes && <div className="small muted">{m.notes}</div>}
                  </button>
                );
              })}
              <button className="add-step" onClick={async () => {
                const v = await showForm({ title: 'Add a meal slot', fields: [{ name: 'slot', label: 'Name', type: 'text', required: true, placeholder: 'Snack' }] });
                if (v?.slot) edit(d, v.slot);
              }}>+ Meal</button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
