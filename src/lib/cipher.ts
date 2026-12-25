/** Small WebCrypto helpers shared by device encryption and the end-to-end vault. */

export const b64 = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const enc = new TextEncoder();
const dec = new TextDecoder();

export async function deriveKek(secret: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** AES key straight from high-entropy bytes (recovery keys). */
export async function keyFromBytes(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export const newDataKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']) as Promise<CryptoKey>;

/** base64(iv ‖ ciphertext) */
export async function encryptBytes(key: CryptoKey, data: Uint8Array): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data as BufferSource));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64(out);
}
export async function decryptBytes(key: CryptoKey, box: string): Promise<Uint8Array> {
  const u = unb64(box);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, key, u.subarray(12)));
}
export const encryptJson = (key: CryptoKey, v: unknown) => encryptBytes(key, enc.encode(JSON.stringify(v)));
export const decryptJson = async <T = any>(key: CryptoKey, box: string): Promise<T> => JSON.parse(dec.decode(await decryptBytes(key, box)));

/** Wraps a data key for storage; unwrapping returns a non-extractable key. */
export async function wrapKey(kek: CryptoKey, dataKey: CryptoKey) {
  return encryptBytes(kek, new Uint8Array(await crypto.subtle.exportKey('raw', dataKey)));
}
export async function unwrapKey(kek: CryptoKey, wrapped: string, extractable = false) {
  const raw = await decryptBytes(kek, wrapped);
  return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt']);
}

/** Human-friendly recovery key: 32 random bytes as 8 groups of base32. */
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newRecoveryKey(): { text: string; bytes: Uint8Array } {
  const bytes = crypto.getRandomValues(new Uint8Array(30));
  let s = '';
  for (const b of bytes) s += ALPHA[b & 31];
  const text = s.match(/.{1,5}/g)!.join('-');
  return { text, bytes: enc.encode(text) };
}
export const recoveryBytes = (text: string) => enc.encode(text.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,5}/g)?.join('-') ?? '');
