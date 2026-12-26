// Email over SMTP (the Gmail path), against a local SMTP server. Run with: node --import tsx tests/email.test.mjs
import { SMTPServer } from 'smtp-server';

let pass = 0, fail = 0;
const ok = (c, name) => { if (c) pass++; else { fail++; console.error('✗', name); } };

const got = [];
const server = new SMTPServer({
  secure: false, authOptional: false, disabledCommands: ['STARTTLS'], logger: false,
  onAuth(auth, _s, cb) { auth.username === 'cairn.test@example.com' && auth.password === 'app-password' ? cb(null, { user: 'ok' }) : cb(new Error('bad login')); },
  onData(stream, session, cb) {
    let raw = '';
    stream.on('data', (d) => (raw += d));
    stream.on('end', () => { got.push({ raw, from: session.envelope.mailFrom.address, to: session.envelope.rcptTo.map((r) => r.address) }); cb(); });
  },
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.server.address().port;

for (const k of ['RESEND_API_KEY', 'EMAIL_FROM', 'SMTP_USER', 'SMTP_PASS', 'VERCEL']) delete process.env[k];
const { mailProvider, sendMail } = await import('../server/email.ts');

ok(mailProvider() === null, 'no provider without settings');
process.env.RESEND_API_KEY = 're_test';
ok(mailProvider() === 'resend', 'Resend when only its key is set');
Object.assign(process.env, { SMTP_USER: 'cairn.test@example.com', SMTP_PASS: 'app-password', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port), SMTP_SECURE: '0' });
ok(mailProvider() === 'smtp', 'SMTP wins when both are set');

await sendMail({ to: 'someone@example.org', subject: 'Verify your email', text: 'Plain body', html: '<p>HTML body</p>' });
const m = got[0];
ok(m && m.to.join() === 'someone@example.org', 'delivered to the recipient');
ok(m && m.from === 'cairn.test@example.com', 'sent from the SMTP account');
ok(m && /^From: Cairn <cairn\.test@example\.com>/m.test(m.raw), 'From header names Cairn');
ok(m && /^Subject: Verify your email/m.test(m.raw) && m.raw.includes('Plain body') && m.raw.includes('<p>HTML body</p>'), 'subject, text and HTML parts');

process.env.SMTP_PASS = 'wrong';
let threw = false;
try { await sendMail({ to: 'x@example.org', subject: 's', text: 't', html: '<p>t</p>' }); } catch { threw = true; }
ok(threw, 'a bad SMTP login is an error (trySend logs it)');

server.close();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
