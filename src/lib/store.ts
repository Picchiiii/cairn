import { useSyncExternalStore } from 'react';
import type { CollectionName, WireRecord } from '../../shared/collections';
import * as idb from './idb';

/**
 * Local-first store. Every read comes from memory; every write lands in memory,
 * then IndexedDB, then the outbox that the sync engine pushes to the server.
 * Conflicts resolve per record by last-write-wins on `updatedAt`.
 */

export type Rec = { id: string; updatedAt: number; createdAt?: number; [k: string]: any };
type Stored = { key: string; collection: CollectionName; id: string; data: Record<string, unknown>; updatedAt: number; deleted: boolean };

const live = new Map<CollectionName, Map<string, Rec>>();
const stamps = new Map<string, number>(); // key → updatedAt, including tombstones
const cache = new Map<CollectionName, Rec[]>();
const listeners = new Set<() => void>();
const colVersion = new Map<CollectionName, number>();
let clockOffset = 0;
let lastStamp = 0;
let pendingWrites: Stored[] = [];
let pendingOutbox: WireRecord[] = [];
let flushQueued = false;
let outboxCount = 0;

const key = (c: string, id: string) => `${c}/${id}`;
const colMap = (c: CollectionName) => {
  let m = live.get(c);
  if (!m) live.set(c, (m = new Map()));
  return m;
};

export function setServerTime(serverNow: number) {
  clockOffset = serverNow - Date.now();
}
/** Monotonic, server-corrected timestamp so LWW is fair across devices with skewed clocks. */
export function stamp() {
  lastStamp = Math.max(lastStamp + 1, Date.now() + clockOffset);
  return lastStamp;
}

export const uid = () =>
  (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`).replace(/-/g, '').slice(0, 20);

function emit(cols: Iterable<CollectionName>) {
  for (const c of cols) {
    cache.delete(c);
    colVersion.set(c, (colVersion.get(c) ?? 0) + 1);
  }
  for (const l of listeners) l();
}

let lastFlush: Promise<void> = Promise.resolve();
/** Resolves once every local write so far is on disk. */
export const flushed = () => new Promise<void>((r) => queueMicrotask(() => lastFlush.then(() => r(), () => r())));

function queueFlush() {
  if (flushQueued) return;
  flushQueued = true;
  let release!: () => void;
  const prev = lastFlush;
  lastFlush = new Promise<void>((r) => (release = r));
  queueMicrotask(async () => {
    await prev.catch(() => {});
    flushQueued = false;
    const w = pendingWrites;
    const o = pendingOutbox;
    pendingWrites = [];
    pendingOutbox = [];
    try {
      await idb.putMany('records', w);
      await idb.putMany('outbox', o.map((r) => ({ ...r, key: key(r.collection, r.id) })));
      outboxCount = await idb.count('outbox');
    } finally {
      release();
    }
    for (const fn of changeHooks) fn();
  });
}

const changeHooks = new Set<() => void>();
/** Called after local writes are persisted (the sync engine listens here). */
export function onLocalChange(fn: () => void) {
  changeHooks.add(fn);
  return () => changeHooks.delete(fn);
}
export const pendingCount = () => outboxCount;
export const setPendingCount = (n: number) => { outboxCount = n; };

function writeLocal(collection: CollectionName, id: string, data: Rec | null, updatedAt: number, toOutbox: boolean) {
  const k = key(collection, id);
  stamps.set(k, updatedAt);
  const m = colMap(collection);
  const clean: Record<string, unknown> = data ? { ...data } : {};
  delete clean.id;
  delete clean.updatedAt;
  if (data) m.set(id, { ...(clean as object), id, updatedAt } as Rec);
  else m.delete(id);
  pendingWrites.push({ key: k, collection, id, data: clean, updatedAt, deleted: !data });
  if (toOutbox) pendingOutbox.push({ collection, id, data: clean, updatedAt, deleted: !data });
  queueFlush();
}

// ─── Public API ─────────────────────────────────────────────────────────────

export async function loadFromDisk() {
  const rows = await idb.getAll<Stored>('records');
  for (const r of rows) {
    stamps.set(r.key, r.updatedAt);
    if (!r.deleted) colMap(r.collection).set(r.id, { ...r.data, id: r.id, updatedAt: r.updatedAt } as Rec);
    lastStamp = Math.max(lastStamp, r.updatedAt);
  }
  outboxCount = await idb.count('outbox');
  emit(live.keys());
}

export function all<T extends Rec = Rec>(c: CollectionName): T[] {
  let arr = cache.get(c);
  if (!arr) {
    arr = [...colMap(c).values()];
    cache.set(c, arr);
  }
  return arr as T[];
}

export function get<T extends Rec = Rec>(c: CollectionName, id: string): T | undefined {
  return colMap(c).get(id) as T | undefined;
}

/** Create or merge-update. Returns the id. */
export function put<T extends Partial<Rec>>(c: CollectionName, value: T & { id?: string }): string {
  const id = value.id ?? uid();
  const prev = colMap(c).get(id);
  const now = stamp();
  const next = { ...(prev ?? { createdAt: now }), ...value, id } as Rec;
  writeLocal(c, id, next, now, true);
  emit([c]);
  return id;
}

export function putMany(c: CollectionName, values: Array<Partial<Rec> & { id?: string }>) {
  for (const v of values) {
    const id = v.id ?? uid();
    const prev = colMap(c).get(id);
    const now = stamp();
    writeLocal(c, id, { ...(prev ?? { createdAt: now }), ...v, id } as Rec, now, true);
  }
  emit([c]);
}

export function remove(c: CollectionName, id: string): Rec | undefined {
  const prev = colMap(c).get(id);
  writeLocal(c, id, null, stamp(), true);
  emit([c]);
  return prev;
}

/** Restore a record removed with `remove` (undo). */
export function restore(c: CollectionName, rec: Rec) {
  writeLocal(c, rec.id, { ...rec }, stamp(), true);
  emit([c]);
}

/** Toggle a deterministic "done" mark, e.g. toggleCheck('habit', habitId, '2026-12-15'). */
export function toggleCheck(kind: string, refId: string, date: string, value?: boolean) {
  const id = `${kind}:${refId}:${date}`;
  const cur = Boolean(colMap('checks').get(id)?.done);
  const next = value ?? !cur;
  put('checks', { id, done: next, kind, refId, date, at: next ? Date.now() : null });
  return next;
}
export const isChecked = (kind: string, refId: string, date: string) => Boolean(colMap('checks').get(`${kind}:${refId}:${date}`)?.done);

/** Apply records from the server. Newer-or-equal remote versions win. */
export function applyRemote(records: WireRecord[]) {
  const touched = new Set<CollectionName>();
  for (const r of records) {
    const k = key(r.collection, r.id);
    const local = stamps.get(k) ?? -1;
    if (r.updatedAt <= local) continue;
    writeLocal(r.collection, r.id, r.deleted ? null : ({ ...r.data, id: r.id } as Rec), r.updatedAt, false);
    lastStamp = Math.max(lastStamp, r.updatedAt);
    touched.add(r.collection);
  }
  if (touched.size) emit(touched);
  return touched.size;
}

/**
 * Re-queues every record (and tombstone) for upload with a fresh timestamp.
 * Used when switching end-to-end encryption on or off, so the server copy is
 * rewritten in the new form.
 */
export async function touchAll() {
  const rows = await idb.getAll<Stored>('records');
  const out: WireRecord[] = [];
  for (const r of rows) {
    const updatedAt = stamp();
    stamps.set(r.key, updatedAt);
    const m = colMap(r.collection);
    if (!r.deleted) m.set(r.id, { ...r.data, id: r.id, updatedAt } as Rec);
    out.push({ collection: r.collection, id: r.id, data: r.data, updatedAt, deleted: r.deleted });
  }
  for (let i = 0; i < out.length; i += 500) {
    const part = out.slice(i, i + 500);
    await idb.putMany('records', part.map((r) => ({ ...r, key: key(r.collection, r.id) })));
    await idb.putMany('outbox', part.map((r) => ({ ...r, key: key(r.collection, r.id) })));
  }
  outboxCount = await idb.count('outbox');
  emit(live.keys());
  for (const fn of changeHooks) fn();
  return out.length;
}

export function totalRecords() {
  let n = 0;
  for (const m of live.values()) n += m.size;
  return n;
}

export function snapshot() {
  const out: Record<string, Rec[]> = {};
  for (const [c, m] of live) out[c] = [...m.values()];
  return out;
}

export async function wipeLocal() {
  live.clear();
  stamps.clear();
  cache.clear();
  await idb.clearAll();
  outboxCount = 0;
  emit([]);
}

export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ─── React hooks ────────────────────────────────────────────────────────────

export function useCollection<T extends Rec = Rec>(c: CollectionName): T[] {
  return useSyncExternalStore(subscribe, () => all<T>(c));
}

export function useRecord<T extends Rec = Rec>(c: CollectionName, id: string): T | undefined {
  useSyncExternalStore(subscribe, () => colVersion.get(c) ?? 0);
  return get<T>(c, id);
}

/** Re-render on any change to the given collections. */
export function useVersion(...cols: CollectionName[]) {
  return useSyncExternalStore(subscribe, () => cols.map((c) => colVersion.get(c) ?? 0).join('.'));
}
