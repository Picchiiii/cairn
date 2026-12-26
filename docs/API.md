# API & integrations

Cairn talks to other apps in these ways (all managed in **Settings → Integrations**):

| Way | Direction | Use it for |
|---|---|---|
| **Google Calendar** | two-way | Your Google events in Cairn, and Cairn events in Google |
| **Telegram bot** | in & out | Add things by chatting. Get reminders and `/today` |
| **Quick capture** | in | One tap "add task / expense / grocery / journal" from Shortcuts, Tasker, Zapier… |
| **REST API** with personal tokens | in & out | Scripts, n8n, Home Assistant, dashboards |
| **Webhooks** | out | React to changes: Slack/Discord posts, spreadsheet rows… |
| **Calendar feeds** (iCal) | in & out | Show any calendar in Cairn, and Cairn in any calendar app |
| **Imports** | in | Todoist and Notion CSV, Markdown notes, bank CSVs (on the device) |
| **Android** | in | Share → Cairn from any app; home-screen widget |

> With **end-to-end encryption** (the vault) on, the server can't read your data. Google sync, the Telegram bot, the API, webhooks and feeds then return `403 vault_enabled`. Imports and the Android features keep working.

## Quick-add grammar

The command palette (**Ctrl/⌘ K**), the Telegram bot and `POST /v1/capture` all understand the same short commands:

| Prefix | Creates | Example |
|---|---|---|
| `t` (or nothing) | task | `t call the bank tomorrow 3pm` |
| `r` | reminder (with a time = notification) | `r take meds 21:00` |
| `e` | expense | `e 250 lunch with Sam` |
| `g` | grocery item (newest list) | `g oat milk` |
| `n` | notebook page | `n gift ideas for mum` |
| `j` | adds a line to today's journal | `j quiet, good day` |
| `w` | water glasses | `w 2` |
| `b` | reading/watch list | `b Project Hail Mary` |
| `ev` | calendar event | `ev dentist fri 10:30` |

Dates: `today`, `tomorrow`, weekday names (`fri`, `monday`), `2026-03-04`. Times: `17:30`, `5pm`, `5:30pm`.

## Tokens

Create one token per app (**Settings → Integrations → New token**) and give it only the scopes it needs:

| Scope | Allows |
|---|---|
| `read` | `GET` endpoints |
| `write` | create/update/delete + capture (implies read) |
| `calendar` | the `calendar.ics` feed only |

About tokens:
- They look like `ck_…` and are shown **once**.
- Only a SHA-256 hash is stored.
- They can expire and can be revoked at any time.
- Each one is rate-limited (default 120 requests per minute).

Send them as `Authorization: Bearer ck_…`.

Base URL: `https://<your-site>/api`

## Endpoints

### `POST /v1/capture`: quick add

```bash
# natural text, same grammar as the command palette
curl -X POST https://<site>/api/v1/capture \
  -H "Authorization: Bearer ck_…" -H "Content-Type: application/json" \
  -d '{"text":"e 120 coffee"}'

# or explicit fields
curl -X POST https://<site>/api/v1/capture \
  -H "Authorization: Bearer ck_…" -H "Content-Type: application/json" \
  -d '{"type":"task","text":"Call the bank","time":"15:00","priority":"high"}'
```

| `type` | Fields (all optional except `text`/`amount`) |
|---|---|
| *(none)* or `quick` | `text` parsed with the quick-add grammar above. Plain text becomes a task |
| `task` | `text`, `date` (YYYY-MM-DD, default today), `time` (HH:MM), `priority` (`high` `medium` `low` `none`) |
| `reminder` | `text`, `remindAt` (epoch ms) |
| `expense` | `amount` (required), `text` (note), `category` (category id), `date` |
| `grocery` | `text`, `qty`, `listId` (default: newest list) |
| `note` | `text`, `title` |
| `event` | `text`, `date`, `start`, `end` |

Returns `201` with the created record.

### `GET /v1/summary?date=YYYY-MM-DD`

Today at a glance: schedule with done flags, open tasks (incl. overdue), events, open reminders, habit and tracker counts, mood, energy, water. Ideal for widgets and voice assistants.

### Collections (generic CRUD)

```
GET    /v1/collections                  → list of collection names
GET    /v1/{collection}?since=<ms>      → records changed since (newest first, max 5000)
GET    /v1/{collection}/{id}
PUT    /v1/{collection}/{id}            → create or replace
PATCH  /v1/{collection}/{id}            → merge fields
DELETE /v1/{collection}/{id}
```

Collections: `settings, checks, schedule, dayLogs, trackers, habits, reminders, tasks, events, groceryLists, groceryItems, meals, selfcareDays, selfcareSteps, products, workoutTypes, workouts, pages, expenses, incomes, bills, moneyCategories, rules, focus, goals, reviews, sleep, cycles, recipes, journal, media, countdowns, people`.

Main fields by collection:

| Collection | Fields |
|---|---|
| `tasks` | `title, date, time, priority, done, doneAt, project, estimate, notes, repeat (daily/weekdays/weekly/biweekly/monthly/yearly)` |
| `events` | `title, date, start, end, allDay, location, notes, highlight` |
| `reminders` | `text, done, remindAt` |
| `expenses` | `amount, note, date, category` |
| `incomes` | `label, source, amount, date` |
| `bills` | `name, amount, dueDay, category, active` |
| `groceryItems` | `listId, name, qty, aisle, done` |
| `meals` | id `YYYY-MM-DD:Slot`; `date, slot, text, notes, ingredients` |
| `schedule` | `time, title, note, days[0-6], date (one-off), skipDates[]` |
| `habits` / `trackers` | `name, target / note, archived` |
| `checks` | id `kind:refId:YYYY-MM-DD` (or `bill:id:YYYY-MM`); `done` |
| `dayLogs` | id `YYYY-MM-DD`; `mood (0-4), energy (1-5), stress, water, caffeine, symptoms[], weight, steps, flow, note, label` |
| `workouts` | `typeId, date, time, duration, status (planned/done/skipped), notes` |
| `pages` | `title, html, drawing, pinned` |
| `focus` | `date, minutes, taskId, startedAt` |
| `goals` | `title, why, due, milestones[{id,text,done}], done` |
| `reviews` | id = week start; `wins, hard, next, rating` |
| `sleep` | id = wake date; `bed, wake, hours, quality (1-5)` |
| `cycles` | `start, end, notes` |
| `journal` | id `YYYY-MM-DD`; `text, prompt, gratitude[3], photos[] (data URLs), words` |
| `recipes` | `title, minutes, servings, tags, ingredients (one per line), steps, url` |
| `media` | `title, creator, kind (book/film/show/podcast/game/other), status (want/doing/done), progress, rating, finishedAt, notes` |
| `countdowns` | `title, date, emoji, mode (down/up)` |
| `people` | `name, kind (birthday/anniversary), date (YYYY-MM-DD or MM-DD), remind, ideas` |

Changes made through the API reach every device on its next sync.

### `GET /calendar.ics?token=ck_…`

An iCal feed of your events, dated open tasks and the next three months of bill due dates. Create it with **Settings → Integrations → Create subscription link**, then:
- **Google Calendar:** Other calendars → + → From URL
- **Apple Calendar:** File → New Calendar Subscription
- **Outlook:** Add calendar → Subscribe from web

## Webhooks

Cairn `POST`s JSON to your URL whenever records in the chosen collections change (from any device or the API):

```json
{
  "event": "records.changed",
  "at": "2026-12-15T09:12:03.120Z",
  "changes": [
    { "type": "upserted", "collection": "tasks", "id": "a1b2…", "data": { "title": "Call the bank", "done": true } }
  ]
}
```

Headers: `X-Cairn-Timestamp` (ms) and `X-Cairn-Signature: sha256=<hex>` where the HMAC-SHA256 is computed with your webhook secret over `"<timestamp>.<raw body>"`. Verify it, and reject timestamps older than 5 minutes:

```js
import crypto from 'node:crypto';
function verify(req, rawBody, secret) {
  const ts = req.headers['x-cairn-timestamp'];
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  const ok = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers['x-cairn-signature'] ?? ''));
  return ok && Math.abs(Date.now() - Number(ts)) < 5 * 60_000;
}
```

Delivery is best-effort with a 5-second timeout; the last status shows in Settings. Use **Test** to send a `ping`.

## Google Calendar

Once the server has Google credentials (see [DEPLOYMENT.md § 6](DEPLOYMENT.md#6-google-calendar-optional)), anyone can connect their own account under **Settings → Integrations → Google Calendar**.

- **Pull.** New and changed Google events since the last sync arrive in Cairn. Recurring events are expanded, and cancelled events are removed.
- **Push** (can be turned off). Events you create, edit or delete in Cairn are written to the chosen Google calendar. Imported Google events keep their link, so edits go back to the same event.
- **When it runs:** whenever events change in Cairn, when you press **Sync now**, and on every cron tick.
- **Disconnecting** revokes Cairn's access. You choose whether to keep the copied events.

## Telegram bot

With the shared bot configured (see [DEPLOYMENT.md § 7](DEPLOYMENT.md#7-telegram-bot-optional)), go to **Settings → Integrations → Telegram bot → Link Telegram** and press **Start** in Telegram. From then on:

- Any message uses the quick-add grammar: `buy milk`, `r call mum 6pm`, `e 250 lunch`, `g eggs`, `j felt good today`, `w 2`.
- `/today` shows your day.
- `/help` lists the commands.
- `/unlink` disconnects the chat.
- Reminders, the morning brief and birthdays arrive there when Telegram is switched on under Notifications.

A self-hosted alternative still works too: **Notifications → Push from the server → Telegram → Own bot**, using your bot token and chat id. That route is for notifications only.

## Account endpoints (for your own clients)

The web and Android apps use these endpoints. They are listed here for completeness. All of them live under `/api/auth`, are JSON, and on the web need the `X-Cairn-Client: 1` header.

| Endpoint | Purpose |
|---|---|
| `POST /signup` `{email, password, name?, acceptTerms: true, confirmAge: true}` | Create an account (a verification email follows). Both confirmations are required |
| `POST /login` `{email, password, remember?}` | → session, or `{needs2fa, ticket}` → `POST /login/2fa {ticket, code}`. `remember: false` gives a 12-hour, browser-session cookie |
| `GET /session` | → `{userId, vault, termsVersion, legalVersion, …}`. If `termsVersion ≠ legalVersion` the user must accept the current terms |
| `POST /accept-terms` `{version, confirmAge: true}` | Accept the current terms and privacy notice (409 if `version` is stale) |
| `POST /passkey/login/options` → `/passkey/login/verify` | Passkey sign-in |
| `POST /password/forgot`, `/password/reset` | Reset by email |
| `GET /session`, `GET /me`, `PATCH /me` | Current account |
| `GET /sessions`, `DELETE /sessions/:id`, `POST /sessions/revoke-others` | Devices |
| `POST /2fa/setup` → `/2fa/enable`, `/2fa/disable`, `/2fa/recovery-codes` | Two-step verification |
| `GET/PUT/DELETE /vault` | The wrapped vault key (the server never sees the passphrase) |
| `POST /account/delete` `{password, code?, confirm:"DELETE"}` | Delete everything |

Native clients get `{ token }` back and send `Authorization: Bearer cs_…`.

## Importing calendars

**Settings → Integrations → Calendar feeds → Import by link** and paste a secret iCal address:
- **Google:** Calendar settings → *Integrate calendar* → **Secret address in iCal format**
- **Outlook.com:** Settings → Calendar → Shared calendars → *Publish a calendar* → ICS link
- **iCloud:** share the calendar publicly → copy the `webcal://` link

Imported events appear in Calendar and Today with a coloured edge and are read-only. They refresh when the cron runs (every 3 h at most) or with **Refresh**. Recurring events are expanded for daily/weekly/monthly/yearly rules (`INTERVAL`, `COUNT`, `UNTIL`); exotic rules (e.g. `BYDAY` sets) show their first occurrence only.

## Imports

These run on your device, under **Settings → Integrations → Import from other apps**:

| Source | How to export | What arrives |
|---|---|---|
| **Todoist** | Project → ⋯ → *Export as a template* → CSV | Tasks with priority, due date and simple repeats. The project name becomes the tag |
| **Notion** database | ⋯ → *Export* → Markdown & CSV | Rows with Name/Title, Date, Status/Done, Priority, Tags become tasks |
| **Notion / Obsidian pages** | Export as Markdown | Each `.md` file becomes a Notebook page (headings, lists, checkboxes, links) |
| **Bank / spending app** | CSV with Date, Amount, Description | Expenses. Category is matched by name, otherwise "Other" |

## Recipes

**iPhone / iPad Shortcuts: "Add to Cairn"**
1. *Ask for Input* (Text) → *Get Contents of URL*: `https://<site>/api/v1/capture`, Method **POST**, Headers `Authorization: Bearer ck_…`, Request Body **JSON** `text = Provided Input`.
2. Add to Home Screen or say “Hey Siri, add task”.

**Android Tasker / HTTP Shortcuts app: “Log expense”**
HTTP Request → POST → URL as above → Body `{"type":"expense","amount":%amount,"text":"%note"}` → Header `Authorization: Bearer ck_…`.

**Zapier / Make / n8n**
- *Into* Cairn: “Webhooks → POST” to `/api/v1/capture`, e.g. starred email → task.
- *Out of* Cairn: create a Cairn webhook pointing at a “Catch hook” URL, e.g. new expense → Google Sheets row.

**Home Assistant: morning summary on a speaker**
```yaml
rest:
  - resource: https://<site>/api/v1/summary
    headers: { Authorization: "Bearer ck_…" }
    sensor:
      - name: cairn_tasks_today
        value_template: "{{ value_json.tasks | length }}"
```

**Slack/Discord when a bill is paid:** webhook on collection `checks`, filter `id` starting with `bill:` and `data.done == true` in your automation tool.

## Errors

JSON `{ "error": "<code>", "message"?: "…" }` with status `400` (bad input), `401` (missing/invalid token), `403` (scope, or `vault_enabled`), `404`, `413` (body > 8 MB), `429` (lockout or rate limit), `500`.

## App updates

| Endpoint | Returns |
|---|---|
| `GET /api/release` | The latest GitHub release for the download page |
| `GET /api/release/apk` | 302 to the latest APK |
| `GET /api/release/app.json` (`/app.json` redirects here) | `{ app, packageName, versionName, versionCode, size, sha256, url, notes[], publishedAt, page }` for the in-app updater; 404 `{ error: "no_release" }` if nothing is published |
