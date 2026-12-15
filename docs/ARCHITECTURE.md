# Architecture

## Overview

```
┌──────────── Client (web or Android WebView) ────────────┐        ┌────── Vercel function (Hono) ──────┐      ┌── Turso ──┐
│ React UI ─ reads ─▶ in-memory store ◀─ applyRemote ─┐    │        │ /api/auth/*   sessions, lockout     │      │ records   │
│        └─ writes ─▶ store ─▶ IndexedDB (records)    │    │  HTTPS │ /api/sync     push + pull by seq    │ SQL  │ sessions  │
│                          └─▶ outbox ─▶ sync engine ─┴────┼───────▶│ /api/v1/*     tokens, capture       │─────▶│ tokens…   │
│ lock (PBKDF2 verifier) · notifications (OS / browser)    │        │ /api/cron     ntfy/Telegram, feeds  │      └───────────┘
└──────────────────────────────────────────────────────────┘        └─────────────────────────────────────┘
```

- **Front end:** React 19 + TypeScript, Vite. No UI framework; a small design-system layer (`src/components/ui.tsx`, `src/styles.css`).
- **Back end:** a single [Hono](https://hono.dev) app (`server/app.ts`) served by one Vercel Node function (`api/index.ts`) and by `server/dev.ts` locally.
- **Database:** Turso (libSQL/SQLite) through `@libsql/client`. Local dev uses a SQLite file with the same client.
- **Android:** Capacitor wraps the same build; native plugins for notifications, preferences and app lifecycle.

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

## Auth flow

```
password ─▶ /auth/login ─(scrypt verify, throttle)─▶ session row (sha256(token))
   web:     Set-Cookie __Host-cairn_session (HttpOnly, Secure, SameSite=Strict)
   android: { token } → app-private Preferences → Authorization: Bearer
   both:    client derives PBKDF2 verifier → offline unlock for the device lock
```

## Notifications

- **Device:** `computeUpcoming()` (`src/lib/notifications.ts`) derives due items from local data and settings; Android schedules up to 60 of them for the next 72 h with the OS (rescheduled on any data change), the web uses timers while open.
- **Server:** `/api/cron/tick` runs the same rules in the user's time zone with a dedupe log (`notification_log`), then sends through ntfy/Telegram. It also refreshes imported calendar feeds.

## Code map

| Path | Responsibility |
|---|---|
| `shared/collections.ts` | Collection whitelist + wire types (shared by both sides) |
| `server/db.ts` | Client, append-only migrations, audit log |
| `server/auth.ts` | Password hashing/verify, throttle, sessions, token middleware |
| `server/records.ts` | LWW upserts, pulls, listing |
| `server/integrations.ts` | Webhooks, SSRF guard, ICS import/export, ntfy/Telegram, notification tick |
| `server/app.ts` | Routes |
| `src/lib/*` | store, sync, idb, api, lock, notifications, dates, domain rules, settings, seed |
| `src/pages/*` | One screen each |

## Scaling to more users

The single-user choice is isolated to a few places; everything else is already keyed by `user_id`:

1. **Users:** add `email`, `password_hash` to `users`; replace the env-password check in `/auth/login` with a per-user lookup (keep the throttle); add sign-up/invite.
2. **Ids:** replace the `OWNER_ID` constant in `createSession` and the cron with the session's user / a loop over users.
3. **Isolation:** all queries already filter by `user_id`; add composite indexes as data grows (`records(user_id, collection, updated_at)`).
4. **Big accounts:** load collections lazily on the client instead of all at once; paginate `/v1` lists.
5. **Heavier write load or strict isolation:** Turso supports a database per user; `db()` becomes `db(userId)`.
6. **Sharing:** add a `space_id` beside `user_id` on records and resolve membership in the middleware.
7. **Background work:** move webhook fan-out and feed refresh to a queue (e.g. Vercel Queues / QStash).

## Adding a feature

1. Add a collection name to `shared/collections.ts` (if needed).
2. Read with `useCollection('name')`, write with `put('name', {...})`. Sync, offline and the API work automatically.
3. Add a page in `src/pages/` and a route in `src/lib/router.ts` + `src/App.tsx`.
