import { LEGAL_VERSION, MIN_AGE } from '../shared/legal.js';
import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { deleteCookie } from 'hono/cookie';
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import {
  audit, clearFailures, clientIp, config, cookieName, hashPassword, isProd, issueSession, limited, lockedUntil, newId,
  normalizeEmail, passwordProblem, rateLimit, recordFailure, requireSession, sha256, userAgent, validEmail, verifyHash, type Env,
} from './auth.js';
import { seal, unseal } from './crypto.js';
import { db, USER_TABLES } from './db.js';
import { appUrl, mailProvider, mails, trySend } from './email.js';
import { newTotpSecret, otpauthUrl, verifyTotp } from './totp.js';

/** Parsed JSON body (empty object when missing or invalid). */
export const readJson = async (c: { req: { json: () => Promise<unknown> } }): Promise<any> => {
  const b = await c.req.json().catch(() => ({}));
  return b && typeof b === 'object' ? b : {};
};

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const kindOf = (b: any): 'web' | 'native' => (b.kind === 'native' ? 'native' : 'web');
const deviceNameOf = (b: any, kind: string) => str(b.deviceName, 80) || (kind === 'native' ? 'Android app' : 'Browser');
const slow = () => new Promise((r) => setTimeout(r, 300 + Math.random() * 400));
export const emailConfigured = () => mailProvider() !== null || !isProd();
const mustVerify = () => config.requireVerifiedEmail() && emailConfigured();

// ─── Data helpers ───────────────────────────────────────────────────────────

export type User = {
  id: string; email: string | null; name: string | null; password_hash: string | null; email_verified_at: number | null;
  totp_secret: string | null; totp_enabled_at: number | null; totp_last_step: number | null; vault: string | null;
  disabled_at: number | null; created_at: number; terms_version: string | null; terms_accepted_at: number | null;
};

export async function userById(id: string): Promise<User | null> {
  const r = await db().execute({ sql: `SELECT * FROM users WHERE id = ?`, args: [id] });
  return (r.rows[0] as unknown as User) ?? null;
}
async function userByEmail(email: string): Promise<User | null> {
  const r = await db().execute({ sql: `SELECT * FROM users WHERE email = ?`, args: [email] });
  return (r.rows[0] as unknown as User) ?? null;
}

async function putChallenge(kind: string, userId: string | null, data: unknown, ttlMs: number) {
  const id = randomBytes(24).toString('base64url');
  const now = Date.now();
  await db().batch([
    { sql: `DELETE FROM challenges WHERE expires_at < ?`, args: [now] },
    { sql: `INSERT INTO challenges (id, user_id, kind, data, expires_at) VALUES (?, ?, ?, ?, ?)`, args: [id, userId, kind, JSON.stringify(data), now + ttlMs] },
  ], 'write');
  return id;
}
async function getChallenge(id: string, kind: string) {
  if (!id) return null;
  const r = await db().execute({ sql: `SELECT user_id, data, attempts, expires_at FROM challenges WHERE id = ? AND kind = ?`, args: [id, kind] });
  const row = r.rows[0];
  if (!row || Number(row.expires_at) < Date.now()) return null;
  return { userId: row.user_id ? String(row.user_id) : null, data: JSON.parse(String(row.data)), attempts: Number(row.attempts) };
}
const dropChallenge = (id: string) => db().execute({ sql: `DELETE FROM challenges WHERE id = ?`, args: [id] });

async function emailToken(userId: string, kind: 'verify' | 'reset', ttlMs: number) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  await db().batch([
    { sql: `UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND kind = ? AND used_at IS NULL`, args: [now, userId, kind] },
    { sql: `INSERT INTO email_tokens (token_hash, user_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`, args: [sha256(token), userId, kind, now, now + ttlMs] },
  ], 'write');
  return token;
}
async function consumeEmailToken(token: string, kind: 'verify' | 'reset'): Promise<string | null> {
  if (!token) return null;
  const r = await db().execute({
    sql: `UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id`,
    args: [Date.now(), sha256(token), kind, Date.now()],
  });
  return r.rows[0] ? String(r.rows[0].user_id) : null;
}

async function sendVerification(user: Pick<User, 'id' | 'email' | 'name'>) {
  const token = await emailToken(user.id, 'verify', 24 * 3_600_000);
  await trySend(mails.verify(user.email!, user.name ?? '', `${appUrl()}/#/verify?token=${token}`));
}

function newRecoveryCodes() {
  return Array.from({ length: 10 }, () => {
    const s = randomBytes(5).toString('hex');
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}
async function storeRecoveryCodes(userId: string, codes: string[]) {
  await db().batch([
    { sql: `DELETE FROM recovery_codes WHERE user_id = ?`, args: [userId] },
    ...codes.map((code) => ({ sql: `INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)`, args: [userId, sha256(code.replace(/\s/g, '').toLowerCase())] })),
  ], 'write');
}
async function useRecoveryCode(userId: string, code: string) {
  const r = await db().execute({
    sql: `UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL`,
    args: [Date.now(), userId, sha256(code.replace(/\s/g, '').toLowerCase())],
  });
  return r.rowsAffected > 0;
}

/** Checks a TOTP code (refusing replays) or a one-time recovery code. */
async function checkSecondFactor(user: User, code: string): Promise<'totp' | 'recovery' | null> {
  if (!user.totp_secret) return null;
  const step = verifyTotp(unseal(user.totp_secret, 'totp'), code, user.totp_last_step);
  if (step !== null) {
    await db().execute({ sql: `UPDATE users SET totp_last_step = ? WHERE id = ?`, args: [step, user.id] });
    return 'totp';
  }
  if (/^[a-f0-9]{5}-?[a-f0-9]{5}$/i.test(code.trim()) && (await useRecoveryCode(user.id, code.replace('-', '').replace(/^(.{5})/, '$1-')))) return 'recovery';
  return null;
}

function rp() {
  const u = new URL(appUrl());
  const origins = [u.origin, ...(process.env.PASSKEY_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)];
  return { rpID: process.env.RP_ID || u.hostname, origins };
}

const throttleKeys = (c: Context, email?: string) => [`ip:${clientIp(c)}`, ...(email ? [`acct:${sha256(email)}`] : [])];

/** Creates the session, records the device and emails an alert when it is new. */
async function finishLogin(c: Context, user: User, b: any, method: string) {
  const kind = kindOf(b);
  const deviceName = deviceNameOf(b, kind);
  const ip = clientIp(c);
  const ua = userAgent(c);
  // The Android app keeps its token in secure storage, so it always stays signed in.
  const remember = kind === 'native' || b.remember !== false;
  const session = await issueSession(c, user.id, kind, deviceName, remember);
  await audit(user.id, 'login.success', ip, ua, { kind, method });
  const deviceHash = sha256(`${user.id}:${str(b.deviceId, 64) || ua}`);
  const known = await db().execute({ sql: `SELECT COUNT(*) AS n, SUM(device_hash = ?) AS me FROM known_devices WHERE user_id = ?`, args: [deviceHash, user.id] });
  const total = Number(known.rows[0]?.n ?? 0);
  if (!Number(known.rows[0]?.me ?? 0)) {
    await db().execute({ sql: `INSERT OR IGNORE INTO known_devices (user_id, device_hash, first_seen_at) VALUES (?, ?, ?)`, args: [user.id, deviceHash, Date.now()] });
    if (total > 0 && user.email) {
      await trySend(mails.newLogin(user.email, { device: `${deviceName} · ${ua.slice(0, 90)}`, ip, when: new Date().toUTCString(), method }, `${appUrl()}/#/settings?tab=security`));
    }
  }
  return c.json(session);
}

// ─── Public routes ──────────────────────────────────────────────────────────

export const publicAuth = new Hono<Env>();

publicAuth.post('/signup', async (c) => {
  if (!config.signupsOpen()) return c.json({ error: 'signups_closed', message: 'New sign-ups are closed on this server.' }, 403);
  const ip = clientIp(c);
  if (!(await rateLimit(`signup:${ip}`, Number(process.env.SIGNUPS_PER_IP_PER_HOUR || 5), 3_600_000))) return limited(c, 3600);
  const b = await readJson(c);
  const email = normalizeEmail(b.email);
  const password = str(b.password, 300);
  const name = str(b.name, 60).trim();
  if (!validEmail(email)) return c.json({ error: 'bad_email', message: 'Enter a valid email address.' }, 400);
  const problem = passwordProblem(password, email);
  if (problem) return c.json({ error: 'weak_password', message: problem }, 400);
  if (b.acceptTerms !== true) return c.json({ error: 'terms', message: 'Please accept the terms and privacy notice to continue.' }, 400);
  if (b.confirmAge !== true) return c.json({ error: 'age', message: `You must be at least ${MIN_AGE} to create an account.` }, 400);
  const hash = await hashPassword(password); // always, so both branches take the same time
  const existing = await userByEmail(email);
  if (existing) {
    // Never reveal that the email exists: same response, and the owner gets an email instead.
    if (await rateLimit(`signup-existing:${email}`, 2, 3_600_000)) {
      if (existing.email_verified_at) await trySend(mails.alreadyRegistered(email, `${appUrl()}/#/forgot`));
      else await sendVerification(existing);
    }
    await audit(existing.id, 'signup.duplicate', ip, userAgent(c));
    return c.json({ ok: true, verify: mustVerify() });
  }
  const now = Date.now();
  const ownerEmail = normalizeEmail(process.env.OWNER_EMAIL);
  const owner = ownerEmail && ownerEmail === email ? await userById('owner') : null;
  // The original single-user data lives under id "owner": OWNER_EMAIL claims it.
  const id = owner && !owner.email ? 'owner' : newId();
  const verifiedAt = mustVerify() ? null : now;
  if (id === 'owner') {
    await db().execute({ sql: `UPDATE users SET email = ?, name = ?, password_hash = ?, email_verified_at = ?, password_changed_at = ?, terms_version = ?, terms_accepted_at = ? WHERE id = 'owner'`, args: [email, name || null, hash, verifiedAt, now, LEGAL_VERSION, now] });
  } else {
    await db().batch([
      { sql: `INSERT INTO users (id, name, email, password_hash, email_verified_at, created_at, password_changed_at, terms_version, terms_accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, args: [id, name || null, email, hash, verifiedAt, now, now, LEGAL_VERSION, now] },
      { sql: `INSERT OR IGNORE INTO sync_counters (user_id, seq) VALUES (?, 0)`, args: [id] },
    ], 'write');
  }
  await audit(id, 'signup', ip, userAgent(c), { terms: LEGAL_VERSION });
  if (mustVerify()) {
    await sendVerification({ id, email, name });
    return c.json({ ok: true, verify: true });
  }
  return finishLogin(c, (await userById(id))!, b, 'signup');
});

publicAuth.post('/verify-email', async (c) => {
  const b = await readJson(c);
  const userId = await consumeEmailToken(str(b.token, 100), 'verify');
  if (!userId) return c.json({ error: 'invalid_link', message: 'This link has expired or was already used. Sign in to get a new one.' }, 400);
  await db().execute({ sql: `UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?`, args: [Date.now(), userId] });
  await audit(userId, 'email.verified', clientIp(c), userAgent(c));
  return c.json({ ok: true });
});

publicAuth.post('/resend-verification', async (c) => {
  const b = await readJson(c);
  const email = normalizeEmail(b.email);
  if (!(await rateLimit(`resend:${clientIp(c)}`, 5, 3_600_000))) return limited(c, 600);
  const u = validEmail(email) ? await userByEmail(email) : null;
  if (u && !u.email_verified_at && (await rateLimit(`resend:${email}`, 3, 3_600_000))) await sendVerification(u);
  return c.json({ ok: true });
});

publicAuth.post('/login', async (c) => {
  const ip = clientIp(c);
  const ua = userAgent(c);
  const b = await readJson(c);
  const email = normalizeEmail(b.email);
  const keys = throttleKeys(c, email);
  const until = await lockedUntil(keys);
  if (until) {
    await audit(null, 'login.blocked', ip, ua);
    return c.json({ error: 'locked', retryAt: until, message: 'Too many attempts. Sign-in is paused for a while.' }, 429);
  }
  const user = validEmail(email) ? await userByEmail(email) : null;
  const ok = await verifyHash(str(b.password, 300), user?.password_hash);
  if (!ok || !user) {
    await recordFailure(keys);
    await audit(user?.id ?? null, 'login.failed', ip, ua);
    await slow();
    const after = await lockedUntil(keys);
    return c.json({ error: 'invalid_credentials', message: 'That email and password don’t match.', retryAt: after || undefined }, after ? 429 : 401);
  }
  if (user.disabled_at) return c.json({ error: 'disabled', message: 'This account is disabled.' }, 403);
  await clearFailures(keys);
  if (mustVerify() && !user.email_verified_at) {
    if (await rateLimit(`resend:${email}`, 3, 3_600_000)) await sendVerification(user);
    return c.json({ error: 'email_unverified', message: 'Confirm your email first. We just sent you a new link.' }, 403);
  }
  if (user.totp_enabled_at) {
    const ticket = await putChallenge('2fa', user.id, { kind: kindOf(b), deviceName: str(b.deviceName, 80), deviceId: str(b.deviceId, 64), remember: b.remember !== false }, 5 * 60_000);
    return c.json({ needs2fa: true, ticket });
  }
  return finishLogin(c, user, b, 'password');
});

publicAuth.post('/login/2fa', async (c) => {
  const b = await readJson(c);
  const ticket = str(b.ticket, 100);
  const ch = await getChallenge(ticket, '2fa');
  if (!ch?.userId) return c.json({ error: 'expired', message: 'That sign-in took too long. Start again.' }, 401);
  if (ch.attempts >= 5) {
    await dropChallenge(ticket);
    return c.json({ error: 'too_many_attempts', message: 'Too many wrong codes. Start again.' }, 429);
  }
  const user = await userById(ch.userId);
  const how = user ? await checkSecondFactor(user, str(b.code, 20)) : null;
  if (!user || !how) {
    await db().execute({ sql: `UPDATE challenges SET attempts = attempts + 1 WHERE id = ?`, args: [ticket] });
    await recordFailure([`ip:${clientIp(c)}`]);
    await audit(ch.userId, 'login.2fa_failed', clientIp(c), userAgent(c));
    await slow();
    return c.json({ error: 'bad_code', message: 'That code didn’t work. Codes change every 30 seconds.' }, 401);
  }
  await dropChallenge(ticket);
  return finishLogin(c, user, ch.data, how === 'totp' ? 'password + authenticator' : 'password + recovery code');
});

publicAuth.post('/passkey/login/options', async (c) => {
  if (!(await rateLimit(`pk:${clientIp(c)}`, 30, 600_000))) return limited(c);
  const options = await generateAuthenticationOptions({ rpID: rp().rpID, userVerification: 'preferred' });
  const ticket = await putChallenge('pk_auth', null, { challenge: options.challenge }, 5 * 60_000);
  return c.json({ options, ticket });
});

publicAuth.post('/passkey/login/verify', async (c) => {
  const b = await readJson(c);
  const ticket = str(b.ticket, 100);
  const ch = await getChallenge(ticket, 'pk_auth');
  if (!ch) return c.json({ error: 'expired', message: 'That took too long. Try again.' }, 401);
  await dropChallenge(ticket);
  const credId = str(b.response?.id, 1500);
  const r = await db().execute({ sql: `SELECT id, user_id, public_key, counter, transports FROM passkeys WHERE id = ?`, args: [credId] });
  const pk = r.rows[0];
  const fail = async (msg: string) => {
    await recordFailure([`ip:${clientIp(c)}`]);
    await audit(pk ? String(pk.user_id) : null, 'login.passkey_failed', clientIp(c), userAgent(c));
    return c.json({ error: 'passkey_failed', message: msg }, 401);
  };
  if (!pk) return fail('This passkey isn’t registered with Cairn. Sign in with your password, then add it in Settings.');
  try {
    const { rpID, origins } = rp();
    const v = await verifyAuthenticationResponse({
      response: b.response, expectedChallenge: ch.data.challenge, expectedOrigin: origins, expectedRPID: rpID,
      credential: { id: String(pk.id), publicKey: new Uint8Array(Buffer.from(String(pk.public_key), 'base64url')), counter: Number(pk.counter), transports: pk.transports ? String(pk.transports).split(',') : undefined },
      requireUserVerification: false,
    });
    if (!v.verified) return fail('The passkey could not be verified.');
    await db().execute({ sql: `UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?`, args: [v.authenticationInfo.newCounter, Date.now(), credId] });
  } catch (e) {
    return fail((e as Error).message.slice(0, 160));
  }
  const user = await userById(String(pk.user_id));
  if (!user || user.disabled_at) return fail('This account is not available.');
  await clearFailures([`ip:${clientIp(c)}`, ...(user.email ? [`acct:${sha256(user.email)}`] : [])]);
  return finishLogin(c, user, b, 'passkey');
});

publicAuth.post('/password/forgot', async (c) => {
  const b = await readJson(c);
  const email = normalizeEmail(b.email);
  if (!(await rateLimit(`forgot:${clientIp(c)}`, 5, 900_000))) return limited(c, 900);
  const u = validEmail(email) ? await userByEmail(email) : null;
  if (u && (await rateLimit(`forgot:${email}`, 3, 3_600_000))) {
    const token = await emailToken(u.id, 'reset', 3_600_000);
    await trySend(mails.reset(email, `${appUrl()}/#/reset?token=${token}`));
    await audit(u.id, 'password.reset_requested', clientIp(c), userAgent(c));
  } else await slow();
  return c.json({ ok: true });
});

publicAuth.post('/password/reset', async (c) => {
  const b = await readJson(c);
  const password = str(b.password, 300);
  const token = str(b.token, 100);
  const peek = await db().execute({ sql: `SELECT user_id FROM email_tokens WHERE token_hash = ? AND kind = 'reset' AND used_at IS NULL AND expires_at > ?`, args: [sha256(token), Date.now()] });
  const target = peek.rows[0] ? await userById(String(peek.rows[0].user_id)) : null;
  if (!target) return c.json({ error: 'invalid_link', message: 'This link has expired or was already used. Ask for a new one.' }, 400);
  const problem = passwordProblem(password, target.email ?? undefined);
  if (problem) return c.json({ error: 'weak_password', message: problem }, 400);
  const userId = await consumeEmailToken(token, 'reset');
  if (!userId) return c.json({ error: 'invalid_link', message: 'This link has expired or was already used.' }, 400);
  const now = Date.now();
  await db().batch([
    { sql: `UPDATE users SET password_hash = ?, password_changed_at = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?`, args: [await hashPassword(password), now, now, userId] },
    { sql: `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`, args: [now, userId] },
  ], 'write');
  if (target.email) await clearFailures([`acct:${sha256(target.email)}`]);
  await audit(userId, 'password.reset', clientIp(c), userAgent(c));
  if (target.email) await trySend(mails.passwordChanged(target.email, `${appUrl()}/#/forgot`));
  return c.json({ ok: true });
});

// ─── Signed-in routes ───────────────────────────────────────────────────────

export const accountAuth = new Hono<Env>();
accountAuth.use('*', requireSession);

async function requirePassword(c: Context<Env>, b: any): Promise<User | Response> {
  const user = await userById(c.get('userId'));
  if (!user) return c.json({ error: 'not_found' }, 404);
  if (!(await rateLimit(`reauth:${user.id}`, 10, 900_000))) return limited(c, 900);
  if (!(await verifyHash(str(b.password, 300), user.password_hash))) {
    await audit(user.id, 'reauth.failed', clientIp(c), userAgent(c));
    await slow();
    return c.json({ error: 'bad_password', message: 'That password isn’t right.' }, 401);
  }
  return user;
}
const isResponse = (x: unknown): x is Response => x instanceof Response;

accountAuth.get('/session', async (c) => {
  const u = await userById(c.get('userId'));
  return c.json({ ok: true, userId: c.get('userId'), email: u?.email, vault: Boolean(u?.vault), idleMs: config.idleMs(), now: Date.now(), termsVersion: u?.terms_version ?? null, legalVersion: LEGAL_VERSION });
});

/** Accept the current terms and privacy notice (asked again whenever they change). */
accountAuth.post('/accept-terms', async (c) => {
  const b = await readJson(c);
  if (b.version !== LEGAL_VERSION) return c.json({ error: 'stale', message: 'The terms changed again. Reload and review them.', legalVersion: LEGAL_VERSION }, 409);
  if (b.confirmAge !== true) return c.json({ error: 'age', message: `You must be at least ${MIN_AGE} to use Cairn.` }, 400);
  await db().execute({ sql: `UPDATE users SET terms_version = ?, terms_accepted_at = ? WHERE id = ?`, args: [LEGAL_VERSION, Date.now(), c.get('userId')] });
  await audit(c.get('userId'), 'terms.accepted', clientIp(c), userAgent(c), { terms: LEGAL_VERSION });
  return c.json({ ok: true });
});

accountAuth.get('/me', async (c) => {
  const id = c.get('userId');
  const u = (await userById(id))!;
  const [pk, rc, g, tg] = await Promise.all([
    db().execute({ sql: `SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?`, args: [id] }),
    db().execute({ sql: `SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL`, args: [id] }),
    db().execute({ sql: `SELECT email FROM google_accounts WHERE user_id = ?`, args: [id] }),
    db().execute({ sql: `SELECT username FROM telegram_links WHERE user_id = ?`, args: [id] }),
  ]);
  return c.json({
    id, email: u.email, name: u.name, emailVerified: Boolean(u.email_verified_at), createdAt: u.created_at,
    totp: Boolean(u.totp_enabled_at), recoveryCodesLeft: Number(rc.rows[0].n), passkeys: Number(pk.rows[0].n),
    vault: u.vault ? JSON.parse(u.vault) : null,
    google: g.rows[0] ? { email: g.rows[0].email } : null,
    telegram: tg.rows[0] ? { username: tg.rows[0].username } : null,
    features: {
      email: emailConfigured(),
      google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    },
  });
});

accountAuth.patch('/me', async (c) => {
  const b = await readJson(c);
  if (typeof b.name === 'string') await db().execute({ sql: `UPDATE users SET name = ? WHERE id = ?`, args: [b.name.trim().slice(0, 60) || null, c.get('userId')] });
  return c.json({ ok: true });
});

accountAuth.post('/logout', async (c) => {
  await db().execute({ sql: `UPDATE sessions SET revoked_at = ? WHERE id = ?`, args: [Date.now(), c.get('sessionId')!] });
  deleteCookie(c, cookieName(), { path: '/', secure: isProd() });
  await audit(c.get('userId'), 'logout', clientIp(c), userAgent(c));
  return c.json({ ok: true });
});

accountAuth.get('/sessions', async (c) => {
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

accountAuth.delete('/sessions/:id', async (c) => {
  const prefix = c.req.param('id').replace(/[^a-f0-9]/g, '');
  if (prefix.length !== 16) return c.json({ error: 'bad id' }, 400);
  await db().execute({ sql: `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND substr(id, 1, 16) = ?`, args: [Date.now(), c.get('userId'), prefix] });
  await audit(c.get('userId'), 'session.revoked', clientIp(c), userAgent(c));
  return c.json({ ok: true });
});

accountAuth.post('/sessions/revoke-others', async (c) => {
  const r = await db().execute({ sql: `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL`, args: [Date.now(), c.get('userId'), c.get('sessionId')!] });
  await audit(c.get('userId'), 'session.revoked_others', clientIp(c), userAgent(c), { count: r.rowsAffected });
  return c.json({ ok: true, revoked: r.rowsAffected });
});

accountAuth.get('/audit', async (c) => {
  const r = await db().execute({ sql: `SELECT at, event, ip, user_agent, detail FROM audit_log WHERE user_id = ? ORDER BY at DESC LIMIT 100`, args: [c.get('userId')] });
  return c.json(r.rows);
});

accountAuth.post('/password/change', async (c) => {
  const b = await readJson(c);
  const user = await requirePassword(c, { password: b.current });
  if (isResponse(user)) return user;
  const next = str(b.next, 300);
  const problem = passwordProblem(next, user.email ?? undefined);
  if (problem) return c.json({ error: 'weak_password', message: problem }, 400);
  const now = Date.now();
  await db().batch([
    { sql: `UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?`, args: [await hashPassword(next), now, user.id] },
    { sql: `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL`, args: [now, user.id, c.get('sessionId')!] },
  ], 'write');
  await audit(user.id, 'password.changed', clientIp(c), userAgent(c));
  if (user.email) await trySend(mails.passwordChanged(user.email, `${appUrl()}/#/forgot`));
  return c.json({ ok: true });
});

// Two-step verification (TOTP) ------------------------------------------------

accountAuth.post('/2fa/setup', async (c) => {
  const u = (await userById(c.get('userId')))!;
  const secret = newTotpSecret();
  const ticket = await putChallenge('totp_setup', u.id, { secret }, 15 * 60_000);
  return c.json({ ticket, secret, otpauth: otpauthUrl(secret, u.email ?? 'Cairn') });
});

accountAuth.post('/2fa/enable', async (c) => {
  const b = await readJson(c);
  const user = await requirePassword(c, b);
  if (isResponse(user)) return user;
  const ch = await getChallenge(str(b.ticket, 100), 'totp_setup');
  if (!ch || ch.userId !== user.id) return c.json({ error: 'expired', message: 'Setup expired. Start again.' }, 400);
  const step = verifyTotp(ch.data.secret, str(b.code, 20));
  if (step === null) return c.json({ error: 'bad_code', message: 'That code didn’t match. Check the time on your phone and try the newest code.' }, 400);
  const codes = newRecoveryCodes();
  await db().execute({ sql: `UPDATE users SET totp_secret = ?, totp_enabled_at = ?, totp_last_step = ? WHERE id = ?`, args: [seal(ch.data.secret, 'totp'), Date.now(), step, user.id] });
  await storeRecoveryCodes(user.id, codes);
  await dropChallenge(str(b.ticket, 100));
  await audit(user.id, '2fa.enabled', clientIp(c), userAgent(c));
  if (user.email) await trySend(mails.twoFactorChanged(user.email, true, `${appUrl()}/#/settings?tab=security`));
  return c.json({ ok: true, recoveryCodes: codes });
});

accountAuth.post('/2fa/disable', async (c) => {
  const b = await readJson(c);
  const user = await requirePassword(c, b);
  if (isResponse(user)) return user;
  if (!user.totp_enabled_at) return c.json({ ok: true });
  if (!(await checkSecondFactor(user, str(b.code, 20)))) return c.json({ error: 'bad_code', message: 'Enter a current code from your authenticator (or a recovery code).' }, 400);
  await db().batch([
    { sql: `UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = ?`, args: [user.id] },
    { sql: `DELETE FROM recovery_codes WHERE user_id = ?`, args: [user.id] },
  ], 'write');
  await audit(user.id, '2fa.disabled', clientIp(c), userAgent(c));
  if (user.email) await trySend(mails.twoFactorChanged(user.email, false, `${appUrl()}/#/settings?tab=security`));
  return c.json({ ok: true });
});

accountAuth.post('/2fa/recovery-codes', async (c) => {
  const b = await readJson(c);
  const user = await requirePassword(c, b);
  if (isResponse(user)) return user;
  if (!user.totp_enabled_at) return c.json({ error: 'not_enabled' }, 400);
  const codes = newRecoveryCodes();
  await storeRecoveryCodes(user.id, codes);
  await audit(user.id, '2fa.recovery_regenerated', clientIp(c), userAgent(c));
  return c.json({ recoveryCodes: codes });
});

// Passkeys -----------------------------------------------------------------

accountAuth.get('/passkeys', async (c) => {
  const r = await db().execute({ sql: `SELECT id, name, created_at, last_used_at, backed_up FROM passkeys WHERE user_id = ? ORDER BY created_at`, args: [c.get('userId')] });
  return c.json(r.rows.map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsedAt: p.last_used_at, synced: Boolean(p.backed_up) })));
});

accountAuth.post('/passkey/register/options', async (c) => {
  const u = (await userById(c.get('userId')))!;
  const existing = await db().execute({ sql: `SELECT id, transports FROM passkeys WHERE user_id = ?`, args: [u.id] });
  const options = await generateRegistrationOptions({
    rpName: 'Cairn', rpID: rp().rpID, userName: u.email ?? u.id, userDisplayName: u.name || u.email || 'Cairn user',
    userID: new TextEncoder().encode(u.id), attestationType: 'none',
    excludeCredentials: existing.rows.map((p) => ({ id: String(p.id), transports: p.transports ? String(p.transports).split(',') : undefined })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  });
  const ticket = await putChallenge('pk_reg', u.id, { challenge: options.challenge }, 5 * 60_000);
  return c.json({ options, ticket });
});

accountAuth.post('/passkey/register/verify', async (c) => {
  const b = await readJson(c);
  const ticket = str(b.ticket, 100);
  const ch = await getChallenge(ticket, 'pk_reg');
  if (!ch || ch.userId !== c.get('userId')) return c.json({ error: 'expired', message: 'That took too long. Try again.' }, 400);
  await dropChallenge(ticket);
  try {
    const { rpID, origins } = rp();
    const v = await verifyRegistrationResponse({ response: b.response, expectedChallenge: ch.data.challenge, expectedOrigin: origins, expectedRPID: rpID, requireUserVerification: false });
    if (!v.verified) return c.json({ error: 'not_verified', message: 'The passkey could not be verified.' }, 400);
    const cred = v.registrationInfo.credential;
    await db().execute({
      sql: `INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, backed_up, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [cred.id, c.get('userId'), Buffer.from(cred.publicKey).toString('base64url'), cred.counter, (cred.transports ?? []).join(','), str(b.name, 60) || 'Passkey', v.registrationInfo.credentialBackedUp ? 1 : 0, Date.now()],
    });
    await audit(c.get('userId'), 'passkey.added', clientIp(c), userAgent(c));
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: 'not_verified', message: (e as Error).message.slice(0, 200) }, 400);
  }
});

accountAuth.patch('/passkeys/:id', async (c) => {
  const b = await readJson(c);
  await db().execute({ sql: `UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?`, args: [str(b.name, 60) || 'Passkey', c.req.param('id'), c.get('userId')] });
  return c.json({ ok: true });
});

accountAuth.delete('/passkeys/:id', async (c) => {
  await db().execute({ sql: `DELETE FROM passkeys WHERE id = ? AND user_id = ?`, args: [c.req.param('id'), c.get('userId')] });
  await audit(c.get('userId'), 'passkey.removed', clientIp(c), userAgent(c));
  return c.json({ ok: true });
});

// Vault (end-to-end encryption) ---------------------------------------------

/**
 * The server only stores the vault key wrapped by the user's passphrase (and by
 * their recovery key). It never sees the passphrase or the unwrapped key.
 */
function validVault(v: any) {
  if (!v || typeof v !== 'object') return false;
  const s = JSON.stringify(v);
  return s.length < 4000 && v.v === 1 && typeof v.salt === 'string' && typeof v.wrapped === 'string' && Number.isFinite(v.iterations) && v.iterations >= 100_000;
}

accountAuth.get('/vault', async (c) => {
  const u = (await userById(c.get('userId')))!;
  return c.json({ vault: u.vault ? JSON.parse(u.vault) : null });
});

accountAuth.put('/vault', async (c) => {
  const b = await readJson(c);
  const user = await requirePassword(c, b);
  if (isResponse(user)) return user;
  if (!validVault(b.vault)) return c.json({ error: 'bad_vault' }, 400);
  const v = { ...b.vault, enabledAt: user.vault ? JSON.parse(user.vault).enabledAt : Date.now(), updatedAt: Date.now() };
  await db().execute({ sql: `UPDATE users SET vault = ? WHERE id = ?`, args: [JSON.stringify(v), user.id] });
  // Server-side integrations cannot work on encrypted data: switch them off.
  await db().batch([
    { sql: `UPDATE webhooks SET active = 0 WHERE user_id = ?`, args: [user.id] },
    { sql: `UPDATE channels SET active = 0 WHERE user_id = ?`, args: [user.id] },
  ], 'write');
  await audit(user.id, user.vault ? 'vault.rewrapped' : 'vault.enabled', clientIp(c), userAgent(c));
  return c.json({ ok: true, vault: v });
});

accountAuth.delete('/vault', async (c) => {
  const b = await readJson(c);
  const user = await requirePassword(c, b);
  if (isResponse(user)) return user;
  await db().execute({ sql: `UPDATE users SET vault = NULL WHERE id = ?`, args: [user.id] });
  await audit(user.id, 'vault.disabled', clientIp(c), userAgent(c));
  return c.json({ ok: true });
});

/** Forgotten passphrase and no recovery key: delete the encrypted records so a device can re-upload. */
accountAuth.post('/vault/reset', async (c) => {
  const b = await readJson(c);
  const user = await requirePassword(c, b);
  if (isResponse(user)) return user;
  const r = await db().execute({ sql: `DELETE FROM records WHERE user_id = ? AND data LIKE '{"$e":%'`, args: [user.id] });
  await db().execute({ sql: `UPDATE users SET vault = NULL WHERE id = ?`, args: [user.id] });
  await audit(user.id, 'vault.reset', clientIp(c), userAgent(c), { removed: r.rowsAffected });
  return c.json({ ok: true, removed: r.rowsAffected });
});

// Account deletion -----------------------------------------------------------

accountAuth.post('/account/delete', async (c) => {
  const b = await readJson(c);
  const user = await requirePassword(c, b);
  if (isResponse(user)) return user;
  if (user.totp_enabled_at && !(await checkSecondFactor(user, str(b.code, 20)))) {
    return c.json({ error: 'bad_code', message: 'Enter a current code from your authenticator.' }, 400);
  }
  if (str(b.confirm, 20) !== 'DELETE') return c.json({ error: 'confirm', message: 'Type DELETE to confirm.' }, 400);
  await db().batch([
    ...USER_TABLES.map((t) => ({ sql: `DELETE FROM ${t} WHERE user_id = ?`, args: [user.id] })),
    { sql: `DELETE FROM audit_log WHERE user_id = ?`, args: [user.id] },
    { sql: `DELETE FROM users WHERE id = ?`, args: [user.id] },
  ], 'write');
  await audit(null, 'account.deleted', clientIp(c), userAgent(c), { id: user.id });
  if (user.email) await trySend(mails.accountDeleted(user.email));
  deleteCookie(c, cookieName(), { path: '/', secure: isProd() });
  return c.json({ ok: true });
});
