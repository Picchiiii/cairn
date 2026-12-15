import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { audit, db, OWNER_ID } from './db.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
export const config = {
  maxAgeMs: () => num(process.env.SESSION_MAX_AGE_DAYS, 30) * 86_400_000,
  idleMs: () => num(process.env.SESSION_IDLE_HOURS, 72) * 3_600_000,
  maxFailures: () => num(process.env.LOGIN_MAX_FAILURES, 5),
  globalPerHour: () => num(process.env.LOGIN_GLOBAL_MAX_PER_HOUR, 50),
};

export const isProd = () => Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production';
export const cookieName = () => (isProd() ? '__Host-cairn_session' : 'cairn_session');

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = (prefix: string, bytes = 32) => prefix + randomBytes(bytes).toString('base64url');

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

// ─── Password ───────────────────────────────────────────────────────────────

/** Format: scrypt$N$r$p$saltB64$hashB64 */
export async function hashPassword(password: string): Promise<string> {
  const N = 2 ** 15, r = 8, p = 1;
  const salt = randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 128 * N * r * 2 });
  return ['scrypt', N, r, p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export function passwordConfigured(): boolean {
  return Boolean(process.env.APP_PASSWORD_HASH || process.env.APP_PASSWORD);
}

export async function verifyPassword(input: string): Promise<boolean> {
  const stored = process.env.APP_PASSWORD_HASH?.trim();
  const pw = input.normalize('NFKC');
  if (stored) {
    const [alg, n, r, p, saltB64, hashB64] = stored.split('$');
    if (alg !== 'scrypt' || !hashB64) throw new Error('APP_PASSWORD_HASH is malformed. Re-run npm run hash-password.');
    const N = Number(n), R = Number(r), P = Number(p);
    const expected = Buffer.from(hashB64, 'base64');
    const actual = await scrypt(pw, Buffer.from(saltB64, 'base64'), expected.length, { N, r: R, p: P, maxmem: 128 * N * R * 2 });
    return timingSafeEqual(actual, expected);
  }
  const plain = process.env.APP_PASSWORD;
  if (!plain) return false;
  // Compare fixed-length MACs so neither length nor content leaks through timing.
  const key = randomBytes(32);
  const a = createHmac('sha256', key).update(pw).digest();
  const b = createHmac('sha256', key).update(plain.normalize('NFKC')).digest();
  return timingSafeEqual(a, b);
}

// ─── Brute-force throttle ───────────────────────────────────────────────────

const WINDOW_MS = 24 * 3_600_000;

export async function checkLocked(ip: string): Promise<number> {
  const now = Date.now();
  const r = await db().execute({
    sql: `SELECT key, locked_until FROM auth_throttle WHERE key IN (?, 'global')`,
    args: [`ip:${ip}`],
  });
  let until = 0;
  for (const row of r.rows) until = Math.max(until, Number(row.locked_until));
  return until > now ? until : 0;
}

export async function recordFailure(ip: string): Promise<void> {
  const now = Date.now();
  const c = db();
  // Per-IP: rolling 24h window; lockout doubles from 5 minutes up to 24 hours.
  const key = `ip:${ip}`;
  const r = await c.execute({ sql: `SELECT failures, window_start FROM auth_throttle WHERE key = ?`, args: [key] });
  let failures = 1;
  let windowStart = now;
  if (r.rows[0] && now - Number(r.rows[0].window_start) < WINDOW_MS) {
    failures = Number(r.rows[0].failures) + 1;
    windowStart = Number(r.rows[0].window_start);
  }
  const max = config.maxFailures();
  const lockedUntil = failures >= max ? now + Math.min(WINDOW_MS, 5 * 60_000 * 2 ** (failures - max)) : 0;
  // Global: protects against guessing spread across many IPs.
  const g = await c.execute(`SELECT failures, window_start FROM auth_throttle WHERE key = 'global'`);
  let gf = 1;
  let gs = now;
  if (g.rows[0] && now - Number(g.rows[0].window_start) < 3_600_000) {
    gf = Number(g.rows[0].failures) + 1;
    gs = Number(g.rows[0].window_start);
  }
  const gLocked = gf >= config.globalPerHour() ? gs + 3_600_000 : 0;
  await c.batch(
    [
      {
        sql: `INSERT INTO auth_throttle (key, failures, window_start, locked_until) VALUES (?, ?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, window_start = excluded.window_start, locked_until = excluded.locked_until`,
        args: [key, failures, windowStart, lockedUntil],
      },
      {
        sql: `INSERT INTO auth_throttle (key, failures, window_start, locked_until) VALUES ('global', ?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, window_start = excluded.window_start, locked_until = excluded.locked_until`,
        args: [gf, gs, gLocked],
      },
    ],
    'write',
  );
}

export async function clearFailures(ip: string) {
  await db().execute({ sql: `DELETE FROM auth_throttle WHERE key = ?`, args: [`ip:${ip}`] });
}

// ─── Sessions ───────────────────────────────────────────────────────────────

export async function createSession(c: Context, kind: 'web' | 'native', deviceName: string) {
  const token = randomToken('cs_');
  const now = Date.now();
  const expires = now + config.maxAgeMs();
  await db().execute({
    sql: `INSERT INTO sessions (id, user_id, kind, device_name, created_at, last_seen_at, expires_at, ip, user_agent)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [sha256(token), OWNER_ID, kind, deviceName.slice(0, 80), now, now, expires, clientIp(c), userAgent(c).slice(0, 300)],
  });
  return { token, expires };
}

async function loadSession(token: string) {
  const id = sha256(token);
  const r = await db().execute({
    sql: `SELECT id, user_id, last_seen_at, expires_at, revoked_at FROM sessions WHERE id = ?`,
    args: [id],
  });
  const s = r.rows[0];
  if (!s) return null;
  const now = Date.now();
  if (s.revoked_at || Number(s.expires_at) < now || now - Number(s.last_seen_at) > config.idleMs()) return null;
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

/** Requires a personal API token (`ck_…`) carrying the given scope. */
export function requireToken(scope: 'read' | 'write' | 'calendar'): MiddlewareHandler<Env> {
  return async (c, next) => {
    const t = bearer(c) ?? c.req.query('token');
    if (!t?.startsWith('ck_')) return c.json({ error: 'token_required' }, 401);
    const r = await db().execute({
      sql: `SELECT id, user_id, scopes, expires_at, revoked_at FROM api_tokens WHERE token_hash = ?`,
      args: [sha256(t)],
    });
    const row = r.rows[0];
    const now = Date.now();
    if (!row || row.revoked_at || (row.expires_at && Number(row.expires_at) < now)) {
      return c.json({ error: 'invalid_token' }, 401);
    }
    const scopes = String(row.scopes).split(',');
    if (!scopes.includes(scope) && !(scope === 'read' && scopes.includes('write'))) {
      return c.json({ error: 'insufficient_scope', needed: scope }, 403);
    }
    await db().execute({ sql: `UPDATE api_tokens SET last_used_at = ? WHERE id = ?`, args: [now, row.id] });
    c.set('userId', String(row.user_id));
    c.set('tokenScopes', scopes);
    c.set('via', 'token');
    await next();
  };
}

export { audit };
