package app.cairn.planner;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Native helpers for the web app (src/lib/native.ts):
 *  - updateWidget({ json }) stores today's summary and redraws the home-screen widget;
 *  - getSharedText() returns text shared to Cairn from another app, once;
 *  - a "share" event fires when text is shared while Cairn is already open;
 *  - takeWidgetActions() returns (and clears) tasks ticked on the Tasks widget;
 *    a "widgetAction" event fires when one is ticked while Cairn is open;
 *  - getLaunchRoute() / a "route" event: where a widget tap asked to go ("work", "add-task");
 *  - downloadUpdate({ url, sha256, versionCode }) downloads a new APK, checks its SHA-256,
 *    package name and version, then opens Android's installer ("updateProgress" events).
 */
@CapacitorPlugin(name = "CairnBridge")
public class CairnBridgePlugin extends Plugin {

    static final String PREFS = "cairn_widget";
    static final String KEY_JSON = "json";
    static final String EXTRA_ROUTE = "cairn_route";
    private static java.lang.ref.WeakReference<CairnBridgePlugin> instance = new java.lang.ref.WeakReference<>(null);

    @Override
    public void load() {
        instance = new java.lang.ref.WeakReference<>(this);
    }

    /** Called by CairnTasksWidget after a tick, so an open app applies it at once. */
    static void notifyWidgetAction() {
        CairnBridgePlugin p = instance.get();
        if (p != null) p.notifyListeners("widgetAction", new JSObject(), true);
    }

    @PluginMethod
    public void takeWidgetActions(PluginCall call) {
        Context ctx = getContext();
        android.content.SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        org.json.JSONArray done = CairnTasksWidget.readDone(prefs);
        prefs.edit().remove(CairnTasksWidget.KEY_DONE).apply();
        JSObject ret = new JSObject();
        try { ret.put("done", new com.getcapacitor.JSArray(done.toString())); } catch (Exception e) { ret.put("done", new com.getcapacitor.JSArray()); }
        call.resolve(ret);
    }

    @PluginMethod
    public void getLaunchRoute(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("route", takeRoute(getActivity() != null ? getActivity().getIntent() : null));
        call.resolve(ret);
    }

    static String takeRoute(Intent intent) {
        if (intent == null) return null;
        String route = intent.getStringExtra(EXTRA_ROUTE);
        intent.removeExtra(EXTRA_ROUTE);
        return route;
    }

    @PluginMethod
    public void updateWidget(PluginCall call) {
        String json = call.getString("json", "");
        if (json == null || json.length() > 20000) { call.reject("bad payload"); return; }
        Context ctx = getContext();
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_JSON, json).apply();
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, CairnWidget.class));
        if (ids.length > 0) CairnWidget.updateAll(ctx, mgr, ids);
        CairnTasksWidget.refresh(ctx);
        call.resolve();
    }

    // ─── In-app updates ──────────────────────────────────────────────────────

    @PluginMethod
    public void downloadUpdate(PluginCall call) {
        final String url = call.getString("url", "");
        final String sha = call.getString("sha256", "");
        final int wantCode = call.getInt("versionCode", 0);
        final Context ctx = getContext();
        if (url == null || !url.startsWith("https://")) { call.reject("The update link isn't valid.", "bad_url"); return; }
        if (sha == null || !sha.matches("(?i)[a-f0-9]{64}")) { call.reject("This release has no checksum, so Cairn won't install it.", "no_checksum"); return; }
        if (android.os.Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent allow = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, android.net.Uri.parse("package:" + ctx.getPackageName()));
            allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(allow);
            call.reject("Allow Cairn to install updates, then tap Download again.", "needs_permission");
            return;
        }
        new Thread(() -> {
            java.io.File dir = new java.io.File(ctx.getCacheDir(), "updates");
            java.io.File out = new java.io.File(dir, "cairn-update.apk");
            try {
                dir.mkdirs();
                java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
                java.net.HttpURLConnection conn = open(url);
                long total = conn.getContentLengthLong();
                long got = 0; int lastPct = -1;
                try (java.io.InputStream in = new java.io.BufferedInputStream(conn.getInputStream());
                     java.io.OutputStream os = new java.io.FileOutputStream(out)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        os.write(buf, 0, n);
                        md.update(buf, 0, n);
                        got += n;
                        if (got > 200L * 1024 * 1024) throw new java.io.IOException("Update is unexpectedly large.");
                        int pct = total > 0 ? (int) (got * 100 / total) : -1;
                        if (pct != lastPct && (pct < 0 || pct % 2 == 0)) {
                            lastPct = pct;
                            JSObject p = new JSObject();
                            p.put("pct", pct);
                            p.put("bytes", got);
                            notifyListeners("updateProgress", p);
                        }
                    }
                } finally {
                    conn.disconnect();
                }
                StringBuilder hex = new StringBuilder();
                for (byte b : md.digest()) hex.append(String.format("%02x", b));
                if (!hex.toString().equalsIgnoreCase(sha)) {
                    out.delete();
                    call.reject("The download didn't match its checksum, so it wasn't installed. Try again later.", "checksum");
                    return;
                }
                android.content.pm.PackageManager pm = ctx.getPackageManager();
                android.content.pm.PackageInfo info = pm.getPackageArchiveInfo(out.getAbsolutePath(), 0);
                long installed = pm.getPackageInfo(ctx.getPackageName(), 0).getLongVersionCode();
                if (info == null || !ctx.getPackageName().equals(info.packageName)) {
                    out.delete();
                    call.reject("That file isn't a Cairn update.", "wrong_package");
                    return;
                }
                if (info.getLongVersionCode() <= installed || (wantCode > 0 && info.getLongVersionCode() != wantCode)) {
                    out.delete();
                    call.reject("That download isn't newer than the installed app.", "not_newer");
                    return;
                }
                android.net.Uri uri = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", out);
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(uri, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(install);
                call.resolve();
            } catch (Exception e) {
                out.delete();
                call.reject("Couldn't download the update. Check your connection and try again.", "download_failed");
            }
        }).start();
    }

    /** HTTPS GET that follows redirects across hosts (the release link redirects to GitHub's file host). */
    private static java.net.HttpURLConnection open(String url) throws java.io.IOException {
        String next = url;
        for (int i = 0; i < 6; i++) {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(next).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "Cairn-Android-Updater");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new java.io.IOException("Redirect without a location");
                next = new java.net.URL(new java.net.URL(next), loc).toString();
                if (!next.startsWith("https://")) throw new java.io.IOException("Refusing a non-HTTPS download");
                continue;
            }
            if (code != 200) { c.disconnect(); throw new java.io.IOException("HTTP " + code); }
            return c;
        }
        throw new java.io.IOException("Too many redirects");
    }

    @PluginMethod
    public void getSharedText(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("text", takeShared(getActivity() != null ? getActivity().getIntent() : null));
        call.resolve(ret);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String route = takeRoute(intent);
        if (route != null) {
            JSObject r = new JSObject();
            r.put("route", route);
            notifyListeners("route", r, true);
        }
        String text = takeShared(intent);
        if (text != null) {
            JSObject data = new JSObject();
            data.put("text", text);
            notifyListeners("share", data, true);
        }
    }

    /** Reads EXTRA_TEXT (and subject) from a SEND intent and clears it so it is handled once. */
    static String takeShared(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.removeExtra(Intent.EXTRA_SUBJECT);
        if (text == null || text.trim().isEmpty()) return null;
        if (subject != null && !subject.trim().isEmpty() && !text.contains(subject)) text = subject.trim() + "\n" + text;
        return text.length() > 4000 ? text.substring(0, 4000) : text;
    }
}
