import type { InStatement, Row } from '@libsql/client';
import { isCollection, MAX_RECORD_BYTES, type CollectionName, type WireRecord } from '../shared/collections.js';
import { db } from './db.js';

export function rowToWire(r: Row): WireRecord {
  return {
    collection: String(r.collection) as CollectionName,
    id: String(r.id),
    data: JSON.parse(String(r.data)),
    updatedAt: Number(r.updated_at),
    deleted: Boolean(Number(r.deleted)),
    seq: Number(r.seq),
  };
}

export function validateChange(ch: unknown): WireRecord {
  const c = ch as WireRecord;
  if (!c || typeof c !== 'object') throw new Error('change must be an object');
  if (!isCollection(String(c.collection))) throw new Error(`unknown collection ${c.collection}`);
  if (typeof c.id !== 'string' || !c.id || c.id.length > 200) throw new Error('bad id');
  if (!Number.isFinite(c.updatedAt)) throw new Error('bad updatedAt');
  if (c.data === null || typeof c.data !== 'object' || Array.isArray(c.data)) throw new Error('data must be an object');
  return { collection: c.collection, id: c.id, data: c.data, updatedAt: Math.floor(c.updatedAt), deleted: Boolean(c.deleted) };
}

/**
 * Last-write-wins upsert. Every accepted write gets a fresh, strictly increasing
 * `seq`, which is what clients pull by. SQLite serialises writers, so commit order
 * equals seq order and a pull can never skip a change.
 */
export async function writeRecords(userId: string, changes: WireRecord[], device: string | null): Promise<WireRecord[]> {
  if (!changes.length) return [];
  const stmts: InStatement[] = [];
  for (const ch of changes) {
    const json = JSON.stringify(ch.data);
    if (json.length > MAX_RECORD_BYTES) throw new Error(`record ${ch.collection}/${ch.id} is too large`);
    stmts.push(
      { sql: `UPDATE sync_counters SET seq = seq + 1 WHERE user_id = ?`, args: [userId] },
      {
        sql: `INSERT INTO records (user_id, collection, id, data, updated_at, deleted, seq, device)
              VALUES (?, ?, ?, ?, ?, ?, (SELECT seq FROM sync_counters WHERE user_id = ?), ?)
              ON CONFLICT (user_id, collection, id) DO UPDATE SET
                data = excluded.data, updated_at = excluded.updated_at, deleted = excluded.deleted,
                seq = excluded.seq, device = excluded.device
              WHERE excluded.updated_at > records.updated_at`,
        args: [userId, ch.collection, ch.id, json, ch.updatedAt, ch.deleted ? 1 : 0, userId, device],
      },
    );
  }
  await db().batch([{ sql: `INSERT OR IGNORE INTO sync_counters (user_id, seq) VALUES (?, 0)`, args: [userId] }, ...stmts], 'write');
  return getMany(userId, changes.map((c) => [c.collection, c.id]));
}

export async function getMany(userId: string, keys: [string, string][]): Promise<WireRecord[]> {
  const out: WireRecord[] = [];
  for (let i = 0; i < keys.length; i += 200) {
    const part = keys.slice(i, i + 200);
    const where = part.map(() => '(collection = ? AND id = ?)').join(' OR ');
    const r = await db().execute({
      sql: `SELECT collection, id, data, updated_at, deleted, seq FROM records WHERE user_id = ? AND (${where})`,
      args: [userId, ...part.flat()],
    });
    out.push(...r.rows.map(rowToWire));
  }
  return out;
}

export async function pullSince(userId: string, since: number, limit = 1000) {
  const r = await db().execute({
    sql: `SELECT collection, id, data, updated_at, deleted, seq FROM records
          WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
    args: [userId, since, limit + 1],
  });
  const rows = r.rows.map(rowToWire);
  const hasMore = rows.length > limit;
  const changes = rows.slice(0, limit);
  const cursor = changes.length ? changes[changes.length - 1].seq! : since;
  return { changes, cursor, hasMore };
}

export async function listCollection(userId: string, collection: CollectionName, opts: { since?: number; includeDeleted?: boolean } = {}) {
  const r = await db().execute({
    sql: `SELECT collection, id, data, updated_at, deleted, seq FROM records
          WHERE user_id = ? AND collection = ? AND updated_at > ? ${opts.includeDeleted ? '' : 'AND deleted = 0'}
          ORDER BY updated_at DESC LIMIT 5000`,
    args: [userId, collection, opts.since ?? 0],
  });
  return r.rows.map(rowToWire);
}

/** Loads live records of several collections as plain objects keyed by collection. */
export async function loadLive(userId: string, collections: CollectionName[]) {
  const r = await db().execute({
    sql: `SELECT collection, id, data FROM records WHERE user_id = ? AND deleted = 0 AND collection IN (${collections.map(() => '?').join(',')})`,
    args: [userId, ...collections],
  });
  const out: Record<string, Array<Record<string, any>>> = Object.fromEntries(collections.map((c) => [c, []]));
  for (const row of r.rows) out[String(row.collection)].push({ ...JSON.parse(String(row.data)), id: String(row.id) });
  return out;
}
