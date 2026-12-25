/**
 * Transactional email through Resend (https://resend.com). Without RESEND_API_KEY
 * (local development) messages are printed to the server console instead, and the
 * most recent ones are kept in memory for the dev-only inbox endpoint.
 */

export type Mail = { to: string; subject: string; text: string; html: string };

const devInbox: (Mail & { at: number })[] = [];
export const devMessages = () => devInbox;

export function appUrl(): string {
  return (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Minimal, accessible, monochrome layout that renders in every mail client. */
function layout(title: string, paragraphs: string[], cta?: { label: string; url: string }, footer?: string) {
  const p = paragraphs.map((t) => `<p style="margin:0 0 14px;font-size:15px;line-height:23px;color:#4b5563">${t}</p>`).join('');
  const button = cta
    ? `<p style="margin:22px 0"><a href="${esc(cta.url)}" style="display:inline-block;background:#171717;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px">${esc(cta.label)}</a></p>
       <p style="margin:0 0 14px;font-size:12px;line-height:18px;color:#9ca3af">Or paste this link into your browser:<br><span style="color:#6b7280;word-break:break-all">${esc(cta.url)}</span></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f4f4f2;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
  <table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border:1px solid #e7e7e4;border-radius:20px" cellpadding="0" cellspacing="0"><tr><td style="padding:32px">
  <div style="font-weight:700;font-size:17px;letter-spacing:-0.02em;color:#171717;margin-bottom:24px">Cairn</div>
  <h1 style="margin:0 0 14px;font-size:24px;line-height:30px;font-weight:600;letter-spacing:-0.03em;color:#171717">${esc(title)}</h1>
  ${p}${button}
  <p style="margin:24px 0 0;font-size:12px;line-height:18px;color:#9ca3af">${footer ?? 'You received this because of activity on your Cairn account.'}</p>
  </td></tr></table></td></tr></table></body></html>`;
}

export async function sendMail(m: Mail): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    devInbox.push({ ...m, at: Date.now() });
    if (devInbox.length > 50) devInbox.shift();
    if (process.env.VERCEL) console.error('[cairn] RESEND_API_KEY is not set: email not sent to', m.to);
    else console.log(`\n[cairn mail] to=${m.to} subject="${m.subject}"\n${m.text}\n`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM || 'Cairn <onboarding@resend.dev>', to: [m.to], subject: m.subject, text: m.text, html: m.html }),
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
      html: layout('Confirm your email', [hi, 'Confirm your email to finish creating your Cairn account. The link works for 24 hours.'], { label: 'Confirm email', url }, 'If you didn’t sign up for Cairn, you can ignore this email.'),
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
      html: layout('Reset your password', ['Use the button below to choose a new password. The link works for 1 hour and only once.'], { label: 'Choose a new password', url }, 'If you didn’t ask for this, ignore this email; your password stays the same.'),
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
      html: layout('New sign-in to your account', ['Your account was just used to sign in on a new device.', rows.join('<br>'), 'If this was you, there’s nothing to do. If not, sign that device out and change your password.'], { label: 'Review security', url }),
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
