import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { audit, db } from './db.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
export const config = {
  maxAgeMs: () => num(process.env.SESSION_MAX_AGE_DAYS, 30) * 86_400_000,
  idleMs: () => num(process.env.SESSION_IDLE_HOURS, 72) * 3_600_000,
  /** "Keep me signed in" off: the session ends after this, or when the browser closes. */
  shortMs: () => num(process.env.SESSION_SHORT_HOURS, 12) * 3_600_000,
  /** "Keep me signed in" on: idle limit stretches to this many days. */
  rememberIdleMs: () => num(process.env.SESSION_REMEMBER_IDLE_DAYS, 14) * 86_400_000,
  maxFailures: () => num(process.env.LOGIN_MAX_FAILURES, 5),
  globalPerHour: () => num(process.env.LOGIN_GLOBAL_MAX_PER_HOUR, 300),
  signupsOpen: () => (process.env.SIGNUPS ?? 'open') !== 'closed',
  requireVerifiedEmail: () => process.env.REQUIRE_EMAIL_VERIFICATION !== '0',
};

export const isProd = () => Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production';
export const cookieName = () => (isProd() ? '__Host-cairn_session' : 'cairn_session');

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = (prefix: string, bytes = 32) => prefix + randomBytes(bytes).toString('base64url');
export const newId = () => randomBytes(12).toString('base64url');

export type Env = { Variables: { userId: string; sessionId?: string; tokenScopes?: string[]; via: 'cookie' | 'bearer' | 'token' } };

export function clientIp(c: Context): string {
  const h = c.req.header.bind(c.req);
  return (
    h('x-vercel-forwarded-for')?.split(',')[0].trim() ||
    h('x-real-ip') ||
    h('x-forwarded-for')?.split(',')[0].trim() ||
    'local'
  );
}
export const userAgent = (c: Context) => c.req.header('user-agent') ?? '';

// ─── Passwords ──────────────────────────────────────────────────────────────

/** Format: scrypt$N$r$p$saltB64$hashB64 */
export async function hashPassword(password: string): Promise<string> {
  const N = 2 ** 15, r = 8, p = 1;
  const salt = randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 128 * N * r * 2 });
  return ['scrypt', N, r, p, salt.toString('base64'), hash.toString('base64')].join('$');
}

/** A real hash of a random password, so unknown emails cost the same time as known ones. */
let dummyHash: Promise<string> | null = null;

export async function verifyHash(password: string, stored: string | null | undefined): Promise<boolean> {
  const target = stored || (await (dummyHash ??= hashPassword(randomBytes(16).toString('hex'))));
  const [alg, n, r, p, saltB64, hashB64] = target.split('$');
  if (alg !== 'scrypt' || !hashB64) return false;
  const N = Number(n), R = Number(r), P = Number(p);
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, { N, r: R, p: P, maxmem: 128 * N * R * 2 });
  return timingSafeEqual(actual, expected) && Boolean(stored);
}

const COMMON = new Set(['password', 'password1', 'password123', '123456789', '1234567890', 'qwertyuiop', 'iloveyou', 'letmein123', 'welcome123', 'cairn12345', 'abcdefghij', '1111111111', 'qwerty1234', 'admin12345']);

/** Returns an error message, or null when the password is acceptable. */
export function passwordProblem(pw: string, email?: string): string | null {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (pw.length > 256) return 'Use at most 256 characters.';
  if (COMMON.has(pw.toLowerCase())) return 'That password is too common.';
  if (/^(.)\1+$/.test(pw)) return 'That password is too easy to guess.';
  if (email && pw.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length >= 4) return 'Don’t include your email in the password.';
  return null;
}

export const normalizeEmail = (e: unknown) => String(e ?? '').trim().toLowerCase().slice(0, 254);
export const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

// ─── Brute-force throttle (per IP, per account, global) ─────────────────────

const WINDOW_MS = 24 * 3_600_000;

export async function lockedUntil(keys: string[]): Promise<number> {
  const now = Date.now();
  const all = [...keys, 'global'];
  const r = await db().execute({ sql: `SELECT locked_until FROM auth_throttle WHERE key IN (${all.map(() => '?').join(',')})`, args: all });
  let until = 0;
  for (const row of r.rows) until = Math.max(until, Number(row.locked_until));
  return until > now ? until : 0;
}

async function bump(key: string, windowMs: number, max: number, lockFor: (failures: number) => number) {
  const now = Date.now();
  const r = await db().execute({ sql: `SELECT failures, window_start FROM auth_throttle WHERE key = ?`, args: [key] });
  let failures = 1;
  let start = now;
  if (r.rows[0] && now - Number(r.rows[0].window_start) < windowMs) {
    failures = Number(r.rows[0].failures) + 1;
    start = Number(r.rows[0].window_start);
  }
  const until = failures >= max ? now + lockFor(failures) : 0;
  await db().execute({
    sql: `INSERT INTO auth_throttle (key, failures, window_start, locked_until) VALUES (?, ?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, window_start = excluded.window_start, locked_until = excluded.locked_until`,
    args: [key, failures, start, until],
  });
}

/** Lockout doubles from 5 minutes up to 24 hours, per key; plus a global hourly cap. */
export async function recordFailure(keys: string[]) {
  const max = config.maxFailures();
  for (const k of keys) await bump(k, WINDOW_MS, max, (f) => Math.min(WINDOW_MS, 5 * 60_000 * 2 ** (f - max)));
  await bump('global', 3_600_000, config.globalPerHour(), () => 15 * 60_000);
}

export async function clearFailures(keys: string[]) {
  if (!keys.length) return;
  await db().execute({ sql: `DELETE FROM auth_throttle WHERE key IN (${keys.map(() => '?').join(',')})`, args: keys });
}

/** Fixed-window counter. Returns false when the limit is exceeded. */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const start = now - (now % windowMs);
  const r = await db().execute({
    sql: `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
          ON CONFLICT(key) DO UPDATE SET
            count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
            window_start = excluded.window_start
          RETURNING count`,
    args: [key, start],
  });
  return Number(r.rows[0]?.count ?? 1) <= limit;
}

export const limited = (c: Context, retryAfterS = 60) => {
  c.header('Retry-After', String(retryAfterS));
  return c.json({ error: 'rate_limited', message: 'Too many requests. Try again shortly.' }, 429);
};

// ─── Sessions ───────────────────────────────────────────────────────────────

export async function createSession(c: Context, userId: string, kind: 'web' | 'native', deviceName: string, remember = true) {
  const token = randomToken('cs_');
  const now = Date.now();
  const expires = now + (remember ? config.maxAgeMs() : Math.min(config.shortMs(), config.maxAgeMs()));
  await db().execute({
    sql: `INSERT INTO sessions (id, user_id, kind, device_name, created_at, last_seen_at, expires_at, ip, user_agent, remember)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [sha256(token), userId, kind, deviceName.slice(0, 80), now, now, expires, clientIp(c), userAgent(c).slice(0, 300), remember ? 1 : 0],
  });
  return { token, expires };
}

/** Issues the session to the client: an HttpOnly cookie on the web, a token in the body for the app. */
export async function issueSession(c: Context, userId: string, kind: 'web' | 'native', deviceName: string, remember = true) {
  const { token, expires } = await createSession(c, userId, kind, deviceName, remember);
  const base = { ok: true, expiresAt: expires, idleMs: remember ? config.rememberIdleMs() : config.idleMs(), remember };
  if (kind === 'web') {
    // Not remembered: a browser-session cookie (no expiry), gone when the browser closes.
    setCookie(c, cookieName(), token, { httpOnly: true, secure: isProd(), sameSite: 'Strict', path: '/', ...(remember ? { expires: new Date(expires) } : {}) });
    return base;
  }
  return { ...base, token };
}

async function loadSession(token: string) {
  const id = sha256(token);
  const r = await db().execute({
    sql: `SELECT s.id, s.user_id, s.last_seen_at, s.expires_at, s.revoked_at, s.remember, u.disabled_at
          FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
    args: [id],
  });
  const s = r.rows[0];
  if (!s) return null;
  const now = Date.now();
  if (s.revoked_at || s.disabled_at || Number(s.expires_at) < now || now - Number(s.last_seen_at) > (Number(s.remember ?? 1) ? config.rememberIdleMs() : config.idleMs())) return null;
  // Touch at most every 5 minutes to keep writes low.
  if (now - Number(s.last_seen_at) > 5 * 60_000) {
    await db().execute({ sql: `UPDATE sessions SET last_seen_at = ? WHERE id = ?`, args: [now, id] });
  }
  return { id, userId: String(s.user_id) };
}

function bearer(c: Context): string | undefined {
  const h = c.req.header('authorization');
  return h?.startsWith('Bearer ') ? h.slice(7).trim() : undefined;
}

/** Requires a signed-in session (cookie for the website, Bearer for the Android app). */
export const requireSession: MiddlewareHandler<Env> = async (c, next) => {
  const b = bearer(c);
  const token = b?.startsWith('cs_') ? b : getCookie(c, cookieName());
  const via = b?.startsWith('cs_') ? 'bearer' : 'cookie';
  if (!token) return c.json({ error: 'unauthenticated' }, 401);
  // CSRF: cookie-authenticated writes must carry our custom header, which a
  // cross-site form cannot set without a CORS preflight we never approve.
  if (via === 'cookie' && c.req.method !== 'GET' && c.req.header('x-cairn-client') !== '1') {
    return c.json({ error: 'csrf' }, 403);
  }
  const s = await loadSession(token);
  if (!s) return c.json({ error: 'session_expired' }, 401);
  c.set('userId', s.userId);
  c.set('sessionId', s.id);
  c.set('via', via);
  await next();
};

/** Requires a personal API token (`ck_…`) carrying the given scope. Rate limited per token. */
export function requireToken(scope: 'read' | 'write' | 'calendar'): MiddlewareHandler<Env> {
  return async (c, next) => {
    const t = bearer(c) ?? c.req.query('token');
    if (!t?.startsWith('ck_')) return c.json({ error: 'token_required' }, 401);
    const r = await db().execute({
      sql: `SELECT t.id, t.user_id, t.scopes, t.expires_at, t.revoked_at, u.disabled_at, u.vault
            FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?`,
      args: [sha256(t)],
    });
    const row = r.rows[0];
    const now = Date.now();
    if (!row || row.revoked_at || row.disabled_at || (row.expires_at && Number(row.expires_at) < now)) {
      return c.json({ error: 'invalid_token' }, 401);
    }
    if (row.vault) return c.json({ error: 'vault_enabled', message: 'This account uses end-to-end encryption, so the server cannot read or write its data.' }, 403);
    const scopes = String(row.scopes).split(',');
    if (!scopes.includes(scope) && !(scope === 'read' && scopes.includes('write'))) {
      return c.json({ error: 'insufficient_scope', needed: scope }, 403);
    }
    if (!(await rateLimit(`tok:${row.id}`, Number(process.env.API_RATE_PER_MINUTE || 120), 60_000))) return limited(c);
    await db().execute({ sql: `UPDATE api_tokens SET last_used_at = ? WHERE id = ?`, args: [now, row.id] });
    c.set('userId', String(row.user_id));
    c.set('tokenScopes', scopes);
    c.set('via', 'token');
    await next();
  };
}

export async function isVault(userId: string): Promise<boolean> {
  const r = await db().execute({ sql: `SELECT vault FROM users WHERE id = ?`, args: [userId] });
  return Boolean(r.rows[0]?.vault);
}

export { audit };
