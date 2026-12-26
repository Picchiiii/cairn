# Cairn: instructions for Claude

Cairn is a local-first planner: a website plus an Android app (Capacitor), with a Hono API on Vercel and Turso (libSQL) for storage.
Production: https://cairn-tracker.vercel.app · Repo: github.com/Picchiiii/cairn (public) · Branch: `main`.
Machine-specific details (phone, keystore, JDK, adb) are in `CLAUDE.local.md`, which is git-ignored. Read it before building or installing the app.

## Definition of done: do this after every change, without being asked

The owner wants every change shipped end to end. Unless they say otherwise, finish each task with all of these steps:

1. **Check:** run `npm test` (type-check plus API end-to-end tests). For any UI change, also run `npm run test:ui`, then open and look at the screenshots in `tests/.shots/`. Fix everything that fails. Never skip or weaken a test to make it pass.
2. **Add tests** for new behaviour: API in `tests/api.test.mjs`, UI in `tests/ui_smoke.py`.
3. **Docs:** update `docs/` (USER_GUIDE, API, SECURITY, ARCHITECTURE, DESIGN) and `README.md` when behaviour, settings or env vars change. Update `.env.example` for new env vars.
4. **Legal:** if a change affects what data is collected, how it's used, who processes it, cookies/storage, ages or terms, update `src/pages/public/Legal.tsx`. Then bump `LEGAL_VERSION` and `LEGAL_UPDATED` in `shared/legal.ts`, which makes every user re-accept.
5. **Version:** bump `version` in `package.json` with `npm version <x.y.z> --no-git-tag-version`. Use a patch bump for fixes and a minor bump for features. The app's About page shows this version.
6. **Commit and push** to `main`. Vercel deploys production automatically from `main`. Wait for the deployment to be Ready (`npx vercel ls cairn`). Then check that `https://cairn-tracker.vercel.app/api/health` returns `ok: true`.
7. **Release:** `git tag v<x.y.z> && git push origin v<x.y.z>`. The `Android release` GitHub Action builds a signed APK and publishes it on GitHub Releases. Watch it with `gh run watch`, then check that `/api/release` reports the new version. That updates the download page.
8. **Phone:** install the new APK on the owner's phone and launch it (steps in `CLAUDE.local.md`). Install over the existing app with `adb install -r` so data is kept. Check `versionName`.
9. **Report:** tell the owner what changed, the test results, and anything that's still open.

If a step can't be done (phone not connected, CI failing), say so plainly. Don't claim it's done.

## Rules

- **Secrets never go in git:** no `.env`, `*.db`, keystores or tokens. Secrets live in Vercel env vars and GitHub Actions secrets. The repo is public, so check diffs before committing.
- **Private details:** don't put the owner's email or other personal details in the code, docs, commits or the public legal pages.
- **No docs in the Vercel deployment.** `.vercelignore` excludes `docs/`, `*.md`, `tests/`, `android/` and the rest; keep it that way when adding files.
- **Commit attribution:** end commit messages with the Co-Authored-By line the session provides.
- **Database:** migrations in `server/db.ts` are append-only; add a new entry and never edit an applied one. New synced data types only need a name in `shared/collections.ts` (no migration).
- **Vault:** with the vault on, the server stores only `{ $e }` ciphertext. Server-side features must not depend on reading record contents.
- **Themes:** palette tokens live in `src/styles.css` (`:root[data-palette=…]`) and swatches in `src/lib/theme.ts`. New colours must keep `--ink-3` ≥ 4.5:1 on `--surface` and text on `--accent` ≥ 4.5:1 in light and dark.
- **No long dashes:** never use em or en dashes (U+2014, U+2013) anywhere: UI copy, docs, legal pages, emails, commit messages, release notes. Use "-" instead. `npm test` (tests/content.test.mjs) fails on them.
- **Link previews:** every public link needs its own preview: a title, a description and a 1200x630 PNG (not WebP) for og:image/twitter:image, so WhatsApp, LinkedIn and X show it. When adding or renaming a public page, add it to `scripts/share-meta.json` and to `SHAREABLE` in `src/lib/router.ts`, run `python scripts/og_images.py`, add its rewrite in `vercel.json`, commit `public/og/*.png`, and check the live page's `<title>` and `og:image` with curl after deploying.
- **Consent:** Health, Fitness and Self-care stay behind the health-data consent (`src/components/Consent.tsx`). Sign-up needs both the terms and the age (`MIN_AGE`) confirmations.

## Map

- `src/`: React 19 + Vite app (hash routes in `src/lib/router.ts`; pages in `src/pages/`; the local-first store and sync in `src/lib/store.ts` and `src/lib/sync.ts`).
- `server/`: Hono API (`app.ts` routes, `accounts.ts` auth, `auth.ts` sessions, `db.ts` migrations, `email.ts` Resend templates).
- `shared/`: code used by both client and server (collections, quick-add grammar, legal constants).
- `android/`: Capacitor project (widget, share target, CairnBridge plugin). `.github/workflows/android-release.yml` builds it.
- Useful commands: `npm run dev` (web :5173 + API :8787), `npm test`, `npm run test:ui`, `npm run build`, `npm run android:sync`.
