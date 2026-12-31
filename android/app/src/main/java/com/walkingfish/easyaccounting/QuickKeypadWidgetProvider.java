package com.walkingfish.easyaccounting;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.widget.RemoteViews;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Date;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * 桌面計算機直接記帳小工具（輕鬆記帳 Wabi-Sabi 風格）
 * - 互動事件皆經由非導出 WidgetActionReceiver 派發並白名單校驗，防外部 App 偽造廣播
 * - 輸入暫存狀態獨立於 WidgetKeypadState SharedPreferences，並依 appWidgetId 隔離多實例，
 *   避免每次按數字重寫整份百 KB 的 calendar_monthly_json
 * - 支援至多兩位小數金額與上限檢查（杜絕 32-bit int 溢位與小數遺失）
 * - 儲存時以 PENDING_LOCK 保護佇列並帶上 activeLedgerUuid，避免跨執行緒遺失與錯帳本
 */
public class QuickKeypadWidgetProvider extends AppWidgetProvider {

    private static final String DATA_PREF_NAME = WidgetStoragePlugin.PREF_NAME;
    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    static final String KEYPAD_PREF_NAME = "WidgetKeypadState";

    private static void postToast(Context context, String message) {
        if (context == null || message == null) return;
        Context appCtx = context.getApplicationContext();
        if (Looper.myLooper() == Looper.getMainLooper()) {
            Toast.makeText(appCtx, message, Toast.LENGTH_SHORT).show();
        } else {
            MAIN_HANDLER.post(() -> Toast.makeText(appCtx, message, Toast.LENGTH_SHORT).show());
        }
    }

    static final String KEY_EXPR = "keypad_expr";
    static final String KEY_TYPE = "keypad_type";
    static final String KEY_CATEGORY = "keypad_category";
    static final String KEY_TARGET_DATE = "keypad_target_date";
    static final String KEY_FEEDBACK = "keypad_feedback";

    private static final double MAX_AMOUNT = 999_999_999.99;
    /** API 31+ 使用 RemoteCollectionItems 同步直推分類清單的上限（避免超過 Binder 1MB 限制） */
    private static final int MAX_INLINE_COLLECTION_ITEMS = 24;

    public static final String ACTION_DIGIT = "com.walkingfish.easyaccounting.KEYPAD_DIGIT";
    public static final String ACTION_OP = "com.walkingfish.easyaccounting.KEYPAD_OP";
    public static final String ACTION_DEL = "com.walkingfish.easyaccounting.KEYPAD_DEL";
    public static final String ACTION_CLEAR = "com.walkingfish.easyaccounting.KEYPAD_CLEAR";
    public static final String ACTION_TOGGLE_TYPE = "com.walkingfish.easyaccounting.KEYPAD_TOGGLE_TYPE";
    public static final String ACTION_SELECT_CAT = "com.walkingfish.easyaccounting.KEYPAD_SELECT_CAT";
    public static final String ACTION_DATE_PREV = "com.walkingfish.easyaccounting.KEYPAD_DATE_PREV";
    public static final String ACTION_DATE_NEXT = "com.walkingfish.easyaccounting.KEYPAD_DATE_NEXT";
    public static final String ACTION_DATE_TODAY = "com.walkingfish.easyaccounting.KEYPAD_DATE_TODAY";
    public static final String ACTION_SAVE = "com.walkingfish.easyaccounting.KEYPAD_SAVE";

    public static final String EXTRA_VALUE = "extra_value";

    private static final Set<String> ALLOWED_DIGITS = new HashSet<>(Arrays.asList(
            "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "."
    ));
    private static final Set<String> ALLOWED_OPS = new HashSet<>(Arrays.asList(
            "+", "-", "*", "/"
    ));

    static String keyFor(int appWidgetId, String baseKey) {
        return appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID
                ? baseKey
                : baseKey + "_" + appWidgetId;
    }

    static String getKeypadString(SharedPreferences keypadPref, int appWidgetId, String baseKey, String defValue) {
        String val = keypadPref.getString(keyFor(appWidgetId, baseKey), null);
        return val != null ? val : defValue;
    }

    static String normalizeCategoryId(List<KeypadCategoryService.CatEntry> cats, String catId) {
        if (cats == null || cats.isEmpty()) {
            return (catId != null && !catId.isEmpty()) ? catId : "food";
        }
        if (catId != null && !catId.isEmpty()) {
            for (KeypadCategoryService.CatEntry c : cats) {
                if (c.id.equals(catId)) return c.id;
            }
        }
        return cats.get(0).id;
    }

    /**
     * 僅由非導出（android:exported="false"）的 WidgetActionReceiver 委派呼叫。
     */
    static void handleAction(Context context, Intent intent) {
        if (context == null || intent == null || intent.getAction() == null) return;

        String action = intent.getAction();
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        int appWidgetId = intent.getIntExtra(
                AppWidgetManager.EXTRA_APPWIDGET_ID,
                AppWidgetManager.INVALID_APPWIDGET_ID
        );
        int[] targetIds;
        if (appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
            targetIds = new int[]{appWidgetId};
        } else {
            targetIds = mgr.getAppWidgetIds(new ComponentName(context, QuickKeypadWidgetProvider.class));
            if (targetIds != null && targetIds.length > 0) {
                appWidgetId = targetIds[0];
            }
        }
        if (targetIds == null || targetIds.length == 0) return;

        SharedPreferences dataPref = context.getSharedPreferences(DATA_PREF_NAME, Context.MODE_PRIVATE);
        SharedPreferences keypadPref = context.getSharedPreferences(KEYPAD_PREF_NAME, Context.MODE_PRIVATE);

        String expr = getKeypadString(keypadPref, appWidgetId, KEY_EXPR, "0");
        if (expr.isEmpty()) expr = "0";
        String type = getKeypadString(keypadPref, appWidgetId, KEY_TYPE, "expense");
        boolean isIncome = "income".equals(type);
        List<KeypadCategoryService.CatEntry> cats = KeypadCategoryService.loadCategoryEntries(dataPref, isIncome);
        String rawCat = getKeypadString(keypadPref, appWidgetId, KEY_CATEGORY, cats.get(0).id);
        String category = normalizeCategoryId(cats, rawCat);
        String storedDate = getKeypadString(keypadPref, appWidgetId, KEY_TARGET_DATE, "");

        if (ACTION_DIGIT.equals(action)) {
            String token = intent.getStringExtra(EXTRA_VALUE);
            if (token != null && ALLOWED_DIGITS.contains(token)) {
                String next = appendToken(expr, token);
                keypadPref.edit()
                        .putString(keyFor(appWidgetId, KEY_EXPR), next)
                        .putString(keyFor(appWidgetId, KEY_FEEDBACK), "")
                        .apply();
            }
            updateWidgetsDirectly(context, mgr, targetIds, false);
        } else if (ACTION_OP.equals(action)) {
            String op = intent.getStringExtra(EXTRA_VALUE);
            if (op != null && ALLOWED_OPS.contains(op)) {
                String next = appendOperator(context, expr, op.charAt(0));
                keypadPref.edit()
                        .putString(keyFor(appWidgetId, KEY_EXPR), next)
                        .putString(keyFor(appWidgetId, KEY_FEEDBACK), "")
                        .apply();
            }
            updateWidgetsDirectly(context, mgr, targetIds, false);
        } else if (ACTION_DEL.equals(action)) {
            String next = expr.length() <= 1 ? "0" : expr.substring(0, expr.length() - 1);
            if (next.isEmpty() || "-".equals(next) || "+".equals(next)) {
                next = "0";
            }
            keypadPref.edit()
                    .putString(keyFor(appWidgetId, KEY_EXPR), next)
                    .putString(keyFor(appWidgetId, KEY_FEEDBACK), "")
                    .apply();
            updateWidgetsDirectly(context, mgr, targetIds, false);
        } else if (ACTION_CLEAR.equals(action)) {
            keypadPref.edit()
                    .putString(keyFor(appWidgetId, KEY_EXPR), "0")
                    .putString(keyFor(appWidgetId, KEY_FEEDBACK), "")
                    .apply();
            updateWidgetsDirectly(context, mgr, targetIds, false);
        } else if (ACTION_TOGGLE_TYPE.equals(action)) {
            String nextType = isIncome ? "expense" : "income";
            List<KeypadCategoryService.CatEntry> nextCats = KeypadCategoryService.loadCategoryEntries(dataPref, !isIncome);
            keypadPref.edit()
                    .putString(keyFor(appWidgetId, KEY_TYPE), nextType)
                    .putString(keyFor(appWidgetId, KEY_CATEGORY), nextCats.get(0).id)
                    .putString(keyFor(appWidgetId, KEY_FEEDBACK), "")
                    .apply();
            updateWidgetsDirectly(context, mgr, targetIds, true);
        } else if (ACTION_SELECT_CAT.equals(action)) {
            String catId = intent.getStringExtra(EXTRA_VALUE);
            if (catId != null && !catId.isEmpty() && isValidCategory(cats, catId)) {
                keypadPref.edit()
                        .putString(keyFor(appWidgetId, KEY_CATEGORY), catId)
                        .putString(keyFor(appWidgetId, KEY_FEEDBACK), "")
                        .apply();
            }
            updateWidgetsDirectly(context, mgr, targetIds, true);
        } else if (ACTION_DATE_PREV.equals(action) || ACTION_DATE_NEXT.equals(action)) {
            Calendar cal = resolveTargetCalendar(storedDate);
            cal.add(Calendar.DAY_OF_MONTH, ACTION_DATE_PREV.equals(action) ? -1 : 1);
            String newDateStr = formatIsoDate(cal);
            String todayStr = formatIsoDate(Calendar.getInstance());
            SharedPreferences.Editor ed = keypadPref.edit()
                    .putString(keyFor(appWidgetId, KEY_FEEDBACK), "");
            if (todayStr.equals(newDateStr)) {
                ed.remove(keyFor(appWidgetId, KEY_TARGET_DATE));
            } else {
                ed.putString(keyFor(appWidgetId, KEY_TARGET_DATE), newDateStr);
            }
            ed.apply();
            updateWidgetsDirectly(context, mgr, targetIds, false);
        } else if (ACTION_DATE_TODAY.equals(action)) {
            keypadPref.edit()
                    .remove(keyFor(appWidgetId, KEY_TARGET_DATE))
                    .putString(keyFor(appWidgetId, KEY_FEEDBACK), "")
                    .apply();
            updateWidgetsDirectly(context, mgr, targetIds, false);
        } else if (ACTION_SAVE.equals(action)) {
            handleSave(context, dataPref, keypadPref, appWidgetId, isIncome, category, expr, storedDate, cats);
        }
    }

    private static boolean isValidCategory(List<KeypadCategoryService.CatEntry> cats, String catId) {
        for (KeypadCategoryService.CatEntry c : cats) {
            if (c.id.equals(catId)) return true;
        }
        return false;
    }

    private static Calendar resolveTargetCalendar(String storedDate) {
        Calendar cal = Calendar.getInstance();
        if (storedDate != null && !storedDate.isEmpty()) {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
                sdf.setLenient(false);
                Date parsed = sdf.parse(storedDate);
                if (parsed != null) {
                    cal.setTime(parsed);
                }
            } catch (ParseException ignored) {}
        }
        return cal;
    }

    private static String formatIsoDate(Calendar cal) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(cal.getTime());
    }

    private static String appendToken(String expr, String token) {
        if (expr.length() + token.length() > 14) return expr;
        int lastOp = lastOperatorIndex(expr);
        String segment = lastOp >= 0 ? expr.substring(lastOp + 1) : expr;

        if (".".equals(token)) {
            if (segment.contains(".")) return expr;
            if (segment.isEmpty()) return expr + "0.";
            return expr + ".";
        }
        if ("0".equals(expr)) {
            return "00".equals(token) ? "0" : token;
        }
        if ("0".equals(segment)) {
            // 運算符後輸入單獨 0 再輸入數字時，避免出現 5+03
            if ("00".equals(token) || "0".equals(token)) return expr;
            return expr.substring(0, expr.length() - 1) + token;
        }
        if (lastOp == expr.length() - 1) {
            return "00".equals(token) ? expr + "0" : expr + token;
        }
        return expr + token;
    }

    private static String appendOperator(Context context, String expr, char op) {
        if (expr.isEmpty()) return "0";
        char last = expr.charAt(expr.length() - 1);
        if (isOp(last)) {
            if (expr.length() == 1) return "0";
            return expr.substring(0, expr.length() - 1) + op;
        }
        if (lastOperatorIndex(expr) > 0) {
            double val = evaluateExpression(expr);
            if (Double.isNaN(val) || Double.isInfinite(val)) {
                Toast.makeText(context, "計算結果無效", Toast.LENGTH_SHORT).show();
                return "0";
            }
            if (Math.abs(val) > MAX_AMOUNT) {
                Toast.makeText(context, "金額超出上限", Toast.LENGTH_SHORT).show();
                return expr;
            }
            return formatCalcNumber(val) + op;
        }
        return expr + op;
    }

    private static boolean isOp(char c) {
        return c == '+' || c == '-' || c == '*' || c == '/';
    }

    private static int lastOperatorIndex(String expr) {
        for (int i = expr.length() - 1; i >= 1; i--) {
            if (isOp(expr.charAt(i))) return i;
        }
        return -1;
    }

    private static double evaluateExpression(String expr) {
        try {
            String cleaned = expr.trim();
            while (!cleaned.isEmpty() && isOp(cleaned.charAt(cleaned.length() - 1))) {
                cleaned = cleaned.substring(0, cleaned.length() - 1);
            }
            if (cleaned.isEmpty()) return 0;
            int opIdx = lastOperatorIndex(cleaned);
            if (opIdx <= 0) {
                return Double.parseDouble(cleaned);
            }
            double a = Double.parseDouble(cleaned.substring(0, opIdx));
            double b = Double.parseDouble(cleaned.substring(opIdx + 1));
            char op = cleaned.charAt(opIdx);
            switch (op) {
                case '+': return a + b;
                case '-': return a - b;
                case '*': return a * b;
                case '/': return b == 0.0 ? Double.NaN : a / b;
                default: return a;
            }
        } catch (Exception e) {
            return Double.NaN;
        }
    }

    private static String formatCalcNumber(double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) return "0";
        long rounded = Math.round(v);
        if (Math.abs(v - rounded) < 0.0001) {
            return String.valueOf(rounded);
        }
        return String.format(Locale.US, "%.2f", v).replaceAll("0+$", "").replaceAll("\\.$", "");
    }

    private static String formatDisplayExpr(String expr) {
        String pretty = expr.replace('*', '×').replace('/', '÷').replace('-', '−');
        return "$" + pretty;
    }

    private static void handleSave(
            Context context,
            SharedPreferences dataPref,
            SharedPreferences keypadPref,
            int appWidgetId,
            boolean isIncome,
            String category,
            String expr,
            String storedDate,
            List<KeypadCategoryService.CatEntry> cats
    ) {
        double rawVal = evaluateExpression(expr);
        if (Double.isNaN(rawVal) || Double.isInfinite(rawVal)) {
            String msg = expr.contains("/") ? "算式無效（無法除以零）" : "算式格式無效";
            postToast(context, msg);
            return;
        }

        long valCents = Math.round(rawVal * 100.0);
        double amountVal = valCents / 100.0;

        if (valCents <= 0L) {
            postToast(context, "請先輸入有效金額");
            return;
        }
        if (amountVal > MAX_AMOUNT) {
            postToast(context, "金額超出上限");
            return;
        }

        String normalizedCat = normalizeCategoryId(cats, category);
        String catName = resolveCategoryName(cats, normalizedCat);

        Calendar targetCal = resolveTargetCalendar(storedDate);
        String targetDateStr = formatIsoDate(targetCal);
        String ymKey = new SimpleDateFormat("yyyy-MM", Locale.US).format(targetCal.getTime());
        String dayKey = String.valueOf(targetCal.get(Calendar.DAY_OF_MONTH));

        Calendar todayCal = Calendar.getInstance();
        String todayDateStr = formatIsoDate(todayCal);
        String todayYmKey = new SimpleDateFormat("yyyy-MM", Locale.US).format(todayCal.getTime());
        boolean isToday = todayDateStr.equals(targetDateStr);
        boolean isCurrentMonth = todayYmKey.equals(ymKey);

        try {
            String formattedAmount = WidgetThemeHelper.formatCurrencyFromCents(valCents);
            String feedback = "✓ " + catName + " " + formattedAmount;

            synchronized (WidgetStoragePlugin.PENDING_LOCK) {
                String pendingRaw = dataPref.getString(WidgetStoragePlugin.KEY_PENDING_RECORDS, "[]");
                JSONArray pending = new JSONArray(pendingRaw != null && !pendingRaw.isEmpty() ? pendingRaw : "[]");
                JSONObject rec = new JSONObject();
                rec.put("uuid", UUID.randomUUID().toString());
                rec.put("type", isIncome ? "income" : "expense");
                rec.put("category", normalizedCat);
                if (valCents % 100L == 0L) {
                    rec.put("amount", valCents / 100L);
                } else {
                    rec.put("amount", amountVal);
                }
                rec.put("date", targetDateStr);
                rec.put("description", "");
                rec.put("createdAt", System.currentTimeMillis());
                String activeLedgerUuid = dataPref.getString(WidgetStoragePlugin.KEY_ACTIVE_LEDGER_UUID, "");
                if (activeLedgerUuid != null && !activeLedgerUuid.isEmpty()) {
                    rec.put("ledgerUuid", activeLedgerUuid);
                }
                pending.put(rec);

                // 跨日/跨月檢查：僅在紀錄屬於當前日/月時才疊加舊值，否則自 0 起算避免混入昨日或上月金額
                String savedTodayDate = dataPref.getString(WidgetStoragePlugin.KEY_TODAY_EXPENSE_DATE, "");
                long todayExpCents = todayDateStr.equals(savedTodayDate)
                        ? dataPref.getLong(WidgetStoragePlugin.KEY_TODAY_EXPENSE_CENTS, 0L)
                        : 0L;
                if (!isIncome && isToday) {
                    todayExpCents += valCents;
                }

                String savedMonthYm = dataPref.getString(WidgetStoragePlugin.KEY_MONTH_BALANCE_YM, "");
                long monthBalCents = todayYmKey.equals(savedMonthYm)
                        ? dataPref.getLong(WidgetStoragePlugin.KEY_MONTH_BALANCE_CENTS, 0L)
                        : 0L;
                if (isCurrentMonth) {
                    monthBalCents += isIncome ? valCents : -valCents;
                }

                JSONObject monthlyRoot = new JSONObject(dataPref.getString("calendar_monthly_json", "{}"));
                JSONObject monthObj = monthlyRoot.optJSONObject(ymKey);
                if (monthObj == null) {
                    monthObj = new JSONObject();
                    monthObj.put("i", 0.0);
                    monthObj.put("e", 0.0);
                    monthObj.put("id", 0);
                    monthObj.put("ed", 0);
                    monthObj.put("cats", new JSONArray());
                    monthObj.put("d", new JSONObject());
                    monthlyRoot.put(ymKey, monthObj);
                }

                JSONArray catsArr = monthObj.optJSONArray("cats");
                if (catsArr == null) {
                    catsArr = new JSONArray();
                    monthObj.put("cats", catsArr);
                }
                boolean hasCat = false;
                for (int i = 0; i < catsArr.length(); i++) {
                    JSONObject c = catsArr.optJSONObject(i);
                    if (c != null && normalizedCat.equals(c.optString("id", ""))) {
                        hasCat = true;
                        break;
                    }
                }
                if (!hasCat) {
                    JSONObject cObj = new JSONObject();
                    cObj.put("id", normalizedCat);
                    cObj.put("n", catName);
                    catsArr.put(cObj);
                }

                JSONObject daysObj = monthObj.optJSONObject("d");
                if (daysObj == null) {
                    daysObj = new JSONObject();
                    monthObj.put("d", daysObj);
                }
                JSONObject dayObj = daysObj.optJSONObject(dayKey);
                if (dayObj == null) {
                    dayObj = new JSONObject();
                    dayObj.put("i", 0.0);
                    dayObj.put("e", 0.0);
                    dayObj.put("c", catName);
                    dayObj.put("k", new JSONObject());
                    daysObj.put(dayKey, dayObj);
                }
                JSONObject kMap = dayObj.optJSONObject("k");
                if (kMap == null) {
                    kMap = new JSONObject();
                    dayObj.put("k", kMap);
                }
                JSONObject kc = kMap.optJSONObject(normalizedCat);
                if (kc == null) {
                    kc = new JSONObject();
                    kc.put("n", catName);
                    kc.put("i", 0.0);
                    kc.put("e", 0.0);
                    kMap.put(normalizedCat, kc);
                }

                if (isIncome) {
                    double prevDayInc = dayObj.optDouble("i", 0.0);
                    dayObj.put("i", roundTwoDecimals(prevDayInc + amountVal));
                    kc.put("i", roundTwoDecimals(kc.optDouble("i", 0.0) + amountVal));
                    if (prevDayInc <= 0.0) monthObj.put("id", monthObj.optInt("id", 0) + 1);
                    monthObj.put("i", roundTwoDecimals(monthObj.optDouble("i", 0.0) + amountVal));
                } else {
                    double prevDayExp = dayObj.optDouble("e", 0.0);
                    dayObj.put("e", roundTwoDecimals(prevDayExp + amountVal));
                    kc.put("e", roundTwoDecimals(kc.optDouble("e", 0.0) + amountVal));
                    if (prevDayExp <= 0.0) monthObj.put("ed", monthObj.optInt("ed", 0) + 1);
                    monthObj.put("e", roundTwoDecimals(monthObj.optDouble("e", 0.0) + amountVal));
                }

                // 依當日各類別總額最高者決定代表類別（與 JS 端 buildCalendarMonthlySummary 一致）
                String topCatName = catName;
                double topCatSum = -1.0;
                Iterator<String> keys = kMap.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    JSONObject item = kMap.optJSONObject(k);
                    if (item != null) {
                        double sum = item.optDouble("i", 0.0) + item.optDouble("e", 0.0);
                        if (sum > topCatSum) {
                            topCatSum = sum;
                            topCatName = item.optString("n", topCatName);
                        }
                    }
                }
                dayObj.put("c", topCatName);

                long newMonthBalCents = Math.round((monthObj.optDouble("i", 0.0) - monthObj.optDouble("e", 0.0)) * 100.0);
                monthObj.put("b", WidgetThemeHelper.formatSignedCurrencyFromCents(newMonthBalCents));

                dataPref.edit()
                        .putString(WidgetStoragePlugin.KEY_PENDING_RECORDS, pending.toString())
                        .putLong(WidgetStoragePlugin.KEY_TODAY_EXPENSE_CENTS, todayExpCents)
                        .putString(WidgetStoragePlugin.KEY_TODAY_EXPENSE_DATE, todayDateStr)
                        .putString("today_expense", WidgetThemeHelper.formatCurrencyFromCents(todayExpCents))
                        .putLong(WidgetStoragePlugin.KEY_MONTH_BALANCE_CENTS, monthBalCents)
                        .putString(WidgetStoragePlugin.KEY_MONTH_BALANCE_YM, todayYmKey)
                        .putString("month_balance", WidgetThemeHelper.formatSignedCurrencyFromCents(monthBalCents))
                        .putString("calendar_monthly_json", monthlyRoot.toString())
                        .commit();
            }

            keypadPref.edit()
                    .putString(keyFor(appWidgetId, KEY_EXPR), "0")
                    .putString(keyFor(appWidgetId, KEY_CATEGORY), normalizedCat)
                    .putString(keyFor(appWidgetId, KEY_FEEDBACK), feedback)
                    .apply();

            postToast(context, "已記帳：" + catName + " " + formattedAmount);
            WidgetStoragePlugin.triggerAllWidgets(context, false);
        } catch (Exception e) {
            postToast(context, "記帳失敗，請稍後再試");
        }
    }

    private static double roundTwoDecimals(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        SharedPreferences.Editor editor = context.getSharedPreferences(KEYPAD_PREF_NAME, Context.MODE_PRIVATE).edit();
        for (int id : appWidgetIds) {
            editor.remove(keyFor(id, KEY_EXPR))
                    .remove(keyFor(id, KEY_TYPE))
                    .remove(keyFor(id, KEY_CATEGORY))
                    .remove(keyFor(id, KEY_TARGET_DATE))
                    .remove(keyFor(id, KEY_FEEDBACK));
        }
        editor.apply();
    }

    private static void updateWidgetsDirectly(
            Context context,
            AppWidgetManager mgr,
            int[] ids,
            boolean refreshList
    ) {
        boolean anyUsedServiceAdapter = false;
        for (int id : ids) {
            boolean usedInline = updateAppWidget(context, mgr, id);
            if (!usedInline) {
                anyUsedServiceAdapter = true;
            }
        }
        if (refreshList && anyUsedServiceAdapter) {
            mgr.notifyAppWidgetViewDataChanged(ids, R.id.keypad_cat_list);
        }
    }

    /**
     * 更新小工具畫面。
     * @return true 表示分類清單已透過 API 31+ RemoteCollectionItems 同步原子更新（不需再呼叫 notifyAppWidgetViewDataChanged）
     */
    private static boolean updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        SharedPreferences dataPref = context.getSharedPreferences(DATA_PREF_NAME, Context.MODE_PRIVATE);
        SharedPreferences keypadPref = context.getSharedPreferences(KEYPAD_PREF_NAME, Context.MODE_PRIVATE);

        String expr = getKeypadString(keypadPref, appWidgetId, KEY_EXPR, "0");
        if (expr.isEmpty()) expr = "0";
        String type = getKeypadString(keypadPref, appWidgetId, KEY_TYPE, "expense");
        boolean isIncome = "income".equals(type);
        List<KeypadCategoryService.CatEntry> cats = KeypadCategoryService.loadCategoryEntries(dataPref, isIncome);
        String rawCat = getKeypadString(keypadPref, appWidgetId, KEY_CATEGORY, cats.get(0).id);
        String selectedCat = normalizeCategoryId(cats, rawCat);
        String storedDate = getKeypadString(keypadPref, appWidgetId, KEY_TARGET_DATE, "");
        String feedback = getKeypadString(keypadPref, appWidgetId, KEY_FEEDBACK, "");

        WidgetThemeHelper.Palette p = WidgetThemeHelper.resolve(context);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.keypad_widget_layout);

        int panelFallback = p.isDark ? R.drawable.widget_panel_bg_dark : R.drawable.widget_panel_bg_light;
        int keyFallback = p.isDark ? R.drawable.widget_key_pill_dark : R.drawable.widget_key_pill_light;
        int opKeyFallback = p.isDark ? R.drawable.widget_op_key_pill_dark : R.drawable.widget_op_key_pill_light;

        // 主卡片與內嵌面板高解析向量圓角
        WidgetThemeHelper.applyCardBackground(views, R.id.widget_root, p);
        WidgetThemeHelper.applyTintedShape(views, R.id.keypad_display_box, R.drawable.widget_panel_bg, p.panelBg, panelFallback);
        WidgetThemeHelper.applyTintedShape(views, R.id.keypad_cat_rail, R.drawable.widget_panel_bg, p.panelBg, panelFallback);
        WidgetThemeHelper.applyTintedShape(views, R.id.keypad_date_bar, R.drawable.widget_panel_bg, p.panelBg, panelFallback);

        // 頂部：支出/收入切換（自動依背景亮度選用高對比文字）
        int typeBgColor = isIncome ? p.income : p.expense;
        int typeFallback = isIncome ? R.drawable.widget_panel_bg_income : R.drawable.widget_panel_bg_expense;
        int typeTextColor = WidgetThemeHelper.isLightColor(typeBgColor) ? Color.parseColor("#FF111827") : Color.WHITE;
        views.setTextViewText(R.id.keypad_btn_type, isIncome ? "收入" : "支出");
        WidgetThemeHelper.applyTintedShape(views, R.id.keypad_btn_type, R.drawable.widget_panel_bg, typeBgColor, typeFallback);
        views.setTextColor(R.id.keypad_btn_type, typeTextColor);
        views.setOnClickPendingIntent(R.id.keypad_btn_type, buildBroadcast(context, appWidgetId, ACTION_TOGGLE_TYPE, null, 0));

        // 金額顯示與狀態
        views.setTextViewText(R.id.keypad_amount_display, formatDisplayExpr(expr));
        views.setTextColor(R.id.keypad_amount_display, isIncome ? p.income : p.textPrimary);

        String statusStr = !feedback.isEmpty()
                ? feedback
                : resolveCategoryName(cats, selectedCat);
        views.setTextViewText(R.id.keypad_status_text, statusStr);
        views.setTextColor(R.id.keypad_status_text, !feedback.isEmpty() ? p.income : p.textSecondary);

        // 綁定左側可滑動分類縮圖 ListView：
        // API 31+ 使用 RemoteCollectionItems 同步內嵌清單，與頂部支出/收入按鈕及狀態列在同一幀原子刷新，
        // 避免 RemoteViewsService + notifyAppWidgetViewDataChanged 與 updateAppWidget 競態導致點擊後無立即反應
        boolean usedInlineCollection = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && cats.size() <= MAX_INLINE_COLLECTION_ITEMS) {
            RemoteViews.RemoteCollectionItems.Builder itemsBuilder =
                    new RemoteViews.RemoteCollectionItems.Builder()
                            .setHasStableIds(true)
                            .setViewTypeCount(1);
            Set<Long> usedIds = new HashSet<>();
            long typeOffset = isIncome ? (1L << 33) : 0L;
            for (int i = 0; i < cats.size(); i++) {
                KeypadCategoryService.CatEntry entry = cats.get(i);
                long itemId = typeOffset | (((long) entry.id.hashCode()) & 0xFFFFFFFFL);
                while (!usedIds.add(itemId)) {
                    itemId++;
                }
                RemoteViews itemRv = KeypadCategoryService.buildCategoryItemView(
                        context, appWidgetId, entry, entry.id.equals(selectedCat), p
                );
                itemsBuilder.addItem(itemId, itemRv);
            }
            views.setRemoteAdapter(R.id.keypad_cat_list, itemsBuilder.build());
            usedInlineCollection = true;
        } else {
            Intent serviceIntent = new Intent(context, KeypadCategoryService.class);
            serviceIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
            serviceIntent.setData(Uri.parse(serviceIntent.toUri(Intent.URI_INTENT_SCHEME)));
            views.setRemoteAdapter(R.id.keypad_cat_list, serviceIntent);
        }

        Intent itemClickTemplate = new Intent(context, WidgetActionReceiver.class);
        itemClickTemplate.setAction(ACTION_SELECT_CAT);
        itemClickTemplate.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        int templateFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            templateFlags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent itemTemplatePending = PendingIntent.getBroadcast(
                context,
                requestCodeFor(appWidgetId, 99),
                itemClickTemplate,
                templateFlags
        );
        views.setPendingIntentTemplate(R.id.keypad_cat_list, itemTemplatePending);

        // 日期切換列
        Calendar targetCal = resolveTargetCalendar(storedDate);
        Calendar todayCal = Calendar.getInstance();
        String targetIso = formatIsoDate(targetCal);
        String todayIso = formatIsoDate(todayCal);
        Calendar yestCal = (Calendar) todayCal.clone();
        yestCal.add(Calendar.DAY_OF_MONTH, -1);
        Calendar tomCal = (Calendar) todayCal.clone();
        tomCal.add(Calendar.DAY_OF_MONTH, 1);

        String dateFmt = new SimpleDateFormat("yyyy/MM/dd", Locale.US).format(targetCal.getTime());
        String prefix = todayIso.equals(targetIso)
                ? "今日 "
                : (formatIsoDate(yestCal).equals(targetIso)
                    ? "昨日 "
                    : (formatIsoDate(tomCal).equals(targetIso) ? "明日 " : ""));
        views.setTextViewText(R.id.keypad_date_text, prefix + dateFmt);
        views.setTextColor(R.id.keypad_date_text, p.textPrimary);
        views.setTextColor(R.id.keypad_date_prev, p.textSecondary);
        views.setTextColor(R.id.keypad_date_next, p.textSecondary);
        views.setOnClickPendingIntent(R.id.keypad_date_prev, buildBroadcast(context, appWidgetId, ACTION_DATE_PREV, null, 3));
        views.setOnClickPendingIntent(R.id.keypad_date_text, buildBroadcast(context, appWidgetId, ACTION_DATE_TODAY, null, 4));
        views.setOnClickPendingIntent(R.id.keypad_date_next, buildBroadcast(context, appWidgetId, ACTION_DATE_NEXT, null, 5));

        // 數字鍵 (0-9, 00, .)
        int[] numIds = {
                R.id.keypad_btn_0, R.id.keypad_btn_1, R.id.keypad_btn_2, R.id.keypad_btn_3,
                R.id.keypad_btn_4, R.id.keypad_btn_5, R.id.keypad_btn_6, R.id.keypad_btn_7,
                R.id.keypad_btn_8, R.id.keypad_btn_9
        };
        for (int i = 0; i < numIds.length; i++) {
            WidgetThemeHelper.applyTintedShape(views, numIds[i], R.drawable.widget_key_pill, p.keyBg, keyFallback);
            views.setTextColor(numIds[i], p.textPrimary);
            views.setOnClickPendingIntent(numIds[i], buildBroadcast(context, appWidgetId, ACTION_DIGIT, String.valueOf(i), 20 + i));
        }

        WidgetThemeHelper.applyTintedShape(views, R.id.keypad_btn_00, R.drawable.widget_key_pill, p.keyBg, keyFallback);
        views.setTextColor(R.id.keypad_btn_00, p.textPrimary);
        views.setOnClickPendingIntent(R.id.keypad_btn_00, buildBroadcast(context, appWidgetId, ACTION_DIGIT, "00", 30));

        WidgetThemeHelper.applyTintedShape(views, R.id.keypad_btn_dot, R.drawable.widget_key_pill, p.keyBg, keyFallback);
        views.setTextColor(R.id.keypad_btn_dot, p.textPrimary);
        views.setOnClickPendingIntent(R.id.keypad_btn_dot, buildBroadcast(context, appWidgetId, ACTION_DIGIT, ".", 31));

        // 運算鍵與功能鍵 (÷, ×, +, −, AC, ←)
        int[] opViewIds = {R.id.keypad_btn_div, R.id.keypad_btn_mul, R.id.keypad_btn_add, R.id.keypad_btn_sub};
        String[] opTokens = {"/", "*", "+", "-"};
        for (int i = 0; i < opViewIds.length; i++) {
            WidgetThemeHelper.applyTintedShape(views, opViewIds[i], R.drawable.widget_key_pill, p.opKeyBg, opKeyFallback);
            views.setTextColor(opViewIds[i], p.opKeyText);
            views.setOnClickPendingIntent(opViewIds[i], buildBroadcast(context, appWidgetId, ACTION_OP, opTokens[i], 40 + i));
        }

        WidgetThemeHelper.applyTintedShape(views, R.id.keypad_btn_clear, R.drawable.widget_key_pill, p.opKeyBg, opKeyFallback);
        views.setTextColor(R.id.keypad_btn_clear, p.expense);
        views.setOnClickPendingIntent(R.id.keypad_btn_clear, buildBroadcast(context, appWidgetId, ACTION_CLEAR, null, 45));

        WidgetThemeHelper.applyTintedShape(views, R.id.keypad_btn_del, R.drawable.widget_key_pill, p.opKeyBg, opKeyFallback);
        views.setTextColor(R.id.keypad_btn_del, p.opKeyText);
        views.setOnClickPendingIntent(R.id.keypad_btn_del, buildBroadcast(context, appWidgetId, ACTION_DEL, null, 46));

        // OK 儲存鍵（直跨兩列）
        WidgetThemeHelper.applyTintedShape(views, R.id.keypad_btn_save, R.drawable.widget_key_pill, p.accent, R.drawable.widget_key_pill_accent);
        views.setTextColor(R.id.keypad_btn_save, p.textOnAccent);
        views.setOnClickPendingIntent(R.id.keypad_btn_save, buildBroadcast(context, appWidgetId, ACTION_SAVE, null, 47));

        appWidgetManager.updateAppWidget(appWidgetId, views);
        return usedInlineCollection;
    }

    private static int requestCodeFor(int appWidgetId, int slot) {
        return appWidgetId * 100 + slot;
    }

    private static PendingIntent buildBroadcast(Context context, int appWidgetId, String action, String value, int slot) {
        Intent intent = new Intent(context, WidgetActionReceiver.class);
        intent.setAction(action);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        if (value != null) {
            intent.putExtra(EXTRA_VALUE, value);
        }
        return PendingIntent.getBroadcast(
                context,
                requestCodeFor(appWidgetId, slot),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static String resolveCategoryName(List<KeypadCategoryService.CatEntry> cats, String catId) {
        for (KeypadCategoryService.CatEntry item : cats) {
            if (item.id.equals(catId)) return item.name;
        }
        return cats.isEmpty() ? "其他" : cats.get(0).name;
    }

    public static void triggerUpdate(Context context) {
        triggerUpdate(context, true);
    }

    public static void triggerUpdate(Context context, boolean refreshList) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(context, QuickKeypadWidgetProvider.class));
        if (ids == null || ids.length == 0) return;

        updateWidgetsDirectly(context, mgr, ids, refreshList);
    }
}
