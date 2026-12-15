# The Android app

The Android app is the same Cairn interface packaged with [Capacitor](https://capacitorjs.com). It is **local-first**:

- All your data lives **on the phone** (IndexedDB inside the app). The app opens and works fully with no internet: add tasks, tick habits, log money, write notes.
- Every change goes into an **outbox**. When the phone is online, changes upload within about a second, and changes made on other devices download. Sync also runs on launch, on reconnect, when the app comes to the foreground, and every minute while open.
- Notifications are **scheduled with Android itself**, so reminders, events, timed tasks, the morning brief, the evening check-in and bill alerts fire even when the app is closed and the phone is offline.
- The status pill at the top shows *Synced*, *Syncing*, *Offline · N to sync* or *Sync issue*.

## Install the ready-made APK

A debug APK is produced at `android/app/build/outputs/apk/debug/app-debug.apk`.

1. Copy it to the phone (USB, Drive, Telegram to yourself…), or with USB debugging on: `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`.
2. Open it and allow “Install unknown apps” for the app you opened it from.
3. Launch **Cairn**. On the sign-in screen enter your **server address** (e.g. `https://your-app.vercel.app`) and your password.
4. Allow notifications when asked (or later in *Settings → Notifications → Allow*).

## Build it yourself

Requirements: Node 20+, **JDK 21**, Android SDK (platform 37 is downloaded automatically by Gradle if missing).

```bash
# optional: bake in your server address so you don't type it on first launch
echo "VITE_API_BASE=https://your-app.vercel.app" >> .env

npm run android:sync          # build web assets (native mode) + copy into android/
npm run android:build         # → android/app/build/outputs/apk/debug/app-debug.apk
npm run android:open          # or open in Android Studio to run on a device/emulator
```

On Windows, set `JAVA_HOME` to a JDK 21 first, for example
`$env:JAVA_HOME="C:\Program Files\Eclipse Adoptium\jdk-21…"` (PowerShell).

### A release (signed) build

For an APK you keep for a long time, sign it with your own key:

```bash
keytool -genkey -v -keystore cairn.jks -alias cairn -keyalg RSA -keysize 2048 -validity 10000
cd android && ./gradlew assembleRelease
# then sign: apksigner sign --ks ../cairn.jks app/build/outputs/apk/release/app-release-unsigned.apk
```

Keep `cairn.jks` and its password safe and out of git. Updates must be signed with the same key.

## Updating the app

Any time you change the web code: `npm run android:sync` then rebuild/reinstall. Installing over the old version keeps all local data.

## How it behaves

| Situation | What happens |
|---|---|
| No internet | Everything works. Changes queue up (“Offline · 3 to sync”) and upload automatically later |
| Same item edited on phone and laptop while one was offline | The most recent edit wins for that item (per-record last-write-wins, with server-corrected clocks) |
| App left idle | Locks after the time set in *Settings → Security* (default 15 min). Unlock needs your password, and works offline |
| *Lock when the app goes to background* | Locks as soon as you switch away |
| Session expired on the server (idle 72 h / 30 days) | Data stays on the phone; you are asked to sign in again and sync continues |
| 5 wrong unlock attempts | The local unlock is disabled and a full online sign-in is required |
| Back button | Returns to Today, then minimises the app |

## Permissions it uses

`INTERNET` (sync), `POST_NOTIFICATIONS` (alerts), `SCHEDULE_EXACT_ALARM` + `WAKE_LOCK` + `RECEIVE_BOOT_COMPLETED` (on-time notifications that survive reboots). The app has no ads, analytics or third-party trackers.

## iPhone?

The same code can build an iOS app (`npx cap add ios`) on a Mac with Xcode. Until then, open the website in Safari and use **Share → Add to Home Screen**: it runs as an offline-capable app (PWA).
