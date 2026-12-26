# The Android app

The Android app is the same Cairn interface, packaged with [Capacitor](https://capacitorjs.com) and given a few native extras. It is **local-first**:

- **Your data lives on the phone.** The app works fully with no internet.
- **Changes sync in the background.** Each change goes to an outbox and uploads within about a second whenever you're online. Changes from your other devices download at the same time.
- **Reminders fire even when Cairn is closed or the phone is offline.** They are scheduled with Android itself. This covers:
  - reminders, events and timed tasks
  - the morning brief and evening check-in
  - bills and birthdays
  - the end of a focus session
- **Home-screen widgets.** *Cairn · Today* shows today's progress and the next five items. *Cairn · Tasks* lists today's tasks (overdue first): tap the circle to tick one off, tap again to undo, tap **+** to add a task, tap a task to open Tasks.
- **Share → Cairn.** Share text or a link from any app. Cairn asks whether to save it as a task, reminder, note, groceries, a journal line, or a read/watch-later item.

## Install

The easiest way is the website's **Download** page (`https://<your-site>/#/download`). It always points at the newest release on GitHub, shows the SHA-256 and has a QR code for your phone.

1. Download the APK on the phone and open it.
2. Allow "Install unknown apps" for your browser or file manager when Android asks.
3. Open **Cairn**, then sign in or create an account. The server address is already set for official builds.
   - For your own server, tap the address on the sign-in screen and enter `https://your-domain`.
4. Allow notifications when asked, or later in Settings → Notifications.
5. Long-press the home screen → **Widgets** → **Cairn** and add **Cairn · Today** and/or **Cairn · Tasks**.

Updates install over the old version and keep your data, as long as both are signed with the same key.

## Releases (GitHub Actions)

`.github/workflows/android-release.yml` runs on every `v*` tag. It:

1. builds the web app in native mode, with `VITE_API_BASE` set from the `CAIRN_URL` repository variable;
2. runs `cap sync`;
3. builds a release APK signed with your keystore;
4. publishes `cairn-<version>.apk` and a `.sha256` file on the GitHub release.

`versionName` comes from the tag. `versionCode` is calculated as `major*10000 + minor*100 + patch`.

Setup (signing key and secrets): [DEPLOYMENT.md § 5](DEPLOYMENT.md#5-android-app--the-download-page).

## Build it yourself

You need Node 20+, **JDK 21** and the Android SDK. Gradle downloads platform 37 if it's missing.

```bash
echo "VITE_API_BASE=https://your-domain" >> .env   # the server the app uses by default
npm run android:sync          # web build (native mode) + copy into android/
npm run android:build         # → android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

On Windows (PowerShell), set `$env:JAVA_HOME` to a JDK 21 first.

Signed release build:

```bash
$env:CAIRN_KEYSTORE="C:\keys\cairn-release.jks"; $env:CAIRN_KEYSTORE_PASSWORD="…"
$env:CAIRN_KEY_ALIAS="cairn"; $env:CAIRN_KEY_PASSWORD="…"
cd android; ./gradlew assembleRelease   # → app/build/outputs/apk/release/app-release.apk
```

Android only installs an update if it's signed with the same key as the installed app. If you switch from a debug build to a release build (or the reverse), uninstall first. Your data is safe on the server and downloads again when you sign in.

## Native pieces

| File | What it does |
|---|---|
| `android/app/src/main/java/app/cairn/planner/CairnBridgePlugin.java` | `updateWidget` saves today's summary for the widget. `getSharedText` and the `share` event pass shared text to the web app |
| `…/CairnWidget.java` + `res/layout/widget_cairn.xml` | The Today widget. Light and dark versions; it refreshes when data changes and every 30 minutes |
| `…/CairnTasksWidget.java` + `res/layout/widget_tasks.xml` | The Tasks widget: up to six of today's and overdue tasks (`tasks` in the shared widget JSON). A tick is queued in SharedPreferences and shown at once; the app applies the queue with `completeTask` when it opens or resumes (`takeWidgetActions`, plus a `widgetAction` event if it's already open), so repeating tasks still roll forward. **+** and row taps open the app via an intent extra (`getLaunchRoute` / `route` event) |
| `CairnBridgePlugin.downloadUpdate` | In-app updates: downloads the APK over HTTPS (following GitHub's redirect), checks its SHA-256 against the release, checks the package name and that the version is newer, then opens Android's installer through the FileProvider. Asks once for "Install unknown apps" permission |
| `AndroidManifest.xml` | Share intent (`SEND text/plain`), widget receivers, `REQUEST_INSTALL_PACKAGES`, backups disabled |
| `src/lib/native.ts`, `src/lib/bridge.ts` | The web side of the bridge |
| `src/lib/updates.ts`, `src/components/Update.tsx` | Update checks and the "Cairn X is out" prompt |

## Updates

1. Pushing a `v*` tag runs the release workflow. It builds and signs the APK, writes its `.sha256`, and publishes a GitHub release. The release notes are the tagged commit's message, so write that commit for users.
2. `GET /api/release/app.json` (`/app.json` redirects there) turns the latest release into `{ versionName, versionCode, size, url, sha256, notes, publishedAt }`. `versionCode` uses the same formula as the workflow: major×10000 + minor×100 + patch.
3. With **Automatic updates** on (Settings → About → App updates, on by default), the app checks that file a few seconds after it opens and when it comes back to the front, at most every 6 hours. If the release is newer than the installed version, it shows **Cairn X is out** with the notes and **Download** / **Later**. **Later** hides that version for 3 days.
4. **Download** fetches the APK, verifies it, and opens Android's installer. Android never installs a downloaded APK silently, so you tap **Install**. The app's data is kept, because every release is signed with the same key.
5. **Check for updates** in the same card checks right away, and says "You have the latest version" when you're up to date.

## How it behaves

| Situation | What happens |
|---|---|
| No internet | Everything works. Changes queue up ("Offline · 3 to sync") and upload later |
| The same item edited on two devices while one was offline | The most recent edit wins for that item (per-record last-write-wins, with clocks corrected by the server) |
| App lock passcode set | Cairn locks after the idle time you chose, or when it goes to the background if you turn that on. It unlocks offline with the passcode |
| "Encrypt data on this device" on | The local copy is encrypted, and Cairn asks for the passcode on every start |
| 8 wrong passcodes | The local copy is erased. Sign in again and it downloads from the server |
| End-to-end vault on | Enter the vault passphrase once on this phone. After that it works as usual |
| Session expired (idle 72 h / 30 days) | Data stays on the phone. You're asked to sign in again, then sync continues |
| Back button | Goes back to Today, then minimises the app |

## Permissions

| Permission | Why |
|---|---|
| `INTERNET` | Sync |
| `POST_NOTIFICATIONS` | Alerts |
| `SCHEDULE_EXACT_ALARM`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED` | On-time reminders that survive a reboot |
| `REQUEST_INSTALL_PACKAGES` | Opening Android's installer for a verified update you chose to download. Android also asks you to allow "Install unknown apps" for Cairn the first time |

The app has no ads, analytics or trackers.

## iPhone

The same code can build an iOS app (`npx cap add ios`) on a Mac with Xcode. Until then, open the website in Safari and use **Share → Add to Home Screen**. It runs as an offline-capable web app.
