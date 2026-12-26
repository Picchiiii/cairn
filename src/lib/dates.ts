/** All dates are local calendar dates as 'YYYY-MM-DD' strings. */

export const pad = (n: number) => String(n).padStart(2, '0');
export const toKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => toKey(new Date());
export const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
export const addDays = (s: string, n: number) => {
  const d = parse(s);
  d.setDate(d.getDate() + n);
  return toKey(d);
};
export const addMonths = (s: string, n: number) => {
  const d = parse(s);
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  return toKey(d);
};
export const weekday = (s: string) => parse(s).getDay(); // 0 = Sunday
export const monthKey = (s: string) => s.slice(0, 7);
export const startOfMonth = (s: string) => s.slice(0, 8) + '01';
export const daysInMonth = (s: string) => {
  const d = parse(s);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
};
export const endOfMonth = (s: string) => s.slice(0, 8) + pad(daysInMonth(s));
export function startOfWeek(s: string, weekStart = 1) {
  const diff = (weekday(s) - weekStart + 7) % 7;
  return addDays(s, -diff);
}
export const weekDays = (s: string, weekStart = 1) => Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(s, weekStart), i));
export const diffDays = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / 86_400_000);
export const range = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, opts);
const cacheF = new Map<string, Intl.DateTimeFormat>();
const f = (k: string, o: Intl.DateTimeFormatOptions) => {
  let x = cacheF.get(k);
  if (!x) cacheF.set(k, (x = fmt(o)));
  return x;
};
export const dayName = (s: string, style: 'long' | 'short' = 'long') => f('wd' + style, { weekday: style }).format(parse(s));
export const shortDate = (s: string) => f('md', { month: 'short', day: 'numeric' }).format(parse(s));
export const longDate = (s: string) => f('wmd', { weekday: 'long', month: 'short', day: 'numeric' }).format(parse(s));
export const monthTitle = (s: string) => f('my', { month: 'long', year: 'numeric' }).format(parse(s));
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const orderedWeekdays = (weekStart = 1) => Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);

export function weekLabel(s: string, weekStart = 1) {
  const a = startOfWeek(s, weekStart);
  return `${shortDate(a)} - ${shortDate(addDays(a, 6))}`;
}

/** '06:30' → '6:30 am' (or keep 24h). */
export function fmtTime(hm?: string | null, h24 = false) {
  if (!hm) return '';
  const [h, m] = hm.split(':').map(Number);
  if (h24) return `${pad(h)}:${pad(m)}`;
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? 'am' : 'pm'}`;
}
export const nowHM = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
export function relTime(ms: number) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
export const minutesLabel = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`);
