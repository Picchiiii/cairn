/**
 * Transactional email. Two providers:
 * - SMTP (for example a Gmail account with an app password) when SMTP_USER and SMTP_PASS are set.
 * - Resend (https://resend.com) when RESEND_API_KEY is set.
 * SMTP wins when both are set. Without either (local development) messages are printed to
 * the server console instead, and the most recent ones are kept in memory for the dev-only
 * inbox endpoint.
 */
import nodemailer, { type Transporter } from 'nodemailer';

export type Mail = { to: string; subject: string; text: string; html: string };

const devInbox: (Mail & { at: number })[] = [];
export const devMessages = () => devInbox;

export function appUrl(): string {
  return (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

type Extra = { preheader?: string; details?: [string, string][] };

/** The cairn mark (five stacked stones) in plain HTML, since most mail clients block SVG. */
const logo = () => {
  const stones: [number, string][] = [[10, '#c9d8ef'], [15, '#f3c9cf'], [20, '#f4b98f'], [25, '#cfe2d3'], [30, '#e4e1da']];
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:44px;height:44px;background:#171717;border-radius:12px"><tr><td align="center" valign="middle" style="padding:7px 0">${stones
    .map(([w, c]) => `<div style="width:${w}px;height:5px;background:${c};border-radius:6px;margin:1px auto 0;line-height:5px;font-size:0">&nbsp;</div>`).join('')}</td></tr></table>`;
};

/** Accessible, monochrome layout that renders in every mail client (tables + inline styles). */
function layout(title: string, paragraphs: string[], cta?: { label: string; url: string }, footer?: string, extra: Extra = {}) {
  const site = appUrl();
  const p = paragraphs.map((t) => `<p style="margin:0 0 14px;font-size:15px;line-height:24px;color:#4b5563">${t}</p>`).join('');
  const details = extra.details?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;background:#f7f7f5;border:1px solid #ececea;border-radius:14px">${extra.details
      .map(([k, v], i) => `<tr><td style="padding:10px 16px;${i ? 'border-top:1px solid #ececea;' : ''}font-size:13px;color:#6b7280;width:110px">${esc(k)}</td><td style="padding:10px 16px;${i ? 'border-top:1px solid #ececea;' : ''}font-size:13px;color:#171717;font-weight:500">${esc(v)}</td></tr>`).join('')}</table>`
    : '';
  const button = cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 20px"><tr><td style="background:#171717;border-radius:999px"><a href="${esc(cta.url)}" style="display:inline-block;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:13px 26px;border-radius:999px">${esc(cta.label)} &rarr;</a></td></tr></table>
       <p style="margin:0 0 6px;font-size:12px;line-height:18px;color:#9ca3af">Button not working? Paste this link into your browser:<br><a href="${esc(cta.url)}" style="color:#6b7280;word-break:break-all">${esc(cta.url)}</a></p>`
    : '';
  const pre = extra.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(extra.preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(title)}</title></head>
  <body style="margin:0;padding:0;background:#f4f4f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased">${pre}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f2"><tr><td align="center" style="padding:40px 16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px">
      <tr><td style="padding:0 4px 18px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td>${logo()}</td><td style="padding-left:12px;font-size:19px;font-weight:700;letter-spacing:-0.03em;color:#171717">Cairn</td></tr></table></td></tr>
      <tr><td style="background:#ffffff;border:1px solid #e7e7e4;border-radius:22px;padding:36px 34px">
        <h1 style="margin:0 0 16px;font-size:26px;line-height:32px;font-weight:600;letter-spacing:-0.035em;color:#171717">${esc(title)}</h1>
        ${p}${details}${button}
      </td></tr>
      <tr><td style="padding:20px 6px 0;font-size:12px;line-height:19px;color:#9ca3af">
        ${footer ?? 'You received this because of activity on your Cairn account.'}<br>
        <a href="${esc(site)}" style="color:#6b7280;text-decoration:none;font-weight:600">Cairn</a> &middot; a calm, private planner &middot; <a href="${esc(site)}/#/privacy" style="color:#9ca3af">Privacy</a>
      </td></tr>
    </table>
  </td></tr></table></body></html>`;
}

export type MailProvider = 'smtp' | 'resend' | null;

/** Which provider sends email, from the environment. */
export function mailProvider(): MailProvider {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) return 'smtp';
  if (process.env.RESEND_API_KEY) return 'resend';
  return null;
}

let smtp: { key: string; t: Transporter } | null = null;
function smtpTransport(): Transporter {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT || 465);
  // Port 465 speaks TLS from the start; other ports must upgrade with STARTTLS unless SMTP_SECURE=0 (tests only).
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === '1' : port === 465;
  const key = [host, port, secure, process.env.SMTP_USER, process.env.SMTP_PASS].join('|');
  if (!smtp || smtp.key !== key) {
    smtp = {
      key,
      t: nodemailer.createTransport({
        host, port, secure,
        requireTLS: process.env.SMTP_SECURE !== '0',
        auth: { user: process.env.SMTP_USER!, pass: process.env.SMTP_PASS! },
        connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000,
        disableFileAccess: true, disableUrlAccess: true,
      }),
    };
  }
  return smtp.t;
}

/** The From header. Gmail only sends as the signed-in account, so SMTP defaults to it. */
function fromAddress(p: MailProvider): string {
  if (process.env.EMAIL_FROM) return process.env.EMAIL_FROM;
  return p === 'smtp' ? `Cairn <${process.env.SMTP_USER}>` : 'Cairn <onboarding@resend.dev>';
}

export async function sendMail(m: Mail): Promise<void> {
  const p = mailProvider();
  if (p === 'smtp') {
    await smtpTransport().sendMail({ from: fromAddress(p), to: m.to, subject: m.subject, text: m.text, html: m.html });
    return;
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    devInbox.push({ ...m, at: Date.now() });
    if (devInbox.length > 50) devInbox.shift();
    if (process.env.VERCEL) console.error('[cairn] no email provider is set (SMTP_USER/SMTP_PASS or RESEND_API_KEY): email not sent to', m.to);
    else console.log(`\n[cairn mail] to=${m.to} subject="${m.subject}"\n${m.text}\n`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: fromAddress(p), to: [m.to], subject: m.subject, text: m.text, html: m.html }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Email provider error ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/** Email failures must never break auth flows; they are logged instead. */
export async function trySend(m: Mail) {
  try {
    await sendMail(m);
  } catch (e) {
    console.error('[cairn] email failed:', (e as Error).message);
  }
}

export const mails = {
  verify(to: string, name: string, url: string): Mail {
    const hi = name ? `Hi ${esc(name)},` : 'Hi,';
    return {
      to, subject: 'Confirm your email for Cairn',
      text: `${hi.replace(/&[^;]+;/g, '')}\n\nConfirm your email to finish creating your Cairn account:\n${url}\n\nThe link works for 24 hours. If you didn't sign up, ignore this email.`,
      html: layout('Confirm your email', [hi, 'Welcome to Cairn, a calm place for your whole day. Confirm your email to finish creating your account.', 'The link works for 24 hours.'], { label: 'Confirm email', url }, 'If you didn’t sign up for Cairn, you can safely ignore this email.', { preheader: 'One tap to finish setting up your Cairn account.' }),
    };
  },
  alreadyRegistered(to: string, url: string): Mail {
    return {
      to, subject: 'Someone tried to sign up with your email',
      text: `Someone tried to create a Cairn account with this email, but you already have one.\nIf it was you, sign in instead, or reset your password here:\n${url}\n\nIf it wasn't you, no action is needed.`,
      html: layout('You already have an account', ['Someone tried to create a Cairn account with this email, but you already have one. If it was you, sign in instead or reset your password.'], { label: 'Reset password', url }, 'If it wasn’t you, no action is needed. Your account is unchanged.'),
    };
  },
  reset(to: string, url: string): Mail {
    return {
      to, subject: 'Reset your Cairn password',
      text: `Use this link to choose a new password. It works for 1 hour and only once:\n${url}\n\nIf you didn't ask for this, ignore this email; your password stays the same.`,
      html: layout('Reset your password', ['Someone (hopefully you) asked to reset your Cairn password. Use the button below to choose a new one.', 'The link works for 1 hour and only once. Resetting signs you out on every device.'], { label: 'Choose a new password', url }, 'If you didn’t ask for this, ignore this email; your password stays the same.', { preheader: 'Choose a new password for your Cairn account.' }),
    };
  },
  passwordChanged(to: string, url: string): Mail {
    return {
      to, subject: 'Your Cairn password was changed',
      text: `Your Cairn password was just changed and other devices were signed out.\nIf this wasn't you, reset your password now: ${url}`,
      html: layout('Your password was changed', ['Your Cairn password was just changed, and your other devices were signed out.', 'If this wasn’t you, reset your password right away.'], { label: 'Reset password', url }),
    };
  },
  newLogin(to: string, d: { device: string; ip: string; when: string; method: string }, url: string): Mail {
    const rows = [`Device: ${esc(d.device)}`, `Method: ${esc(d.method)}`, `IP address: ${esc(d.ip)}`, `Time: ${esc(d.when)}`];
    return {
      to, subject: 'New sign-in to your Cairn account',
      text: `Your account was just used to sign in on a new device.\n${rows.join('\n')}\n\nIf this was you, there's nothing to do. If not, open Settings → Security to sign that device out and change your password: ${url}`,
      html: layout('New sign-in to your account', ['Your Cairn account was just used to sign in on a device we haven’t seen before.'], { label: 'Review security', url }, 'If this was you, there’s nothing to do. If not, sign that device out and change your password.', { preheader: `New sign-in: ${d.device}`, details: [['Device', d.device], ['Method', d.method], ['IP address', d.ip], ['Time', d.when]] }),
    };
  },
  twoFactorChanged(to: string, enabled: boolean, url: string): Mail {
    const t = enabled ? 'Two-step verification is on' : 'Two-step verification was turned off';
    return {
      to, subject: t,
      text: `${t} for your Cairn account. If this wasn't you, review your security settings: ${url}`,
      html: layout(t, [enabled ? 'Signing in now needs a code from your authenticator app (or a recovery code).' : 'Signing in now needs only your password or a passkey.', 'If this wasn’t you, review your security settings right away.'], { label: 'Review security', url }),
    };
  },
  accountDeleted(to: string): Mail {
    return {
      to, subject: 'Your Cairn account was deleted',
      text: 'Your Cairn account and all its data were permanently deleted from the server. Data still on your devices stays there until you sign out and erase them.',
      html: layout('Your account was deleted', ['Your Cairn account and all its data were permanently deleted from the server.', 'Data still on your devices stays there until you sign out and erase them.']),
    };
  },
};
