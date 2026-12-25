import { useSyncExternalStore } from 'react';
import type { SyncResponse, WireRecord } from '../../shared/collections';
import { api, ApiError } from './api';
import * as idb from './idb';
import { deviceId } from './platform';
import { applyRemote, onLocalChange, pendingCount, setPendingCount, setServerTime } from './store';
import { needsUnlock, openChange, sealChange, setServerVault } from './vault';

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error' | 'signed-out' | 'vault-locked';
type State = { status: SyncStatus; lastSyncAt: number | null; pending: number; error: string | null };

let state: State = { status: 'idle', lastSyncAt: null, pending: 0, error: null };
const subs = new Set<() => void>();
const set = (s: Partial<State>) => {
  state = { ...state, ...s, pending: pendingCount() };
  subs.forEach((f) => f());
};

let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;

const openAll = async (list: WireRecord[]) => (await Promise.all(list.map(openChange))).filter((r): r is WireRecord => r !== null);

async function runOnce() {
  if (!navigator.onLine) return set({ status: 'offline' });
  if (needsUnlock()) return set({ status: 'vault-locked', error: null });
  set({ status: 'syncing', error: null });
  let since = (await idb.getMeta<number>('cursor')) ?? 0;
  for (let round = 0; round < 50; round++) {
    const outbox = (await idb.getAll<WireRecord & { key: string }>('outbox')).slice(0, 500);
    const changes = await Promise.all(outbox.map(({ key: _k, ...r }) => sealChange(r)));
    const res = await api<SyncResponse>('/sync', { body: { since, deviceId: deviceId(), changes } });
    setServerTime(res.now);
    await setServerVault(Boolean(res.vault));
    if (needsUnlock()) return set({ status: 'vault-locked', error: null });
    applyRemote(await openAll(res.authoritative));
    applyRemote(await openAll(res.changes));
    since = res.cursor;
    await idb.setMeta('cursor', since);
    // Drop only entries that were not edited again while we were pushing.
    const current = await idb.getAll<WireRecord & { key: string }>('outbox');
    const pushed = new Map(outbox.map((o) => [o.key, o.updatedAt]));
    await idb.deleteMany('outbox', current.filter((c) => pushed.get(c.key) === c.updatedAt).map((c) => c.key));
    const left = await idb.count('outbox');
    setPendingCount(left);
    if (!res.hasMore && left === 0) break;
    if (!res.hasMore && outbox.length === 0) break;
  }
  set({ status: 'idle', lastSyncAt: Date.now() });
}

export async function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await runOnce();
      } while (again);
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 401) set({ status: 'signed-out', error: null });
      else if (err.status === 409 && err.body?.error === 'vault_requires_encryption') {
        await setServerVault(true);
        set({ status: 'vault-locked', error: null });
      } else if ((e as Error).message === 'vault_locked') set({ status: 'vault-locked', error: null });
      else if (err.status === 0) set({ status: 'offline', error: null });
      else set({ status: 'error', error: err.message });
    } finally {
      running = null;
    }
  })();
  return running;
}

export function scheduleSync(ms = 1200) {
  clearTimeout(timer);
  timer = setTimeout(syncNow, ms);
}

export function startSync() {
  if (started) return;
  started = true;
  onLocalChange(() => {
    set({});
    scheduleSync();
  });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => set({ status: 'offline' }));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow());
  setInterval(() => document.visibilityState === 'visible' && syncNow(), 60_000);
}

export async function resetCursor() {
  await idb.setMeta('cursor', 0);
}

export function useSync(): State {
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state);
}
