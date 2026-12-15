import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, dayName, parse, today, weekDays, weekLabel } from '../lib/dates';
import { useSettings } from '../lib/settings';
import { Ring } from './ui';

export function WeekNav({ date, onChange, unit = 'week', label }: { date: string; onChange: (d: string) => void; unit?: 'week' | 'day'; label?: string }) {
  const [p] = useSettings('profile');
  const step = unit === 'week' ? 7 : 1;
  const t = today();
  return (
    <div className="week-nav">
      <button className="icon-btn" onClick={() => onChange(addDays(date, -step))} aria-label={`Previous ${unit}`}><ChevronLeft size={16} /></button>
      <span className="label">{label ?? weekLabel(date, p.weekStart)}</span>
      <button className="icon-btn" onClick={() => onChange(addDays(date, step))} aria-label={`Next ${unit}`}><ChevronRight size={16} /></button>
      {date !== t && <button className="btn sm" onClick={() => onChange(t)}>Today</button>}
    </div>
  );
}

export function WeekStrip({ date, onChange, progress, sublabel }: { date: string; onChange: (d: string) => void; progress?: (d: string) => number; sublabel?: (d: string) => string }) {
  const [p] = useSettings('profile');
  const t = today();
  return (
    <div className="week-strip" role="group" aria-label="Pick a day">
      {weekDays(date, p.weekStart).map((d) => {
        const pct = progress?.(d) ?? 0;
        return (
          <button key={d} className={`day-tile ${d === t ? 'is-today' : ''}`} aria-pressed={d === date} onClick={() => onChange(d)} aria-label={`${dayName(d)} ${parse(d).getDate()}`}>
            {dayName(d, 'short')}
            {progress ? (
              <span className="ring-wrap">
                <Ring pct={pct} size={34} />
                <span>{parse(d).getDate()}</span>
              </span>
            ) : (
              <b style={{ fontSize: 15 }}>{parse(d).getDate()}</b>
            )}
            {sublabel && <small className="ellipsis" style={{ maxWidth: '100%', fontWeight: 400, opacity: 0.75 }}>{sublabel(d)}</small>}
          </button>
        );
      })}
    </div>
  );
}
