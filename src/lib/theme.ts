import { useSyncExternalStore } from 'react';

/**
 * Appearance, per device (so a phone and a laptop can differ). Applied before
 * first paint from localStorage. A palette is a family with a light and a dark
 * variant; "mode" picks between them (or follows the system).
 */

export type Mode = 'light' | 'dark' | 'system' | 'auto';
export type Palette =
  | 'cairn' | 'paper' | 'midnight' | 'forest' | 'ember' | 'glacier' | 'mocha' | 'bloom' | 'oled'
  | 'sage' | 'rose' | 'ocean' | 'sand' | 'lilac' | 'contrast';
export type Accent = 'auto' | 'blue' | 'indigo' | 'green' | 'teal' | 'violet' | 'pink' | 'orange' | 'amber' | 'red';
export type Appearance = { mode: Mode; palette: Palette; accent: Accent; scale: number; density: 'comfortable' | 'compact'; motion: 'full' | 'reduced'; v?: number };

/** [canvas, card, ink, accent] for light and dark; the full token sets live in styles.css. */
type Swatch = [string, string, string, string];
export const PALETTES: { id: Palette; name: string; desc: string; light: Swatch; dark: Swatch }[] = [
  { id: 'cairn', name: 'Cairn', desc: 'Warm stone and moss', light: ['#f2efe8', '#fffdf8', '#1e1b16', '#3d6b4f'], dark: ['#11100d', '#1a1814', '#ede8df', '#9fd0ae'] },
  { id: 'midnight', name: 'Midnight', desc: 'Ink blue and indigo', light: ['#eef0f8', '#ffffff', '#161a2e', '#4f46e5'], dark: ['#0b0d1a', '#131628', '#e6e8f5', '#a5b4fc'] },
  { id: 'forest', name: 'Forest', desc: 'Pine and fresh mint', light: ['#e9f0ea', '#fbfdfb', '#10231a', '#146c43'], dark: ['#08120d', '#0f1c15', '#e1efe6', '#6ee7a8'] },
  { id: 'ember', name: 'Ember', desc: 'Peach and terracotta', light: ['#faf0e8', '#fffaf6', '#2b1810', '#c2410c'], dark: ['#140d09', '#1e1510', '#f5e9e0', '#fdba74'] },
  { id: 'glacier', name: 'Glacier', desc: 'Ice and clear cyan', light: ['#eaf3f6', '#fcfeff', '#0e2530', '#0e7490'], dark: ['#071217', '#0e1c23', '#e0eff4', '#67e8f9'] },
  { id: 'mocha', name: 'Mocha', desc: 'Coffee and caramel', light: ['#f1ebe4', '#fdfaf7', '#2a1f17', '#8a5a2b'], dark: ['#130e0b', '#1d1612', '#f0e6dc', '#e9b97a'] },
  { id: 'bloom', name: 'Bloom', desc: 'Orchid and plum', light: ['#f7eef6', '#fffcff', '#2a1428', '#a21caf'], dark: ['#140b14', '#1e121e', '#f6e8f4', '#f0abfc'] },
  { id: 'paper', name: 'Paper', desc: 'Warm white, ink black', light: ['#f4f4f2', '#ffffff', '#171717', '#000000'], dark: ['#0b0b0b', '#141414', '#ededed', '#ededed'] },
  { id: 'oled', name: 'True black', desc: 'Pure black for OLED screens', light: ['#f4f4f2', '#ffffff', '#171717', '#000000'], dark: ['#000000', '#0a0a0a', '#ededed', '#ededed'] },
  { id: 'sage', name: 'Sage', desc: 'Soft green calm', light: ['#eef2ec', '#fdfefc', '#1d2a20', '#24412c'], dark: ['#0c110d', '#141a15', '#e5ece6', '#cfe3d3'] },
  { id: 'rose', name: 'Rose', desc: 'Blush and plum', light: ['#f6efee', '#fffdfc', '#2b1a1f', '#4a2433'], dark: ['#120c0e', '#1a1316', '#f0e6e8', '#f3c9d4'] },
  { id: 'ocean', name: 'Ocean', desc: 'Mist blue, deep navy', light: ['#edf1f5', '#fdfeff', '#14202c', '#173a5e'], dark: ['#0a0f15', '#121922', '#e3eaf2', '#bcd6f2'] },
  { id: 'sand', name: 'Sand', desc: 'Linen and clay', light: ['#f3eee6', '#fffdf9', '#2a2118', '#4a3320'], dark: ['#100d09', '#1a1611', '#efe8de', '#ecd3b4'] },
  { id: 'lilac', name: 'Lilac', desc: 'Quiet lavender', light: ['#f1eff6', '#fefdff', '#211c2e', '#3a2c63'], dark: ['#0e0c13', '#16141d', '#ebe8f2', '#d3c8f5'] },
  { id: 'contrast', name: 'High contrast', desc: 'Maximum legibility', light: ['#ffffff', '#ffffff', '#000000', '#000000'], dark: ['#000000', '#000000', '#ffffff', '#ffffff'] },
];

/** Accent swatches; each has a light-mode and dark-mode value that keep ≥ 4.5:1 with its text. */
export const ACCENTS: { id: Accent; name: string; light: string; dark: string }[] = [
  { id: 'auto', name: 'Theme colour', light: '', dark: '' },
  { id: 'blue', name: 'Blue', light: '#1f63c7', dark: '#7fb0f5' },
  { id: 'indigo', name: 'Indigo', light: '#4f46e5', dark: '#a5b4fc' },
  { id: 'violet', name: 'Violet', light: '#6d3fc0', dark: '#c4b5fd' },
  { id: 'pink', name: 'Pink', light: '#b2346f', dark: '#f3a3c6' },
  { id: 'red', name: 'Red', light: '#b42a2a', dark: '#f49b9b' },
  { id: 'orange', name: 'Orange', light: '#b4501a', dark: '#f6b07f' },
  { id: 'amber', name: 'Amber', light: '#975a00', dark: '#fbbf24' },
  { id: 'green', name: 'Green', light: '#2f6b45', dark: '#8fd1a5' },
  { id: 'teal', name: 'Teal', light: '#0f6b6b', dark: '#7fd3cf' },
];

const DEFAULT: Appearance = { mode: 'system', palette: 'cairn', accent: 'auto', scale: 1, density: 'comfortable', motion: 'full', v: 2 };

export function getAppearance(): Appearance {
  try {
    const saved = JSON.parse(localStorage.getItem('cairn.appearance') || 'null');
    const legacy = localStorage.getItem('cairn.theme') as Mode | null;
    const a: Appearance = { ...DEFAULT, ...(legacy ? { mode: legacy } : {}), ...(saved ?? {}) };
    // v2.1: the untouched old default (Paper + ink accent) moves to the new Cairn theme once.
    if (saved && !saved.v) { if (a.palette === 'paper' && a.accent === 'auto') a.palette = 'cairn'; a.v = 2; }
    if (!PALETTES.some((p) => p.id === a.palette)) a.palette = 'cairn';
    if (!ACCENTS.some((x) => x.id === a.accent)) a.accent = 'auto';
    return a;
  } catch {
    return DEFAULT;
  }
}

const subs = new Set<() => void>();
let current = getAppearance();

/** "Time of day": light from 07:00, dark from 19:00. */
const nightNow = () => { const h = new Date().getHours(); return h < 7 || h >= 19; };

export function isDark(a = current) {
  return a.mode === 'dark' || (a.mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) || (a.mode === 'auto' && nightNow());
}

// Flip at 07:00 / 19:00 without a reload.
setInterval(() => { if (current.mode === 'auto' && (document.documentElement.dataset.theme === 'dark') !== nightNow()) applyAppearance(); }, 60_000);

export function applyAppearance(patch: Partial<Appearance> = {}) {
  current = { ...current, ...patch };
  localStorage.setItem('cairn.appearance', JSON.stringify(current));
  localStorage.removeItem('cairn.theme');
  const root = document.documentElement;
  const dark = isDark(current);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.palette = current.palette;
  root.dataset.density = current.density;
  root.dataset.motion = current.motion;
  root.style.setProperty('--ui-scale', String(current.scale));
  const accent = ACCENTS.find((x) => x.id === current.accent);
  if (accent && accent.id !== 'auto') {
    root.style.setProperty('--accent', dark ? accent.dark : accent.light);
    root.style.setProperty('--on-accent', dark ? '#0b0b0b' : '#ffffff');
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--on-accent');
  }
  const p = PALETTES.find((x) => x.id === current.palette) ?? PALETTES[0];
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', (dark ? p.dark : p.light)[0]);
  subs.forEach((f) => f());
}

export function useAppearance(): [Appearance, (p: Partial<Appearance>) => void] {
  const a = useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => current);
  return [a, applyAppearance];
}

export function toggleDark() {
  applyAppearance({ mode: isDark() ? 'light' : 'dark' });
}

export const MODES: { id: Mode; label: string; desc: string }[] = [
  { id: 'system', label: 'System', desc: 'Follows your device' },
  { id: 'auto', label: 'Time of day', desc: 'Light 7:00–19:00, dark at night' },
  { id: 'light', label: 'Light', desc: '' },
  { id: 'dark', label: 'Dark', desc: '' },
];
