# Security

Cairn holds personal data: routines, health, a journal, money. It is private by default, protected in layers, and lets anyone who wants it go further with end-to-end encryption.

## Threat model in one table

| Threat | Main defence |
|---|---|
| Someone guesses or reuses your password | scrypt hashes, lockouts per IP, per account and globally, breached-pattern checks, passkeys, two-step verification, new-device email alerts |
| Phishing | Passkeys are bound to the domain and can't be phished. Sign-in alerts flag unexpected access |
| Stolen phone or laptop | Device passcode with idle lock, optional on-device encryption, wipe after 8 wrong tries, remote sign-out from another device |
| Database leak or a curious host | Hashed tokens and sessions, secrets encrypted under `APP_SECRET`, and with the **vault** on, only ciphertext |
| Malicious website (CSRF, XSS, clickjacking) | `SameSite=Strict` `__Host-` cookie, custom-header CSRF check, strict CSP, sanitised notebook HTML, `frame-ancestors 'none'` |
| Abuse of the API | Scoped, expiring and revocable tokens. Rate limits per token, per user and per IP |

## Accounts

- **Passwords**
  - Hashed with **scrypt** (N=2¹⁵, r=8, p=1, 16-byte salt) and compared in constant time.
  - Unknown emails are checked against a dummy hash, so response timing doesn't reveal which emails exist.
  - Passwords must be at least 10 characters and can't be very common or contain your email.
- **No account enumeration.** Sign-up with an existing email and "forgot password" give the same response for any address. The real owner gets an email explaining what happened.
- **Email verification** is required before the first sign-in (`REQUIRE_EMAIL_VERIFICATION`). Links are single-use, expire, and only their hash is stored.
- **Lockouts**
  - **Per IP and per account:** after 5 failures, sign-in is paused for 5 minutes. The pause doubles with each further failure, up to 24 h. Every failure also costs 0.4-0.8 s.
  - **Globally:** more than `LOGIN_GLOBAL_MAX_PER_HOUR` failures across the service pauses sign-in for everyone.
  - **Sign-up:** limited per IP per hour.
- **Two-step verification** (TOTP, RFC 6238)
  - The seed is encrypted with AES-256-GCM under `APP_SECRET`.
  - Codes are accepted ±30 s, and **each code works only once** (replay protection).
  - You get 10 single-use recovery codes, stored hashed.
- **Passkeys** (WebAuthn, via SimpleWebAuthn)
  - Bound to the domain in `APP_URL`.
  - They need user verification, are discoverable (one-tap sign-in), and a passkey sign-in counts as two factors.
  - Challenges expire after 5 minutes and are single-use.
- **Password reset**
  - The link expires in 1 hour.
  - A reset signs out every session.
  - A password change signs out every other session.
- **Emails about security changes:** new-device sign-ins, password changes, 2FA on/off, and account deletion.
- **Account deletion**
  - Needs your password, your 2FA code (if 2FA is on) and the word DELETE.
  - It removes every row belonging to the account.

## Sessions

| Layer | Default | Setting |
|---|---|---|
| Absolute lifetime, "Keep me signed in" on (and the app) | 30 days | `SESSION_MAX_AGE_DAYS` |
| Idle timeout, "Keep me signed in" on | 14 days | `SESSION_REMEMBER_IDLE_DAYS` |
| Absolute lifetime, "Keep me signed in" off | 12 h, and the cookie ends when the browser closes | `SESSION_SHORT_HOURS` |
| Idle timeout, "Keep me signed in" off | 72 h | `SESSION_IDLE_HOURS` |
| Device auto-lock | off until you set a passcode | Settings → Security & privacy → App lock |

- Session tokens are 256-bit random values. Only their SHA-256 is stored.
- **Web:** the cookie is `__Host-cairn_session` with `HttpOnly`, `Secure` and `SameSite=Strict`.
- **Android:** a Bearer token is kept in the app's private storage.
- You can review and revoke every device. "Sign out all others" is one tap.
- The activity log records sign-ins (with method), failures, lockouts, 2FA and passkey changes, password changes and integration changes.

## On the device

- **App lock passcode** (opt-in): a PIN or phrase that unlocks Cairn on this device, even offline.
  - It is stored as a PBKDF2-SHA-256 verifier (310,000 iterations), never as the passcode itself.
  - Cairn locks after the idle time you choose, or when the Android app goes to the background.
- **Encrypt data on this device** (opt-in, needs the passcode):
  - Every record, and the outbox, is AES-GCM encrypted in IndexedDB with a device key.
  - That key is wrapped by your passcode.
  - Locking forgets the key from memory.
- **8 wrong passcodes erase the copy on the device.** Your data stays safe on the server. Sign in to download it again.
- **Backups:** the Android app opts out of cloud backup and device transfer, so your data doesn't leak through Google backups.
- **Sign-out options:** sign out (keeps the data), or *Sign out & erase this device*.

## End-to-end encryption (the vault)

The vault is optional and set per account, under **Settings → Security & privacy**.

**How it works**

1. A random 256-bit **data key** is generated on your device.
2. That key is wrapped twice:
   - by a key derived from your **vault passphrase** (PBKDF2-SHA-256, 600,000 iterations, random salt);
   - by a random **recovery key** (shown once, 30 characters).
3. The server stores only those wrapped copies.
4. Every record is encrypted with AES-256-GCM before it leaves the device. The server stores `{ "$e": "<ciphertext>" }`.
5. While the vault is on, the server **refuses plaintext**. A device that hasn't been unlocked can't upload readable data by mistake.
6. Other devices ask for the passphrase (or the recovery key) once.

**What pauses while it's on.** These features need the server to read your data, so they stop:
- Google Calendar sync
- server reminders (ntfy and Telegram) and the Telegram bot
- the REST API and webhooks
- calendar feeds in and out

Device notifications, imports, export and sync keep working.

**What the server can still see**
- Your email and account settings.
- Which collections you use and how many records each has.
- When records change, and their approximate sizes.

**If you lose both the passphrase and the recovery key, nobody can recover your data.** Your account password can't unlock it.

- Changing the passphrase re-wraps the same data key. No data is re-uploaded.
- Turning the vault off re-uploads everything decrypted.

## Web and API hardening

- **CSRF:** cookie-authenticated writes need the `X-Cairn-Client` header, on top of `SameSite=Strict`.
- **CORS:** only the Android app origins and any you list in `EXTRA_ALLOWED_ORIGINS` are allowed, and without credentials.
- **Headers:**
  - a strict CSP (no inline or third-party scripts, `connect-src 'self'`)
  - HSTS with preload
  - `X-Frame-Options: DENY` and `nosniff`
  - `Referrer-Policy: no-referrer`
  - a restrictive `Permissions-Policy`
  - `no-store` and `noindex` on every API response
- **Content:** notebook HTML is sanitised when loaded and when pasted. Imported Markdown is escaped.
- **Limits:**
  - 8 MB per request, 1.5 MB per record, 500 changes per sync batch
  - only whitelisted collections
  - sync limited to 240 requests per minute per user, and the API to 120 per minute per token
- **Integrations:**
  - **Tokens** are scoped (`read`, `write`, `calendar`), can expire, are shown once and are stored hashed.
  - **Webhooks** are HMAC-SHA256 signed.
  - **Outbound URLs** must use `https` and can't point at private network ranges (an SSRF guard).
  - **Google refresh tokens** are encrypted under `APP_SECRET`.
  - **The Telegram webhook** requires the secret-token header.
  - **The cron endpoint** requires `CRON_SECRET`.

## Privacy

- There are no analytics, ads or third-party scripts, and fonts are self-hosted.
- Health and cycle data never leave your account. With the vault on, they never leave your devices unencrypted.
- Settings → Data & sync → **Export JSON** gives you everything. Deleting the account removes it from the server.

## If you suspect a leak

**As a user**
1. Change your password. This signs out every other device.
2. Review *Signed-in devices* and the activity log.
3. Revoke API tokens and recreate webhooks.
4. Consider turning on two-step verification or a passkey.

**As the operator**
1. Rotate `TURSO_AUTH_TOKEN` and `CRON_SECRET`. Rotate `TELEGRAM_WEBHOOK_SECRET` and re-run `npm run telegram:setup`.
2. Rotate `APP_SECRET` only if it leaked. This disables everyone's 2FA seeds and Google connections, and they have to set them up again.

Report vulnerabilities privately through the repository's security advisories.

## App updates (Android)

- The app reads `/api/release/app.json`, which comes from the latest GitHub release. It only offers versions newer than the one installed.
- The downloaded APK must match the release's SHA-256, have the package name `app.cairn.planner`, and carry the advertised, newer versionCode. Anything else is deleted and not installed.
- Downloads are HTTPS only, including every redirect.
- Android itself checks that the update is signed with the same key as the installed app, and always asks you to confirm the install. Cairn can't install anything silently.
- You can turn off automatic checks in Settings → About → App updates.

## Legal, consent and retention

- **Documents:** Privacy notice, Terms of service and Cookies & storage live at `/#/privacy`, `/#/terms`, `/#/cookies` (source: `src/pages/public/Legal.tsx`). Their version is `LEGAL_VERSION` in `shared/legal.ts`.
- **Sign-up** requires two ticks: agreement to the terms and privacy notice, and age (`MIN_AGE`, 18). The server refuses sign-up without both (`acceptTerms`, `confirmAge`) and stores `terms_version` and `terms_accepted_at` on the user, plus an audit entry.
- **Changes:** bump `LEGAL_VERSION` when a document changes in a way that matters. Every signed-in user then sees a blocking "Our terms have been updated" screen until they accept (`POST /api/auth/accept-terms`) or sign out.
- **Health data** (special-category data under GDPR): Health, Fitness and Self-care ask for explicit consent before first use. The consent is stored in the synced `settings/consents` record and can be withdrawn in Settings → About.
- **Google:** connecting shows what is accessed first; the privacy notice carries the Google API Limited Use statement.
- **Storage:** only an essential session cookie and on-device storage, so no consent banner is legally needed; the website shows a one-time informational notice anyway.
- **Retention** (enforced by the daily cron): audit log 180 days, ended sessions 30 days, expired email links and challenges after a day. Account deletion also deletes that user's audit log.
- **Vulnerability reports:** `/.well-known/security.txt` points to GitHub private security advisories.
