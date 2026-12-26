/**
 * API end-to-end tests. Starts its own API server on a throwaway SQLite file,
 * with email captured in memory, so it never touches Turso, Resend or real users.
 *   npm run test:api
 */
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanNotes, versionCode } from '../shared/version.ts';

const PORT = 8799;
const B = `http://localhost:${PORT}/api`;
const dir = mkdtempSync(join(tmpdir(), 'cairn-test-'));
const env = { ...process.env, TURSO_DATABASE_URL: `file:${join(dir, 'test.db').replace(/\\/g, '/')}`, API_PORT: String(PORT), SIGNUPS_PER_IP_PER_HOUR: '100', CRON_SECRET: 'test-cron', APP_URL: 'http://localhost:5173', NODE_ENV: 'test' };
for (const k of ['TURSO_AUTH_TOKEN', 'RESEND_API_KEY', 'VERCEL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TELEGRAM_BOT_TOKEN', 'OWNER_EMAIL', 'RP_ID']) delete env[k];
const server = spawn(process.execPath, ['--import', 'tsx', 'server/dev.ts'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
const stop = () => { server.kill(); try { rmSync(dir, { recursive: true, force: true }); } catch {} };
process.on('exit', stop);
for (let i = 0; ; i++) {
  try { if ((await fetch(`${B}/health`)).ok) break; } catch {}
  if (i > 100) { console.error('API did not start'); process.exit(1); }
  await new Promise((r) => setTimeout(r, 200));
}

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fail++; console.log('FAIL', m); } };
const req = async (path, { body, token, method, headers = {} } = {}) => {
  const h = { 'x-cairn-client': '1', ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (token) h.authorization = `Bearer ${token}`;
  const r = await fetch(B + path, { method: method ?? (body !== undefined ? 'POST' : 'GET'), headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  return { s: r.status, j, h: r.headers };
};
const mailLink = async (to, kind) => {
  const m = (await req('/dev/mail')).j.find((x) => x.to === to && x.text.includes(kind));
  return m?.text.match(/token=([A-Za-z0-9_-]+)/)?.[1];
};
const b32 = (s) => { const A='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits=0,v=0,o=[]; for (const c of s){v=(v<<5)|A.indexOf(c);bits+=5;if(bits>=8){o.push((v>>>(bits-8))&255);bits-=8;}} return Buffer.from(o); };
const totp = (secret, t = Date.now()) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(t/30000))); const h = createHmac('sha1', b32(secret)).update(m).digest(); const o=h[19]&15; return String((((h[o]&127)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3])%1e6).padStart(6,'0'); };

const A = { email: 'alice@example.com', password: 'correct horse battery', name: 'Alice' };
const Bu = { email: 'bob@example.com', password: 'another long secret', name: 'Bob' };
ok((await req('/health')).j.ok, 'health');
ok((await req('/auth/signup', { body: { ...A, acceptTerms: false } })).s === 400, 'signup needs terms');
ok((await req('/auth/signup', { body: { ...A, password: 'short', acceptTerms: true, confirmAge: true } })).s === 400, 'weak password rejected');
let r = await req('/auth/signup', { body: { ...A, acceptTerms: true, confirmAge: true } });
ok(r.s === 200 && r.j.verify, 'signup alice -> verify');
r = await req('/auth/signup', { body: { ...A, acceptTerms: true, confirmAge: true } });
ok(r.s === 200 && r.j.verify, 'duplicate signup looks identical');
r = await req('/auth/login', { body: { email: A.email, password: A.password, kind: 'native' } });
ok(r.s === 403 && r.j.error === 'email_unverified', 'unverified cannot log in');
const vt = await mailLink(A.email, 'verify');
ok(Boolean(vt), 'verification email captured');
ok((await req('/auth/verify-email', { body: { token: vt } })).s === 200, 'verify email');
ok((await req('/auth/verify-email', { body: { token: vt } })).s === 400, 'verify link single use');
r = await req('/auth/login', { body: { email: A.email, password: 'wrong password!!', kind: 'native' } });
ok(r.s === 401, 'wrong password 401');
r = await req('/auth/login', { body: { email: A.email, password: A.password, kind: 'native', deviceId: 'dev1' } });
ok(r.s === 200 && r.j.token, 'alice login');
const ta = r.j.token;
r = await req('/sync', { token: ta, body: { since: 0, deviceId: 'dev1', changes: [{ collection: 'tasks', id: 't1', data: { title: 'alice secret task' }, updatedAt: Date.now(), deleted: false }] } });
ok(r.s === 200 && r.j.vault === false, 'alice sync');
// Bob
await req('/auth/signup', { body: { ...Bu, acceptTerms: true, confirmAge: true } });
await req('/auth/verify-email', { body: { token: await mailLink(Bu.email, 'verify') } });
r = await req('/auth/login', { body: { email: Bu.email, password: Bu.password, kind: 'native' } });
const tb = r.j.token;
r = await req('/sync', { token: tb, body: { since: 0, deviceId: 'b1', changes: [] } });
ok(r.s === 200 && r.j.changes.length === 0, 'bob cannot see alice data');
// new-login alert for alice from second device
await req('/auth/login', { body: { email: A.email, password: A.password, kind: 'native', deviceId: 'dev2' } });
ok((await req('/dev/mail')).j.some((m) => m.to === A.email && m.subject.includes('New sign-in')), 'new device alert email');
// 2FA
r = await req('/auth/2fa/setup', { token: ta, body: {} });
const secret = r.j.secret;
ok(r.j.otpauth?.startsWith('otpauth://'), '2fa setup');
ok((await req('/auth/2fa/enable', { token: ta, body: { ticket: r.j.ticket, code: '000000', password: A.password } })).s === 400, '2fa wrong code');
r = await req('/auth/2fa/enable', { token: ta, body: { ticket: r.j.ticket, code: totp(secret), password: A.password } });
ok(r.s === 200 && r.j.recoveryCodes.length === 10, '2fa enabled');
const rc = r.j.recoveryCodes;
r = await req('/auth/login', { body: { email: A.email, password: A.password, kind: 'native', deviceId: 'dev1' } });
ok(r.j.needs2fa && r.j.ticket, 'login asks for 2fa');
ok((await req('/auth/login/2fa', { body: { ticket: r.j.ticket, code: '123456' } })).s === 401, '2fa bad code');
const r2 = await req('/auth/login/2fa', { body: { ticket: r.j.ticket, code: rc[0] } });
ok(r2.s === 200 && r2.j.token, 'recovery code works');
r = await req('/auth/login', { body: { email: A.email, password: A.password, kind: 'native', deviceId: 'dev1' } });
ok((await req('/auth/login/2fa', { body: { ticket: r.j.ticket, code: rc[0] } })).s === 401, 'recovery code single use');
// passkey options
r = await req('/auth/passkey/login/options', { body: {} });
ok(r.j.options?.challenge && r.j.ticket, 'passkey options');
r = await req('/auth/passkey/register/options', { token: ta, body: {} });
ok(r.j.options?.rp?.id === 'localhost', 'passkey register options rp=localhost');
// me
r = await req('/auth/me', { token: ta });
ok(r.j.email === A.email && r.j.totp === true && r.j.recoveryCodesLeft === 9, 'me');
// vault
ok((await req('/auth/vault', { token: ta, method: 'PUT', body: { password: A.password, vault: { v: 1, salt: 'x', wrapped: 'y', iterations: 600000 } } })).s === 200, 'vault enabled');
r = await req('/sync', { token: ta, body: { since: 0, deviceId: 'dev1', changes: [{ collection: 'tasks', id: 't2', data: { title: 'plain' }, updatedAt: Date.now(), deleted: false }] } });
ok(r.s === 409, 'vault rejects plaintext');
r = await req('/sync', { token: ta, body: { since: 0, deviceId: 'dev1', changes: [{ collection: 'tasks', id: 't2', data: { $e: 'abc' }, updatedAt: Date.now(), deleted: false }] } });
ok(r.s === 200 && r.j.vault === true, 'vault accepts sealed');
ok((await req('/integrations/webhooks', { token: ta, body: { name: 'x', url: 'https://example.com' } })).s === 403, 'vault blocks webhooks');
ok((await req('/auth/vault', { token: ta, method: 'DELETE', body: { password: A.password } })).s === 200, 'vault disabled');
// forgot/reset
await req('/auth/password/forgot', { body: { email: Bu.email } });
const rt = await mailLink(Bu.email, 'new password');
ok(Boolean(rt), 'reset email');
ok((await req('/auth/password/reset', { body: { token: rt, password: 'short' } })).s === 400, 'reset weak rejected');
ok((await req('/auth/password/reset', { body: { token: rt, password: 'brand new password 1' } })).s === 200, 'reset ok');
ok((await req('/sync', { token: tb, body: { since: 0, changes: [] } })).s === 401, 'reset revoked sessions');
ok((await req('/auth/login', { body: { email: Bu.email, password: 'brand new password 1', kind: 'native' } })).s === 200, 'login with new password');
// telegram webhook auth
ok((await req('/telegram/webhook', { body: {} })).s === 401, 'telegram webhook needs secret');
// delete account
const tb2 = (await req('/auth/login', { body: { email: Bu.email, password: 'brand new password 1', kind: 'native' } })).j.token;
ok((await req('/auth/account/delete', { token: tb2, body: { password: 'brand new password 1', confirm: 'nope' } })).s === 400, 'delete needs confirm');
ok((await req('/auth/account/delete', { token: tb2, body: { password: 'brand new password 1', confirm: 'DELETE' } })).s === 200, 'account deleted');
ok((await req('/auth/login', { body: { email: Bu.email, password: 'brand new password 1', kind: 'native' } })).s !== 200, 'deleted user cannot log in');
// ─── In-app updates ─────────────────────────────────────────────────────────
ok(versionCode('2.3.0') === 20300 && versionCode('v10.2.15') === 100215 && versionCode('nope') === 0, 'versionCode matches the release workflow formula');
ok(JSON.stringify(cleanNotes('Tasks widget (2.3.0)\n\n- Tick tasks\n- **Bold** [link](https://x)\nCo-Authored-By: X <x@y>\n\nFull changelog: https://x')) === JSON.stringify(['Tick tasks', 'Bold link']), 'release notes cleaned for the app');
ok(JSON.stringify(cleanNotes('Cairn 2.4.0: updates inside the app\n\n- One\n- Two 1.2.3')) === JSON.stringify(['One', 'Two 1.2.3']), 'versioned title line dropped from notes');
ok(JSON.stringify(cleanNotes('Fix the widget\n\n- One')) === JSON.stringify(['Fix the widget', 'One']), 'plain first line kept in notes');
ok(JSON.stringify(cleanNotes('Cairn 2.4.1')) === JSON.stringify(['Cairn 2.4.1']), 'a lone title line is kept');
r = await req('/release/app.json');
if (r.s === 200) {
  ok(r.j.versionCode === versionCode(r.j.versionName) && /^https:\/\/|^http:\/\/localhost/.test(r.j.url) && r.j.url.endsWith('/api/release/apk') && Array.isArray(r.j.notes) && r.j.size > 0, 'app.json describes the latest release');
  ok(r.j.sha256 === null || /^[a-f0-9]{64}$/i.test(r.j.sha256), 'app.json sha256 is a hex digest');
} else ok(r.s === 404 && r.j.error === 'no_release', 'app.json without a reachable release says so');
// ─── Legal: age, terms acceptance, re-acceptance ────────────────────────────
const C = { email: 'carol@example.com', password: 'a sturdy passphrase 9', name: 'Carol' };
r = await req('/auth/signup', { body: { ...C, acceptTerms: true } });
ok(r.s === 400 && r.j.error === 'age', 'signup needs age confirmation');
await req('/auth/signup', { body: { ...C, acceptTerms: true, confirmAge: true } });
await req('/auth/verify-email', { body: { token: await mailLink(C.email, 'verify') } });
const tc = (await req('/auth/login', { body: { email: C.email, password: C.password, kind: 'native' } })).j.token;
r = await req('/auth/session', { token: tc });
ok(r.j.legalVersion && r.j.termsVersion === r.j.legalVersion, 'signup records accepted terms version');
ok((await req('/auth/accept-terms', { token: tc, body: { version: 'old', confirmAge: true } })).s === 409, 'accept-terms rejects a stale version');
ok((await req('/auth/accept-terms', { token: tc, body: { version: r.j.legalVersion } })).s === 400, 'accept-terms needs age');
ok((await req('/auth/accept-terms', { token: tc, body: { version: r.j.legalVersion, confirmAge: true } })).s === 200, 'accept-terms ok');

// ─── Keep me signed in ─────────────────────────────────────────────────────
r = await req('/auth/login', { body: { email: C.email, password: C.password, kind: 'web', remember: false } });
const short = r.h.get('set-cookie') ?? '';
ok(r.s === 200 && r.j.remember === false && /cairn_session=/.test(short) && !/expires=/i.test(short), 'not remembered: browser-session cookie');
ok(r.j.expiresAt - Date.now() < 13 * 3_600_000, 'not remembered: ends within 12 hours');
r = await req('/auth/login', { body: { email: C.email, password: C.password, kind: 'web' } });
ok(r.j.remember === true && /expires=/i.test(r.h.get('set-cookie') ?? '') && r.j.expiresAt - Date.now() > 20 * 86_400_000, 'remembered: persistent cookie, long session');
const cookie = (r.h.get('set-cookie') ?? '').split(';')[0];
ok((await req('/auth/session', { headers: { cookie } })).s === 200, 'cookie session works');
ok((await req('/auth/logout', { headers: { cookie }, body: {} })).s === 200, 'logout');
ok((await req('/auth/session', { headers: { cookie } })).s === 401, 'logged-out cookie rejected');

// ─── Retention job ─────────────────────────────────────────────────────────
ok((await req('/cron/tick')).s === 401, 'cron needs secret');
ok((await req('/cron/tick', { headers: { authorization: 'Bearer test-cron' } })).s === 200, 'cron tick with retention cleanup');

// lockout
// lockout per account
for (let i = 0; i < 5; i++) await req('/auth/login', { body: { email: 'nobody@example.com', password: 'x'.repeat(12), kind: 'native' } });
ok((await req('/auth/login', { body: { email: 'nobody@example.com', password: 'x'.repeat(12), kind: 'native' } })).s === 429, 'lockout after 5');

console.log(`\n${pass} passed, ${fail} failed`);
stop();
process.exit(fail ? 1 : 0);
