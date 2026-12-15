# Security

Cairn holds personal data (routines, money, notes), so it is private by default and protected in layers.

## Sign-in

| Protection | Detail |
|---|---|
| Password lives in the environment | `APP_PASSWORD_HASH` on the server, never in the database or the code. Hash = **scrypt** (N=2¹⁵, r=8, p=1, 16-byte salt) |
| Constant-time checks | scrypt output compared with `timingSafeEqual`; the plain `APP_PASSWORD` fallback compares fixed-length HMACs |
| Brute-force lockout, per IP | After 5 failures in 24 h: locked 5 min, then 10, 20, 40… up to 24 h. Every failure also costs 0.4–0.8 s |
| Brute-force lockout, global | More than 50 failures per hour from all IPs together pauses sign-in for the hour (guards against guessing spread over many IPs) |
| Audit log | Successful, failed and blocked sign-ins, sign-outs, token creation/revocation: *Settings → Security* |

## Sessions & timeouts

| Layer | Default | Setting |
|---|---|---|
| Absolute session lifetime | 30 days | `SESSION_MAX_AGE_DAYS` |
| Idle session timeout (server) | 72 h | `SESSION_IDLE_HOURS` |
| Device auto-lock | 15 min | *Settings → Security* (1 min … 4 h, or never) |
| Lock when app is backgrounded | off | Android only |
| Manual lock | | 🔒 button or `Ctrl/⌘ Shift L` |

- Session tokens are 256-bit random values; only their SHA-256 is stored, so a database leak does not reveal live sessions.
- Website: `HttpOnly`, `Secure`, `SameSite=Strict` cookie named `__Host-cairn_session` (no JavaScript access, no cross-site sending, no subdomain override).
- Android: Bearer token kept in app-private storage, never in cookies.
- See and revoke every signed-in device, or *Sign out all others*, in **Settings → Security**.

**Device lock** works offline: at sign-in the app stores a **PBKDF2-SHA-256 (210 000 iterations)** verifier of your password in the app's private storage. After 5 wrong local attempts that verifier is deleted and a full online sign-in is required.

## Web protections

- **CSRF:** cookie-authenticated writes must carry the `X-Cairn-Client` header, which a foreign site cannot send without a CORS preflight that Cairn rejects; plus `SameSite=Strict`.
- **CORS:** only the Android app origins (`https://localhost`, `capacitor://localhost`) and any you list in `EXTRA_ALLOWED_ORIGINS`, without credentials.
- **Headers** (from `vercel.json` and the API): strict Content-Security-Policy (no inline or third-party scripts, `frame-ancestors 'none'`), HSTS with preload, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, restrictive `Permissions-Policy`, `noindex`, `Cache-Control: no-store` on all API responses.
- **Content sanitising:** notebook HTML is cleaned of scripts, frames, event handlers and `javascript:` URLs on load and paste, so content arriving through the API cannot run code.
- **Input limits:** 8 MB per request, 1.5 MB per record, 500 changes per sync batch, whitelisted collections, validated shapes.

## Integrations

- API tokens are scoped (`read` / `write` / `calendar`), optionally expiring, shown once, stored hashed, and revocable.
- Webhooks are signed (HMAC-SHA256 with timestamp). Outbound URLs (webhooks, calendar feeds, ntfy) must be `https` and may not target private network ranges when deployed (basic SSRF guard).
- Secrets for ntfy/Telegram are stored server-side only and never sent back to the browser.
- The cron endpoint requires `Authorization: Bearer $CRON_SECRET`.

## Data

- In transit: HTTPS everywhere (Vercel ↔ browser/app, Vercel ↔ Turso).
- At rest: Turso encrypts its storage. On devices, data is inside the browser's/app's private storage. It is **not separately encrypted on the device**, so protect the phone itself with a screen lock. *Sign out & erase this device* wipes it.
- No analytics, ads or third-party scripts; fonts are self-hosted.

## Known limits (single-user design)

- IP-based lockout relies on the hosting platform's client-IP headers (Vercel sets them); the global limit backs it up.
- DNS-rebinding is not defended for outbound integration URLs. Only add URLs you trust.
- One password, one owner. For multiple people, see *Scaling* in [ARCHITECTURE.md](ARCHITECTURE.md).

## Responding to a suspected leak

1. Generate a new password hash → update Vercel → redeploy.
2. *Settings → Security → Sign out all others.*
3. *Settings → Integrations*: revoke tokens, recreate webhooks (new secrets).
4. Rotate `TURSO_AUTH_TOKEN` (`turso db tokens invalidate cairn`) and `CRON_SECRET`.
