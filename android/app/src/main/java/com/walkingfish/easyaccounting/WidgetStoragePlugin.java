package com.walkingfish.easyaccounting;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(name = "WidgetStorage")
public class WidgetStoragePlugin extends Plugin {
    private static final String TAG = "WidgetStorage";
    public static final String PREF_NAME = "WidgetData";
    public static final String KEY_PENDING_RECORDS = "pending_widget_records";
    public static final String KEY_TODAY_EXPENSE_CENTS = "today_expense_cents";
    public static final String KEY_TODAY_EXPENSE_DATE = "today_expense_date";
    public static final String KEY_MONTH_BALANCE_CENTS = "month_balance_cents";
    public static final String KEY_MONTH_BALANCE_YM = "month_balance_ym";
    public static final String KEY_ACTIVE_LEDGER_UUID = "active_ledger_uuid";

    /**
     * 跨執行緒鎖：保護 KEY_PENDING_RECORDS 在主執行緒（桌面小工具記帳）與
     * Capacitor 背景執行緒（getPendingRecords / clearPendingRecords）間的讀改寫原子性。
     */
    public static final Object PENDING_LOCK = new Object();

    @PluginMethod
    public void updateWidgetData(PluginCall call) {
        try {
            String todayExpense = call.getString("todayExpense", "$0");
            Double todayExpenseRaw = call.getDouble("todayExpenseRaw", 0.0);
            Double todayExpenseCentsOpt = call.hasOption("todayExpenseCents")
                    ? call.getDouble("todayExpenseCents", 0.0)
                    : null;
            long todayExpenseCents = todayExpenseCentsOpt != null
                    ? Math.round(todayExpenseCentsOpt)
                    : Math.round((todayExpenseRaw != null ? todayExpenseRaw : 0.0) * 100.0);
            String todayExpenseDate = call.getString("todayExpenseDate", "");

            String monthBalance = call.getString("monthBalance", "$0");
            Double monthBalanceRaw = call.getDouble("monthBalanceRaw", 0.0);
            Double monthBalanceCentsOpt = call.hasOption("monthBalanceCents")
                    ? call.getDouble("monthBalanceCents", 0.0)
                    : null;
            long monthBalanceCents = monthBalanceCentsOpt != null
                    ? Math.round(monthBalanceCentsOpt)
                    : Math.round((monthBalanceRaw != null ? monthBalanceRaw : 0.0) * 100.0);
            String monthBalanceYm = call.getString("monthBalanceYm", "");

            String budgetProgressText = call.getString("budgetProgressText", "無預算限制");
            Integer budgetProgressVal = call.getInt("budgetProgressVal", 0);
            String categoryBudgetStatus = call.getString("categoryBudgetStatus", "");
            String carrierCode = call.getString("carrierCode", "");

            SharedPreferences sharedPref = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
            synchronized (PENDING_LOCK) {
                // 若桌面小工具尚有未同步的暫存記帳紀錄，避免以舊的 DB 快照覆蓋小工具剛寫入的樂觀統計與行事曆 JSON
                String pendingRaw = sharedPref.getString(KEY_PENDING_RECORDS, "[]");
                boolean hasPendingRecords = false;
                try {
                    if (pendingRaw != null && !pendingRaw.isEmpty()) {
                        hasPendingRecords = new JSONArray(pendingRaw).length() > 0;
                    }
                } catch (Exception ignored) {}

                SharedPreferences.Editor editor = sharedPref.edit();
                if (!hasPendingRecords) {
                    editor.putString("today_expense", todayExpense);
                    editor.putLong(KEY_TODAY_EXPENSE_CENTS, todayExpenseCents);
                    if (todayExpenseDate != null && !todayExpenseDate.isEmpty()) {
                        editor.putString(KEY_TODAY_EXPENSE_DATE, todayExpenseDate);
                    }
                    editor.putString("month_balance", monthBalance);
                    editor.putLong(KEY_MONTH_BALANCE_CENTS, monthBalanceCents);
                    if (monthBalanceYm != null && !monthBalanceYm.isEmpty()) {
                        editor.putString(KEY_MONTH_BALANCE_YM, monthBalanceYm);
                    }
                    if (call.hasOption("calendarMonthlyJson")) {
                        editor.putString("calendar_monthly_json", call.getString("calendarMonthlyJson", "{}"));
                    }
                }
                editor.putString("budget_progress_text", budgetProgressText);
                editor.putInt("budget_progress_val", budgetProgressVal != null ? budgetProgressVal : 0);
                editor.putString("category_budget_status", categoryBudgetStatus);
                editor.putString("carrier_code", carrierCode);

                if (call.hasOption("activeLedgerUuid")) {
                    editor.putString(KEY_ACTIVE_LEDGER_UUID, call.getString("activeLedgerUuid", ""));
                }
                if (call.hasOption("widgetCategoriesJson")) {
                    editor.putString("widget_categories_json", call.getString("widgetCategoriesJson", "{}"));
                }

                // 主題設定與色票同步
                if (call.hasOption("themeMode")) {
                    editor.putString("theme_mode", call.getString("themeMode", "system"));
                    editor.putBoolean("theme_is_dark", Boolean.TRUE.equals(call.getBoolean("themeIsDark", false)));
                    editor.putString("theme_bg", call.getString("themeBg", ""));
                    editor.putString("theme_surface", call.getString("themeSurface", ""));
                    editor.putString("theme_primary", call.getString("themePrimary", ""));
                    editor.putString("theme_accent", call.getString("themeAccent", ""));
                    editor.putString("theme_text_primary", call.getString("themeTextPrimary", ""));
                    editor.putString("theme_text_secondary", call.getString("themeTextSecondary", ""));
                    editor.putString("theme_expense", call.getString("themeExpense", ""));
                    editor.putString("theme_income", call.getString("themeIncome", ""));
                    editor.putString("theme_border", call.getString("themeBorder", ""));
                }

                editor.apply();
            }

            triggerAllWidgets(getContext(), true);

            Log.d(TAG, "All widgets data saved and update triggered.");
            call.resolve();
        } catch (Exception e) {
            Log.e(TAG, "Failed to update widget data", e);
            call.reject("Failed to update widget data: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getPendingRecords(PluginCall call) {
        try {
            String json;
            synchronized (PENDING_LOCK) {
                SharedPreferences sharedPref = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
                json = sharedPref.getString(KEY_PENDING_RECORDS, "[]");
            }
            JSObject ret = new JSObject();
            ret.put("recordsJson", json != null ? json : "[]");
            call.resolve(ret);
        } catch (Exception e) {
            Log.e(TAG, "Failed to read pending records", e);
            call.reject("Failed to read pending records: " + e.getMessage());
        }
    }

    @PluginMethod
    public void clearPendingRecords(PluginCall call) {
        try {
            String uuidsJson = call.getString("uuidsJson", "[]");
            Set<String> clearSet = new HashSet<>();
            JSONArray arr = new JSONArray(uuidsJson != null ? uuidsJson : "[]");
            for (int i = 0; i < arr.length(); i++) {
                String u = arr.optString(i, "");
                if (!u.isEmpty()) clearSet.add(u);
            }

            // 防呆：空集合不得清空既有待同步紀錄
            if (clearSet.isEmpty()) {
                call.resolve();
                return;
            }

            synchronized (PENDING_LOCK) {
                SharedPreferences sharedPref = getContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
                String existingRaw = sharedPref.getString(KEY_PENDING_RECORDS, "[]");
                JSONArray existing = new JSONArray(existingRaw != null && !existingRaw.isEmpty() ? existingRaw : "[]");
                JSONArray remaining = new JSONArray();
                for (int i = 0; i < existing.length(); i++) {
                    JSONObject item = existing.optJSONObject(i);
                    if (item == null) continue;
                    String uuid = item.optString("uuid", "");
                    if (uuid.isEmpty() || !clearSet.contains(uuid)) {
                        remaining.put(item);
                    }
                }
                sharedPref.edit().putString(KEY_PENDING_RECORDS, remaining.toString()).commit();
            }
            call.resolve();
        } catch (Exception e) {
            Log.e(TAG, "Failed to clear pending records", e);
            call.reject("Failed to clear pending records: " + e.getMessage());
        }
    }

    public static void triggerAllWidgets(Context context) {
        triggerAllWidgets(context, true);
    }

    public static void triggerAllWidgets(Context context, boolean refreshKeypadList) {
        EasyAccountingWidgetProvider.triggerUpdate(context);
        InvoiceCarrierWidgetProvider.triggerUpdate(context);
        QuickCategoryWidgetProvider.triggerUpdate(context);
        CalendarWidgetProvider.triggerUpdate(context);
        QuickKeypadWidgetProvider.triggerUpdate(context, refreshKeypadList);
    }
}
