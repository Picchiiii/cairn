import { createClient, type Client, type InStatement } from '@libsql/client';

let client: Client | null = null;
let migrated: Promise<void> | null = null;

export const OWNER_ID = 'owner';

export function db(): Client {
  if (!client) {
    const url = process.env.TURSO_DATABASE_URL || 'file:local.db';
    if (process.env.VERCEL && url.startsWith('file:')) {
      throw new Error('TURSO_DATABASE_URL must point at Turso in production.');
    }
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
  }
  return client;
}

/**
 * Ordered, append-only migrations. Never edit an applied entry: add a new one.
 * Synced app data lives in the schemaless `records` table, so most new features
 * need no migration at all.
 */
const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE IF NOT EXISTS users (
       id TEXT PRIMARY KEY, name TEXT, created_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS records (
       user_id TEXT NOT NULL, collection TEXT NOT NULL, id TEXT NOT NULL,
       data TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
       seq INTEGER NOT NULL, device TEXT,
       PRIMARY KEY (user_id, collection, id))`,
    `CREATE INDEX IF NOT EXISTS records_by_seq ON records (user_id, seq)`,
    `CREATE TABLE IF NOT EXISTS sync_counters (user_id TEXT PRIMARY KEY, seq INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS sessions (
       id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, device_name TEXT,
       created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
       ip TEXT, user_agent TEXT, revoked_at INTEGER)`,
    `CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions (user_id)`,
    `CREATE TABLE IF NOT EXISTS auth_throttle (
       key TEXT PRIMARY KEY, failures INTEGER NOT NULL, window_start INTEGER NOT NULL,
       locked_until INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS audit_log (
       id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, at INTEGER NOT NULL,
       event TEXT NOT NULL, ip TEXT, user_agent TEXT, detail TEXT)`,
    `CREATE INDEX IF NOT EXISTS audit_by_user ON audit_log (user_id, at)`,
    `CREATE TABLE IF NOT EXISTS api_tokens (
       id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
       prefix TEXT NOT NULL, scopes TEXT NOT NULL, created_at INTEGER NOT NULL,
       last_used_at INTEGER, expires_at INTEGER, revoked_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS webhooks (
       id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL,
       secret TEXT NOT NULL, collections TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
       created_at INTEGER NOT NULL, last_status TEXT, last_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS feeds (
       id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL,
       color TEXT, created_at INTEGER NOT NULL, last_synced_at INTEGER, last_status TEXT)`,
    `CREATE TABLE IF NOT EXISTS channels (
       user_id TEXT NOT NULL, type TEXT NOT NULL, config TEXT NOT NULL,
       active INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
       PRIMARY KEY (user_id, type))`,
    `CREATE TABLE IF NOT EXISTS notification_log (
       key TEXT PRIMARY KEY, user_id TEXT NOT NULL, sent_at INTEGER NOT NULL)`,
    `INSERT OR IGNORE INTO users (id, name, created_at) VALUES ('owner', 'Owner', unixepoch() * 1000)`,
    `INSERT OR IGNORE INTO sync_counters (user_id, seq) VALUES ('owner', 0)`,
  ],
  // v2: accounts for anyone (email + password, passkeys, TOTP), vault mode, Google Calendar, Telegram bot.
  [
    `ALTER TABLE users ADD COLUMN email TEXT`,
    `ALTER TABLE users ADD COLUMN email_verified_at INTEGER`,
    `ALTER TABLE users ADD COLUMN password_hash TEXT`,
    `ALTER TABLE users ADD COLUMN totp_secret TEXT`,
    `ALTER TABLE users ADD COLUMN totp_enabled_at INTEGER`,
    `ALTER TABLE users ADD COLUMN totp_last_step INTEGER`,
    `ALTER TABLE users ADD COLUMN vault TEXT`,
    `ALTER TABLE users ADD COLUMN password_changed_at INTEGER`,
    `ALTER TABLE users ADD COLUMN disabled_at INTEGER`,
    `CREATE UNIQUE INDEX IF NOT EXISTS users_by_email ON users (email)`,
    `CREATE TABLE IF NOT EXISTS passkeys (
       id TEXT PRIMARY KEY, user_id TEXT NOT NULL, public_key TEXT NOT NULL, counter INTEGER NOT NULL,
       transports TEXT, name TEXT NOT NULL, backed_up INTEGER, created_at INTEGER NOT NULL, last_used_at INTEGER)`,
    `CREATE INDEX IF NOT EXISTS passkeys_by_user ON passkeys (user_id)`,
    `CREATE TABLE IF NOT EXISTS email_tokens (
       token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL,
       created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS recovery_codes (
       user_id TEXT NOT NULL, code_hash TEXT NOT NULL, used_at INTEGER, PRIMARY KEY (user_id, code_hash))`,
    `CREATE TABLE IF NOT EXISTS known_devices (
       user_id TEXT NOT NULL, device_hash TEXT NOT NULL, first_seen_at INTEGER NOT NULL, PRIMARY KEY (user_id, device_hash))`,
    `CREATE TABLE IF NOT EXISTS challenges (
       id TEXT PRIMARY KEY, user_id TEXT, kind TEXT NOT NULL, data TEXT NOT NULL,
       attempts INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS google_accounts (
       user_id TEXT PRIMARY KEY, email TEXT, refresh_token TEXT NOT NULL, access_token TEXT, access_expires_at INTEGER,
       calendar_id TEXT NOT NULL DEFAULT 'primary', push_local INTEGER NOT NULL DEFAULT 1, push_cursor INTEGER NOT NULL DEFAULT 0,
       pulled_at INTEGER, connected_at INTEGER NOT NULL, last_sync_at INTEGER, last_status TEXT)`,
    `CREATE TABLE IF NOT EXISTS google_event_map (
       user_id TEXT NOT NULL, cairn_id TEXT NOT NULL, gcal_id TEXT NOT NULL, PRIMARY KEY (user_id, cairn_id))`,
    `CREATE INDEX IF NOT EXISTS gmap_by_gcal ON google_event_map (user_id, gcal_id)`,
    `CREATE TABLE IF NOT EXISTS telegram_links (chat_id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE, username TEXT, linked_at INTEGER NOT NULL)`,
  ],
  // v2.1: record which version of the terms each account accepted, and "keep me signed in".
  [
    `ALTER TABLE users ADD COLUMN terms_version TEXT`,
    `ALTER TABLE users ADD COLUMN terms_accepted_at INTEGER`,
    `ALTER TABLE sessions ADD COLUMN remember INTEGER NOT NULL DEFAULT 1`,
  ],
];

/** Every table holding per-user rows, used when an account is deleted. */
export const USER_TABLES = [
  'records', 'sync_counters', 'sessions', 'api_tokens', 'webhooks', 'feeds', 'channels', 'notification_log',
  'passkeys', 'email_tokens', 'recovery_codes', 'known_devices', 'challenges', 'google_accounts', 'google_event_map', 'telegram_links',
] as const;

export async function migrate(): Promise<number> {
  const c = db();
  await c.execute(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)`);
  const r = await c.execute(`SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations`);
  const current = Number(r.rows[0]?.v ?? 0);
  for (let v = current; v < MIGRATIONS.length; v++) {
    const stmts: InStatement[] = [
      ...MIGRATIONS[v],
      { sql: `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`, args: [v + 1, Date.now()] },
    ];
    await c.batch(stmts, 'write');
  }
  return MIGRATIONS.length;
}

/** Runs migrations once per cold start. */
export function ensureMigrated(): Promise<void> {
  if (!migrated) {
    migrated = migrate().then(() => undefined).catch((e) => {
      migrated = null;
      throw e;
    });
  }
  return migrated;
}

export async function audit(userId: string | null, event: string, ip: string, ua: string, detail?: unknown) {
  try {
    await db().execute({
      sql: `INSERT INTO audit_log (user_id, at, event, ip, user_agent, detail) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [userId, Date.now(), event, ip, ua.slice(0, 300), detail ? JSON.stringify(detail).slice(0, 2000) : null],
    });
  } catch {
    /* auditing must never break a request */
  }
}
