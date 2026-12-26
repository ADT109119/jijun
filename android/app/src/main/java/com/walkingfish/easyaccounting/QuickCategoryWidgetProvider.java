package com.walkingfish.easyaccounting;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

public class QuickCategoryWidgetProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.shortcut_widget_layout);
        WidgetThemeHelper.Palette p = WidgetThemeHelper.resolve(context);

        WidgetThemeHelper.applyCardBackground(views, R.id.widget_root, p);
        WidgetThemeHelper.applyTintedShape(
                views,
                R.id.widget_shortcut_btn_add,
                R.drawable.widget_chip_pill,
                p.accent,
                R.drawable.widget_chip_pill_accent
        );
        views.setTextColor(R.id.widget_shortcut_btn_add, p.textOnAccent);
        views.setTextColor(R.id.widget_shortcut_title, p.textPrimary);
        views.setInt(R.id.widget_shortcut_divider, "setBackgroundColor", WidgetThemeHelper.withAlpha(p.border, 150));

        int[] labelIds = {
                R.id.widget_shortcut_label_food,
                R.id.widget_shortcut_label_transport,
                R.id.widget_shortcut_label_entertainment,
                R.id.widget_shortcut_label_shopping,
                R.id.widget_shortcut_label_daily
        };
        for (int id : labelIds) {
            views.setTextColor(id, p.textSecondary);
        }

        views.setOnClickPendingIntent(R.id.widget_shortcut_btn_add, getPendingIntent(context, "", 10));
        views.setOnClickPendingIntent(R.id.widget_shortcut_cat_food, getPendingIntent(context, "food", 1));
        views.setOnClickPendingIntent(R.id.widget_shortcut_cat_transport, getPendingIntent(context, "traffic", 2));
        views.setOnClickPendingIntent(R.id.widget_shortcut_cat_entertainment, getPendingIntent(context, "fun", 3));
        views.setOnClickPendingIntent(R.id.widget_shortcut_cat_shopping, getPendingIntent(context, "another", 4));
        views.setOnClickPendingIntent(R.id.widget_shortcut_cat_daily, getPendingIntent(context, "life", 5));

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private PendingIntent getPendingIntent(Context context, String category, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(Intent.ACTION_VIEW);

        String url = "easyaccounting://app/home?widget_action=quick_add";
        if (!category.isEmpty()) {
            url += "&category=" + category;
        }

        intent.setData(Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    public static void triggerUpdate(Context context) {
        int[] ids = AppWidgetManager.getInstance(context).getAppWidgetIds(
            new ComponentName(context, QuickCategoryWidgetProvider.class)
        );
        if (ids == null || ids.length == 0) return;
        Intent intent = new Intent(context, QuickCategoryWidgetProvider.class);
        intent.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        context.sendBroadcast(intent);
    }
}
