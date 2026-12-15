import { useSyncExternalStore } from 'react';
import { App as CapApp } from '@capacitor/app';
import * as idb from './idb';
import { isNative } from './platform';

/**
 * Device lock. Separate from the server session: the app locks itself after a
 * period of inactivity (or when backgrounded on Android) and unlocks offline
 * against a PBKDF2 verifier of the password saved at sign-in.
 */

const ITERATIONS = 210_000;
const MAX_LOCAL_ATTEMPTS = 5;
type Verifier = { salt: string; hash: string; iterations: number };

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return b64(bits);
}

export async function saveVerifier(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await idb.setMeta('verifier', { salt: b64(salt), hash: await derive(password, salt, ITERATIONS), iterations: ITERATIONS } satisfies Verifier);
  localStorage.setItem('cairn.lockFailures', '0');
}

export async function hasVerifier() {
  return Boolean(await idb.getMeta<Verifier>('verifier'));
}

/** 'ok' | 'bad' | 'reset' (too many tries: verifier wiped, a full sign-in is required). */
export async function verifyLocal(password: string): Promise<'ok' | 'bad' | 'reset'> {
  const v = await idb.getMeta<Verifier>('verifier');
  if (!v) return 'reset';
  const hash = await derive(password, unb64(v.salt), v.iterations);
  let diff = hash.length ^ v.hash.length;
  for (let i = 0; i < Math.min(hash.length, v.hash.length); i++) diff |= hash.charCodeAt(i) ^ v.hash.charCodeAt(i);
  if (diff === 0) {
    localStorage.setItem('cairn.lockFailures', '0');
    return 'ok';
  }
  const fails = Number(localStorage.getItem('cairn.lockFailures') || 0) + 1;
  localStorage.setItem('cairn.lockFailures', String(fails));
  if (fails >= MAX_LOCAL_ATTEMPTS) {
    await idb.setMeta('verifier', undefined);
    return 'reset';
  }
  await new Promise((r) => setTimeout(r, 300 * fails));
  return 'bad';
}

// ─── Lock state ─────────────────────────────────────────────────────────────

export const LOCK_OPTIONS = [
  { value: 1, label: '1 minute' },
  { value: 5, label: '5 minutes' },
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 60, label: '1 hour' },
  { value: 240, label: '4 hours' },
  { value: 0, label: 'Never' },
];

export const getLockAfter = () => Number(localStorage.getItem('cairn.lockAfter') ?? 15);
export const setLockAfter = (m: number) => localStorage.setItem('cairn.lockAfter', String(m));
export const getLockOnBackground = () => localStorage.getItem('cairn.lockOnBackground') === '1';
export const setLockOnBackground = (v: boolean) => localStorage.setItem('cairn.lockOnBackground', v ? '1' : '0');

let locked = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
let lastWrite = 0;

export function markActive() {
  const now = Date.now();
  if (now - lastWrite > 5000) {
    localStorage.setItem('cairn.lastActive', String(now));
    lastWrite = now;
  }
}

const idleTooLong = () => {
  const after = getLockAfter();
  if (!after) return false;
  return Date.now() - Number(localStorage.getItem('cairn.lastActive') || 0) > after * 60_000;
};

export function lockNow() {
  locked = true;
  emit();
}
export function unlock() {
  locked = false;
  localStorage.setItem('cairn.lastActive', String(Date.now()));
  emit();
}

let watching = false;
export function startLockWatch() {
  if (watching) return;
  watching = true;
  if (idleTooLong()) locked = true;
  const onAct = () => !locked && markActive();
  for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchstart']) window.addEventListener(ev, onAct, { passive: true });
  setInterval(() => {
    if (!locked && idleTooLong()) lockNow();
  }, 15_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !locked && idleTooLong()) lockNow();
  });
  if (isNative) {
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive && getLockOnBackground()) lockNow();
      if (isActive && !locked && idleTooLong()) lockNow();
    });
  }
  emit();
}

export function useLocked() {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => locked);
}
