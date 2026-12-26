# Architecture

## Overview

```
┌──────────── Client (web or Android WebView) ────────────┐        ┌────── Vercel function (Hono) ──────┐      ┌── Turso ──┐
│ React UI ─ reads ─▶ in-memory store ◀─ applyRemote ─┐    │        │ /api/auth/*   accounts, 2FA, keys   │      │ records   │
│        └─ writes ─▶ store ─▶ IndexedDB (records)    │    │  HTTPS │ /api/sync     push + pull by seq    │ SQL  │ sessions  │
│                          └─▶ outbox ─▶ sync engine ─┴────┼───────▶│ /api/v1/*     tokens, capture       │─────▶│ tokens…   │
│ vault (E2E) · device lock · notifications · widget/share │        │ /api/cron     reminders, Google     │      └───────────┘
└──────────────────────────────────────────────────────────┘        └─────────────────────────────────────┘
```

- **Front end:** React 19 + TypeScript, Vite. No UI framework; a small design-system layer (`src/components/ui.tsx`, `src/styles.css`).
- **Back end:** a single [Hono](https://hono.dev) app (`server/app.ts`) served by one Vercel Node function (`api/index.ts`) and by `server/dev.ts` locally.
- **Database:** Turso (libSQL/SQLite) through `@libsql/client`. Local dev uses a SQLite file with the same client.
- **Android:** Capacitor wraps the same build. It uses plugins for notifications, preferences and app lifecycle, plus a small `CairnBridge` plugin for the home-screen widget and Share → Cairn.
- **Email:** Gmail over SMTP (nodemailer) or Resend, through `server/email.ts`. **Passkeys:** SimpleWebAuthn. **Google:** OAuth + Calendar API v3 (`server/google.ts`). **Telegram:** one shared bot with a webhook (`server/telegram.ts`).

## Local-first data model

Every piece of user data is a **record**: `(collection, id) → JSON`, plus `updatedAt` and a `deleted` flag. On the server they live in one table:

```sql
records(user_id, collection, id, data JSON, updated_at, deleted, seq, device)
PRIMARY KEY (user_id, collection, id); INDEX (user_id, seq)
```

Why one generic table: new features (a new collection or field) need **no migration**; sync is one code path; per-user isolation is one column. SQLite's JSON functions still allow querying when needed.

Deterministic ids keep merges clean: daily ticks are `checks/habit:<habitId>:<date>`, day logs are `dayLogs/<date>`, meals `meals/<date>:<slot>`, seeds `seed_*`. Two devices ticking the same habit converge on one record.

### Sync protocol (`POST /api/sync`)

```
→ { since: <cursor>, deviceId, changes: [ {collection,id,data,updatedAt,deleted} … ≤500 ] }
← { now, cursor, hasMore, changes: [...records with seq > since], authoritative: [...server copy of each pushed record] }
```

1. **Push:** each change is upserted with `WHERE excluded.updated_at > records.updated_at` (**last-write-wins per record**). Every accepted write takes the next value of a per-user counter as its `seq`, inside one batch transaction. SQLite serialises writers, so commit order equals `seq` order and a pull can never skip a change.
2. **Authoritative echo:** the server returns its current copy of every pushed record, so a device whose write lost (older clock) immediately adopts the winner.
3. **Pull:** everything with `seq > since`, 1000 at a time (`hasMore` loops).
4. **Clock fairness:** clients offset their timestamps by the server's `now` and keep them monotonic, so a phone with a wrong clock can't win or lose unfairly.
5. **Outbox safety:** entries are removed only if they weren't edited again while the push was in flight.

Triggers: app start, 1.2 s after any local write (debounced), coming online, returning to the foreground, every 60 s while visible, and the status pill (tap to sync).

### Client storage

`src/lib/store.ts` keeps all live records in memory (fast, synchronous reads for React via `useSyncExternalStore`), writes through to IndexedDB (`records`, `outbox`, `meta` stores) and notifies subscribers per collection. At personal scale (tens of thousands of records) this is instant; see *Scaling* for beyond.

## Accounts & auth

```
sign-up ─▶ users(email, scrypt hash) ─▶ email_tokens (hash) ─▶ verify link
sign-in ─▶ throttle(ip, account, global) ─▶ scrypt verify ─▶ [TOTP / recovery code] ─▶ session (sha256(token))
passkey ─▶ challenges (5 min, single-use) ─▶ WebAuthn verify (rpID = APP_URL host) ─▶ session
   web:     Set-Cookie __Host-cairn_session (HttpOnly, Secure, SameSite=Strict) + X-Cairn-Client header on writes
   android: { token: cs_… } → app-private Preferences → Authorization: Bearer
```

- **Tables:**
  - `users`: email, password hash, TOTP seed (sealed), vault blob
  - `sessions`, `passkeys`, `email_tokens`, `recovery_codes`, `known_devices` (for new-device alerts)
  - `challenges`: WebAuthn challenges, 2FA tickets, OAuth state, Telegram link codes
  - `rate_limits`, `auth_throttle`, `audit_log`
- **Server secrets** (TOTP seeds, Google tokens) are sealed with AES-256-GCM under `APP_SECRET` (`server/crypto.ts`).
- **Isolation:** every user-data query filters by `user_id`, and `USER_TABLES` lists what account deletion clears.

## End-to-end encryption (vault)

```
data key (random AES-256) ─wrap─▶ PBKDF2(passphrase, 600k)  ┐
                          └wrap─▶ recovery key (random)     ┴─▶ users.vault (server stores only wrapped copies)
push:  record.data ─AES-GCM(data key)─▶ { "$e": "<iv+ciphertext>" }
pull:  { "$e" } ─decrypt─▶ record.data            (src/lib/vault.ts, src/lib/cipher.ts)
```

- With the vault on, `/api/sync` rejects any non-sealed record with `409 vault_requires_encryption`. Server features that read data are switched off.
- **Device encryption** works the same way, one layer down. `src/lib/idb.ts` encrypts every stored row with a device key wrapped by the app-lock passcode.

## Notifications

- **Device:** `computeUpcoming()` (`src/lib/notifications.ts`) derives due items from local data and settings; Android schedules up to 60 of them for the next 72 h with the OS (rescheduled on any data change), the web uses timers while open.
- **Server:** `/api/cron/tick` loops over the accounts that have channels, feeds or Google connected, skipping vault and disabled accounts. For each one it:
  - runs the same rules in the user's time zone, with a dedupe log (`notification_log`, keyed by user);
  - sends through ntfy or Telegram;
  - refreshes iCal feeds and syncs Google Calendar.

  A time budget keeps each run inside the function limit.

## Code map

| Path | Responsibility |
|---|---|
| `shared/collections.ts` | Collection whitelist + wire types (shared by both sides) |
| `server/db.ts` | Client, append-only migrations, audit log |
| `server/auth.ts` | Password hashing, throttles, rate limits, sessions, token middleware |
| `server/accounts.ts` | Sign-up, sign-in, verification, reset, 2FA, passkeys, sessions, vault, deletion |
| `server/crypto.ts` · `server/totp.ts` · `server/email.ts` | Sealing secrets · RFC 6238 TOTP · SMTP/Resend + email templates |
| `server/google.ts` · `server/telegram.ts` · `server/capture.ts` | Google Calendar sync · Telegram bot · quick-add → records |
| `server/release.ts` | Latest GitHub release for the download page |
| `shared/quickadd.ts` | The quick-add grammar used by the palette, the bot and the API |
| `server/records.ts` | LWW upserts, pulls, listing |
| `server/integrations.ts` | Webhooks, SSRF guard, ICS import/export, ntfy/Telegram, notification tick |
| `server/app.ts` | Routes |
| `src/lib/*` | store, sync, idb (+ cipher), api, vault, lock, theme, native bridge, notifications, dates, domain rules, settings, seed |
| `src/pages/*` | One screen each; `pages/public/*` for the landing, download and legal pages; `pages/settings/*` for security and integrations |
| `android/` | Capacitor project + `CairnBridgePlugin`, `CairnWidget` |
| `.github/workflows/` | `android-release.yml` (APK → Releases), `notify.yml` (cron) |

## Scaling

Cairn is multi-user: every table is keyed by `user_id`, sign-up is open, and the cron loops over accounts. To grow beyond what one database and function handle comfortably:

1. **Indexes:** add composite indexes as data grows, e.g. `records(user_id, collection, updated_at)`.
2. **Big accounts:** load collections lazily on the client instead of all at once, and paginate `/v1` lists.
3. **Write load or strict isolation:** Turso supports a database per user, so `db()` becomes `db(userId)`.
4. **Background work:** move the cron fan-out (reminders, Google, feeds, webhooks) to a queue such as Vercel Queues or QStash, with one job per user.
5. **Sharing:** add a `space_id` next to `user_id` on records and resolve membership in the middleware.
6. **Email volume:** Gmail caps at about 500 a day; move to Resend (or another provider) on your own domain before that. Add a suppression list and bounce webhooks.

## Adding a feature

1. Add a collection name to `shared/collections.ts` (if needed).
2. Read with `useCollection('name')`, write with `put('name', {...})`. Sync, offline and the API work automatically.
3. Add a page in `src/pages/` and a route in `src/lib/router.ts` + `src/App.tsx`.
