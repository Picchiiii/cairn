package app.cairn.planner;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

/** Home-screen widget: today's progress and the next few items. Data comes from CairnBridgePlugin.updateWidget. */
public class CairnWidget extends AppWidgetProvider {

    private static final int[] ROWS = { R.id.w_item1, R.id.w_item2, R.id.w_item3, R.id.w_item4, R.id.w_item5 };

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        updateAll(ctx, mgr, ids);
    }

    static void updateAll(Context ctx, AppWidgetManager mgr, int[] ids) {
        String raw = ctx.getSharedPreferences(CairnBridgePlugin.PREFS, Context.MODE_PRIVATE).getString(CairnBridgePlugin.KEY_JSON, null);
        for (int id : ids) mgr.updateAppWidget(id, render(ctx, raw));
    }

    private static RemoteViews render(Context ctx, String raw) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_cairn);
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.w_root, pi);

        String greeting = "Today";
        int pct = 0, done = 0, total = 0;
        JSONArray items = null;
        boolean stale = true;
        try {
            if (raw != null) {
                JSONObject o = new JSONObject(raw);
                greeting = o.optString("greeting", greeting);
                pct = o.optInt("pct", 0);
                done = o.optInt("done", 0);
                total = o.optInt("total", 0);
                items = o.optJSONArray("items");
                String date = o.optString("date", "");
                stale = !date.equals(new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date()));
            }
        } catch (Exception ignored) { }

        v.setTextViewText(R.id.w_title, greeting);
        if (stale) {
            v.setTextViewText(R.id.w_pct, "");
            v.setProgressBar(R.id.w_progress, 100, 0, false);
            v.setTextViewText(R.id.w_sub, "Open Cairn to load today");
        } else {
            v.setTextViewText(R.id.w_pct, pct + "%");
            v.setProgressBar(R.id.w_progress, 100, Math.max(0, Math.min(100, pct)), false);
            v.setTextViewText(R.id.w_sub, total == 0 ? "Nothing planned" : done + " of " + total + " done");
        }
        int n = stale || items == null ? 0 : Math.min(items.length(), ROWS.length);
        for (int i = 0; i < ROWS.length; i++) {
            if (i < n) {
                JSONObject it = items.optJSONObject(i);
                String time = it == null ? "" : it.optString("time", "");
                String title = it == null ? "" : it.optString("title", "");
                v.setTextViewText(ROWS[i], (time.isEmpty() ? "•  " : time + "  ") + title);
                v.setViewVisibility(ROWS[i], View.VISIBLE);
            } else {
                v.setViewVisibility(ROWS[i], View.GONE);
            }
        }
        v.setViewVisibility(R.id.w_empty, n == 0 && !stale ? View.VISIBLE : View.GONE);
        return v;
    }
}
