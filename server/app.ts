import { randomBytes, randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, setCookie } from 'hono/cookie';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { COLLECTIONS, isCollection, MAX_PUSH, type SyncRequest, type SyncResponse, type WireRecord } from '../shared/collections.js';
import {
  audit, checkLocked, clearFailures, clientIp, cookieName, createSession, isProd, passwordConfigured,
  randomToken, recordFailure, requireSession, requireToken, sha256, userAgent, verifyPassword, config, type Env,
} from './auth.js';
import { db, ensureMigrated } from './db.js';
import {
  assertSafeUrl, buildIcs, dispatchWebhooks, getChannels, refreshFeed, runNotificationTick,
  sendToChannel, testWebhook, zoned, type ChannelType,
} from './integrations.js';
import { getMany, listCollection, loadLive, pullSince, validateChange, writeRecords } from './records.js';

const app = new Hono<Env>().basePath('/api');

/** Parsed JSON body (empty object when missing or invalid). */
const readJson = async (c: { req: { json: () => Promise<unknown> } }): Promise<any> => {
  const b = await c.req.json().catch(() => ({}));
  return b && typeof b === 'object' ? b : {};
};

const NATIVE_ORIGINS = ['https://localhost', 'capacitor://localhost', 'http://localhost'];
const allowedOrigins = () => [...NATIVE_ORIGINS, ...(process.env.EXTRA_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)];

app.use('*', secureHeaders({ crossOriginResourcePolicy: false, crossOriginOpenerPolicy: 'same-origin' }));
app.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex, nofollow');
});
// The Android app calls from its own origin with a Bearer token (never cookies).
app.use('*', cors({
  origin: (o) => (allowedOrigins().includes(o) ? o : null),
  allowHeaders: ['authorization', 'content-type', 'x-cairn-client'],
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  credentials: false,
  maxAge: 600,
}));
app.use('*', bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: 'payload_too_large' }, 413) }));
app.use('*', async (_c, next) => {
  await ensureMigrated();
  await next();
});

app.onError((err, c) => {
  console.error(err);
  const msg = isProd() ? 'Something went wrong' : err.message;
  return c.json({ error: 'server_error', message: msg }, 500);
});

// ─── Health ─────────────────────────────────────────────────────────────────

app.get('/health', async (c) => {
  await db().execute('SELECT 1');
  return c.json({ ok: true, passwordConfigured: passwordConfigured(), time: Date.now() });
});

// ─── Auth ───────────────────────────────────────────────────────────────────

app.post('/auth/login', async (c) => {
  const ip = clientIp(c);
  const ua = userAgent(c);
  if (!passwordConfigured()) return c.json({ error: 'not_configured', message: 'Set APP_PASSWORD_HASH (or APP_PASSWORD) on the server.' }, 503);
  const lockedUntil = await checkLocked(ip);
  if (lockedUntil) {
    await audit(null, 'login.blocked', ip, ua);
    return c.json({ error: 'locked', retryAt: lockedUntil }, 429);
  }
  const body = await readJson(c);
  const password = typeof body.password === 'string' ? body.password.slice(0, 512) : '';
  const kind = body.kind === 'native' ? 'native' : 'web';
  const ok = password.length > 0 && (await verifyPassword(password));
  if (!ok) {
    await recordFailure(ip);
    await audit(null, 'login.failed', ip, ua);
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 400));
    const after = await checkLocked(ip);
    return c.json({ error: 'invalid_password', retryAt: after || undefined }, after ? 429 : 401);
  }
  await clearFailures(ip);
  const { token, expires } = await createSession(c, kind, String(body.deviceName ?? (kind === 'native' ? 'Android app' : 'Browser')));
  await audit('owner', 'login.success', ip, ua, { kind });
  if (kind === 'web') {
    setCookie(c, cookieName(), token, {
      httpOnly: true, secure: isProd(), sameSite: 'Strict', path: '/', expires: new Date(expires),
    });
    return c.json({ ok: true, expiresAt: expires, idleMs: config.idleMs() });
  }
  return c.json({ ok: true, token, expiresAt: expires, idleMs: config.idleMs() });
});

const authed = new Hono<Env>();
// Scoped explicitly: a '*' here would also guard /v1 and /cron once mounted on '/'.
for (const p of ['/auth/session', '/auth/logout', '/auth/sessions', '/auth/sessions/*', '/auth/audit', '/sync', '/integrations/*']) {
  authed.use(p, requireSession);
}

authed.get('/auth/session', (c) => c.json({ ok: true, userId: c.get('userId'), idleMs: config.idleMs(), now: Date.now() }));

authed.post('/auth/logout', async (c) => {
  await db().execute({ sql: `UPDATE sessions SET revoked_at = ? WHERE id = ?`, args: [Date.now(), c.get('sessionId')!] });
  deleteCookie(c, cookieName(), { path: '/', secure: isProd() });
  await audit(c.get('userId'), 'logout', clientIp(c), userAgent(c));
  return c.json({ ok: true });
});

authed.get('/auth/sessions', async (c) => {
  const r = await db().execute({
    sql: `SELECT id, kind, device_name, created_at, last_seen_at, expires_at, ip, user_agent FROM sessions
          WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC`,
    args: [c.get('userId'), Date.now()],
  });
  const current = c.get('sessionId');
  return c.json(r.rows.map((s) => ({
    id: String(s.id).slice(0, 16), kind: s.kind, deviceName: s.device_name, createdAt: s.created_at,
    lastSeenAt: s.last_seen_at, expiresAt: s.expires_at, ip: s.ip, userAgent: s.user_agent, current: s.id === current,
  })));
});

authed.delete('/auth/sessions/:id', async (c) => {
  const prefix = c.req.param('id').replace(/[^a-f0-9]/g, '');
  if (prefix.length !== 16) return c.json({ error: 'bad id' }, 400);
  await db().execute({ sql: `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND substr(id, 1, 16) = ?`, args: [Date.now(), c.get('userId'), prefix] });
  await audit(c.get('userId'), 'session.revoked', clientIp(c), userAgent(c));
  return c.json({ ok: true });
});

authed.post('/auth/sessions/revoke-others', async (c) => {
  const r = await db().execute({ sql: `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL`, args: [Date.now(), c.get('userId'), c.get('sessionId')!] });
  await audit(c.get('userId'), 'session.revoked_others', clientIp(c), userAgent(c), { count: r.rowsAffected });
  return c.json({ ok: true, revoked: r.rowsAffected });
});

authed.get('/auth/audit', async (c) => {
  const r = await db().execute({ sql: `SELECT at, event, ip, user_agent FROM audit_log WHERE user_id = ? OR user_id IS NULL ORDER BY at DESC LIMIT 100`, args: [c.get('userId')] });
  return c.json(r.rows);
});

// ─── Sync ───────────────────────────────────────────────────────────────────

authed.post('/sync', async (c) => {
  const body = (await readJson(c)) as SyncRequest;
  const userId = c.get('userId');
  const incoming = Array.isArray(body.changes) ? body.changes.slice(0, MAX_PUSH) : [];
  let changes: WireRecord[];
  try {
    changes = incoming.map(validateChange);
  } catch (e) {
    return c.json({ error: 'bad_change', message: (e as Error).message }, 400);
  }
  const deviceId = String(body.deviceId ?? '').slice(0, 64) || null;
  const authoritative = await writeRecords(userId, changes, deviceId);
  const pulled = await pullSince(userId, Number(body.since) || 0);
  if (changes.length) await dispatchWebhooks(userId, changes);
  const res: SyncResponse = { now: Date.now(), ...pulled, authoritative };
  return c.json(res);
});

// ─── Integrations management (signed-in only) ───────────────────────────────

const SCOPES = ['read', 'write', 'calendar'];

authed.get('/integrations/tokens', async (c) => {
  const r = await db().execute({ sql: `SELECT id, name, prefix, scopes, created_at, last_used_at, expires_at FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`, args: [c.get('userId')] });
  return c.json(r.rows);
});
authed.post('/integrations/tokens', async (c) => {
  const b = await readJson(c);
  const scopes = (Array.isArray(b.scopes) ? b.scopes : ['read']).filter((s: string) => SCOPES.includes(s));
  if (!scopes.length) return c.json({ error: 'pick at least one scope' }, 400);
  const token = randomToken('ck_');
  const id = randomUUID();
  const expires = b.expiresInDays ? Date.now() + Number(b.expiresInDays) * 86_400_000 : null;
  await db().execute({
    sql: `INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, scopes, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, c.get('userId'), String(b.name || 'Token').slice(0, 60), sha256(token), token.slice(0, 7), scopes.join(','), Date.now(), expires],
  });
  await audit(c.get('userId'), 'token.created', clientIp(c), userAgent(c), { name: b.name, scopes });
  return c.json({ id, token });
});
authed.delete('/integrations/tokens/:id', async (c) => {
  await db().execute({ sql: `UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ?`, args: [Date.now(), c.req.param('id'), c.get('userId')] });
  await audit(c.get('userId'), 'token.revoked', clientIp(c), userAgent(c));
  return c.json({ ok: true });
});

authed.get('/integrations/webhooks', async (c) => {
  const r = await db().execute({ sql: `SELECT id, name, url, collections, active, created_at, last_status, last_at FROM webhooks WHERE user_id = ? ORDER BY created_at DESC`, args: [c.get('userId')] });
  return c.json(r.rows);
});
authed.post('/integrations/webhooks', async (c) => {
  const b = await readJson(c);
  try {
    assertSafeUrl(String(b.url));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const cols = (Array.isArray(b.collections) && b.collections.length ? b.collections : ['*']).filter((x: string) => x === '*' || isCollection(x));
  const id = randomUUID();
  const secret = 'whsec_' + randomBytes(24).toString('base64url');
  await db().execute({
    sql: `INSERT INTO webhooks (id, user_id, name, url, secret, collections, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    args: [id, c.get('userId'), String(b.name || 'Webhook').slice(0, 60), String(b.url), secret, cols.join(','), Date.now()],
  });
  return c.json({ id, secret });
});
authed.patch('/integrations/webhooks/:id', async (c) => {
  const b = await readJson(c);
  await db().execute({ sql: `UPDATE webhooks SET active = ? WHERE id = ? AND user_id = ?`, args: [b.active ? 1 : 0, c.req.param('id'), c.get('userId')] });
  return c.json({ ok: true });
});
authed.delete('/integrations/webhooks/:id', async (c) => {
  await db().execute({ sql: `DELETE FROM webhooks WHERE id = ? AND user_id = ?`, args: [c.req.param('id'), c.get('userId')] });
  return c.json({ ok: true });
});
authed.post('/integrations/webhooks/:id/test', async (c) => c.json({ status: await testWebhook(c.get('userId'), c.req.param('id')) }));

async function userTz(userId: string) {
  const s = await loadLive(userId, ['settings']);
  return s.settings.find((x) => x.id === 'profile')?.timezone || 'UTC';
}

authed.get('/integrations/feeds', async (c) => {
  const r = await db().execute({ sql: `SELECT id, name, url, color, created_at, last_synced_at, last_status FROM feeds WHERE user_id = ? ORDER BY created_at`, args: [c.get('userId')] });
  return c.json(r.rows.map((f) => ({ ...f, url: String(f.url).replace(/(private-|secret|token=)[^/&]+/gi, '$1…') })));
});
authed.post('/integrations/feeds', async (c) => {
  const b = await readJson(c);
  try {
    assertSafeUrl(String(b.url).replace(/^webcal:/, 'https:'));
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  const id = randomUUID().slice(0, 8);
  await db().execute({
    sql: `INSERT INTO feeds (id, user_id, name, url, color, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    args: [id, c.get('userId'), String(b.name || 'Calendar').slice(0, 60), String(b.url), b.color ?? null, Date.now()],
  });
  const status = await refreshFeed(c.get('userId'), id, await userTz(c.get('userId')));
  return c.json({ id, status });
});
authed.post('/integrations/feeds/:id/refresh', async (c) => c.json({ status: await refreshFeed(c.get('userId'), c.req.param('id'), await userTz(c.get('userId'))) }));
authed.delete('/integrations/feeds/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const ev = await loadLive(userId, ['events']);
  const gone = ev.events.filter((e) => e.feedId === id).map((e) => ({ collection: 'events' as const, id: e.id, data: {}, updatedAt: Date.now(), deleted: true }));
  for (let i = 0; i < gone.length; i += 400) await writeRecords(userId, gone.slice(i, i + 400), 'feed');
  await db().execute({ sql: `DELETE FROM feeds WHERE id = ? AND user_id = ?`, args: [id, userId] });
  return c.json({ ok: true, removedEvents: gone.length });
});

authed.get('/integrations/channels', async (c) => {
  const ch = await getChannels(c.get('userId'));
  // Never send secrets back; only whether they are set.
  return c.json(ch.map((x) => ({
    type: x.type, active: x.active,
    config: x.type === 'ntfy'
      ? { server: x.config.server, topic: x.config.topic ? x.config.topic.slice(0, 3) + '…' : '', hasToken: Boolean(x.config.token) }
      : { chatId: x.config.chatId, hasBotToken: Boolean(x.config.botToken) },
  })));
});
authed.put('/integrations/channels/:type', async (c) => {
  const type = c.req.param('type') as ChannelType;
  if (!['ntfy', 'telegram'].includes(type)) return c.json({ error: 'unknown channel' }, 400);
  const b = await readJson(c);
  const prev = (await getChannels(c.get('userId'))).find((x) => x.type === type)?.config ?? {};
  const cfg = type === 'ntfy'
    ? { server: String(b.server || prev.server || 'https://ntfy.sh'), topic: String(b.topic || prev.topic || ''), token: b.token === '' ? undefined : b.token || prev.token }
    : { botToken: String(b.botToken || prev.botToken || ''), chatId: String(b.chatId || prev.chatId || '') };
  if (type === 'ntfy') {
    if (!cfg.topic) return c.json({ error: 'topic is required' }, 400);
    try { assertSafeUrl(cfg.server as string); } catch (e) { return c.json({ error: (e as Error).message }, 400); }
  }
  if (type === 'telegram' && (!cfg.botToken || !cfg.chatId)) return c.json({ error: 'bot token and chat id are required' }, 400);
  await db().execute({
    sql: `INSERT INTO channels (user_id, type, config, active, updated_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (user_id, type) DO UPDATE SET config = excluded.config, active = excluded.active, updated_at = excluded.updated_at`,
    args: [c.get('userId'), type, JSON.stringify(cfg), b.active === false ? 0 : 1, Date.now()],
  });
  return c.json({ ok: true });
});
authed.delete('/integrations/channels/:type', async (c) => {
  await db().execute({ sql: `DELETE FROM channels WHERE user_id = ? AND type = ?`, args: [c.get('userId'), c.req.param('type')] });
  return c.json({ ok: true });
});
authed.post('/integrations/channels/:type/test', async (c) => {
  const ch = (await getChannels(c.get('userId'))).find((x) => x.type === c.req.param('type'));
  if (!ch) return c.json({ error: 'Channel not set up' }, 404);
  try {
    await sendToChannel(ch.type, ch.config, 'Cairn test', 'Notifications are working.');
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, 502);
  }
});
authed.post('/integrations/notify-now', async (c) => c.json(await runNotificationTick(c.get('userId'))));

app.route('/', authed);

// ─── Cron (Vercel Cron or any external scheduler) ───────────────────────────

const cron = async (c: any) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || c.req.header('authorization') !== `Bearer ${secret}`) return c.json({ error: 'unauthorized' }, 401);
  const userId = 'owner';
  const r = await db().execute({ sql: `SELECT id, last_synced_at FROM feeds WHERE user_id = ?`, args: [userId] });
  const tz = await userTz(userId);
  for (const f of r.rows) {
    if (Date.now() - Number(f.last_synced_at ?? 0) > 3 * 3_600_000) await refreshFeed(userId, String(f.id), tz);
  }
  return c.json(await runNotificationTick(userId));
};
app.get('/cron/tick', cron);
app.post('/cron/tick', cron);

// ─── Public API v1 (personal access tokens) ─────────────────────────────────

const v1 = new Hono<Env>();

v1.get('/collections', requireToken('read'), (c) => c.json(COLLECTIONS));

v1.get('/summary', requireToken('read'), async (c) => {
  const userId = c.get('userId');
  const d = await loadLive(userId, ['settings', 'tasks', 'events', 'reminders', 'habits', 'checks', 'dayLogs', 'schedule', 'trackers']);
  const tz = d.settings.find((s) => s.id === 'profile')?.timezone || 'UTC';
  const z = zoned(Date.now(), tz);
  const date = c.req.query('date') || z.date;
  const day = new Date(date + 'T12:00:00Z').getUTCDay();
  const done = (kind: string, id: string) => d.checks.some((x) => x.id === `${kind}:${id}:${date}` && x.done);
  const schedule = d.schedule.filter((s) => !s.archived && (s.days ?? [0, 1, 2, 3, 4, 5, 6]).includes(day)).sort((a, b) => String(a.time).localeCompare(String(b.time)));
  const habits = d.habits.filter((h) => !h.archived);
  const trackers = d.trackers.filter((t) => !t.archived);
  const log = d.dayLogs.find((l) => l.id === date) ?? {};
  return c.json({
    date,
    schedule: schedule.map((s) => ({ time: s.time, title: s.title, done: done('schedule', s.id) })),
    tasks: d.tasks.filter((t) => !t.done && t.date && t.date <= date).map((t) => ({ id: t.id, title: t.title, date: t.date, time: t.time, priority: t.priority })),
    events: d.events.filter((e) => e.date === date).map((e) => ({ title: e.title, start: e.start, end: e.end, allDay: e.allDay })),
    reminders: d.reminders.filter((r) => !r.done).map((r) => ({ id: r.id, text: r.text })),
    habits: { done: habits.filter((h) => done('habit', h.id)).length, total: habits.length },
    trackers: { done: trackers.filter((t) => done('tracker', t.id)).length, total: trackers.length },
    mood: log.mood ?? null, energy: log.energy ?? null, water: log.water ?? 0,
  });
});

v1.post('/capture', requireToken('write'), async (c) => {
  const b = await readJson(c);
  const userId = c.get('userId');
  const tz = await userTz(userId);
  const today = zoned(Date.now(), tz).date;
  const now = Date.now();
  const id = randomUUID();
  const text = String(b.text ?? '').trim().slice(0, 500);
  if (!text && b.type !== 'expense') return c.json({ error: 'text is required' }, 400);
  let rec: WireRecord;
  switch (b.type ?? 'task') {
    case 'task':
      rec = { collection: 'tasks', id, updatedAt: now, deleted: false, data: { title: text, date: b.date ?? today, time: b.time ?? null, priority: b.priority ?? 'none', done: false, createdAt: now, source: 'api' } };
      break;
    case 'reminder':
      rec = { collection: 'reminders', id, updatedAt: now, deleted: false, data: { text, done: false, remindAt: b.remindAt ?? null, createdAt: now } };
      break;
    case 'expense': {
      const amount = Number(b.amount);
      if (!Number.isFinite(amount) || amount <= 0) return c.json({ error: 'amount must be a positive number' }, 400);
      rec = { collection: 'expenses', id, updatedAt: now, deleted: false, data: { amount, note: text, category: b.category ?? 'other', date: b.date ?? today, createdAt: now } };
      break;
    }
    case 'grocery': {
      const lists = (await loadLive(userId, ['groceryLists'])).groceryLists.sort((a, z) => (z.createdAt ?? 0) - (a.createdAt ?? 0));
      const listId = b.listId ?? lists[0]?.id;
      if (!listId) return c.json({ error: 'create a grocery list first' }, 400);
      rec = { collection: 'groceryItems', id, updatedAt: now, deleted: false, data: { listId, name: text, qty: b.qty ?? '', done: false, createdAt: now } };
      break;
    }
    case 'note':
      rec = { collection: 'pages', id, updatedAt: now, deleted: false, data: { title: b.title ?? text.slice(0, 60), html: `<p>${text.replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch]!)}</p>`, createdAt: now } };
      break;
    case 'event':
      rec = { collection: 'events', id, updatedAt: now, deleted: false, data: { title: text, date: b.date ?? today, start: b.start ?? null, end: b.end ?? null, allDay: !b.start, createdAt: now } };
      break;
    default:
      return c.json({ error: 'type must be task, reminder, expense, grocery, note or event' }, 400);
  }
  const [saved] = await writeRecords(userId, [rec], 'api');
  await dispatchWebhooks(userId, [rec]);
  return c.json(saved, 201);
});

v1.get('/:collection', requireToken('read'), async (c) => {
  const col = c.req.param('collection');
  if (!isCollection(col)) return c.json({ error: 'unknown collection' }, 404);
  const rows = await listCollection(c.get('userId'), col, { since: Number(c.req.query('since') || 0), includeDeleted: c.req.query('deleted') === '1' });
  return c.json(rows.map((r) => ({ id: r.id, ...r.data, updatedAt: r.updatedAt, deleted: r.deleted || undefined })));
});
v1.get('/:collection/:id', requireToken('read'), async (c) => {
  const col = c.req.param('collection');
  if (!isCollection(col)) return c.json({ error: 'unknown collection' }, 404);
  const [r] = await getMany(c.get('userId'), [[col, c.req.param('id')]]);
  if (!r || r.deleted) return c.json({ error: 'not found' }, 404);
  return c.json({ id: r.id, ...r.data, updatedAt: r.updatedAt });
});
const upsert = (merge: boolean) => async (c: any) => {
  const col = c.req.param('collection');
  if (!isCollection(col)) return c.json({ error: 'unknown collection' }, 404);
  const userId = c.get('userId');
  const id = c.req.param('id');
  const body = await readJson(c);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'body must be an object' }, 400);
  delete body.id; delete body.updatedAt; delete body.deleted;
  let data = body;
  if (merge) {
    const [cur] = await getMany(userId, [[col, id]]);
    if (!cur || cur.deleted) return c.json({ error: 'not found' }, 404);
    data = { ...cur.data, ...body };
  }
  const rec = validateChange({ collection: col, id, data, updatedAt: Date.now(), deleted: false });
  const [saved] = await writeRecords(userId, [rec], 'api');
  await dispatchWebhooks(userId, [rec]);
  return c.json({ id, ...saved.data, updatedAt: saved.updatedAt });
};
v1.put('/:collection/:id', requireToken('write'), upsert(false));
v1.patch('/:collection/:id', requireToken('write'), upsert(true));
v1.delete('/:collection/:id', requireToken('write'), async (c) => {
  const col = c.req.param('collection');
  if (!isCollection(col)) return c.json({ error: 'unknown collection' }, 404);
  const rec: WireRecord = { collection: col, id: c.req.param('id'), data: {}, updatedAt: Date.now(), deleted: true };
  await writeRecords(c.get('userId'), [rec], 'api');
  await dispatchWebhooks(c.get('userId'), [rec]);
  return c.json({ ok: true });
});

app.route('/v1', v1);

app.get('/calendar.ics', requireToken('calendar'), async (c) => {
  c.header('Content-Type', 'text/calendar; charset=utf-8');
  return c.body(await buildIcs(c.get('userId')));
});

app.notFound((c) => c.json({ error: 'not_found' }, 404));

export default app;
