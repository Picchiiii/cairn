import { useSyncExternalStore } from 'react';

/**
 * Appearance, per device (so a phone and a laptop can differ). Applied before
 * first paint from localStorage. A palette is a family with a light and a dark
 * variant; "mode" picks between them (or follows the system).
 */

export type Mode = 'light' | 'dark' | 'system';
export type Palette = 'paper' | 'sage' | 'rose' | 'ocean' | 'sand' | 'lilac' | 'contrast';
export type Accent = 'auto' | 'blue' | 'green' | 'violet' | 'pink' | 'orange' | 'teal' | 'red';
export type Appearance = { mode: Mode; palette: Palette; accent: Accent; scale: number; density: 'comfortable' | 'compact'; motion: 'full' | 'reduced' };

export const PALETTES: { id: Palette; name: string; desc: string; light: [string, string, string]; dark: [string, string, string] }[] = [
  { id: 'paper', name: 'Paper', desc: 'Warm white, ink black', light: ['#f4f4f2', '#ffffff', '#171717'], dark: ['#0b0b0b', '#141414', '#ededed'] },
  { id: 'sage', name: 'Sage', desc: 'Soft green calm', light: ['#eef2ec', '#fdfefc', '#1d2a20'], dark: ['#0c110d', '#141a15', '#e5ece6'] },
  { id: 'rose', name: 'Rose', desc: 'Blush and plum', light: ['#f6efee', '#fffdfc', '#2b1a1f'], dark: ['#120c0e', '#1a1316', '#f0e6e8'] },
  { id: 'ocean', name: 'Ocean', desc: 'Mist blue, deep navy', light: ['#edf1f5', '#fdfeff', '#14202c'], dark: ['#0a0f15', '#121922', '#e3eaf2'] },
  { id: 'sand', name: 'Sand', desc: 'Linen and clay', light: ['#f3eee6', '#fffdf9', '#2a2118'], dark: ['#100d09', '#1a1611', '#efe8de'] },
  { id: 'lilac', name: 'Lilac', desc: 'Quiet lavender', light: ['#f1eff6', '#fefdff', '#211c2e'], dark: ['#0e0c13', '#16141d', '#ebe8f2'] },
  { id: 'contrast', name: 'High contrast', desc: 'Maximum legibility', light: ['#ffffff', '#ffffff', '#000000'], dark: ['#000000', '#000000', '#ffffff'] },
];

/** Accent swatches; each has a light-mode and dark-mode value that keep ≥ 4.5:1 with its text. */
export const ACCENTS: { id: Accent; name: string; light: string; dark: string }[] = [
  { id: 'auto', name: 'Ink', light: '', dark: '' },
  { id: 'blue', name: 'Blue', light: '#1f63c7', dark: '#7fb0f5' },
  { id: 'green', name: 'Green', light: '#2f6b45', dark: '#8fd1a5' },
  { id: 'teal', name: 'Teal', light: '#0f6b6b', dark: '#7fd3cf' },
  { id: 'violet', name: 'Violet', light: '#5a3fc0', dark: '#b6a6f5' },
  { id: 'pink', name: 'Pink', light: '#b2346f', dark: '#f3a3c6' },
  { id: 'orange', name: 'Orange', light: '#b4501a', dark: '#f6b07f' },
  { id: 'red', name: 'Red', light: '#b42a2a', dark: '#f49b9b' },
];

const DEFAULT: Appearance = { mode: 'system', palette: 'paper', accent: 'auto', scale: 1, density: 'comfortable', motion: 'full' };

export function getAppearance(): Appearance {
  try {
    const saved = JSON.parse(localStorage.getItem('cairn.appearance') || 'null');
    const legacy = localStorage.getItem('cairn.theme') as Mode | null;
    return { ...DEFAULT, ...(legacy ? { mode: legacy } : {}), ...(saved ?? {}) };
  } catch {
    return DEFAULT;
  }
}

const subs = new Set<() => void>();
let current = getAppearance();

export function isDark(a = current) {
  return a.mode === 'dark' || (a.mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
}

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
