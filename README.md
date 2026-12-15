# Cairn

A calm, private, **local-first** planner for one person (built so it can grow to many).
Routine, work, calendar, groceries & meals, skin & hair, fitness, notebook, money,
personal rules and insights, on the **web** and as an **Android app** that works
offline and syncs through your own **Turso** database.

## What's inside

| Area | Highlights |
|---|---|
| **Today** | Greeting + day label, progress “cairn” (stacked stones fill as you go), week strip with per-day rings, Work/Fitness/Self-care focus cards, time-blocked schedule with *Now* marker, trackers with automatic streaks (“Day 51”), water, mood, energy, skin & hair checklist, coming up (events + bills), reminders that stay until done, habits with week dots, day notes, a pinned rule of the day |
| **Work** | Day & week views, quick add with time + priority, scheduled vs anytime, carried-over tasks with “Move all to today”, next 7 days, inbox for undated tasks, estimates & projects |
| **Calendar** | Month grid combining events, dated tasks, bills and workouts; day panel; highlights of the month; import Google/Outlook/Apple calendars (iCal); subscribe to Cairn from any calendar app |
| **Groceries** | Multiple lists with quantities, aisle grouping, duplicate/clear; weekly meal planner with custom slots, copy last week, ingredients → grocery list |
| **Self-care** | Weekday-specific skin & hair routine (morning / night / hair), rename days (“Retinol night”), tags, swap product, product shelf with opened date, PAO expiry warnings, status, price, rating |
| **Fitness** | Weekly goal, total time, week streak, active days, top activity, workout log, editable types, copy last week, dark “training days” month view with done/planned/missed |
| **Notebook** | Pages with search & pinning; rich text (H1/H2, bold…, lists, checklists, tables, colours, highlight), **pencil / marker / eraser drawing**, images, attachments, voice dictation, export |
| **Money** | Month/week, “left this month”, income by source, stacked category bar, quick expense entry, monthly bills with paid ticks & overdue badges, income with “copy last month”, where-it-went with budgets, spending-by-week chart, CSV export |
| **Rules** | Personal principles; pinned ones rotate on Today |
| **Insights** | Completion, mood and energy trends, habit heatmap, streak table, money out per month, workouts per week, table view |
| **Everywhere** | ⌘/Ctrl K command palette & quick add, undo on delete, dark mode, offline mode, sync status, keyboard & screen-reader friendly |
| **Security** | Password from env (scrypt hash), brute-force lockout (per IP + global), idle & absolute session timeouts, device auto-lock with offline unlock, session list & remote sign-out, audit log, CSRF guard, strict CSP & security headers |
| **Notifications** | Android: OS-scheduled, work offline. Web: while open. Server push via **ntfy** or **Telegram** on a cron. Per-type toggles, heads-up time, morning brief, evening check-in, quiet hours |
| **Integrations** | Scoped API tokens + REST API, quick-capture endpoint (Shortcuts, Tasker, Zapier, n8n…), signed webhooks, iCal export & import, JSON backup/restore |

## Quick start (local)

```bash
npm install
cp .env.example .env
npm run hash-password            # paste the APP_PASSWORD_HASH line into .env
npm run dev                      # API on :8787, app on http://localhost:5173
```

Local development uses a SQLite file (`local.db`); production uses Turso.

## Docs

- **[User guide](docs/USER_GUIDE.md)**: every screen and feature, in plain words
- **[Deployment](docs/DEPLOYMENT.md)**: Turso + Vercel + password + notifications cron
- **[Android app](docs/ANDROID.md)**: build, install, offline behaviour
- **[API & integrations](docs/API.md)**: tokens, endpoints, webhooks, calendar, recipes
- **[Security](docs/SECURITY.md)**: what is protected and how
- **[Architecture](docs/ARCHITECTURE.md)**: local-first sync, data model, scaling to many users
- **[Design system](docs/DESIGN.md)**: tokens, components, chart palette

## Project layout

```
api/index.ts          Vercel serverless entry → Hono app
server/               API: auth, sync, records, integrations, migrations
shared/               Types shared by client and server (collections, wire format)
src/lib/              Client core: IndexedDB store, sync engine, lock, notifications
src/components/       UI kit (cards, dialogs, menus, charts, palette)
src/pages/            One file per section
android/              Capacitor Android project
docs/                 Documentation
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API + web with hot reload |
| `npm run build` | Type-check and build the web app |
| `npm run db:migrate` | Apply database migrations (also run automatically on first request) |
| `npm run hash-password` | Create `APP_PASSWORD_HASH` |
| `npm run android:sync` | Build web assets for Android and copy them into `android/` |
| `npm run android:build` | Build a debug APK |
