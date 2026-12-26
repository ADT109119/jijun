package com.walkingfish.easyaccounting;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.view.View;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;

/**
 * 行事曆金流檢視 Widget — 支援上下切換月份、點擊標題回到本月（自動恢復跨月跟隨）、
 * 類別篩選、自適應高度與週數折疊、每日類別與金額顯示、向量圓角與主題同步。
 */
public class CalendarWidgetProvider extends AppWidgetProvider {

    private static final String PREF_NAME = WidgetStoragePlugin.PREF_NAME;
    public static final String ACTION_PREV_MONTH = "com.walkingfish.easyaccounting.CAL_PREV_MONTH";
    public static final String ACTION_NEXT_MONTH = "com.walkingfish.easyaccounting.CAL_NEXT_MONTH";
    public static final String ACTION_RESET_MONTH = "com.walkingfish.easyaccounting.CAL_RESET_MONTH";
    public static final String ACTION_CYCLE_CATEGORY = "com.walkingfish.easyaccounting.CAL_CYCLE_CATEGORY";

    /**
     * 僅由非導出（android:exported="false"）的 WidgetActionReceiver 委派呼叫，
     * 避免第三方 App 偽造廣播修改小工具檢視狀態。
     */
    static void handleAction(Context context, Intent intent) {
        if (context == null || intent == null || intent.getAction() == null) return;

        String action = intent.getAction();
        int appWidgetId = intent.getIntExtra(
                AppWidgetManager.EXTRA_APPWIDGET_ID,
                AppWidgetManager.INVALID_APPWIDGET_ID
        );
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return;

        SharedPreferences pref = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        Calendar now = Calendar.getInstance();
        int todayYear = now.get(Calendar.YEAR);
        int todayMonth = now.get(Calendar.MONTH) + 1;
        int year = pref.getInt("cal_year_" + appWidgetId, todayYear);
        int month = pref.getInt("cal_month_" + appWidgetId, todayMonth);

        if (ACTION_CYCLE_CATEGORY.equals(action)) {
            String ymKey = String.format(Locale.US, "%04d-%02d", year, month);
            List<String> catIds = getMonthCategoryIds(pref, ymKey);
            String currentCat = pref.getString("cal_cat_" + appWidgetId, "");
            String nextCat = "";
            if (!catIds.isEmpty()) {
                if (currentCat == null || currentCat.isEmpty()) {
                    nextCat = catIds.get(0);
                } else {
                    int idx = catIds.indexOf(currentCat);
                    if (idx < 0) {
                        // 原篩選類別已無紀錄：畫面已回退為「全部」，本次點擊直接切至第 1 個類別
                        nextCat = catIds.get(0);
                    } else if (idx + 1 < catIds.size()) {
                        nextCat = catIds.get(idx + 1);
                    } else {
                        nextCat = ""; // 回到「全部」
                    }
                }
            }
            pref.edit().putString("cal_cat_" + appWidgetId, nextCat).apply();
        } else {
            SharedPreferences.Editor editor = pref.edit();
            if (ACTION_RESET_MONTH.equals(action)) {
                // 移除固定年月，讓跨入下個月時能自動跟隨系統當月
                editor.remove("cal_year_" + appWidgetId)
                        .remove("cal_month_" + appWidgetId)
                        .putString("cal_cat_" + appWidgetId, "");
            } else {
                Calendar cal = Calendar.getInstance();
                cal.set(year, month - 1, 1);
                cal.add(Calendar.MONTH, ACTION_PREV_MONTH.equals(action) ? -1 : 1);
                year = cal.get(Calendar.YEAR);
                month = cal.get(Calendar.MONTH) + 1;
                if (year == todayYear && month == todayMonth) {
                    editor.remove("cal_year_" + appWidgetId)
                            .remove("cal_month_" + appWidgetId);
                } else {
                    editor.putInt("cal_year_" + appWidgetId, year)
                            .putInt("cal_month_" + appWidgetId, month);
                }
                editor.putString("cal_cat_" + appWidgetId, "");
            }
            editor.apply();
        }

        updateAppWidget(context, AppWidgetManager.getInstance(context), appWidgetId);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(
            Context context,
            AppWidgetManager appWidgetManager,
            int appWidgetId,
            Bundle newOptions
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions);
        updateAppWidget(context, appWidgetManager, appWidgetId);
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        SharedPreferences.Editor editor = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE).edit();
        for (int id : appWidgetIds) {
            editor.remove("cal_year_" + id);
            editor.remove("cal_month_" + id);
            editor.remove("cal_cat_" + id);
        }
        editor.apply();
    }

    private static List<String> getMonthCategoryIds(SharedPreferences pref, String ymKey) {
        List<String> list = new ArrayList<>();
        try {
            JSONObject root = new JSONObject(pref.getString("calendar_monthly_json", "{}"));
            JSONObject monthObj = root.optJSONObject(ymKey);
            if (monthObj != null) {
                JSONArray cats = monthObj.optJSONArray("cats");
                if (cats != null) {
                    for (int i = 0; i < cats.length(); i++) {
                        JSONObject c = cats.optJSONObject(i);
                        if (c != null) {
                            String id = c.optString("id", "");
                            if (!id.isEmpty()) list.add(id);
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        return list;
    }

    private static void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        SharedPreferences pref = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        WidgetThemeHelper.Palette p = WidgetThemeHelper.resolve(context);

        Calendar now = Calendar.getInstance();
        int todayYear = now.get(Calendar.YEAR);
        int todayMonth = now.get(Calendar.MONTH) + 1;
        int todayDay = now.get(Calendar.DAY_OF_MONTH);

        int displayYear = pref.getInt("cal_year_" + appWidgetId, todayYear);
        int displayMonth = pref.getInt("cal_month_" + appWidgetId, todayMonth);
        String filterCatId = pref.getString("cal_cat_" + appWidgetId, "");
        if (filterCatId == null) filterCatId = "";

        String ymKey = String.format(Locale.US, "%04d-%02d", displayYear, displayMonth);
        String monthLabel = displayYear + " 年 " + displayMonth + " 月";

        JSONObject monthObj = null;
        try {
            String monthlyJsonStr = pref.getString("calendar_monthly_json", "{}");
            if (monthlyJsonStr != null && !monthlyJsonStr.isEmpty()) {
                JSONObject root = new JSONObject(monthlyJsonStr);
                if (root.has(ymKey)) {
                    monthObj = root.optJSONObject(ymKey);
                }
            }
        } catch (Exception ignored) {}

        // 解析目前篩選的類別名稱
        String filterCatName = "全部";
        if (!filterCatId.isEmpty() && monthObj != null) {
            JSONArray cats = monthObj.optJSONArray("cats");
            boolean found = false;
            if (cats != null) {
                for (int i = 0; i < cats.length(); i++) {
                    JSONObject c = cats.optJSONObject(i);
                    if (c != null && filterCatId.equals(c.optString("id", ""))) {
                        filterCatName = c.optString("n", filterCatId);
                        found = true;
                        break;
                    }
                }
            }
            if (!found) {
                filterCatId = "";
                filterCatName = "全部";
            }
        }

        JSONObject daysObj = monthObj != null ? monthObj.optJSONObject("d") : null;

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.calendar_widget_layout);
        WidgetThemeHelper.applyCardBackground(views, R.id.widget_root, p);

        // 標題與導航按鈕配色
        views.setTextViewText(R.id.cal_widget_month, monthLabel);
        views.setTextColor(R.id.cal_widget_month, p.textPrimary);
        views.setTextColor(R.id.cal_btn_prev, p.textPrimary);
        views.setTextColor(R.id.cal_btn_next, p.textPrimary);

        // 類別篩選膠囊
        boolean isFiltered = !filterCatId.isEmpty();
        views.setTextViewText(R.id.cal_btn_category, truncateLabel(filterCatName, 3) + " ▾");
        int chipFallback = isFiltered
                ? R.drawable.widget_chip_pill_accent
                : (p.isDark ? R.drawable.widget_chip_pill_dark : R.drawable.widget_chip_pill_light);
        WidgetThemeHelper.applyTintedShape(
                views,
                R.id.cal_btn_category,
                R.drawable.widget_chip_pill,
                isFiltered ? p.accent : p.opKeyBg,
                chipFallback
        );
        views.setTextColor(R.id.cal_btn_category, isFiltered ? p.textOnAccent : p.opKeyText);

        // 星期標頭
        int[] weekdayIds = {
                R.id.cal_weekday_0, R.id.cal_weekday_1, R.id.cal_weekday_2, R.id.cal_weekday_3,
                R.id.cal_weekday_4, R.id.cal_weekday_5, R.id.cal_weekday_6
        };
        for (int wid : weekdayIds) {
            views.setTextColor(wid, p.textSecondary);
        }

        // 清空 42 個格子
        for (int i = 0; i < 42; i++) {
            int dayId = getResourceId(context, "cal_day_" + String.format(Locale.US, "%02d", i));
            views.setTextViewText(dayId, "");
            views.setTextColor(dayId, p.textSecondary);
        }

        // 計算該月第一天與天數
        Calendar firstDayCal = Calendar.getInstance();
        firstDayCal.set(displayYear, displayMonth - 1, 1);
        int gridOffset = firstDayCal.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY;
        int daysInMonth = firstDayCal.getActualMaximum(Calendar.DAY_OF_MONTH);
        boolean isCurrentMonth = (displayYear == todayYear && displayMonth == todayMonth);

        // 若當月僅需 5 週（<= 35 格），隱藏第 6 週以釋放垂直空間
        boolean needsSixthRow = (gridOffset + daysInMonth) > 35;
        views.setViewVisibility(R.id.cal_week_5, needsSixthRow ? View.VISIBLE : View.GONE);

        // 依小工具實際高度決定是否顯示第 2 行代表類別（低高度時精簡為「日期 + 金額」避免金額被截斷）
        Bundle options = appWidgetManager.getAppWidgetOptions(appWidgetId);
        int minHeightDp = options != null ? options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) : 0;
        int rowThresholdDp = needsSixthRow ? 245 : 210;
        boolean showCategoryLine = (minHeightDp == 0 || minHeightDp >= rowThresholdDp);

        int incomeDays = 0;
        int expenseDays = 0;
        long totalIncomeCents = 0L;
        long totalExpenseCents = 0L;

        for (int d = 1; d <= daysInMonth; d++) {
            int idx = gridOffset + (d - 1);
            if (idx < 0 || idx >= 42) continue;

            int dayId = getResourceId(context, "cal_day_" + String.format(Locale.US, "%02d", idx));
            boolean isToday = isCurrentMonth && (d == todayDay);

            long dayIncCents = 0L;
            long dayExpCents = 0L;
            String dayCatLabel = "";

            if (daysObj != null && daysObj.has(String.valueOf(d))) {
                JSONObject cell = daysObj.optJSONObject(String.valueOf(d));
                if (cell != null) {
                    if (isFiltered) {
                        JSONObject kMap = cell.optJSONObject("k");
                        if (kMap != null && kMap.has(filterCatId)) {
                            JSONObject kc = kMap.optJSONObject(filterCatId);
                            if (kc != null) {
                                dayIncCents = toCents(kc.optDouble("i", 0.0));
                                dayExpCents = toCents(kc.optDouble("e", 0.0));
                                dayCatLabel = kc.optString("n", filterCatName);
                            }
                        }
                    } else {
                        dayIncCents = toCents(cell.optDouble("i", 0.0));
                        dayExpCents = toCents(cell.optDouble("e", 0.0));
                        dayCatLabel = cell.optString("c", "");
                    }
                }
            }

            if (dayIncCents > 0L) {
                incomeDays++;
                totalIncomeCents += dayIncCents;
            }
            if (dayExpCents > 0L) {
                expenseDays++;
                totalExpenseCents += dayExpCents;
            }

            SpannableStringBuilder sb = new SpannableStringBuilder();
            String numStr = String.valueOf(d);
            sb.append(numStr);
            int dayColor = isToday
                    ? p.todayHighlight
                    : ((dayIncCents > 0L || dayExpCents > 0L) ? p.textPrimary : p.textSecondary);
            sb.setSpan(new ForegroundColorSpan(dayColor), 0, numStr.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            if (isToday) {
                sb.setSpan(new StyleSpan(Typeface.BOLD), 0, numStr.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }

            // 第 2 行（高度充足時）：顯示當日代表類別
            if (showCategoryLine && (dayIncCents > 0L || dayExpCents > 0L) && dayCatLabel != null && !dayCatLabel.isEmpty()) {
                int start = sb.length();
                sb.append("\n").append(truncateLabel(dayCatLabel, 2));
                sb.setSpan(new ForegroundColorSpan(p.accent), start, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                sb.setSpan(new RelativeSizeSpan(0.72f), start, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }

            // 第 3 行（或精簡模式第 2 行）：顯示收支金額
            if (dayExpCents > 0L && dayIncCents == 0L) {
                int start = sb.length();
                sb.append("\n-").append(formatCompactAmount(dayExpCents / 100.0));
                sb.setSpan(new ForegroundColorSpan(p.expense), start, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                sb.setSpan(new RelativeSizeSpan(0.75f), start, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (dayIncCents > 0L && dayExpCents == 0L) {
                int start = sb.length();
                sb.append("\n+").append(formatCompactAmount(dayIncCents / 100.0));
                sb.setSpan(new ForegroundColorSpan(p.income), start, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                sb.setSpan(new RelativeSizeSpan(0.75f), start, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else if (dayIncCents > 0L && dayExpCents > 0L) {
                long netCents = dayIncCents - dayExpCents;
                int start = sb.length();
                sb.append("\n").append(netCents >= 0L ? "+" : "-").append(formatCompactAmount(Math.abs(netCents) / 100.0));
                sb.setSpan(new ForegroundColorSpan(netCents >= 0L ? p.income : p.expense), start, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                sb.setSpan(new RelativeSizeSpan(0.75f), start, sb.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }

            views.setTextViewText(dayId, sb);
        }

        // 月總結行
        long balCents = totalIncomeCents - totalExpenseCents;
        String monthBalance = WidgetThemeHelper.formatSignedCurrencyFromCents(balCents);
        views.setTextViewText(R.id.cal_widget_income, "💰 " + incomeDays + " 天");
        views.setTextViewText(R.id.cal_widget_expense, "🛒 " + expenseDays + " 天");
        views.setTextViewText(R.id.cal_widget_balance, "結餘 " + monthBalance);
        views.setTextColor(R.id.cal_widget_income, p.income);
        views.setTextColor(R.id.cal_widget_expense, p.expense);
        views.setTextColor(R.id.cal_widget_balance, balCents < 0L ? p.expense : p.income);

        // 綁定 < / 月份標題(回本月) / > / 分類篩選（經由內部非導出 WidgetActionReceiver）
        views.setOnClickPendingIntent(R.id.cal_btn_prev, buildActionPendingIntent(context, ACTION_PREV_MONTH, appWidgetId, appWidgetId * 10 + 1));
        views.setOnClickPendingIntent(R.id.cal_widget_month, buildActionPendingIntent(context, ACTION_RESET_MONTH, appWidgetId, appWidgetId * 10 + 2));
        views.setOnClickPendingIntent(R.id.cal_btn_next, buildActionPendingIntent(context, ACTION_NEXT_MONTH, appWidgetId, appWidgetId * 10 + 3));
        views.setOnClickPendingIntent(R.id.cal_btn_category, buildActionPendingIntent(context, ACTION_CYCLE_CATEGORY, appWidgetId, appWidgetId * 10 + 4));

        // 點擊月曆網格開啟 App 並跳到統計頁
        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setAction(Intent.ACTION_VIEW);
        openIntent.setData(Uri.parse("easyaccounting://app/stats"));
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        PendingIntent openPending = PendingIntent.getActivity(
                context,
                appWidgetId + 5000,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.cal_widget_grid, openPending);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private static PendingIntent buildActionPendingIntent(Context context, String action, int appWidgetId, int requestCode) {
        Intent intent = new Intent(context, WidgetActionReceiver.class);
        intent.setAction(action);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        return PendingIntent.getBroadcast(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static long toCents(double val) {
        if (Double.isNaN(val) || Double.isInfinite(val) || val <= 0.0) return 0L;
        return Math.round(val * 100.0);
    }

    private static String truncateLabel(String text, int maxChars) {
        if (text == null) return "";
        String t = text.trim();
        return t.length() <= maxChars ? t : t.substring(0, maxChars);
    }

    private static String formatCompactAmount(double amount) {
        if (amount >= 100000.0) {
            return String.format(Locale.US, "%.0fw", amount / 10000.0);
        }
        if (amount >= 10000.0) {
            return String.format(Locale.US, "%.1fw", amount / 10000.0);
        }
        if (amount >= 1000.0) {
            return String.format(Locale.US, "%.1fk", amount / 1000.0);
        }
        long rounded = Math.round(amount);
        if (Math.abs(amount - rounded) < 0.005) {
            return String.valueOf(rounded);
        }
        return String.format(Locale.US, "%.1f", amount);
    }

    private static int getResourceId(Context context, String name) {
        return context.getResources().getIdentifier(
                name, "id", context.getPackageName()
        );
    }

    public static void triggerUpdate(Context context) {
        int[] ids = AppWidgetManager.getInstance(context).getAppWidgetIds(
                new ComponentName(context, CalendarWidgetProvider.class)
        );
        if (ids == null || ids.length == 0) return;
        Intent intent = new Intent(context, CalendarWidgetProvider.class);
        intent.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        context.sendBroadcast(intent);
    }
}
