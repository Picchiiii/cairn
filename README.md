# Cairn

A calm, private, local-first planner for your whole day, on the web and on Android.

Cairn brings these into one quiet place:
- your daily routine and tasks, with focus sessions and goals
- health: water, sleep, mood and your cycle
- workouts and self-care
- a journal with photos
- meals, recipes and groceries
- money, notes, reading lists, countdowns and birthdays

Everything is saved on your device first, so it works offline. It syncs across your devices through Turso, and it can be end-to-end encrypted so only you can read it.

## What's inside

| Area | Highlights |
|---|---|
| **Today** | Routine, timed tasks and events, habits and trackers stacked into a "cairn" that fills as the day goes |
| **Tasks** | Inbox, week view, priorities, projects, **recurring tasks**, "focus on this" |
| **Calendar** | Month/week views, **two-way Google Calendar sync**, iCal feeds in, subscription link out |
| **Focus & goals** | Pomodoro timer linked to tasks (alarm fires even when closed), daily goal and stats, goals with milestones, **weekly review** |
| **Health** | Daily check-in (water, caffeine, mood, energy, stress, symptoms, weight, steps), **sleep log**, **cycle tracking with predictions**, trends |
| **Fitness · Self-care** | Workout log and weekly goal; routines per weekday, products and expiry dates |
| **Kitchen** | Grocery lists by aisle, weekly meal planner, **recipes** whose ingredients go to your list in one tap |
| **Journal** | Daily prompts, three good things, mood, **photos**, streaks, "on this day", search |
| **Notebook · Rules** | Rich-text pages; personal rules and principles |
| **Money** | Spending by category, budgets, income, bills with reminders |
| **Lists & dates** | Books, films, shows, podcasts and games to read or watch; **countdowns**; **birthdays and anniversaries** with reminders |
| **Insights** | Trends across everything |

### Platform

**Accounts**
- Anyone can sign up with email and password.
- Email verification.
- **Passkeys**.
- **Two-step verification** with an authenticator app, plus recovery codes.
- Alerts when your account signs in on a new device.
- A list of signed-in devices and an activity log.

**Privacy**
- An optional **vault**: end-to-end encryption with a passphrase only you know.
- An optional **device passcode**, which can also encrypt the copy of your data on that device.
- Export or delete everything at any time.

**Look**
- Seven themes, each in light and dark.
- Eight accent colours.
- Text size, density and reduced-motion settings.
- You can hide any section, and choose which ones go in the phone's bottom bar.

**Android app**
- Runs fully offline and syncs in the background.
- Reminders fire even when the app is closed.
- A **home-screen widget**.
- **Share → Cairn** from any app.

**Integrations**
- Google Calendar, two-way.
- A **Telegram bot**: add things by chatting, and get your reminders there.
- ntfy push notifications.
- API tokens and quick capture.
- Signed webhooks, with ready-made recipes for Zapier, Make, n8n, IFTTT and Apple Shortcuts.
- Import from **Todoist, Notion, Markdown notes and bank CSVs**.

**Download page**
- The site has a page at `/download`.
- It serves the latest signed APK from GitHub Releases, with its SHA-256 checksum and a QR code.

## Quick start (local)

```bash
npm install
cp .env.example .env          # defaults work locally (SQLite file, dev email inbox)
npm run db:migrate
npm run dev                   # web on http://localhost:5173, API on :8787
```

Open the site and create an account. Without `RESEND_API_KEY`, development shows the verification email at http://localhost:8787/api/dev/mail.

### Tests

```bash
npm test          # type-check + content checks (link previews, no long dashes) + API end-to-end tests
npm run test:ui   # browser smoke test with Playwright (pip install playwright && playwright install chromium)
```

Both start their own servers on spare ports with a temporary SQLite file, so they never touch Turso or send real email.

## Deploy

1. Create a Turso database.
2. Import the repo into Vercel.
3. Set the env vars listed in [`.env.example`](.env.example). The minimum is `TURSO_*`, `APP_URL`, `APP_SECRET`, `RESEND_API_KEY` and `CRON_SECRET`.
4. Push a `v*` tag. A GitHub Action then builds the Android app and publishes it on Releases.

Full steps: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Documentation

| Doc | For |
|---|---|
| [User guide](docs/USER_GUIDE.md) | Everything you can do, screen by screen |
| [Deployment](docs/DEPLOYMENT.md) | Turso, Vercel, email, Google, Telegram, cron, releases |
| [Android](docs/ANDROID.md) | Building, signing, installing, the widget and sharing |
| [API & integrations](docs/API.md) | Tokens, quick capture, REST, webhooks, Telegram, recipes |
| [Security](docs/SECURITY.md) | Threat model, accounts, encryption, vault, headers |
| [Architecture](docs/ARCHITECTURE.md) | Local-first sync, data model, code map, scaling |
| [Design](docs/DESIGN.md) | Tokens, themes, components, charts |

## Stack

React 19, TypeScript, Vite · Hono on a Vercel Node function · Turso (libSQL) · Capacitor 9 for Android · Gmail SMTP or Resend for email · WebAuthn via SimpleWebAuthn.

## Licence

MIT.
