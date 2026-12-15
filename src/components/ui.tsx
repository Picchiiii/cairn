import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Check as CheckIcon, MoreHorizontal, Plus } from 'lucide-react';
import { orderedWeekdays, WEEKDAY_SHORT } from '../lib/dates';
import { seriesVar } from '../lib/money';
import { getSettings } from '../lib/settings';

// ─── Basic pieces ───────────────────────────────────────────────────────────

export function Card(props: { title?: ReactNode; meta?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string; id?: string }) {
  return (
    <section className={`card ${props.className ?? ''}`} id={props.id}>
      {(props.title || props.meta || props.action) && (
        <header className="card-head">
          {typeof props.title === 'string' ? <h2>{props.title}</h2> : props.title}
          {props.meta !== undefined && <span className="meta">{props.meta}</span>}
          {props.action && <div style={{ marginLeft: props.meta === undefined ? 'auto' : 0 }}>{props.action}</div>}
        </header>
      )}
      {props.children}
    </section>
  );
}

export function Check({ checked, onChange, label, square }: { checked: boolean; onChange: (v: boolean) => void; label: string; square?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className={`check ${square ? 'square' : ''}`} onClick={() => onChange(!checked)}>
      <CheckIcon size={13} strokeWidth={3} />
    </button>
  );
}

export function PlusButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" className="btn-plus" onClick={onClick} aria-label={label} title={label}>
      <Plus size={16} strokeWidth={2.4} />
    </button>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />;
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Ring({ pct, size = 30, stroke = 2.5, color = 'currentColor', track = 'color-mix(in srgb, currentColor 18%, transparent)' }: { pct: number; size?: number; stroke?: number; color?: string; track?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
      <circle
        cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, pct)))} transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: 'stroke-dashoffset .5s cubic-bezier(.2,.8,.2,1)' }}
      />
    </svg>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function MoreButton({ items, label = 'More actions' }: { items: MenuItem[]; label?: string }) {
  return (
    <button type="button" className="icon-btn sm" aria-label={label} onClick={(e) => openMenu(e.currentTarget, items)}>
      <MoreHorizontal size={16} />
    </button>
  );
}

/** Weekday picker used in forms. */
export function DaysPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const ws = getSettings('profile').weekStart;
  return (
    <div className="row wrap">
      {orderedWeekdays(ws).map((d) => (
        <button key={d} type="button" className="chip" aria-pressed={value.includes(d)} onClick={() => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort())}>
          {WEEKDAY_SHORT[d]}
        </button>
      ))}
      <button type="button" className="link" onClick={() => onChange(value.length === 7 ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6])}>
        {value.length === 7 ? 'Weekdays only' : 'Every day'}
      </button>
    </div>
  );
}

// ─── Tiny global UI store (dialogs, menus, toasts) ──────────────────────────

type Field =
  | { name: string; label: string; type: 'text' | 'textarea' | 'number' | 'date' | 'time' | 'datetime-local' | 'url' | 'password'; placeholder?: string; hint?: string; required?: boolean; min?: number; step?: number; autoFocus?: boolean }
  | { name: string; label: string; type: 'select'; options: { value: string; label: string }[]; hint?: string }
  | { name: string; label: string; type: 'chips'; options: { value: string; label: string; color?: string }[]; hint?: string }
  | { name: string; label: string; type: 'days'; hint?: string }
  | { name: string; label: string; type: 'switch'; hint?: string }
  | { name: string; label: string; type: 'slot'; hint?: string };

export type FormSpec = {
  title: string;
  description?: string;
  fields: Field[];
  initial?: Record<string, any>;
  submitLabel?: string;
  danger?: { label: string; onClick: () => void };
  wide?: boolean;
};

export type MenuItem = { label: string; icon?: ReactNode; onClick: () => void; danger?: boolean } | 'divider';

type Toast = { id: number; text: string; action?: { label: string; onClick: () => void } };
type UIState = {
  form: (FormSpec & { resolve: (v: Record<string, any> | null) => void; key: number }) | null;
  confirm: { text: string; detail?: string; confirmLabel: string; danger?: boolean; resolve: (v: boolean) => void } | null;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  toasts: Toast[];
  custom: { render: (close: () => void) => ReactNode } | null;
};

let ui: UIState = { form: null, confirm: null, menu: null, toasts: [], custom: null };
const subs = new Set<() => void>();
const setUI = (p: Partial<UIState>) => {
  ui = { ...ui, ...p };
  subs.forEach((f) => f());
};
const useUI = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => ui);

let formKey = 0;
export function showForm(spec: FormSpec): Promise<Record<string, any> | null> {
  return new Promise((resolve) => setUI({ form: { ...spec, resolve, key: ++formKey } }));
}
export function confirmDialog(text: string, opts: { detail?: string; confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => setUI({ confirm: { text, detail: opts.detail, confirmLabel: opts.confirmLabel ?? 'Confirm', danger: opts.danger, resolve } }));
}
export function openMenu(anchor: HTMLElement, items: MenuItem[]) {
  const r = anchor.getBoundingClientRect();
  const x = Math.min(r.right - 180, window.innerWidth - 196);
  const y = r.bottom + 6 + 260 > window.innerHeight ? Math.max(8, r.top - 6 - items.length * 36) : r.bottom + 6;
  setUI({ menu: { x: Math.max(8, x), y, items } });
}
export function openCustom(render: (close: () => void) => ReactNode) {
  setUI({ custom: { render } });
}
let toastId = 0;
export function toast(text: string, action?: Toast['action'], ms = 5000) {
  const id = ++toastId;
  setUI({ toasts: [...ui.toasts.slice(-2), { id, text, action }] });
  setTimeout(() => setUI({ toasts: ui.toasts.filter((t) => t.id !== id) }), ms);
}

// ─── Hosts ──────────────────────────────────────────────────────────────────

export function Overlay({ onClose, children, className = '' }: { onClose: () => void; children: ReactNode; className?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${className}`} role="dialog" aria-modal="true">
        {children}
      </div>
    </div>
  );
}

function FormDialog({ spec }: { spec: NonNullable<UIState['form']> }) {
  const [values, setValues] = useState<Record<string, any>>(() => ({ ...spec.initial }));
  const close = (v: Record<string, any> | null) => {
    setUI({ form: null });
    spec.resolve(v);
  };
  const set = (k: string, v: any) => setValues((s) => ({ ...s, [k]: v }));
  return (
    <Overlay onClose={() => close(null)} className={spec.wide ? 'wide' : ''}>
      <h2>{spec.title}</h2>
      {spec.description && <p className="desc">{spec.description}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const out = { ...values };
          for (const f of spec.fields) if (f.type === 'number' && out[f.name] !== undefined && out[f.name] !== '') out[f.name] = Number(out[f.name]);
          close(out);
        }}
        style={{ marginTop: spec.description ? 0 : 12 }}
      >
        {spec.fields.map((f, i) => (
          <label className="field" key={f.name}>
            <span>
              {f.label} {f.hint && <span className="hint">· {f.hint}</span>}
            </span>
            {f.type === 'textarea' ? (
              <textarea className="textarea" value={values[f.name] ?? ''} placeholder={f.placeholder} onChange={(e) => set(f.name, e.target.value)} />
            ) : f.type === 'select' ? (
              <select className="select" value={values[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)}>
                {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : f.type === 'chips' ? (
              <div className="row wrap">
                {f.options.map((o) => (
                  <button type="button" key={o.value} className="chip" aria-pressed={values[f.name] === o.value} onClick={() => set(f.name, o.value)}>
                    {o.color && <i className="swatch" style={{ background: o.color }} />}
                    {o.label}
                  </button>
                ))}
              </div>
            ) : f.type === 'days' ? (
              <DaysPicker value={values[f.name] ?? [0, 1, 2, 3, 4, 5, 6]} onChange={(v) => set(f.name, v)} />
            ) : f.type === 'switch' ? (
              <Switch checked={Boolean(values[f.name])} onChange={(v) => set(f.name, v)} label={f.label} />
            ) : f.type === 'slot' ? (
              <div className="row wrap">
                {[0, 1, 2, 3, 4, 5, 6, 7, 99].map((s) => (
                  <button type="button" key={s} className="chip" aria-pressed={values[f.name] === s} onClick={() => set(f.name, s)}>
                    <i className="swatch" style={{ background: seriesVar(s) }} /> {s === 99 ? 'Neutral' : `Slot ${s + 1}`}
                  </button>
                ))}
              </div>
            ) : (
              <input
                className="input" type={f.type} value={values[f.name] ?? ''} placeholder={f.placeholder} required={f.required}
                min={f.min} step={f.step ?? (f.type === 'number' ? 'any' : undefined)} autoFocus={f.autoFocus ?? i === 0}
                onChange={(e) => set(f.name, e.target.value)}
              />
            )}
          </label>
        ))}
        <div className="actions">
          {spec.danger && (
            <button type="button" className="btn ghost danger" style={{ marginRight: 'auto' }} onClick={() => { close(null); spec.danger!.onClick(); }}>
              {spec.danger.label}
            </button>
          )}
          <button type="button" className="btn ghost" onClick={() => close(null)}>Cancel</button>
          <button type="submit" className="btn primary">{spec.submitLabel ?? 'Save'}</button>
        </div>
      </form>
    </Overlay>
  );
}

function MenuHost({ menu }: { menu: NonNullable<UIState['menu']> }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.type === 'mousedown' && ref.current?.contains(e.target as Node)) return;
      setUI({ menu: null });
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    ref.current?.querySelector('button')?.focus();
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, []);
  return (
    <div className="menu" ref={ref} style={{ left: menu.x, top: menu.y }} role="menu">
      {menu.items.map((it, i) =>
        it === 'divider' ? <hr key={i} /> : (
          <button key={i} role="menuitem" className={it.danger ? 'danger' : ''} onClick={() => { setUI({ menu: null }); it.onClick(); }}>
            {it.icon}
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}

export function UIHost() {
  const s = useUI();
  return (
    <>
      {s.form && <FormDialog key={s.form.key} spec={s.form} />}
      {s.confirm && (
        <Overlay onClose={() => { s.confirm!.resolve(false); setUI({ confirm: null }); }}>
          <h2>{s.confirm.text}</h2>
          {s.confirm.detail && <p className="desc">{s.confirm.detail}</p>}
          <div className="actions">
            <button className="btn ghost" onClick={() => { s.confirm!.resolve(false); setUI({ confirm: null }); }}>Cancel</button>
            <button className={`btn primary`} autoFocus onClick={() => { s.confirm!.resolve(true); setUI({ confirm: null }); }}>
              {s.confirm.confirmLabel}
            </button>
          </div>
        </Overlay>
      )}
      {s.custom && s.custom.render(() => setUI({ custom: null }))}
      {s.menu && <MenuHost menu={s.menu} />}
      <div className="toasts" aria-live="polite">
        {s.toasts.map((t) => (
          <div className="toast" key={t.id}>
            {t.text}
            {t.action && (
              <button onClick={() => { t.action!.onClick(); setUI({ toasts: ui.toasts.filter((x) => x.id !== t.id) }); }}>{t.action.label}</button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

// ─── Illustration: the cairn (stacked stones = today's progress) ────────────

export function CairnArt({ sections }: { sections: { done: number; total: number; color: string }[] }) {
  const stones = sections.slice(0, 5);
  const sizes = [
    { rx: 70, ry: 26 }, { rx: 60, ry: 22 }, { rx: 50, ry: 19 }, { rx: 40, ry: 16 }, { rx: 32, ry: 13 },
  ];
  let y = 196;
  const shapes = stones.map((s, i) => {
    const { rx, ry } = sizes[i];
    const cy = y - ry;
    y = cy - ry + 6;
    const frac = s.total ? s.done / s.total : 0;
    return { ...s, rx, ry, cy, frac, i };
  });
  return (
    <svg className="cairn-art" width="170" height="210" viewBox="0 0 170 210" aria-hidden>
      <defs>
        {shapes.map((s) => (
          <clipPath id={`stone-${s.i}`} key={s.i}>
            <ellipse cx={85} cy={s.cy} rx={s.rx} ry={s.ry} />
          </clipPath>
        ))}
        <radialGradient id="shine" cx="35%" cy="25%" r="80%">
          <stop offset="0" stopColor="#fff" stopOpacity=".55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="85" cy="200" rx="74" ry="7" fill="currentColor" opacity=".06" />
      {shapes.map((s) => (
        <g key={s.i} clipPath={`url(#stone-${s.i})`}>
          <rect x={0} y={s.cy - s.ry} width={170} height={s.ry * 2} fill="var(--surface-3)" />
          <rect x={85 - s.rx} y={s.cy - s.ry} width={s.rx * 2 * s.frac} height={s.ry * 2} fill={s.color} style={{ transition: 'width .6s cubic-bezier(.2,.8,.2,1)' }} />
          <ellipse cx={85} cy={s.cy} rx={s.rx} ry={s.ry} fill="url(#shine)" />
        </g>
      ))}
      {shapes.map((s) => <ellipse key={`o${s.i}`} cx={85} cy={s.cy} rx={s.rx - 0.5} ry={s.ry - 0.5} fill="none" stroke="var(--border-strong)" strokeOpacity=".7" />)}
    </svg>
  );
}
