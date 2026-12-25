/** Tiny promise wrapper around IndexedDB: the device-local database (web + Android WebView). */

const DB_NAME = 'cairn';
const DB_VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });

const reqP = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// ─── Optional device encryption ─────────────────────────────────────────────
// When a cipher key is set, rows of `records` and `outbox` are stored as
// { key, enc } where enc = AES-GCM(JSON of the row). Meta stays readable.

let cipher: CryptoKey | null = null;
export const setCipher = (k: CryptoKey | null) => { cipher = k; };
export const hasCipher = () => Boolean(cipher);

async function sealRow(v: any) {
  if (!cipher) return v;
  const { encryptJson } = await import('./cipher');
  return { key: v.key, enc: await encryptJson(cipher, v) };
}
async function openRow(v: any) {
  if (!v || typeof v.enc !== 'string') return v;
  if (!cipher) throw new Error('locked');
  const { decryptJson } = await import('./cipher');
  return decryptJson(cipher, v.enc);
}

export async function getAll<T>(store: 'records' | 'outbox'): Promise<T[]> {
  const db = await open();
  const rows = (await reqP(db.transaction(store).objectStore(store).getAll())) as any[];
  if (!rows.some((r) => typeof r?.enc === 'string')) return rows as T[];
  return Promise.all(rows.map(openRow)) as Promise<T[]>;
}

export async function count(store: 'records' | 'outbox'): Promise<number> {
  const db = await open();
  return reqP(db.transaction(store).objectStore(store).count());
}

export async function putMany(store: 'records' | 'outbox', values: object[]) {
  if (!values.length) return;
  const rows = cipher ? await Promise.all(values.map(sealRow)) : values;
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const v of rows) os.put(v);
  await done(tx);
}

/** Rewrites every row with the current cipher (or none): used to switch encryption on or off. */
export async function rewriteAll(oldKey: CryptoKey | null, newKey: CryptoKey | null) {
  for (const store of ['records', 'outbox'] as const) {
    cipher = oldKey;
    const rows = await getAll<object>(store);
    cipher = newKey;
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    await done(tx);
    for (let i = 0; i < rows.length; i += 500) await putMany(store, rows.slice(i, i + 500));
  }
  cipher = newKey;
}

export async function deleteMany(store: 'records' | 'outbox', keys: string[]) {
  if (!keys.length) return;
  const db = await open();
  const tx = db.transaction(store, 'readwrite');
  for (const k of keys) tx.objectStore(store).delete(k);
  await done(tx);
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await open();
  return reqP(db.transaction('meta').objectStore('meta').get(key)) as Promise<T | undefined>;
}

export async function setMeta(key: string, value: unknown) {
  const db = await open();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(value, key);
  await done(tx);
}

export async function clearAll() {
  const db = await open();
  const tx = db.transaction(['records', 'outbox', 'meta'], 'readwrite');
  for (const s of ['records', 'outbox', 'meta']) tx.objectStore(s).clear();
  await done(tx);
}
