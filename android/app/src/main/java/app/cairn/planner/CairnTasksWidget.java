package app.cairn.planner;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.StrikethroughSpan;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Home-screen widget: today's tasks (overdue first) with tap-to-complete.
 *
 * The task list comes from the web app through CairnBridgePlugin.updateWidget
 * (the "tasks" array of the shared widget JSON). Ticking a task here can't write
 * to the app's database directly, so the id is queued in SharedPreferences
 * (KEY_DONE) and shown as done at once; the app applies the queue the next time
 * it opens or resumes (CairnBridgePlugin.takeWidgetActions → completeTask).
 * Tapping a queued task again takes it off the queue.
 */
public class CairnTasksWidget extends AppWidgetProvider {

    static final String ACTION_TOGGLE = "app.cairn.planner.WIDGET_TOGGLE_TASK";
    static final String KEY_DONE = "tasks_done";
    static final String EXTRA_ID = "id";

    private static final int[][] ROWS = {
        { R.id.t1, R.id.t1_check, R.id.t1_title, R.id.t1_meta },
        { R.id.t2, R.id.t2_check, R.id.t2_title, R.id.t2_meta },
        { R.id.t3, R.id.t3_check, R.id.t3_title, R.id.t3_meta },
        { R.id.t4, R.id.t4_check, R.id.t4_title, R.id.t4_meta },
        { R.id.t5, R.id.t5_check, R.id.t5_title, R.id.t5_meta },
        { R.id.t6, R.id.t6_check, R.id.t6_title, R.id.t6_meta },
    };

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        updateAll(ctx, mgr, ids);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (!ACTION_TOGGLE.equals(intent.getAction())) return;
        String id = intent.getStringExtra(EXTRA_ID);
        if (id == null || id.isEmpty()) return;
        SharedPreferences prefs = ctx.getSharedPreferences(CairnBridgePlugin.PREFS, Context.MODE_PRIVATE);
        JSONArray done = readDone(prefs);
        JSONArray next = new JSONArray();
        boolean removed = false;
        for (int i = 0; i < done.length(); i++) {
            JSONObject d = done.optJSONObject(i);
            if (d != null && id.equals(d.optString("id"))) removed = true; else if (d != null) next.put(d);
        }
        if (!removed) {
            try { next.put(new JSONObject().put("id", id).put("at", System.currentTimeMillis())); } catch (Exception ignored) { }
        }
        prefs.edit().putString(KEY_DONE, next.toString()).apply();
        refresh(ctx);
        CairnBridgePlugin.notifyWidgetAction();
    }

    static void refresh(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, CairnTasksWidget.class));
        if (ids.length > 0) updateAll(ctx, mgr, ids);
    }

    static JSONArray readDone(SharedPreferences prefs) {
        try { return new JSONArray(prefs.getString(KEY_DONE, "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    static void updateAll(Context ctx, AppWidgetManager mgr, int[] ids) {
        SharedPreferences prefs = ctx.getSharedPreferences(CairnBridgePlugin.PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(CairnBridgePlugin.KEY_JSON, null);
        JSONArray done = readDone(prefs);
        for (int id : ids) mgr.updateAppWidget(id, render(ctx, id, raw, done));
    }

    private static PendingIntent openApp(Context ctx, int code, String route) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        open.setData(Uri.parse("cairn://widget/" + route));
        open.putExtra(CairnBridgePlugin.EXTRA_ROUTE, route);
        return PendingIntent.getActivity(ctx, code, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static boolean isDone(JSONArray done, String id) {
        for (int i = 0; i < done.length(); i++) {
            JSONObject d = done.optJSONObject(i);
            if (d != null && id.equals(d.optString("id"))) return true;
        }
        return false;
    }

    private static RemoteViews render(Context ctx, int widgetId, String raw, JSONArray done) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_tasks);
        v.setOnClickPendingIntent(R.id.tw_head, openApp(ctx, widgetId * 100, "work"));
        v.setOnClickPendingIntent(R.id.tw_root, openApp(ctx, widgetId * 100 + 1, "work"));
        v.setOnClickPendingIntent(R.id.tw_add, openApp(ctx, widgetId * 100 + 2, "add-task"));

        JSONArray tasks = null;
        boolean loaded = false;
        try {
            if (raw != null) {
                JSONObject o = new JSONObject(raw);
                tasks = o.optJSONArray("tasks");
                loaded = tasks != null;
            }
        } catch (Exception ignored) { }

        if (!loaded) {
            v.setTextViewText(R.id.tw_sub, "Open Cairn to load your tasks");
            for (int[] row : ROWS) v.setViewVisibility(row[0], View.GONE);
            v.setViewVisibility(R.id.tw_more, View.GONE);
            v.setViewVisibility(R.id.tw_empty, View.GONE);
            return v;
        }

        int open = 0, overdue = 0;
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.optJSONObject(i);
            if (t == null || isDone(done, t.optString("id"))) continue;
            open++;
            if (t.optBoolean("overdue")) overdue++;
        }
        int ticked = tasks.length() - open;
        String sub = open == 0 ? (tasks.length() == 0 ? "Nothing planned" : "All done") : open + " left";
        if (overdue > 0) sub += " · " + overdue + " overdue";
        if (ticked > 0) sub += " · " + ticked + " ticked";
        v.setTextViewText(R.id.tw_sub, sub);

        int n = Math.min(tasks.length(), ROWS.length);
        int accent = ctx.getResources().getColor(R.color.widget_ink3, null);
        int overdueColor = ctx.getResources().getColor(R.color.widget_overdue, null);
        for (int i = 0; i < ROWS.length; i++) {
            int[] row = ROWS[i];
            if (i >= n) { v.setViewVisibility(row[0], View.GONE); continue; }
            JSONObject t = tasks.optJSONObject(i);
            String id = t == null ? "" : t.optString("id");
            String title = t == null ? "" : t.optString("title");
            boolean isOverdue = t != null && t.optBoolean("overdue");
            boolean ticked1 = isDone(done, id);
            v.setViewVisibility(row[0], View.VISIBLE);
            if (ticked1) {
                SpannableString s = new SpannableString(title);
                s.setSpan(new StrikethroughSpan(), 0, s.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                v.setTextViewText(row[2], s);
                v.setTextColor(row[2], accent);
            } else {
                v.setTextViewText(row[2], title);
                v.setTextColor(row[2], ctx.getResources().getColor(R.color.widget_ink, null));
            }
            v.setImageViewResource(row[1], ticked1 ? R.drawable.ic_w_check : R.drawable.ic_w_circle);
            String meta = t == null ? "" : t.optString("meta", "");
            v.setTextViewText(row[3], meta);
            v.setTextColor(row[3], isOverdue && !ticked1 ? overdueColor : accent);

            Intent toggle = new Intent(ctx, CairnTasksWidget.class);
            toggle.setAction(ACTION_TOGGLE);
            toggle.setData(Uri.parse("cairn://task/" + Uri.encode(id)));
            toggle.putExtra(EXTRA_ID, id);
            PendingIntent tp = PendingIntent.getBroadcast(ctx, widgetId * 100 + 10 + i, toggle, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            v.setOnClickPendingIntent(row[1], tp);
            v.setOnClickPendingIntent(row[0], openApp(ctx, widgetId * 100 + 20 + i, "work"));
        }
        int more = tasks.length() - n;
        v.setViewVisibility(R.id.tw_more, more > 0 ? View.VISIBLE : View.GONE);
        if (more > 0) v.setTextViewText(R.id.tw_more, "+" + more + " more in Cairn");
        v.setViewVisibility(R.id.tw_empty, tasks.length() == 0 ? View.VISIBLE : View.GONE);
        return v;
    }
}
