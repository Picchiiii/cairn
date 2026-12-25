import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import type { WireRecord } from '../shared/collections.js';
import { db } from './db.js';
import { loadLive, writeRecords } from './records.js';
import { sha256 } from './auth.js';

// ─── Outbound URL safety (basic SSRF guard) ─────────────────────────────────

export function assertSafeUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('Not a valid URL');
  }
  const allowHttp = process.env.ALLOW_HTTP_INTEGRATIONS === '1' || !process.env.VERCEL;
  if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) throw new Error('URL must use https');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (process.env.VERCEL) {
    const privateHost =
      host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') ||
      (isIP(host) === 4 && /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host)) ||
      (isIP(host) === 6 && /^(::1|fc|fd|fe80)/.test(host));
    if (privateHost) throw new Error('Private network addresses are not allowed');
  }
  return u;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, redirect: 'manual' });
  } finally {
    clearTimeout(t);
  }
}

// ─── Webhooks ───────────────────────────────────────────────────────────────

export function signPayload(secret: string, ts: number, body: string) {
  return 'sha256=' + createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
}

async function deliver(hook: { id: string; url: string; secret: string }, payload: unknown) {
  const body = JSON.stringify(payload);
  const ts = Date.now();
  let status = 'error';
  try {
    assertSafeUrl(hook.url);
    const res = await fetchWithTimeout(hook.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Cairn-Webhooks/1',
        'x-cairn-timestamp': String(ts),
        'x-cairn-signature': signPayload(hook.secret, ts, body),
      },
      body,
    }, 5000);
    status = String(res.status);
  } catch (e) {
    status = `error: ${(e as Error).message}`.slice(0, 120);
  }
  await db().execute({ sql: `UPDATE webhooks SET last_status = ?, last_at = ? WHERE id = ?`, args: [status, ts, hook.id] });
  return status;
}

/** Fan out accepted changes to matching webhooks. Never throws. */
export async function dispatchWebhooks(userId: string, changes: WireRecord[]) {
  if (!changes.length) return;
  try {
    const r = await db().execute({ sql: `SELECT id, url, secret, collections FROM webhooks WHERE user_id = ? AND active = 1`, args: [userId] });
    if (!r.rows.length) return;
    const jobs: Promise<unknown>[] = [];
    for (const row of r.rows) {
      const wanted = String(row.collections).split(',');
      const matched = changes.filter((c) => wanted.includes('*') || wanted.includes(c.collection));
      if (!matched.length) continue;
      jobs.push(
        deliver({ id: String(row.id), url: String(row.url), secret: String(row.secret) }, {
          event: 'records.changed',
          at: new Date().toISOString(),
          changes: matched.slice(0, 100).map((c) => ({
            type: c.deleted ? 'deleted' : 'upserted', collection: c.collection, id: c.id, data: c.deleted ? null : c.data,
          })),
        }),
      );
    }
    await Promise.allSettled(jobs);
  } catch {
    /* integrations never break sync */
  }
}

export async function testWebhook(userId: string, id: string) {
  const r = await db().execute({ sql: `SELECT id, url, secret FROM webhooks WHERE id = ? AND user_id = ?`, args: [id, userId] });
  const row = r.rows[0];
  if (!row) throw new Error('Webhook not found');
  return deliver({ id: String(row.id), url: String(row.url), secret: String(row.secret) }, { event: 'ping', at: new Date().toISOString() });
}

// ─── Time-zone helpers ──────────────────────────────────────────────────────

export function zoned(ms: number, tz: string) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, weekday: wd };
}

/** Local wall time (YYYY-MM-DD, HH:MM) in `tz` → epoch ms. */
export function zonedToUtc(date: string, hm: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (hm || '00:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offset = (ms: number) => {
    const z = zoned(ms, tz);
    const [zy, zm, zd] = z.date.split('-').map(Number);
    const [zh, zmin] = z.hm.split(':').map(Number);
    return Date.UTC(zy, zm - 1, zd, zh, zmin) - ms;
  };
  let t = guess - offset(guess);
  t = guess - offset(t);
  return t;
}

const addDays = (date: string, n: number) => {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ─── Calendar feeds: import (ICS → events) ──────────────────────────────────

interface IcsEvent { uid: string; summary: string; start: string; end?: string; rrule?: string; location?: string; description?: string }

function parseIcs(text: string): IcsEvent[] {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out: IcsEvent[] = [];
  let cur: Partial<IcsEvent> | null = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') {
      if (cur?.start && cur.uid) out.push({ summary: '(untitled)', ...cur } as IcsEvent);
      cur = null;
    } else if (cur) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const [name] = line.slice(0, i).split(';');
      const value = line.slice(i + 1).replace(/\\n/g, '\n').replace(/\\([,;\\])/g, '$1');
      if (name === 'UID') cur.uid = value;
      else if (name === 'SUMMARY') cur.summary = value;
      else if (name === 'DTSTART') cur.start = value;
      else if (name === 'DTEND') cur.end = value;
      else if (name === 'RRULE') cur.rrule = value;
      else if (name === 'LOCATION') cur.location = value;
      else if (name === 'DESCRIPTION') cur.description = value.slice(0, 2000);
    }
  }
  return out;
}

function icsToLocal(v: string, tz: string): { date: string; time: string | null } {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return { date: '1970-01-01', time: null };
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4]) return { date, time: null };
  if (m[7]) {
    const z = zoned(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]), tz);
    return { date: z.date, time: z.hm };
  }
  return { date, time: `${m[4]}:${m[5]}` };
}

function expand(ev: IcsEvent, tz: string, from: string, to: string) {
  const s = icsToLocal(ev.start, tz);
  const e = ev.end ? icsToLocal(ev.end, tz) : null;
  const occurrences: string[] = [];
  if (!ev.rrule) {
    if (s.date >= from && s.date <= to) occurrences.push(s.date);
  } else {
    const rule = Object.fromEntries(ev.rrule.split(';').map((p) => p.split('=')));
    const interval = Number(rule.INTERVAL || 1);
    const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
    const until = rule.UNTIL ? icsToLocal(rule.UNTIL, tz).date : '9999-12-31';
    const step: Record<string, number> = { DAILY: 1, WEEKLY: 7 };
    let date = s.date;
    for (let n = 0; n < Math.min(count, 1000) && date <= until && date <= to; n++) {
      if (date >= from) occurrences.push(date);
      if (step[rule.FREQ]) date = addDays(date, step[rule.FREQ] * interval);
      else if (rule.FREQ === 'MONTHLY' || rule.FREQ === 'YEARLY') {
        const d = new Date(date + 'T00:00:00Z');
        if (rule.FREQ === 'MONTHLY') d.setUTCMonth(d.getUTCMonth() + interval);
        else d.setUTCFullYear(d.getUTCFullYear() + interval);
        date = d.toISOString().slice(0, 10);
      } else break;
    }
  }
  return occurrences.map((date) => ({
    date,
    start: s.time,
    end: e?.time ?? null,
    allDay: !s.time,
  }));
}

export async function refreshFeed(userId: string, feedId: string, tz: string) {
  const r = await db().execute({ sql: `SELECT id, name, url, color FROM feeds WHERE id = ? AND user_id = ?`, args: [feedId, userId] });
  const feed = r.rows[0];
  if (!feed) throw new Error('Feed not found');
  let status = 'ok';
  try {
    const v = await db().execute({ sql: `SELECT vault FROM users WHERE id = ?`, args: [userId] });
    if (v.rows[0]?.vault) throw new Error('paused while end-to-end encryption is on');
    const url = assertSafeUrl(String(feed.url).replace(/^webcal:/, 'https:'));
    const res = await fetchWithTimeout(url.toString(), { headers: { accept: 'text/calendar' } }, 10000);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 5_000_000) throw new Error('Feed too large');
    const today = zoned(Date.now(), tz).date;
    const from = addDays(today, -60);
    const to = addDays(today, 365);
    const now = Date.now();
    const fresh = new Map<string, WireRecord>();
    for (const ev of parseIcs(text)) {
      for (const occ of expand(ev, tz, from, to)) {
        const id = `feed_${feedId}_${sha256(ev.uid + occ.date).slice(0, 16)}`;
        fresh.set(id, {
          collection: 'events', id, updatedAt: now, deleted: false,
          data: {
            title: ev.summary, date: occ.date, start: occ.start, end: occ.end, allDay: occ.allDay,
            location: ev.location ?? '', notes: ev.description ?? '', source: 'feed', feedId, feedName: String(feed.name),
            color: feed.color ? String(feed.color) : null, readonly: true, createdAt: now,
          },
        });
      }
    }
    const existing = await loadLive(userId, ['events']);
    const stale: WireRecord[] = existing.events
      .filter((e) => e.feedId === feedId && !fresh.has(e.id))
      .map((e) => ({ collection: 'events', id: e.id, data: {}, updatedAt: now, deleted: true }));
    const changes = [...fresh.values(), ...stale];
    for (let i = 0; i < changes.length; i += 400) await writeRecords(userId, changes.slice(i, i + 400), 'feed');
    status = `ok · ${fresh.size} events`;
  } catch (e) {
    status = `error: ${(e as Error).message}`.slice(0, 160);
  }
  await db().execute({ sql: `UPDATE feeds SET last_synced_at = ?, last_status = ? WHERE id = ?`, args: [Date.now(), status, feedId] });
  return status;
}

// ─── Calendar feed: export (Cairn → any calendar app) ───────────────────────

const icsEscape = (s: string) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
const icsDate = (d: string) => d.replace(/-/g, '');
const icsDateTime = (d: string, t: string) => `${icsDate(d)}T${t.replace(':', '')}00`;

export async function buildIcs(userId: string) {
  const data = await loadLive(userId, ['events', 'tasks', 'bills', 'settings']);
  const profile = data.settings.find((s) => s.id === 'profile') ?? {};
  const tz = profile.timezone || 'UTC';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cairn//Planner//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:Cairn`, `X-WR-TIMEZONE:${tz}`];
  const push = (uid: string, title: string, date: string, start?: string | null, end?: string | null, desc?: string) => {
    lines.push('BEGIN:VEVENT', `UID:${uid}@cairn`, `DTSTAMP:${stamp}`);
    if (start) {
      lines.push(`DTSTART;TZID=${tz}:${icsDateTime(date, start)}`);
      lines.push(`DTEND;TZID=${tz}:${icsDateTime(date, end || start)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${icsDate(date)}`, `DTEND;VALUE=DATE:${icsDate(addDays(date, 1))}`);
    }
    lines.push(`SUMMARY:${icsEscape(title)}`);
    if (desc) lines.push(`DESCRIPTION:${icsEscape(desc)}`);
    lines.push('END:VEVENT');
  };
  for (const e of data.events) if (e.source !== 'feed' && e.date) push(`ev-${e.id}`, e.title, e.date, e.allDay ? null : e.start, e.end, e.notes);
  for (const t of data.tasks) if (t.date && !t.done) push(`task-${t.id}`, `☐ ${t.title}`, t.date, t.time, null, t.notes);
  const today = zoned(Date.now(), tz).date;
  for (const b of data.bills) {
    if (b.active === false || !b.dueDay) continue;
    for (let i = 0; i < 3; i++) {
      const d = new Date(today.slice(0, 8) + '01T00:00:00Z');
      d.setUTCMonth(d.getUTCMonth() + i);
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(Number(b.dueDay), last));
      push(`bill-${b.id}-${i}`, `Bill due: ${b.name}`, d.toISOString().slice(0, 10));
    }
  }
  lines.push('END:VCALENDAR');
  return lines.map((l) => (l.length > 74 ? l.match(/.{1,73}/g)!.join('\r\n ') : l)).join('\r\n') + '\r\n';
}

// ─── Notification channels (ntfy / Telegram) ────────────────────────────────

export type ChannelType = 'ntfy' | 'telegram';

export async function getChannels(userId: string) {
  const r = await db().execute({ sql: `SELECT type, config, active FROM channels WHERE user_id = ?`, args: [userId] });
  return r.rows.map((row) => ({ type: String(row.type) as ChannelType, config: JSON.parse(String(row.config)), active: Boolean(Number(row.active)) }));
}

export async function sendToChannel(type: ChannelType, config: any, title: string, body: string) {
  if (type === 'ntfy') {
    const base = assertSafeUrl(config.server || 'https://ntfy.sh');
    const url = new URL(encodeURIComponent(config.topic), base.toString().replace(/\/?$/, '/'));
    const headers: Record<string, string> = { Title: title.replace(/[^\x20-\x7E]/g, ''), Tags: 'leaves' };
    if (config.token) headers.Authorization = `Bearer ${config.token}`;
    const res = await fetchWithTimeout(url.toString(), { method: 'POST', headers, body });
    if (!res.ok) throw new Error(`ntfy HTTP ${res.status}`);
  } else if (type === 'telegram') {
    const botToken = config.botToken || process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) throw new Error('Telegram bot is not configured');
    const res = await fetchWithTimeout(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: config.chatId, text: `${title}\n${body}` }),
    });
    if (!res.ok) throw new Error(`Telegram HTTP ${res.status}`);
  }
}

// ─── Scheduled notifications (called by cron) ───────────────────────────────

const inQuiet = (hm: string, start?: string, end?: string) => {
  if (!start || !end || start === end) return false;
  return start < end ? hm >= start && hm < end : hm >= start || hm < end;
};
/**
 * Finds everything due in the last `graceMin` minutes that has not been sent yet
 * and pushes it to the user's active channels. Safe to call as often as you like:
 * every notification has a dedupe key.
 */
export async function runNotificationTick(userId: string, graceMin = 20) {
  const channels = (await getChannels(userId)).filter((c) => c.active);
  if (!channels.length) return { sent: 0, reason: 'no active channels' };
  const v = await db().execute({ sql: `SELECT vault FROM users WHERE id = ?`, args: [userId] });
  if (v.rows[0]?.vault) return { sent: 0, reason: 'end-to-end encryption is on: use device notifications' };
  const data = await loadLive(userId, ['settings', 'reminders', 'events', 'tasks', 'bills', 'checks', 'habits', 'schedule', 'people', 'countdowns']);
  const profile = data.settings.find((s) => s.id === 'profile') ?? {};
  const ns = data.settings.find((s) => s.id === 'notifications') ?? {};
  if (ns.enabled === false || !(ns.channels?.ntfy || ns.channels?.telegram)) return { sent: 0, reason: 'server channels disabled in settings' };
  const types = { reminders: true, events: true, tasks: true, bills: true, habits: true, brief: true, schedule: false, birthdays: true, ...(ns.types ?? {}) };
  const tz = profile.timezone || 'UTC';
  const now = Date.now();
  const lead = Number(ns.leadMinutes ?? 10);
  const z = zoned(now, tz);
  const due: { key: string; at: number; title: string; body: string }[] = [];
  const within = (at: number) => at <= now && at > now - graceMin * 60_000;
  const atLocal = (date: string, hm: string) => zonedToUtc(date, hm, tz);

  if (types.reminders) for (const r of data.reminders) if (!r.done && r.remindAt && within(Number(r.remindAt))) due.push({ key: `rem:${r.id}:${r.remindAt}`, at: Number(r.remindAt), title: 'Reminder', body: r.text });
  if (types.events) for (const e of data.events) if (e.date && e.start && !e.allDay) {
    const at = atLocal(e.date, e.start) - lead * 60_000;
    if (within(at)) due.push({ key: `ev:${e.id}:${e.date}`, at, title: `${e.start} · ${e.title}`, body: e.location || 'Coming up' });
  }
  if (types.tasks) for (const t of data.tasks) if (!t.done && t.date && t.time) {
    const at = atLocal(t.date, t.time) - lead * 60_000;
    if (within(at)) due.push({ key: `task:${t.id}:${t.date}${t.time}`, at, title: `Task at ${t.time}`, body: t.title });
  }
  if (types.schedule) for (const s of data.schedule) if (s.time && (s.days ?? [0, 1, 2, 3, 4, 5, 6]).includes(z.weekday) && !s.archived) {
    const at = atLocal(z.date, s.time) - lead * 60_000;
    if (within(at)) due.push({ key: `sch:${s.id}:${z.date}`, at, title: s.time, body: s.title });
  }
  const brief = ns.briefTime || '07:30';
  const briefAt = atLocal(z.date, brief);
  if (types.brief && within(briefAt)) {
    const tasks = data.tasks.filter((t) => !t.done && t.date && t.date <= z.date).length;
    const events = data.events.filter((e) => e.date === z.date).length;
    const rem = data.reminders.filter((r) => !r.done).length;
    due.push({ key: `brief:${z.date}`, at: briefAt, title: `Good morning${profile.name ? ', ' + profile.name : ''}`, body: `${tasks} tasks · ${events} events · ${rem} open reminders today.` });
  }
  if (types.bills && within(briefAt)) {
    const tomorrow = addDays(z.date, 1);
    const ym = tomorrow.slice(0, 7);
    for (const b of data.bills) {
      if (b.active === false || Number(b.dueDay) !== Number(tomorrow.slice(8))) continue;
      if (data.checks.some((c) => c.id === `bill:${b.id}:${ym}` && c.done)) continue;
      due.push({ key: `bill:${b.id}:${ym}`, at: briefAt, title: 'Bill due tomorrow', body: `${b.name} · ${b.amount}` });
    }
  }
  if (types.birthdays && within(briefAt)) {
    const md = z.date.slice(5);
    for (const p of data.people) {
      if (p.remind === false || !p.date || String(p.date).slice(-5) !== md) continue;
      const year = /^\d{4}-/.test(p.date) ? Number(z.date.slice(0, 4)) - Number(String(p.date).slice(0, 4)) : 0;
      due.push({ key: `bday:${p.id}:${z.date}`, at: briefAt, title: `${p.kind === 'anniversary' ? 'Anniversary' : 'Birthday'} today`, body: `${p.name}${year > 0 ? ` · ${year}` : ''}` });
    }
    for (const c of data.countdowns) if (c.date === z.date) due.push({ key: `cd:${c.id}`, at: briefAt, title: 'Today’s the day', body: c.title });
  }
  const evening = ns.eveningTime || '21:00';
  const eveningAt = atLocal(z.date, evening);
  if (types.habits && within(eveningAt)) {
    const left = data.habits.filter((h) => !h.archived && !data.checks.some((c) => c.id === `habit:${h.id}:${z.date}` && c.done));
    if (left.length) due.push({ key: `habits:${z.date}`, at: eveningAt, title: 'Evening check-in', body: `${left.length} habits left: ${left.slice(0, 4).map((h) => h.name).join(', ')}` });
  }

  let sent = 0;
  for (const n of due) {
    const hmAt = zoned(n.at, tz).hm;
    if (inQuiet(hmAt, ns.quietStart, ns.quietEnd) && !n.key.startsWith('brief')) continue;
    const ins = await db().execute({ sql: `INSERT OR IGNORE INTO notification_log (key, user_id, sent_at) VALUES (?, ?, ?)`, args: [`${userId}:${n.key}`, userId, now] });
    if (!ins.rowsAffected) continue;
    for (const ch of channels) {
      if (!ns.channels?.[ch.type]) continue;
      try {
        await sendToChannel(ch.type, ch.config, n.title, n.body);
        sent++;
      } catch { /* keep going */ }
    }
  }
  // Housekeeping: keep the log small.
  await db().execute({ sql: `DELETE FROM notification_log WHERE sent_at < ?`, args: [now - 45 * 86_400_000] });
  return { sent, considered: due.length, localTime: `${z.date} ${z.hm}`, quiet: inQuiet(z.hm, ns.quietStart, ns.quietEnd) };
}
