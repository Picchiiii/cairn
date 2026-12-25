import { createHash } from 'node:crypto';
import type { WireRecord } from '../shared/collections.js';
import { isVault } from './auth.js';
import { seal, unseal } from './crypto.js';
import { db } from './db.js';
import { appUrl } from './email.js';
import { zoned } from './integrations.js';
import { getMany, loadLive, writeRecords } from './records.js';

/**
 * Two-way Google Calendar sync for one calendar per account.
 *  - Pull: events changed since the last pull (recurring events expanded) become
 *    Cairn events with source "google", written with device "google".
 *  - Push: Cairn events changed locally (any device except "google") are created,
 *    updated or deleted on Google. A mapping table remembers which is which, so a
 *    deleted Cairn event (whose tombstone has no data) can still be deleted upstream.
 * Conflicts resolve by last write wins, like every other record.
 */

const OAUTH = () => process.env.GOOGLE_OAUTH_BASE || 'https://oauth2.googleapis.com';
const AUTH_URL = () => process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const API = () => process.env.GOOGLE_API_BASE || 'https://www.googleapis.com/calendar/v3';
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'];

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const redirectUri = () => `${appUrl()}/api/integrations/google/callback`;

export function authUrl(state: string) {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(), response_type: 'code', scope: SCOPES.join(' '),
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  });
  return `${AUTH_URL()}?${p}`;
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(`${OAUTH()}/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...params }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google token error: ${body.error_description || body.error || res.status}`);
  return body as { access_token: string; expires_in: number; refresh_token?: string; id_token?: string };
}

export async function connectWithCode(userId: string, code: string) {
  const t = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() });
  if (!t.refresh_token) throw new Error('Google did not return a refresh token. Remove Cairn from your Google account permissions and connect again.');
  let email: string | null = null;
  try {
    // The id_token arrives directly from Google over TLS, so its payload can be read without re-verifying.
    email = JSON.parse(Buffer.from(String(t.id_token).split('.')[1], 'base64url').toString()).email ?? null;
  } catch { /* optional */ }
  const now = Date.now();
  await db().execute({
    sql: `INSERT INTO google_accounts (user_id, email, refresh_token, access_token, access_expires_at, connected_at, push_cursor)
          VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(seq), 0) FROM records WHERE user_id = ?))
          ON CONFLICT (user_id) DO UPDATE SET email = excluded.email, refresh_token = excluded.refresh_token, access_token = excluded.access_token,
            access_expires_at = excluded.access_expires_at, connected_at = excluded.connected_at, pulled_at = NULL, last_status = NULL`,
    args: [userId, email, seal(t.refresh_token, 'google'), seal(t.access_token, 'google'), now + (t.expires_in - 60) * 1000, now, userId],
  });
  return email;
}

type Account = { user_id: string; email: string; refresh_token: string; access_token: string | null; access_expires_at: number | null; calendar_id: string; push_local: number; push_cursor: number; pulled_at: number | null };

async function account(userId: string): Promise<Account | null> {
  const r = await db().execute({ sql: `SELECT * FROM google_accounts WHERE user_id = ?`, args: [userId] });
  return (r.rows[0] as unknown as Account) ?? null;
}

async function accessToken(a: Account): Promise<string> {
  if (a.access_token && Number(a.access_expires_at) > Date.now()) return unseal(a.access_token, 'google');
  const t = await tokenRequest({ refresh_token: unseal(a.refresh_token, 'google'), grant_type: 'refresh_token' });
  await db().execute({ sql: `UPDATE google_accounts SET access_token = ?, access_expires_at = ? WHERE user_id = ?`, args: [seal(t.access_token, 'google'), Date.now() + (t.expires_in - 60) * 1000, a.user_id] });
  return t.access_token;
}

async function gapi(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${API()}${path}`, {
    ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Google API ${res.status}: ${body?.error?.message ?? ''}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return body;
}

export async function listCalendars(userId: string) {
  const a = await account(userId);
  if (!a) throw new Error('Google is not connected');
  const r = await gapi(await accessToken(a), '/users/me/calendarList?minAccessRole=writer&maxResults=100');
  return (r.items ?? []).map((c: any) => ({ id: c.id, name: c.summaryOverride || c.summary, primary: Boolean(c.primary), color: c.backgroundColor }));
}

export async function disconnect(userId: string, removeEvents: boolean) {
  const a = await account(userId);
  if (a) {
    try {
      await fetch(`${OAUTH()}/revoke?token=${encodeURIComponent(unseal(a.refresh_token, 'google'))}`, { method: 'POST', signal: AbortSignal.timeout(5000) });
    } catch { /* best effort */ }
  }
  if (removeEvents) {
    const ev = await loadLive(userId, ['events']);
    const gone = ev.events.filter((e) => e.source === 'google').map((e) => ({ collection: 'events' as const, id: e.id, data: {}, updatedAt: Date.now(), deleted: true }));
    for (let i = 0; i < gone.length; i += 400) await writeRecords(userId, gone.slice(i, i + 400), 'google');
  }
  await db().batch([
    { sql: `DELETE FROM google_accounts WHERE user_id = ?`, args: [userId] },
    { sql: `DELETE FROM google_event_map WHERE user_id = ?`, args: [userId] },
  ], 'write');
}

const hid = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 20);
const addDays = (date: string, n: number) => {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const addHour = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return `${String(Math.min(23, h + 1)).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

function fromGoogle(ev: any, tz: string) {
  if (ev.start?.date) return { date: ev.start.date, start: null, end: null, allDay: true };
  const s = zoned(Date.parse(ev.start.dateTime), tz);
  const e = ev.end?.dateTime ? zoned(Date.parse(ev.end.dateTime), tz) : null;
  return { date: s.date, start: s.hm, end: e && e.date === s.date ? e.hm : null, allDay: false };
}

function toGoogle(e: Record<string, any>, tz: string) {
  const body: any = { summary: e.title || '(untitled)', description: e.notes || undefined, location: e.location || undefined };
  if (e.allDay || !e.start) {
    body.start = { date: e.date };
    body.end = { date: addDays(e.date, 1) };
  } else {
    body.start = { dateTime: `${e.date}T${e.start}:00`, timeZone: tz };
    body.end = { dateTime: `${e.date}T${e.end && e.end > e.start ? e.end : addHour(e.start)}:00`, timeZone: tz };
  }
  return body;
}

async function pull(userId: string, a: Account, token: string, tz: string) {
  const cal = encodeURIComponent(a.calendar_id);
  const now = Date.now();
  const full = !a.pulled_at;
  const base = new URLSearchParams({ singleEvents: 'true', showDeleted: 'true', maxResults: '250' });
  base.set('timeMin', new Date(now - 60 * 86_400_000).toISOString());
  base.set('timeMax', new Date(now + 400 * 86_400_000).toISOString());
  if (!full) base.set('updatedMin', new Date(Number(a.pulled_at) - 5 * 60_000).toISOString());
  const seen = new Set<string>();
  const changes: WireRecord[] = [];
  const maps: [string, string][] = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const q = new URLSearchParams(base);
    if (pageToken) q.set('pageToken', pageToken);
    const r = await gapi(token, `/calendars/${cal}/events?${q}`);
    for (const ev of r.items ?? []) {
      const mapped = await db().execute({ sql: `SELECT cairn_id FROM google_event_map WHERE user_id = ? AND gcal_id = ?`, args: [userId, ev.id] });
      const cairnId = mapped.rows[0] ? String(mapped.rows[0].cairn_id) : `g_${hid(ev.id)}`;
      seen.add(cairnId);
      const updatedAt = Date.parse(ev.updated) || now;
      if (ev.status === 'cancelled') {
        changes.push({ collection: 'events', id: cairnId, data: {}, updatedAt, deleted: true });
        continue;
      }
      if (!mapped.rows[0]) maps.push([cairnId, ev.id]);
      changes.push({
        collection: 'events', id: cairnId, updatedAt, deleted: false,
        data: { title: ev.summary ?? '(untitled)', ...fromGoogle(ev, tz), location: ev.location ?? '', notes: (ev.description ?? '').slice(0, 4000), source: 'google', gcalId: ev.id, createdAt: Date.parse(ev.created) || now },
      });
    }
    pageToken = r.nextPageToken;
  } while (pageToken && ++pages < 20);
  if (maps.length) await db().batch(maps.map(([cid, gid]) => ({ sql: `INSERT OR REPLACE INTO google_event_map (user_id, cairn_id, gcal_id) VALUES (?, ?, ?)`, args: [userId, cid, gid] })), 'write');
  if (full) {
    // A full pull also removes Google events that no longer exist upstream.
    const existing = await loadLive(userId, ['events']);
    for (const e of existing.events) if (e.source === 'google' && !seen.has(e.id)) changes.push({ collection: 'events', id: e.id, data: {}, updatedAt: now, deleted: true });
  }
  for (let i = 0; i < changes.length; i += 400) await writeRecords(userId, changes.slice(i, i + 400), 'google');
  await db().execute({ sql: `UPDATE google_accounts SET pulled_at = ? WHERE user_id = ?`, args: [now, userId] });
  return changes.length;
}

async function push(userId: string, a: Account, token: string, tz: string) {
  const cal = encodeURIComponent(a.calendar_id);
  const r = await db().execute({
    sql: `SELECT id, data, deleted, seq FROM records WHERE user_id = ? AND collection = 'events' AND seq > ? AND COALESCE(device, '') != 'google' ORDER BY seq LIMIT 200`,
    args: [userId, a.push_cursor],
  });
  let cursor = Number(a.push_cursor);
  let n = 0;
  for (const row of r.rows) {
    const id = String(row.id);
    const data = JSON.parse(String(row.data));
    cursor = Number(row.seq);
    const map = await db().execute({ sql: `SELECT gcal_id FROM google_event_map WHERE user_id = ? AND cairn_id = ?`, args: [userId, id] });
    const gid = map.rows[0] ? String(map.rows[0].gcal_id) : null;
    try {
      if (Number(row.deleted)) {
        if (gid) {
          await gapi(token, `/calendars/${cal}/events/${encodeURIComponent(gid)}`, { method: 'DELETE' }).catch((e) => { if (![404, 410].includes(e.status)) throw e; });
          await db().execute({ sql: `DELETE FROM google_event_map WHERE user_id = ? AND cairn_id = ?`, args: [userId, id] });
          n++;
        }
        continue;
      }
      if (data.source === 'feed' || data.readonly || !data.date) continue;
      if (gid) {
        await gapi(token, `/calendars/${cal}/events/${encodeURIComponent(gid)}`, { method: 'PATCH', body: JSON.stringify(toGoogle(data, tz)) });
        n++;
      } else if (a.push_local && data.source !== 'google') {
        const created = await gapi(token, `/calendars/${cal}/events`, { method: 'POST', body: JSON.stringify(toGoogle(data, tz)) });
        await db().execute({ sql: `INSERT OR REPLACE INTO google_event_map (user_id, cairn_id, gcal_id) VALUES (?, ?, ?)`, args: [userId, id, created.id] });
        n++;
      }
    } catch (e) {
      // Stop here and retry this record next time; transient errors must not skip it.
      cursor = Number(row.seq) - 1;
      await db().execute({ sql: `UPDATE google_accounts SET push_cursor = ? WHERE user_id = ?`, args: [cursor, userId] });
      throw e;
    }
  }
  await db().execute({ sql: `UPDATE google_accounts SET push_cursor = ? WHERE user_id = ?`, args: [cursor, userId] });
  return n;
}

/** Push local changes, then pull upstream ones. Never throws; returns a status line. */
export async function syncGoogle(userId: string, opts: { pushOnly?: boolean } = {}): Promise<string> {
  const a = await account(userId);
  if (!a) return 'not connected';
  if (await isVault(userId)) return 'paused: end-to-end encryption is on';
  let status: string;
  try {
    const token = await accessToken(a);
    const settings = await getMany(userId, [['settings', 'profile']]);
    const tz = (settings[0]?.data?.timezone as string) || 'UTC';
    const pushed = await push(userId, a, token, tz);
    const pulled = opts.pushOnly ? 0 : await pull(userId, (await account(userId))!, token, tz);
    status = `ok · ${pushed} sent · ${pulled} received`;
  } catch (e) {
    const err = e as Error & { status?: number };
    if (err.status === 410) await db().execute({ sql: `UPDATE google_accounts SET pulled_at = NULL WHERE user_id = ?`, args: [userId] });
    status = `error: ${err.message}`.slice(0, 200);
  }
  await db().execute({ sql: `UPDATE google_accounts SET last_sync_at = ?, last_status = ? WHERE user_id = ?`, args: [Date.now(), status, userId] });
  return status;
}

export async function googleStatus(userId: string) {
  const a = await db().execute({ sql: `SELECT email, calendar_id, push_local, connected_at, last_sync_at, last_status FROM google_accounts WHERE user_id = ?`, args: [userId] });
  const row = a.rows[0];
  return row ? { connected: true, email: row.email, calendarId: row.calendar_id, pushLocal: Boolean(row.push_local), connectedAt: row.connected_at, lastSyncAt: row.last_sync_at, lastStatus: row.last_status } : { connected: false };
}

export async function updateGoogle(userId: string, patch: { calendarId?: string; pushLocal?: boolean }) {
  if (patch.calendarId) {
    // A new calendar starts a fresh mapping and full pull.
    const old = await loadLive(userId, ['events']);
    const gone = old.events.filter((e) => e.source === 'google').map((e) => ({ collection: 'events' as const, id: e.id, data: {}, updatedAt: Date.now(), deleted: true }));
    for (let i = 0; i < gone.length; i += 400) await writeRecords(userId, gone.slice(i, i + 400), 'google');
    await db().batch([
      { sql: `UPDATE google_accounts SET calendar_id = ?, pulled_at = NULL, push_cursor = (SELECT COALESCE(MAX(seq), 0) FROM records WHERE user_id = ?) WHERE user_id = ?`, args: [patch.calendarId.slice(0, 300), userId, userId] },
      { sql: `DELETE FROM google_event_map WHERE user_id = ?`, args: [userId] },
    ], 'write');
  }
  if (patch.pushLocal !== undefined) await db().execute({ sql: `UPDATE google_accounts SET push_local = ? WHERE user_id = ?`, args: [patch.pushLocal ? 1 : 0, userId] });
}
