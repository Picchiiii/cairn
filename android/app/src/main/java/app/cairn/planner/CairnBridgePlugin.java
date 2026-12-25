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
 *  - a "share" event fires when text is shared while Cairn is already open.
 */
@CapacitorPlugin(name = "CairnBridge")
public class CairnBridgePlugin extends Plugin {

    static final String PREFS = "cairn_widget";
    static final String KEY_JSON = "json";

    @PluginMethod
    public void updateWidget(PluginCall call) {
        String json = call.getString("json", "");
        if (json == null || json.length() > 20000) { call.reject("bad payload"); return; }
        Context ctx = getContext();
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_JSON, json).apply();
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, CairnWidget.class));
        if (ids.length > 0) CairnWidget.updateAll(ctx, mgr, ids);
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
