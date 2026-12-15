# Deploying Cairn

You need: a free **Turso** account (database), a free **Vercel** account (website + API) and, optionally, the **GitHub** repo for the notifications cron. Allow about 15 minutes.

```
 Phone (Android app)  ─┐                         ┌─ Turso (libSQL database)
 Laptop browser       ─┼─ HTTPS ─ Vercel ─ /api ─┤
 Shortcuts / Zapier   ─┘   (static site + one     └─ ntfy / Telegram / webhooks
                            serverless function)
```

## 1. Create the database (Turso)

```bash
# install: https://docs.turso.tech/cli/installation
turso auth login
turso db create cairn
turso db show cairn --url          # → libsql://cairn-<you>.turso.io   (TURSO_DATABASE_URL)
turso db tokens create cairn       # → long token                       (TURSO_AUTH_TOKEN)
```

Pick the region closest to you (`--location`). Tables are created automatically on the first request; you can also run `npm run db:migrate` locally with the Turso variables in `.env`.

## 2. Choose your password

```bash
npm install
npm run hash-password
```

Copy the printed `APP_PASSWORD_HASH='scrypt$…'` line. Only this hash is stored, never the password. Use a passphrase of 4+ random words or 14+ characters.

> `APP_PASSWORD` (plain text) also works and is handy for a quick try, but anyone who can read your environment variables can then read your password. Prefer the hash.

## 3. Deploy to Vercel

1. Push this folder to a **private** GitHub repository.
2. In Vercel: **Add New → Project → import the repo**. The framework is detected as Vite; `vercel.json` already sets the build, output, rewrites, headers and cron.
3. **Settings → Environment Variables** (Production):

| Variable | Value |
|---|---|
| `TURSO_DATABASE_URL` | `libsql://…turso.io` |
| `TURSO_AUTH_TOKEN` | the token |
| `APP_PASSWORD_HASH` | `scrypt$32768$8$1$…` (paste **without** the surrounding quotes) |
| `CRON_SECRET` | any long random string, e.g. `openssl rand -hex 32` |
| `SESSION_MAX_AGE_DAYS` | optional, default `30` |
| `SESSION_IDLE_HOURS` | optional, default `72` |
| `LOGIN_MAX_FAILURES` | optional, default `5` |
| `LOGIN_GLOBAL_MAX_PER_HOUR` | optional, default `50` |

4. **Deploy**. Open `https://<project>.vercel.app/api/health`; you should see `{"ok":true,"passwordConfigured":true,…}`.
5. Open the site, sign in, choose *Start with an example routine* or *Start empty*.

Optional: add a custom domain in Vercel → Domains. HTTPS is automatic.

## 4. Turn on server notifications (optional)

The Android app schedules notifications on the phone itself, with nothing to set up. For **web** users, or to also get pushes through **ntfy** or **Telegram**, something must call `/api/cron/tick` every few minutes.

- **Vercel Cron** is configured in `vercel.json`, but the Hobby plan runs it **once a day**, which is enough for calendar-feed refresh and nothing more.
- **GitHub Actions** (free, every 10 min): the workflow is already in `.github/workflows/notify.yml`. In the repo add secrets `CAIRN_URL` (your site URL) and `CRON_SECRET`. Done.
- **cron-job.org** (free): create a job hitting `https://<site>/api/cron/tick` every 5 minutes with header `Authorization: Bearer <CRON_SECRET>`.

Then in the app go to **Settings → Notifications → Push to your phone from the server**, connect ntfy or Telegram, switch it on and press **Test**.

## 5. Change the password later

1. `npm run hash-password` → new hash.
2. Vercel → update `APP_PASSWORD_HASH` → **Redeploy**.
3. In the app: **Settings → Security → Sign out all others**. Devices that are signed out keep their local data and ask for the new password; nothing is lost.

## 6. Backups

- Turso keeps point-in-time history (see your plan); `turso db shell cairn .dump > backup.sql` makes a full copy.
- In the app: **Settings → Data & sync → Export JSON** for a portable backup you can re-import.

## Local development

```bash
cp .env.example .env      # keep TURSO_DATABASE_URL=file:local.db
npm run hash-password     # paste into .env (keep the single quotes there)
npm run dev               # http://localhost:5173
```

The Vite dev server proxies `/api` to the API on port 8787. To develop against Turso, put the Turso URL and token in `.env`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| “The server has no password configured” | `APP_PASSWORD_HASH` missing in this environment; redeploy after adding it |
| “Too many attempts” | Wait for the countdown (doubles each further miss, max 24 h). Or delete the row in `auth_throttle` with `turso db shell` |
| Signed out on every visit | Check the site is opened over **https**: the session cookie is `Secure` |
| Status pill says “Sync issue” | Hover it for the message; check `/api/health` and the Vercel function logs |
| Android app can’t reach the server | Use the full `https://…vercel.app` address on the sign-in screen (no trailing path) |
