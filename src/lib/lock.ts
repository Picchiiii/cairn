import { useSyncExternalStore } from 'react';
import { App as CapApp } from '@capacitor/app';
import { b64, deriveKek, newDataKey, unb64, unwrapKey, wrapKey } from './cipher';
import * as idb from './idb';
import { isNative } from './platform';

/**
 * App lock, per device and opt-in. A passcode (PIN or phrase) unlocks Cairn
 * offline against a PBKDF2 verifier. With "encrypt data on this device" on, the
 * local database is also encrypted with a key wrapped by the passcode, so the
 * data can't be read from the device at all until it is unlocked.
 */

const ITERATIONS = 310_000;
const MAX_LOCAL_ATTEMPTS = 8;
type Verifier = { salt: string; hash: string; iterations: number };
type LocalEnc = { salt: string; iterations: number; wrapped: string };

async function hashOf(secret: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256));
}
const same = (a: string, b: string) => {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export const hasPasscode = async () => Boolean(await idb.getMeta<Verifier>('verifier'));
export const isEncryptedAtRest = async () => Boolean(await idb.getMeta<LocalEnc>('localEnc'));

async function checkPasscode(passcode: string) {
  const v = await idb.getMeta<Verifier>('verifier');
  return Boolean(v && same(await hashOf(passcode, unb64(v.salt), v.iterations), v.hash));
}

export async function setPasscode(passcode: string, current?: string) {
  const enc = await idb.getMeta<LocalEnc>('localEnc');
  if (enc) {
    if (!current || !(await checkPasscode(current))) throw new Error('Enter your current passcode.');
    // Re-wrap the device key under the new passcode.
    const dk = await unwrapKey(await deriveKek(current, unb64(enc.salt), enc.iterations), enc.wrapped, true);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    await idb.setMeta('localEnc', { salt: b64(salt), iterations: ITERATIONS, wrapped: await wrapKey(await deriveKek(passcode, salt, ITERATIONS), dk) } satisfies LocalEnc);
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await idb.setMeta('verifier', { salt: b64(salt), hash: await hashOf(passcode, salt, ITERATIONS), iterations: ITERATIONS } satisfies Verifier);
  localStorage.setItem('cairn.lockFailures', '0');
}

export async function removePasscode(current: string) {
  if (!(await checkPasscode(current))) throw new Error('That passcode doesn’t match.');
  if (await isEncryptedAtRest()) throw new Error('Turn off device encryption first.');
  await idb.setMeta('verifier', undefined);
}

export async function enableDeviceEncryption(passcode: string) {
  if (!(await checkPasscode(passcode))) throw new Error('That passcode doesn’t match.');
  const dk = await newDataKey();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const wrapped = await wrapKey(await deriveKek(passcode, salt, ITERATIONS), dk);
  const nonExtractable = await unwrapKey(await deriveKek(passcode, salt, ITERATIONS), wrapped);
  await idb.rewriteAll(null, nonExtractable);
  await idb.setMeta('localEnc', { salt: b64(salt), iterations: ITERATIONS, wrapped } satisfies LocalEnc);
}

export async function disableDeviceEncryption(passcode: string) {
  const enc = await idb.getMeta<LocalEnc>('localEnc');
  if (!enc) return;
  if (!(await checkPasscode(passcode))) throw new Error('That passcode doesn’t match.');
  const dk = await unwrapKey(await deriveKek(passcode, unb64(enc.salt), enc.iterations), enc.wrapped);
  await idb.rewriteAll(dk, null);
  await idb.setMeta('localEnc', undefined);
}

/** 'ok' | 'bad' | 'reset' (too many tries: this device's lock and local data are wiped; sign in again). */
export async function verifyLocal(passcode: string): Promise<'ok' | 'bad' | 'reset'> {
  const v = await idb.getMeta<Verifier>('verifier');
  if (!v) return 'reset';
  if (await checkPasscode(passcode)) {
    const enc = await idb.getMeta<LocalEnc>('localEnc');
    if (enc) idb.setCipher(await unwrapKey(await deriveKek(passcode, unb64(enc.salt), enc.iterations), enc.wrapped));
    localStorage.setItem('cairn.lockFailures', '0');
    return 'ok';
  }
  const fails = Number(localStorage.getItem('cairn.lockFailures') || 0) + 1;
  localStorage.setItem('cairn.lockFailures', String(fails));
  if (fails >= MAX_LOCAL_ATTEMPTS) {
    // Data on the server is safe; this device forgets everything.
    await idb.clearAll();
    localStorage.setItem('cairn.lockFailures', '0');
    return 'reset';
  }
  await new Promise((r) => setTimeout(r, 300 * fails));
  return 'bad';
}
export const attemptsLeft = () => MAX_LOCAL_ATTEMPTS - Number(localStorage.getItem('cairn.lockFailures') || 0);

// ─── Lock state ─────────────────────────────────────────────────────────────

export const LOCK_OPTIONS = [
  { value: 1, label: '1 minute' },
  { value: 5, label: '5 minutes' },
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 60, label: '1 hour' },
  { value: 240, label: '4 hours' },
  { value: 0, label: 'Only when I lock it' },
];

export const getLockAfter = () => Number(localStorage.getItem('cairn.lockAfter') ?? 15);
export const setLockAfter = (m: number) => localStorage.setItem('cairn.lockAfter', String(m));
export const getLockOnBackground = () => localStorage.getItem('cairn.lockOnBackground') === '1';
export const setLockOnBackground = (v: boolean) => localStorage.setItem('cairn.lockOnBackground', v ? '1' : '0');

let enabled = false;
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

let beforeLock: (() => Promise<void>) | null = null;
/** Lets the app flush writes before an encrypted device drops its key. */
export const onBeforeLock = (fn: () => Promise<void>) => { beforeLock = fn; };

export async function lockNow() {
  if (!enabled) return;
  if (await isEncryptedAtRest()) {
    // Forget the key and everything in memory: reloading lands on the lock screen.
    await beforeLock?.().catch(() => {});
    idb.setCipher(null);
    location.reload();
    return;
  }
  locked = true;
  emit();
}
/** At start-up: lock if the passcode is on and the device was idle past the limit. */
export function lockIfIdle() {
  if (getLockAfter() && Date.now() - Number(localStorage.getItem('cairn.lastActive') || 0) > getLockAfter() * 60_000) {
    locked = true;
    emit();
  }
}
export function unlock() {
  locked = false;
  localStorage.setItem('cairn.lastActive', String(Date.now()));
  emit();
}
export async function refreshLockEnabled() {
  enabled = await hasPasscode();
  if (!enabled) locked = false;
  emit();
}
export const lockEnabled = () => enabled;

let watching = false;
export async function startLockWatch() {
  await refreshLockEnabled();
  if (watching) return;
  watching = true;
  if (enabled && idleTooLong()) lockNow();
  const onAct = () => !locked && markActive();
  for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchstart']) window.addEventListener(ev, onAct, { passive: true });
  setInterval(() => {
    if (enabled && !locked && idleTooLong()) lockNow();
  }, 15_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && enabled && !locked && idleTooLong()) lockNow();
  });
  if (isNative) {
    CapApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive && enabled && getLockOnBackground()) lockNow();
      if (isActive && enabled && !locked && idleTooLong()) lockNow();
    });
  }
  markActive();
  emit();
}

export function useLocked() {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => locked);
}
export function useLockEnabled() {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => enabled);
}
