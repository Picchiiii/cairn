# Deploying Cairn

You need the following:
- A free **Turso** account, for the database.
- A free **Vercel** account, for the website and API.
- The **GitHub** repo, for the Android release builds and the reminder cron.
- A way to send email: a **Gmail** account with an app password, or **Resend** with your own domain. Strongly recommended.

Google Calendar and the Telegram bot are optional. A basic deployment takes about 20 minutes.

```
 Android app ─┐                              ┌─ Turso (libSQL)
 Browsers    ─┼─ HTTPS ─ Vercel ─ /api (Hono) ┼─ Gmail SMTP or Resend (email)
 Telegram    ─┤                              ├─ Google Calendar API
 Shortcuts…  ─┘                              └─ ntfy / webhooks
 GitHub Actions: Android APK → Releases (served on /download) · cron → /api/cron/tick
```

## 1. Database (Turso)

```bash
turso auth login
turso db create cairn --location <nearest>
turso db show cairn --url          # TURSO_DATABASE_URL  (libsql://…turso.io)
turso db tokens create cairn       # TURSO_AUTH_TOKEN
```

Tables are created and migrated automatically on the first request. To run the migrations yourself, use `npm run db:migrate` with those values in `.env`.

## 2. Secrets

```bash
npm install
npm run secrets     # prints APP_SECRET, CRON_SECRET and TELEGRAM_WEBHOOK_SECRET
```

`APP_SECRET` encrypts 2FA seeds and Google tokens in the database.
- Keep it stable. If you change it, everyone has to set up 2FA and the Google connection again.
- Never commit it.

## 3. Email

Pick one provider. If both are set, SMTP is used.

**Gmail (no domain needed)**
1. Create a Gmail account just for the app, so your personal address isn't shown to users.
2. Turn on 2-Step Verification for it, then create an app password at myaccount.google.com/apppasswords.
3. Set `SMTP_USER` to the Gmail address and `SMTP_PASS` to the app password (Sensitive in Vercel).
4. Leave `SMTP_HOST`/`SMTP_PORT` empty (smtp.gmail.com:465) and leave `EMAIL_FROM` empty or set `Cairn <that address>`. Gmail only sends as its own address.
5. Gmail allows about 500 messages a day. `/api/health` shows `"emailVia": "smtp"`.

**Resend (with your own domain)**
1. Sign up at resend.com, then add and verify your domain (DNS records).
2. Create an API key and set it as `RESEND_API_KEY`.
3. Set `EMAIL_FROM` to an address on that domain, for example `Cairn <hello@yourdomain.com>`.

Cairn emails people for:
- email verification
- password resets
- new-device sign-in alerts
- password and 2FA changes
- account deletion

If there's no key in production, accounts can't be verified. In that case set `REQUIRE_EMAIL_VERIFICATION=0`, but password resets still won't work.

## 4. Vercel

1. Import the GitHub repo: **Add New → Project**. The framework is detected as Vite.
   - `vercel.json` sets the build, rewrites, security headers and the daily cron.
   - `.vercelignore` keeps docs, Android sources and CI out of the deployment.
2. **Settings → Environment Variables** (Production):

| Variable | Required | Value |
|---|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | ✓ | from step 1 |
| `APP_URL` | ✓ | `https://your-domain` (no trailing slash). Passkeys are bound to this domain |
| `APP_SECRET` | ✓ | from step 2 |
| `CRON_SECRET` | ✓ | from step 2 |
| `RESEND_API_KEY`, `EMAIL_FROM` | recommended | from step 3 |
| `OWNER_EMAIL` | upgrading from v1 | the account created with this email adopts your v1 data |
| `SIGNUPS` | | `open` (default) or `closed` |
| `REQUIRE_EMAIL_VERIFICATION` | | `1` (default) or `0` |
| `GITHUB_REPO` | | `owner/repo` that publishes APKs (default `Picchiiii/cairn`) |
| `GITHUB_TOKEN` | | optional; a read-only token raises the GitHub API rate limit |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | | see step 6 |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET` | | see step 7 |

The tunables (session lifetime, lockout limits, rate limits) are listed with their defaults in [`.env.example`](../.env.example).

3. **Deploy**, then open `/api/health`. You should see `"ok": true` and `"secretSet": true`, plus which features are on.
4. Open the site, create your account and confirm the email.

> **Upgrading from v1 (single password):**
> 1. Set `OWNER_EMAIL` to your email.
> 2. Sign up with that address. Your existing data is attached to the new account.
> 3. Remove `APP_PASSWORD` and `APP_PASSWORD_HASH`. They are no longer used.

## 5. Android app & the download page

The `/download` page shows the newest APK published on the repo's GitHub Releases. The workflow `.github/workflows/android-release.yml` builds and publishes it.

1. **Repository variable** (Settings → Secrets and variables → Actions → Variables): set `CAIRN_URL` to `https://your-domain`. The app uses it as its server.
2. **Signing key.** Do this once and keep the file safe: every update must be signed with the same key.

   ```bash
   keytool -genkeypair -v -keystore cairn-release.jks -alias cairn -keyalg RSA -keysize 4096 -validity 10000
   base64 -w0 cairn-release.jks      # → secret ANDROID_KEYSTORE_BASE64
   ```

   Then add the secrets `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`cairn`) and `ANDROID_KEY_PASSWORD`.
3. Release:

   ```bash
   git tag v2.0.0 && git push origin v2.0.0
   ```

   The action takes about 6 minutes. It then attaches `cairn-2.0.0.apk` and a `.sha256` file to the release, and the download page picks them up within 10 minutes.

If the keystore secrets are missing, the workflow publishes a debug-signed APK. That's fine for testing, but Android can't upgrade it to a properly signed build without uninstalling first. See [ANDROID.md](ANDROID.md) for building locally.

## 6. Google Calendar (optional)

1. Go to console.cloud.google.com and create a project.
2. Enable the **Google Calendar API**.
3. Set up the **OAuth consent screen**:
   - External.
   - Add your domain.
   - Scopes: `.../auth/calendar.events`, `.../auth/calendar.readonly`, `openid`, `email`.
   - While it's in "Testing", add the users who will use it. To open it to everyone, publish it (Google may ask for verification).
4. Create **Credentials → OAuth client ID → Web application**:
   - Authorized redirect URI: `https://your-domain/api/integrations/google/callback`
5. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and redeploy.

Each person then connects their own account under **Settings → Integrations → Google Calendar**.

How the sync behaves:
- It runs when you press **Sync now**, whenever events change in Cairn, and on every cron tick.
- It is two-way by default. Turn off "Send Cairn events to Google" to make it Google → Cairn only.

## 7. Telegram bot (optional)

1. Message @BotFather and send `/newbot`. Copy the token into `TELEGRAM_BOT_TOKEN` and the username (without the @) into `TELEGRAM_BOT_USERNAME`.
2. Set `TELEGRAM_WEBHOOK_SECRET` (from `npm run secrets`) and redeploy.
3. Register the webhook and the command menu:

   ```bash
   APP_URL=https://your-domain TELEGRAM_BOT_TOKEN=… TELEGRAM_WEBHOOK_SECRET=… npm run telegram:setup
   ```

Each person links their own chat under **Settings → Integrations → Telegram bot**. Telegram then sends Cairn every message with the secret header, and the server refuses anything without it.

## 8. Reminders from the server (cron)

The Android app schedules reminders on the phone itself, so it needs nothing else. Server pushes (ntfy, Telegram), Google sync and feed refresh need something to call `/api/cron/tick` regularly.

- **GitHub Actions** (included, runs every 10 minutes): add the repository **secrets** `CAIRN_URL` and `CRON_SECRET`. The workflow is `.github/workflows/notify.yml`.
- **cron-job.org** or similar: `GET https://your-domain/api/cron/tick` every 5 minutes, with the header `Authorization: Bearer <CRON_SECRET>`.
- The Vercel Hobby plan's own cron runs once a day only. That works as a fallback.

How a tick works:
- It processes every account that has a channel, feed or Google connection.
- End-to-end encrypted and disabled accounts are skipped.
- Each run has a time budget, so it stays within the function limit.

## 9. Backups

- Turso has point-in-time restore on paid plans. For a full copy, run `turso db shell cairn .dump > backup.sql`.
- Each person can use **Settings → Data & sync → Export JSON**.

## Local development

```bash
cp .env.example .env      # SQLite file, dev email inbox, no secrets needed
npm run dev               # web :5173 (proxies /api) + API :8787
```

- Emails show up at http://localhost:8787/api/dev/mail.
- Passkeys work on `localhost`.
- To try Google or Telegram locally, put their credentials in `.env`. Telegram needs a public URL (for example a tunnel) for its webhook.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `/api/health` shows `secretSet: false` | Set `APP_SECRET` (32+ characters) and redeploy |
| Verification emails don't arrive | `/api/health` shows `emailVia`. Gmail: check `SMTP_USER`, that `SMTP_PASS` is an app password, and the account's Sent folder; the function logs show the SMTP error. Resend: check `RESEND_API_KEY`, that the domain is verified, and that `EMAIL_FROM` is on it |
| "Passkeys aren't available" or a passkey fails | `APP_URL` must be the exact https origin you open. For extra domains, list them in `PASSKEY_ORIGINS` |
| Google says `redirect_uri_mismatch` | The redirect URI must be exactly `<APP_URL>/api/integrations/google/callback` |
| Download page says no release | Push a `v*` tag, wait for the action, and check that `GITHUB_REPO` points at the repo with the releases |
| "Too many attempts" | Wait for the countdown, which doubles with each further miss (up to 24 h). An admin can delete the matching rows in `auth_throttle` |
| Android app can't reach the server | On the sign-in screen, tap the server address and enter `https://your-domain` |
