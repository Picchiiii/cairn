import { getSettings } from './settings';

/** Categorical slots, in fixed order (validated palette; see docs/DESIGN.md). Slot 9+ folds into neutral. */
export const SERIES_LIGHT = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const SERIES_DARK = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
export const seriesVar = (slot: number) => (slot >= 0 && slot < 8 ? `var(--series-${slot + 1})` : 'var(--series-other)');

let fmtCache: { cur: string; f: Intl.NumberFormat; f0: Intl.NumberFormat } | null = null;
function formatters() {
  const cur = getSettings('profile').currency || 'USD';
  if (!fmtCache || fmtCache.cur !== cur) {
    fmtCache = {
      cur,
      f: new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: 2 }),
      f0: new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: 0 }),
    };
  }
  return fmtCache;
}
export const money = (n: number, whole = true) => (whole ? formatters().f0 : formatters().f).format(Number(n) || 0);
export const currencySymbol = () =>
  formatters().f0.formatToParts(0).find((p) => p.type === 'currency')?.value ?? '';
