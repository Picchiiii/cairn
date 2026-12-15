import { useState } from 'react';
import { Pin } from 'lucide-react';
import { Card, Empty, MoreButton, PlusButton, showForm, toast } from '../components/ui';
import { put, remove, restore, useCollection, type Rec } from '../lib/store';

async function editRule(r?: Rec, order = 0) {
  const v = await showForm({
    title: r ? 'Edit rule' : 'New rule',
    description: 'Short principles you want to live by. Pinned rules rotate on the Today page, one per day.',
    fields: [
      { name: 'text', label: 'Rule', type: 'textarea', required: true },
      { name: 'area', label: 'Area', type: 'text', hint: 'optional, e.g. Sleep, Money, Work' },
      { name: 'why', label: 'Why it matters', type: 'text', hint: 'optional' },
      { name: 'pinned', label: 'Show on Today', type: 'switch' },
    ],
    initial: r ?? { pinned: true },
  });
  if (v) put('rules', { ...r, ...v, order: r?.order ?? order });
}

export default function Rules() {
  const rules = [...useCollection('rules')].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const areas = [...new Set(rules.map((r) => r.area).filter(Boolean))];
  const [area, setArea] = useState<string>('All');
  const shown = rules.filter((r) => area === 'All' || r.area === area);
  const move = (r: Rec, dir: -1 | 1) => {
    const i = rules.indexOf(r);
    const other = rules[i + dir];
    if (!other) return;
    put('rules', { id: r.id, order: other.order ?? i + dir });
    put('rules', { id: other.id, order: r.order ?? i });
  };
  return (
    <div className="fade-in" style={{ maxWidth: 820, margin: '0 auto' }}>
      <div className="page-head">
        <h1>Rules</h1>
        <span className="sub">The few things that keep your days kind.</span>
        <div className="right"><PlusButton label="New rule" onClick={() => editRule(undefined, rules.length)} /></div>
      </div>
      {areas.length > 0 && (
        <div className="row wrap" style={{ marginBottom: 12 }}>
          {['All', ...areas].map((a) => <button key={a} className="chip" aria-pressed={area === a} onClick={() => setArea(a)}>{a}</button>)}
        </div>
      )}
      <Card>
        <div className="rule-list">
          {shown.map((r) => (
            <div className="rule-row" key={r.id}>
              <div className="txt">
                {r.text}
                {(r.why || r.area) && <div className="small muted" style={{ marginTop: 4, letterSpacing: 0 }}>{[r.area, r.why].filter(Boolean).join(' · ')}</div>}
              </div>
              <button className="icon-btn sm" aria-label={r.pinned ? 'Unpin from Today' : 'Pin to Today'} title={r.pinned ? 'Shown on Today' : 'Show on Today'} aria-pressed={Boolean(r.pinned)} onClick={() => put('rules', { id: r.id, pinned: !r.pinned })} style={{ color: r.pinned ? 'var(--ink)' : undefined }}>
                <Pin size={14} fill={r.pinned ? 'currentColor' : 'none'} />
              </button>
              <MoreButton items={[
                { label: 'Edit', onClick: () => editRule(r) },
                { label: 'Move up', onClick: () => move(r, -1) },
                { label: 'Move down', onClick: () => move(r, 1) },
                'divider',
                { label: 'Delete', danger: true, onClick: () => { const prev = remove('rules', r.id); if (prev) toast('Rule deleted', { label: 'Undo', onClick: () => restore('rules', prev) }); } },
              ]} />
            </div>
          ))}
          {!shown.length && <Empty>Write down a rule or two, like “The phone sleeps outside the bedroom.” Pinned rules appear on Today.</Empty>}
        </div>
      </Card>
    </div>
  );
}
