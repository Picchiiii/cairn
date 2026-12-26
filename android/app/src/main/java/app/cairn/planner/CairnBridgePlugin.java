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
 *  - getLaunchRoute() / a "route" event: where a widget tap asked to go ("work", "add-task").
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
