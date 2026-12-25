import { useSyncExternalStore } from 'react';
import { isSealed, type WireRecord } from '../../shared/collections';
import { api } from './api';
import { decryptJson, deriveKek, encryptJson, keyFromBytes, newDataKey, newRecoveryKey, recoveryBytes, unb64, b64, unwrapKey, wrapKey } from './cipher';
import * as idb from './idb';
import { touchAll } from './store';

/**
 * End-to-end encryption ("vault"). A random data key encrypts every record's
 * content before it leaves the device. The server keeps only that key wrapped by
 * the passphrase (PBKDF2, 600k) and by a recovery key, so it can never read it.
 * Each device unlocks the vault once; the key is then kept on the device as a
 * non-extractable CryptoKey.
 */

export type VaultBlob = { v: 1; salt: string; iterations: number; wrapped: string; recovery: string; enabledAt?: number };

type State = { serverEnabled: boolean; unlocked: boolean };
let state: State = { serverEnabled: false, unlocked: false };
let key: CryptoKey | null = null;
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
export const useVault = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state);
export const vaultState = () => state;

export async function loadVaultKey() {
  key = (await idb.getMeta<CryptoKey>('vaultKey')) ?? null;
  const enabled = Boolean(await idb.getMeta<boolean>('vaultEnabled'));
  set({ unlocked: Boolean(key), serverEnabled: enabled });
}

/** Called by sync with the server's view. */
export async function setServerVault(enabled: boolean) {
  if (enabled !== state.serverEnabled) {
    await idb.setMeta('vaultEnabled', enabled);
    set({ serverEnabled: enabled });
  }
}

export const needsUnlock = () => state.serverEnabled && !key;

export async function sealChange(r: WireRecord): Promise<WireRecord> {
  if (!state.serverEnabled || r.deleted) return r;
  if (!key) throw new Error('vault_locked');
  return { ...r, data: { $e: await encryptJson(key, r.data) } };
}

/** Returns null when the record is sealed and this device can't open it. */
export async function openChange(r: WireRecord): Promise<WireRecord | null> {
  if (r.deleted || !isSealed(r.data)) return r;
  if (!key) return null;
  try {
    return { ...r, data: await decryptJson(key, r.data.$e as string) };
  } catch {
    return null;
  }
}

async function remember(k: CryptoKey) {
  // Re-import as non-extractable before persisting on the device.
  const raw = await crypto.subtle.exportKey('raw', k);
  key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await idb.setMeta('vaultKey', key);
  set({ unlocked: true });
}

export async function enableVault(passphrase: string, password: string): Promise<{ recoveryKey: string }> {
  const dk = await newDataKey();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 600_000;
  const rec = newRecoveryKey();
  const blob: VaultBlob = {
    v: 1, salt: b64(salt), iterations,
    wrapped: await wrapKey(await deriveKek(passphrase, salt, iterations), dk),
    recovery: await wrapKey(await keyFromBytes(rec.bytes), dk),
  };
  await api('/auth/vault', { method: 'PUT', body: { password, vault: blob } });
  await remember(dk);
  await idb.setMeta('vaultEnabled', true);
  set({ serverEnabled: true });
  await touchAll(); // re-upload everything, now encrypted
  return { recoveryKey: rec.text };
}

async function fetchBlob(): Promise<VaultBlob> {
  const r = await api<{ vault: VaultBlob | null }>('/auth/vault');
  if (!r.vault) throw new Error('The vault is not enabled for this account.');
  return r.vault;
}

export async function unlockVault(secret: { passphrase?: string; recoveryKey?: string }) {
  const blob = await fetchBlob();
  let dk: CryptoKey;
  try {
    dk = secret.recoveryKey
      ? await unwrapKey(await keyFromBytes(recoveryBytes(secret.recoveryKey)), blob.recovery, true)
      : await unwrapKey(await deriveKek(secret.passphrase ?? '', unb64(blob.salt), blob.iterations), blob.wrapped, true);
  } catch {
    throw new Error(secret.recoveryKey ? 'That recovery key doesn’t match.' : 'That passphrase doesn’t match.');
  }
  await remember(dk);
  await idb.setMeta('vaultEnabled', true);
  set({ serverEnabled: true });
  return dk;
}

/** New passphrase (and recovery key) for the same data key. Needs the vault unlocked with an extractable key. */
export async function changePassphrase(current: { passphrase?: string; recoveryKey?: string }, next: string, password: string) {
  const dk = await unlockVault(current);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const rec = newRecoveryKey();
  const blob: VaultBlob = {
    v: 1, salt: b64(salt), iterations: 600_000,
    wrapped: await wrapKey(await deriveKek(next, salt, 600_000), dk),
    recovery: await wrapKey(await keyFromBytes(rec.bytes), dk),
  };
  await api('/auth/vault', { method: 'PUT', body: { password, vault: blob } });
  return { recoveryKey: rec.text };
}

export async function disableVault(password: string) {
  await api('/auth/vault', { method: 'DELETE', body: { password } });
  await idb.setMeta('vaultEnabled', false);
  set({ serverEnabled: false });
  await touchAll(); // re-upload everything as plain data (the key stays to read stragglers)
}

export async function forgetVaultKey() {
  key = null;
  await idb.setMeta('vaultKey', undefined);
  set({ unlocked: false });
}
