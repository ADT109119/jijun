package com.walkingfish.easyaccounting;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;

public class EasyAccountingWidgetProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        SharedPreferences sharedPref = context.getSharedPreferences(WidgetStoragePlugin.PREF_NAME, Context.MODE_PRIVATE);
        Calendar now = Calendar.getInstance();
        String todayStr = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(now.getTime());
        String currentYm = new SimpleDateFormat("yyyy-MM", Locale.US).format(now.getTime());

        String savedTodayDate = sharedPref.getString(WidgetStoragePlugin.KEY_TODAY_EXPENSE_DATE, "");
        String savedMonthYm = sharedPref.getString(WidgetStoragePlugin.KEY_MONTH_BALANCE_YM, "");

        String todayExpense = (savedTodayDate == null || savedTodayDate.isEmpty() || todayStr.equals(savedTodayDate))
                ? sharedPref.getString("today_expense", "$0")
                : "$0";
        String monthBalance = (savedMonthYm == null || savedMonthYm.isEmpty() || currentYm.equals(savedMonthYm))
                ? sharedPref.getString("month_balance", "$0")
                : "$0";
        String budgetProgressText = sharedPref.getString("budget_progress_text", "無預算限制");
        int budgetProgressVal = sharedPref.getInt("budget_progress_val", 0);
        String categoryBudgetStatus = sharedPref.getString("category_budget_status", "");

        if (todayExpense == null) todayExpense = "$0";
        if (monthBalance == null) monthBalance = "$0";
        if (budgetProgressText == null) budgetProgressText = "無預算限制";

        WidgetThemeHelper.Palette p = WidgetThemeHelper.resolve(context);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_layout);
        WidgetThemeHelper.applyCardBackground(views, R.id.widget_root, p);
        views.setTextColor(R.id.widget_app_title, p.textPrimary);
        views.setTextColor(R.id.widget_label_today, p.textSecondary);
        views.setTextColor(R.id.widget_label_month, p.textSecondary);
        views.setTextColor(R.id.widget_budget_progress, p.textSecondary);
        views.setTextColor(R.id.widget_today_expense, p.expense);
        views.setTextColor(R.id.widget_month_balance, monthBalance.startsWith("-") ? p.expense : p.income);

        views.setTextViewText(R.id.widget_today_expense, todayExpense);
        views.setTextViewText(R.id.widget_month_balance, monthBalance);
        views.setTextViewText(R.id.widget_budget_progress, budgetProgressText);
        views.setProgressBar(R.id.widget_progress_bar, 100, budgetProgressVal, false);

        int[] catIds = {R.id.widget_cat_budget_1, R.id.widget_cat_budget_2, R.id.widget_cat_budget_3};
        if (categoryBudgetStatus == null || categoryBudgetStatus.trim().isEmpty()) {
            for (int id : catIds) {
                views.setViewVisibility(id, View.GONE);
            }
        } else {
            String[] lines = categoryBudgetStatus.split("\n", 3);
            boolean hasOverBudget = categoryBudgetStatus.contains("超支") || categoryBudgetStatus.contains("⚠️");
            int textColor = hasOverBudget ? p.expense : p.textSecondary;
            for (int i = 0; i < catIds.length; i++) {
                if (i < lines.length && !lines[i].trim().isEmpty()) {
                    views.setViewVisibility(catIds[i], View.VISIBLE);
                    views.setTextViewText(catIds[i], lines[i].trim());
                    views.setTextColor(catIds[i], textColor);
                } else {
                    views.setViewVisibility(catIds[i], View.GONE);
                }
            }
        }

        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(Intent.ACTION_VIEW);
        intent.setData(Uri.parse("easyaccounting://app/home?widget_action=quick_add"));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_btn_quick_add, pendingIntent);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    public static void triggerUpdate(Context context) {
        int[] ids = AppWidgetManager.getInstance(context).getAppWidgetIds(
            new ComponentName(context, EasyAccountingWidgetProvider.class)
        );
        if (ids == null || ids.length == 0) return;
        Intent intent = new Intent(context, EasyAccountingWidgetProvider.class);
        intent.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        context.sendBroadcast(intent);
    }
}
