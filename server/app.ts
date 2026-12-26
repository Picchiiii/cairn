import { RETENTION } from '../shared/legal.js';
import { cleanNotes, versionCode } from '../shared/version.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { COLLECTIONS, isCollection, isSealed, MAX_PUSH, type SyncRequest, type SyncResponse, type WireRecord } from '../shared/collections.js';
import { parseQuickAdd } from '../shared/quickadd.js';
import { accountAuth, emailConfigured, publicAuth, readJson } from './accounts.js';
import { audit, clientIp, config, isProd, isVault, limited, rateLimit, randomToken, requireSession, requireToken, sha256, userAgent, type Env } from './auth.js';
import { quickToRecords } from './capture.js';
import { db, ensureMigrated } from './db.js';
import { appUrl, devMessages, mailProvider } from './email.js';
import { authUrl, connectWithCode, disconnect as googleDisconnect, googleConfigured, googleStatus, listCalendars, syncGoogle, updateGoogle } from './google.js';
import {
  assertSafeUrl, buildIcs, dispatchWebhooks, getChannels, refreshFeed, runNotificationTick,
  sendToChannel, testWebhook, zoned, type ChannelType,
} from './integrations.js';
import { getMany, listCollection, loadLive, pullSince, validateChange, writeRecords } from './records.js';
import { apkDownloadUrl, latestRelease, releaseRepo } from './release.js';
import { botUsername, createLinkCode, handleUpdate, sendTelegram, telegramConfigured, unlink as telegramUnlink, webhookAuthorized } from './telegram.js';

const app = new Hono<Env>().basePath('/api');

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

// ─── Health & public info ───────────────────────────────────────────────────

app.get('/health', async (c) => {
  await db().execute('SELECT 1');
  return c.json({
    ok: true, time: Date.now(),
    signups: config.signupsOpen(), email: emailConfigured(), google: googleConfigured(), telegram: telegramConfigured(),
    telegramBot: botUsername() || null, emailVia: mailProvider(), appUrlSet: Boolean(process.env.APP_URL), secretSet: Boolean(process.env.APP_SECRET),
  });
});

app.get('/release/apk', async (c) => {
  try {
    const url = await apkDownloadUrl();
    if (!url) return c.json({ error: 'no_release', message: 'No release has been published yet.' }, 404);
    c.header('cache-control', 'no-store');
    return c.redirect(url, 302);
  } catch (e) {
    return c.json({ error: 'unavailable', message: (e as Error).message }, 502);
  }
});
/**
 * In-app updates (Android): the latest release in the PocketFix-style format the app
 * checks on open. /app.json redirects here (vercel.json).
 */
app.get('/release/app.json', async (c) => {
  const { release, error } = await latestRelease();
  if (!release?.apk) return c.json({ error: 'no_release', message: error ?? 'No release has been published yet.' }, 404);
  const versionName = release.version.replace(/^v/, '');
  return c.json({
    app: 'Cairn', packageName: 'app.cairn.planner', versionName, versionCode: versionCode(versionName),
    size: release.apk.size, sha256: release.apk.sha256, url: `${appUrl()}/api/release/apk`,
    notes: cleanNotes(release.notes), publishedAt: release.publishedAt, page: `${appUrl()}/download`,
  });
});

app.get('/release', async (c) => {
  const r = await latestRelease();
  c.header('Cache-Control', 'public, max-age=300');
  return c.json({ repo: releaseRepo(), ...r });
});

// Dev-only inbox so local sign-up works without an email provider.
app.get('/dev/mail', (c) => (isProd() || mailProvider() ? c.json({ error: 'not_found' }, 404) : c.json(devMessages().slice(-20).reverse())));

// ─── Auth ───────────────────────────────────────────────────────────────────

app.route('/auth', publicAuth);
app.route('/auth', accountAuth);

const authed = new Hono<Env>();
// Scoped explicitly: a '*' here would also guard /v1, /cron and /telegram once mounted on '/'.
for (const p of ['/sync', '/integrations/*']) authed.use(p, requireSession);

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
  if (!(await rateLimit(`sync:${userId}`, Number(process.env.SYNC_RATE_PER_MINUTE || 240), 60_000))) return limited(c, 30);
  const vault = await isVault(userId);
  // A vault account only ever stores ciphertext: refuse plaintext from a stale device.
  if (vault && changes.some((ch) => !ch.deleted && !isSealed(ch.data))) {
    return c.json({ error: 'vault_requires_encryption', message: 'This account is end-to-end encrypted. Unlock the vault on this device to sync.' }, 409);
  }
  const deviceId = String(body.deviceId ?? '').slice(0, 64) || null;
  const authoritative = await writeRecords(userId, changes, deviceId);
  const pulled = await pullSince(userId, Number(body.since) || 0);
  if (changes.length && !vault) {
    await dispatchWebhooks(userId, changes);
    if (changes.some((ch) => ch.collection === 'events')) {
      const g = await db().execute({ sql: `SELECT 1 FROM google_accounts WHERE user_id = ?`, args: [userId] });
      if (g.rows.length) await syncGoogle(userId, { pushOnly: true });
    }
  }
  const res: SyncResponse = { now: Date.now(), ...pulled, authoritative, vault };
  return c.json(res);
});

// ─── Integrations management (signed-in only) ───────────────────────────────

const SCOPES = ['read', 'write', 'calendar'];

const vaultBlocked = async (c: any) => (await isVault(c.get('userId')))
  ? c.json({ error: 'vault_enabled', message: 'Not available while end-to-end encryption is on: the server can’t read your data.' }, 403)
  : null;
for (const p of ['/integrations/webhooks', '/integrations/feeds', '/integrations/google/*', '/integrations/telegram/*', '/integrations/notify-now', '/integrations/tokens']) {
  authed.use(p, async (c, next) => {
    if (c.req.method === 'GET' || c.req.method === 'DELETE') return next();
    const blocked = await vaultBlocked(c);
    if (blocked) return blocked;
    await next();
  });
}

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
      : { chatId: x.config.chatId, hasBotToken: Boolean(x.config.botToken), viaBot: Boolean(x.config.viaBot) },
  })));
});
authed.put('/integrations/channels/:type', async (c) => {
  const type = c.req.param('type') as ChannelType;
  if (!['ntfy', 'telegram'].includes(type)) return c.json({ error: 'unknown channel' }, 400);
  const b = await readJson(c);
  const prev = (await getChannels(c.get('userId'))).find((x) => x.type === type)?.config ?? {};
  const cfg = type === 'ntfy'
    ? { server: String(b.server || prev.server || 'https://ntfy.sh'), topic: String(b.topic || prev.topic || ''), token: b.token === '' ? undefined : b.token || prev.token }
    : { botToken: String(b.botToken || prev.botToken || ''), chatId: String(b.chatId || prev.chatId || ''), viaBot: false };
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

// Google Calendar ------------------------------------------------------------

authed.get('/integrations/google', async (c) => c.json({ configured: googleConfigured(), ...(await googleStatus(c.get('userId'))) }));
authed.post('/integrations/google/start', async (c) => {
  if (!googleConfigured()) return c.json({ error: 'not_configured', message: 'Google Calendar isn’t configured on this server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).' }, 503);
  const state = randomBytes(24).toString('base64url');
  await db().execute({ sql: `INSERT INTO challenges (id, user_id, kind, data, expires_at) VALUES (?, ?, 'google_oauth', '{}', ?)`, args: [`g_${state}`, c.get('userId'), Date.now() + 10 * 60_000] });
  return c.json({ url: authUrl(state) });
});
authed.post('/integrations/google/sync', async (c) => c.json({ status: await syncGoogle(c.get('userId')) }));
authed.get('/integrations/google/calendars', async (c) => {
  try { return c.json(await listCalendars(c.get('userId'))); } catch (e) { return c.json({ error: (e as Error).message }, 502); }
});
authed.patch('/integrations/google', async (c) => {
  const b = await readJson(c);
  await updateGoogle(c.get('userId'), { calendarId: typeof b.calendarId === 'string' ? b.calendarId : undefined, pushLocal: typeof b.pushLocal === 'boolean' ? b.pushLocal : undefined });
  return c.json({ status: await syncGoogle(c.get('userId')) });
});
authed.delete('/integrations/google', async (c) => {
  await googleDisconnect(c.get('userId'), c.req.query('removeEvents') === '1');
  await audit(c.get('userId'), 'google.disconnected', clientIp(c), userAgent(c));
  return c.json({ ok: true });
});

// The OAuth redirect is a cross-site navigation, so SameSite=Strict cookies are absent: the one-time state identifies the user.
app.get('/integrations/google/callback', async (c) => {
  const back = (q: string) => c.redirect(`${appUrl()}/#/settings?tab=integrations&${q}`, 302);
  const state = c.req.query('state') ?? '';
  const r = await db().execute({ sql: `DELETE FROM challenges WHERE id = ? AND kind = 'google_oauth' AND expires_at > ? RETURNING user_id`, args: [`g_${state.slice(0, 64)}`, Date.now()] });
  const userId = r.rows[0] ? String(r.rows[0].user_id) : null;
  if (!userId) return back('google=expired');
  if (c.req.query('error')) return back('google=denied');
  try {
    await connectWithCode(userId, c.req.query('code') ?? '');
    await audit(userId, 'google.connected', clientIp(c), userAgent(c));
    await syncGoogle(userId);
    return back('google=connected');
  } catch (e) {
    console.error(e);
    return back('google=error');
  }
});

// Telegram bot ---------------------------------------------------------------

authed.get('/integrations/telegram', async (c) => {
  const r = await db().execute({ sql: `SELECT username, linked_at FROM telegram_links WHERE user_id = ?`, args: [c.get('userId')] });
  return c.json({ configured: telegramConfigured(), bot: botUsername() || null, linked: r.rows[0] ? { username: r.rows[0].username, linkedAt: r.rows[0].linked_at } : null });
});
authed.post('/integrations/telegram/link', async (c) => {
  if (!telegramConfigured()) return c.json({ error: 'not_configured', message: 'The Telegram bot isn’t configured on this server.' }, 503);
  return c.json(await createLinkCode(c.get('userId')));
});
authed.delete('/integrations/telegram', async (c) => {
  await telegramUnlink(c.get('userId'));
  return c.json({ ok: true });
});

app.post('/telegram/webhook', async (c) => {
  if (!webhookAuthorized(c.req.header('x-telegram-bot-api-secret-token'))) return c.json({ error: 'unauthorized' }, 401);
  const update = await readJson(c);
  try {
    const out = await handleUpdate(update);
    if (out) await sendTelegram(out.chatId, out.reply).catch((e) => console.error('telegram reply failed', e.message));
  } catch (e) {
    console.error('telegram update failed', e);
  }
  return c.json({ ok: true }); // always 200, or Telegram retries the same update forever
});

app.route('/', authed);

// ─── Cron (Vercel Cron or any external scheduler) ───────────────────────────

const cron = async (c: any) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || c.req.header('authorization') !== `Bearer ${secret}`) return c.json({ error: 'unauthorized' }, 401);
  const started = Date.now();
  const budget = Number(process.env.CRON_BUDGET_MS || 24_000);
  const users = await db().execute(`
    SELECT DISTINCT user_id FROM (
      SELECT user_id FROM channels WHERE active = 1 UNION SELECT user_id FROM feeds UNION SELECT user_id FROM google_accounts
    ) x JOIN users u ON u.id = x.user_id WHERE u.vault IS NULL AND u.disabled_at IS NULL`);
  const results: Record<string, unknown> = {};
  let done = 0;
  for (const row of users.rows) {
    if (Date.now() - started > budget) break;
    const userId = String(row.user_id);
    try {
      const tz = await userTz(userId);
      const feeds = await db().execute({ sql: `SELECT id, last_synced_at FROM feeds WHERE user_id = ?`, args: [userId] });
      for (const f of feeds.rows) if (Date.now() - Number(f.last_synced_at ?? 0) > 3 * 3_600_000) await refreshFeed(userId, String(f.id), tz);
      const g = await db().execute({ sql: `SELECT last_sync_at FROM google_accounts WHERE user_id = ?`, args: [userId] });
      if (g.rows[0] && Date.now() - Number(g.rows[0].last_sync_at ?? 0) > 9 * 60_000) await syncGoogle(userId);
      results[userId.slice(0, 6)] = await runNotificationTick(userId);
    } catch (e) {
      results[userId.slice(0, 6)] = { error: (e as Error).message };
    }
    done++;
  }
  // Retention (see the privacy notice): security logs 180 days, ended sessions 30 days, spent tokens at once.
  const now = Date.now();
  await db().batch([
    { sql: `DELETE FROM rate_limits WHERE window_start < ?`, args: [now - 86_400_000] },
    { sql: `DELETE FROM audit_log WHERE at < ?`, args: [now - RETENTION.auditDays * 86_400_000] },
    { sql: `DELETE FROM sessions WHERE COALESCE(revoked_at, expires_at) < ?`, args: [now - RETENTION.endedSessionDays * 86_400_000] },
    { sql: `DELETE FROM email_tokens WHERE expires_at < ?`, args: [now - 86_400_000] },
    { sql: `DELETE FROM challenges WHERE expires_at < ?`, args: [now - 86_400_000] },
  ], 'write');
  return c.json({ users: users.rows.length, processed: done, ms: Date.now() - started, results });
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
  if (b.type === 'quick' || (!b.type && /^[a-z]{1,8}\s/i.test(text))) {
    const q = parseQuickAdd(text, today) ?? parseQuickAdd(`t ${text}`, today)!;
    if (q.error) return c.json({ error: q.error }, 400);
    const recs = await quickToRecords(userId, q, tz, 'api');
    const saved = await writeRecords(userId, recs, 'api');
    await dispatchWebhooks(userId, recs);
    return c.json(saved[saved.length - 1], 201);
  }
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
