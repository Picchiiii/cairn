import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Server-side secrets at rest (TOTP seeds, Google refresh tokens) are sealed with
 * AES-256-GCM under a key derived from APP_SECRET. Rotating APP_SECRET makes those
 * values unreadable, so users would need to set up 2FA / Google again.
 */

let warned = false;
function secret(): string {
  const s = process.env.APP_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    throw new Error('APP_SECRET must be set (at least 32 random characters).');
  }
  if (!warned) {
    console.warn('[cairn] APP_SECRET is not set: using an insecure development secret.');
    warned = true;
  }
  return 'cairn-development-secret-do-not-use-in-production';
}

const key = (purpose: string) => createHash('sha256').update(`${purpose}:${secret()}`).digest();

/** "v1.<iv>.<ciphertext+tag>" (base64url). */
export function seal(plain: string, purpose = 'seal'): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(purpose), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final(), c.getAuthTag()]);
  return `v1.${iv.toString('base64url')}.${ct.toString('base64url')}`;
}

export function unseal(box: string, purpose = 'seal'): string {
  const [v, ivB, ctB] = box.split('.');
  if (v !== 'v1' || !ivB || !ctB) throw new Error('bad sealed value');
  const buf = Buffer.from(ctB, 'base64url');
  const d = createDecipheriv('aes-256-gcm', key(purpose), Buffer.from(ivB, 'base64url'));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString('utf8');
}

export function hmac(data: string, purpose = 'mac') {
  return createHmac('sha256', key(purpose)).update(data).digest('base64url');
}

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
