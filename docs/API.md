# API & integrations

Cairn can talk to other apps in four ways:

| Way | Direction | Use it for |
|---|---|---|
| **REST API** with personal tokens | in & out | Shortcuts, Tasker, Zapier, Make, n8n, Home Assistant, scripts |
| **Quick capture** endpoint | in | One-tap “add task / expense / grocery / note” from anywhere |
| **Webhooks** | out | React to changes: post to Slack/Discord, log to a sheet… |
| **Calendar** (iCal) | in & out | Show Google/Outlook/Apple calendars in Cairn, and Cairn in them |

Everything is managed in **Settings → Integrations**.

## Tokens

Create one token per app (**Settings → Integrations → New token**) and give it only the scopes it needs:

| Scope | Allows |
|---|---|
| `read` | `GET` endpoints |
| `write` | create/update/delete + capture (implies read) |
| `calendar` | the `calendar.ics` feed only |

Tokens look like `ck_…`, are shown **once**, are stored only as a SHA-256 hash, can expire, and can be revoked any time. Send them as `Authorization: Bearer ck_…`.

Base URL: `https://<your-site>/api`

## Endpoints

### `POST /v1/capture`: quick add

```bash
curl -X POST https://<site>/api/v1/capture \
  -H "Authorization: Bearer ck_…" -H "Content-Type: application/json" \
  -d '{"type":"task","text":"Call the bank","time":"15:00","priority":"high"}'
```

| `type` | Fields (all optional except `text`/`amount`) |
|---|---|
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

Collections: `settings, checks, schedule, dayLogs, trackers, habits, reminders, tasks, events, groceryLists, groceryItems, meals, selfcareDays, selfcareSteps, products, workoutTypes, workouts, pages, expenses, incomes, bills, moneyCategories, rules`.

Main fields by collection:

| Collection | Fields |
|---|---|
| `tasks` | `title, date, time, priority, done, doneAt, project, estimate, notes` |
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
| `dayLogs` | id `YYYY-MM-DD`; `mood (0–4), energy (1–5), water, note, label` |
| `workouts` | `typeId, date, time, duration, status (planned/done/skipped), notes` |
| `pages` | `title, html, drawing, pinned` |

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

## Importing calendars

**Settings → Integrations → Import calendar** and paste a secret iCal address:
- **Google:** Calendar settings → *Integrate calendar* → **Secret address in iCal format**
- **Outlook.com:** Settings → Calendar → Shared calendars → *Publish a calendar* → ICS link
- **iCloud:** share the calendar publicly → copy the `webcal://` link

Imported events appear in Calendar and Today with a coloured edge and are read-only. They refresh when the cron runs (every 3 h at most) or with **Refresh**. Recurring events are expanded for daily/weekly/monthly/yearly rules (`INTERVAL`, `COUNT`, `UNTIL`); exotic rules (e.g. `BYDAY` sets) show their first occurrence only.

## Recipes

**iPhone / iPad Shortcuts: “Add task”**
1. *Ask for Input* (Text) → *Get Contents of URL*: `https://<site>/api/v1/capture`, Method **POST**, Headers `Authorization: Bearer ck_…`, Request Body **JSON** `type = task`, `text = Provided Input`.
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

JSON `{ "error": "<code>", "message"?: "…" }` with status `400` (bad input), `401` (missing/invalid token), `403` (scope), `404`, `413` (body > 8 MB), `429` (sign-in lockout), `500`.
