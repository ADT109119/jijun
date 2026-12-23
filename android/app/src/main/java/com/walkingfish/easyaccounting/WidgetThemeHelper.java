package com.walkingfish.easyaccounting;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.widget.RemoteViews;
import java.text.NumberFormat;
import java.util.Locale;

/**
 * 統一管理所有桌面小工具的向量圓角背景、動態主題配色與金額格式化（跟隨系統 / 亮色 / 暗色 / App 自訂主題）。
 * - API 31+ 使用向量 XML shape + setBackgroundTintList 動態著色；
 * - API 24–30 使用對應亮/暗/強調色圓角向量 drawable，確保全版本保留圓角外觀不退化成直角色塊。
 */
public final class WidgetThemeHelper {
    public static final String PREF_NAME = "WidgetData";

    public static final class Palette {
        public final boolean isDark;
        public final int cardBg;
        public final int panelBg;
        public final int keyBg;
        public final int opKeyBg;
        public final int keyActiveBg;
        public final int border;
        public final int primary;
        public final int accent;
        public final int textPrimary;
        public final int textSecondary;
        public final int textOnAccent;
        public final int opKeyText;
        public final int expense;
        public final int income;
        public final int todayHighlight;

        public Palette(
                boolean isDark,
                int cardBg,
                int panelBg,
                int keyBg,
                int opKeyBg,
                int keyActiveBg,
                int border,
                int primary,
                int accent,
                int textPrimary,
                int textSecondary,
                int textOnAccent,
                int opKeyText,
                int expense,
                int income,
                int todayHighlight
        ) {
            this.isDark = isDark;
            this.cardBg = cardBg;
            this.panelBg = panelBg;
            this.keyBg = keyBg;
            this.opKeyBg = opKeyBg;
            this.keyActiveBg = keyActiveBg;
            this.border = border;
            this.primary = primary;
            this.accent = accent;
            this.textPrimary = textPrimary;
            this.textSecondary = textSecondary;
            this.textOnAccent = textOnAccent;
            this.opKeyText = opKeyText;
            this.expense = expense;
            this.income = income;
            this.todayHighlight = todayHighlight;
        }
    }

    private WidgetThemeHelper() {}

    public static Palette resolve(Context context) {
        SharedPreferences pref = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
        String mode = pref.getString("theme_mode", "system");
        if (mode == null || mode.isEmpty()) {
            mode = "system";
        }

        boolean systemDark = (context.getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;

        if ("system".equals(mode)) {
            return systemDark ? buildDarkDefaults() : buildLightDefaults();
        }
        if ("light".equals(mode)) {
            return buildLightDefaults();
        }
        if ("dark".equals(mode)) {
            return buildDarkDefaults();
        }

        // custom 主題：套用 App 同步過來的 --theme-* 色票
        boolean isDark = pref.getBoolean("theme_is_dark", systemDark);
        Palette fallback = isDark ? buildDarkDefaults() : buildLightDefaults();

        int bg = parseColor(pref.getString("theme_bg", null), fallback.cardBg);
        int surface = parseColor(pref.getString("theme_surface", null), fallback.panelBg);
        int primary = parseColor(pref.getString("theme_primary", null), fallback.primary);
        int accent = parseColor(pref.getString("theme_accent", null), fallback.accent);
        int textPrimary = parseColor(pref.getString("theme_text_primary", null), fallback.textPrimary);
        int textSecondary = parseColor(pref.getString("theme_text_secondary", null), fallback.textSecondary);
        int expense = parseColor(pref.getString("theme_expense", null), fallback.expense);
        int income = parseColor(pref.getString("theme_income", null), fallback.income);
        int border = parseColor(pref.getString("theme_border", null), fallback.border);

        int cardBg = withAlpha(bg, isDark ? 242 : 248);
        int panelBg = surface;
        int keyBg = surface;
        int opKeyBg = blend(primary, surface, isDark ? 0.55f : 0.78f);
        int textOnAccent = isLightColor(accent) ? Color.parseColor("#FF1E293B") : Color.WHITE;
        int opKeyText = isLightColor(opKeyBg)
                ? (isLightColor(primary) ? textPrimary : primary)
                : Color.WHITE;

        return new Palette(
                isDark,
                cardBg,
                panelBg,
                keyBg,
                opKeyBg,
                accent,
                withAlpha(border, 200),
                primary,
                accent,
                textPrimary,
                textSecondary,
                textOnAccent,
                opKeyText,
                expense,
                income,
                accent
        );
    }

    private static Palette buildLightDefaults() {
        // Wabi-Sabi 亮色系統（對應輕鬆記帳主色系 #F5F5F3 / #FFFFFF / #334A52 / #D9A76A）
        return new Palette(
                false,
                Color.parseColor("#F7F5F5F3"), // 溫潤米白主卡片
                Color.parseColor("#FFFFFFFF"), // 純白輸入框與分類欄
                Color.parseColor("#FFFFFFFF"), // 乾淨數字鍵
                Color.parseColor("#FFE4ECEF"), // 柔和青灰運算鍵
                Color.parseColor("#FFD9A76A"), // 暖沙金強調色
                Color.parseColor("#FFDDE3EA"),
                Color.parseColor("#FF334A52"),
                Color.parseColor("#FFD9A76A"),
                Color.parseColor("#FF2D3748"),
                Color.parseColor("#FF64748B"),
                Color.parseColor("#FF1E293B"), // 深岩灰字配暖沙金，達 WCAG AA 高對比
                Color.parseColor("#FF334A52"),
                Color.parseColor("#FFC5534B"),
                Color.parseColor("#FF4A8B5C"),
                Color.parseColor("#FF2563EB")
        );
    }

    private static Palette buildDarkDefaults() {
        // Wabi-Sabi 暗色系統（#0F172A / #1E293B / #334155 / #D9A76A）
        return new Palette(
                true,
                Color.parseColor("#F2141E30"), // 深石板藍主卡片
                Color.parseColor("#FF1E293B"), // 卡片內嵌面板
                Color.parseColor("#FF263347"), // 數字鍵
                Color.parseColor("#FF334155"), // 運算鍵
                Color.parseColor("#FFD9A76A"), // 暖沙金強調色
                Color.parseColor("#FF334155"),
                Color.parseColor("#FFF8FAFC"),
                Color.parseColor("#FFD9A76A"),
                Color.parseColor("#FFF8FAFC"),
                Color.parseColor("#FF94A3B8"),
                Color.parseColor("#FF111827"),
                Color.parseColor("#FFE2E8F0"),
                Color.parseColor("#FFF87171"),
                Color.parseColor("#FF34D399"),
                Color.parseColor("#FF60A5FA")
        );
    }

    /**
     * 套用高解析度向量圓角卡片背景（無位圖拉伸）
     */
    public static void applyCardBackground(RemoteViews views, int viewId, Palette p) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            views.setInt(viewId, "setBackgroundResource", R.drawable.widget_card_bg);
            views.setColorStateList(viewId, "setBackgroundTintList", ColorStateList.valueOf(p.cardBg));
        } else {
            views.setInt(viewId, "setBackgroundResource",
                    p.isDark ? R.drawable.widget_card_bg_dark : R.drawable.widget_card_bg_light);
        }
    }

    /**
     * 套用高解析度向量圓角膠囊/按鈕背景：
     * - API 31+：使用白色 shape drawable + setBackgroundTintList 精準套色
     * - API 24–30：使用預定義的圓角 fallback drawable，避免 setBackgroundColor 破壞圓角形狀
     */
    public static void applyTintedShape(
            RemoteViews views,
            int viewId,
            int drawableRes,
            int color,
            int fallbackDrawableRes
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            views.setInt(viewId, "setBackgroundResource", drawableRes);
            views.setColorStateList(viewId, "setBackgroundTintList", ColorStateList.valueOf(color));
        } else {
            views.setInt(viewId, "setBackgroundResource", fallbackDrawableRes);
        }
    }

    /**
     * 向後相容重載：依目標色明暗自動挑選預設圓角備援 drawable
     */
    public static void applyTintedShape(RemoteViews views, int viewId, int drawableRes, int color) {
        int fallbackRes = isLightColor(color)
                ? R.drawable.widget_chip_pill_light
                : R.drawable.widget_chip_pill_dark;
        applyTintedShape(views, viewId, drawableRes, color, fallbackRes);
    }

    /**
     * 依「分」（1/100 元）格式化貨幣（整數不顯示小數點，小數最多顯示 2 位）
     */
    public static String formatCurrencyFromCents(long cents) {
        long absCents = Math.abs(cents);
        NumberFormat nf = NumberFormat.getNumberInstance(Locale.US);
        if (absCents % 100L == 0L) {
            nf.setMaximumFractionDigits(0);
            nf.setMinimumFractionDigits(0);
            return "$" + nf.format(absCents / 100L);
        }
        nf.setMaximumFractionDigits(2);
        nf.setMinimumFractionDigits(0);
        return "$" + nf.format(absCents / 100.0);
    }

    public static String formatSignedCurrencyFromCents(long cents) {
        return (cents >= 0L ? "+" : "-") + formatCurrencyFromCents(cents);
    }

    private static int parseColor(String hex, int fallback) {
        if (hex == null || hex.trim().isEmpty()) return fallback;
        try {
            return Color.parseColor(hex.trim());
        } catch (IllegalArgumentException e) {
            return fallback;
        }
    }

    public static int withAlpha(int color, int alpha) {
        return Color.argb(Math.max(0, Math.min(255, alpha)), Color.red(color), Color.green(color), Color.blue(color));
    }

    private static int blend(int c1, int c2, float ratio) {
        float inv = 1f - ratio;
        int r = Math.round(Color.red(c1) * inv + Color.red(c2) * ratio);
        int g = Math.round(Color.green(c1) * inv + Color.green(c2) * ratio);
        int b = Math.round(Color.blue(c1) * inv + Color.blue(c2) * ratio);
        return Color.rgb(r, g, b);
    }

    public static boolean isLightColor(int color) {
        double lum = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) / 255.0;
        return lum > 0.58;
    }
}
