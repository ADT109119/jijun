package com.walkingfish.easyaccounting;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.util.LruCache;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * 提供計算機記帳小工具左側「可手指上下滑動捲動 + 顯示縮圖」的分類清單資料。
 * 直接載入 App 內建的 FontAwesome 6 字型（Solid / Regular / Brands），
 * 並以 LruCache 快取渲染後的圓形彩色縮圖（備援向量圖示同樣繪製成圓形 Bitmap，確保 API 24–35 一致）。
 */
public class KeypadCategoryService extends RemoteViewsService {

    private static volatile boolean fontsLoaded = false;
    private static Typeface faSolid;
    private static Typeface faRegular;
    private static Typeface faBrands;

    private static final LruCache<String, Bitmap> BADGE_CACHE = new LruCache<>(48);

    private static synchronized void ensureFontsLoaded(Context context) {
        if (fontsLoaded) return;
        try {
            AssetManager am = context.getAssets();
            String[] files = am.list("public/assets");
            if (files != null) {
                for (String f : files) {
                    if (f == null || !f.endsWith(".ttf")) continue;
                    if (faSolid == null && f.startsWith("fa-solid-900")) {
                        faSolid = Typeface.createFromAsset(am, "public/assets/" + f);
                    } else if (faRegular == null && f.startsWith("fa-regular-400")) {
                        faRegular = Typeface.createFromAsset(am, "public/assets/" + f);
                    } else if (faBrands == null && f.startsWith("fa-brands-400")) {
                        faBrands = Typeface.createFromAsset(am, "public/assets/" + f);
                    }
                }
            }
            fontsLoaded = true;
        } catch (Exception ignored) {
            // 讀取失敗不鎖死旗標，允許下次重試
        }
    }

    private static Bitmap renderGlyphBadge(Context context, String glyph, String fontStyle, int bgColor) {
        if (glyph == null || glyph.isEmpty()) return null;
        ensureFontsLoaded(context);
        Typeface tf;
        if ("brands".equals(fontStyle)) {
            tf = faBrands != null ? faBrands : faSolid;
        } else if ("regular".equals(fontStyle)) {
            tf = faRegular != null ? faRegular : faSolid;
        } else {
            tf = faSolid;
        }
        if (tf == null) return null;

        float density = context.getResources().getDisplayMetrics().density;
        int sizePx = Math.min(72, Math.max(56, Math.round(24f * density)));
        String cacheKey = "g|" + glyph + "|" + fontStyle + "|" + bgColor + "|" + sizePx;
        synchronized (BADGE_CACHE) {
            Bitmap cached = BADGE_CACHE.get(cacheKey);
            if (cached != null && !cached.isRecycled()) {
                return cached;
            }
        }

        Bitmap bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);

        // 1. 圓形底色
        Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        bgPaint.setStyle(Paint.Style.FILL);
        bgPaint.setColor(bgColor);
        float radius = sizePx / 2f;
        canvas.drawCircle(radius, radius, radius, bgPaint);

        // 2. 光學置中白色 FontAwesome 圖示，並依外框自動縮放防裁切
        Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        textPaint.setTypeface(tf);
        textPaint.setColor(Color.WHITE);
        textPaint.setTextAlign(Paint.Align.LEFT);

        float targetSize = sizePx * 0.50f;
        textPaint.setTextSize(targetSize);
        Rect bounds = new Rect();
        textPaint.getTextBounds(glyph, 0, glyph.length(), bounds);
        float maxBox = sizePx * 0.56f;
        int maxDim = Math.max(bounds.width(), bounds.height());
        if (maxDim > maxBox && maxDim > 0) {
            float scale = maxBox / maxDim;
            textPaint.setTextSize(targetSize * scale);
            textPaint.getTextBounds(glyph, 0, glyph.length(), bounds);
        }

        float x = radius - bounds.width() / 2f - bounds.left;
        float y = radius + bounds.height() / 2f - bounds.bottom;
        canvas.drawText(glyph, x, y, textPaint);

        synchronized (BADGE_CACHE) {
            BADGE_CACHE.put(cacheKey, bmp);
        }
        return bmp;
    }

    /**
     * 備援：將向量圖示繪製到圓形底色 Bitmap 中，確保 API 24–30 也能呈現完整圓形彩色縮圖。
     */
    private static Bitmap renderVectorBadge(Context context, int iconRes, int bgColor) {
        float density = context.getResources().getDisplayMetrics().density;
        int sizePx = Math.min(72, Math.max(56, Math.round(24f * density)));
        String cacheKey = "v|" + iconRes + "|" + bgColor + "|" + sizePx;
        synchronized (BADGE_CACHE) {
            Bitmap cached = BADGE_CACHE.get(cacheKey);
            if (cached != null && !cached.isRecycled()) {
                return cached;
            }
        }

        Drawable drawable = ContextCompat.getDrawable(context, iconRes);
        if (drawable == null) return null;

        Bitmap bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);

        Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        bgPaint.setStyle(Paint.Style.FILL);
        bgPaint.setColor(bgColor);
        float radius = sizePx / 2f;
        canvas.drawCircle(radius, radius, radius, bgPaint);

        int inset = Math.round(sizePx * 0.22f);
        Drawable mutated = drawable.mutate();
        mutated.setBounds(inset, inset, sizePx - inset, sizePx - inset);
        mutated.draw(canvas);

        synchronized (BADGE_CACHE) {
            BADGE_CACHE.put(cacheKey, bmp);
        }
        return bmp;
    }

    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        int appWidgetId = intent != null
                ? intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
                : AppWidgetManager.INVALID_APPWIDGET_ID;
        return new CategoryRemoteViewsFactory(this.getApplicationContext(), appWidgetId);
    }

    static final class CatEntry {
        final String id;
        final String name;
        final String iconClass;
        final int color;
        final String glyph;
        final String fontStyle;

        CatEntry(String id, String name, String iconClass, int color, String glyph, String fontStyle) {
            this.id = id;
            this.name = name;
            this.iconClass = iconClass;
            this.color = color;
            this.glyph = glyph != null ? glyph : "";
            this.fontStyle = fontStyle != null ? fontStyle : "solid";
        }
    }

    private static final class CategoryRemoteViewsFactory implements RemoteViewsFactory {
        private final Context context;
        private final int appWidgetId;
        private volatile List<CatEntry> items = Collections.emptyList();
        private volatile String selectedCatId = "food";
        private volatile WidgetThemeHelper.Palette palette;

        CategoryRemoteViewsFactory(Context context, int appWidgetId) {
            this.context = context;
            this.appWidgetId = appWidgetId;
        }

        @Override
        public void onCreate() {
            reload();
        }

        @Override
        public void onDataSetChanged() {
            reload();
        }

        private void reload() {
            SharedPreferences dataPref = context.getSharedPreferences(WidgetStoragePlugin.PREF_NAME, Context.MODE_PRIVATE);
            SharedPreferences keypadPref = context.getSharedPreferences(QuickKeypadWidgetProvider.KEYPAD_PREF_NAME, Context.MODE_PRIVATE);
            String type = QuickKeypadWidgetProvider.getKeypadString(keypadPref, appWidgetId, QuickKeypadWidgetProvider.KEY_TYPE, "expense");
            boolean isIncome = "income".equals(type);
            List<CatEntry> loaded = loadCategoryEntries(dataPref, isIncome);
            String rawCat = QuickKeypadWidgetProvider.getKeypadString(
                    keypadPref,
                    appWidgetId,
                    QuickKeypadWidgetProvider.KEY_CATEGORY,
                    loaded.isEmpty() ? "food" : loaded.get(0).id
            );
            String normalizedCat = QuickKeypadWidgetProvider.normalizeCategoryId(loaded, rawCat);

            palette = WidgetThemeHelper.resolve(context);
            selectedCatId = normalizedCat;
            items = Collections.unmodifiableList(loaded);
        }

        @Override
        public void onDestroy() {
            items = Collections.emptyList();
        }

        @Override
        public int getCount() {
            return items.size();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            List<CatEntry> snapshot = items;
            if (position < 0 || position >= snapshot.size()) {
                return null;
            }
            CatEntry item = snapshot.get(position);
            WidgetThemeHelper.Palette p = palette != null ? palette : WidgetThemeHelper.resolve(context);
            boolean isSelected = item.id.equals(selectedCatId);
            return buildCategoryItemView(context, appWidgetId, item, isSelected, p);
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }

    /**
     * 建立單一分類列項 RemoteViews（供 API 31+ RemoteCollectionItems 同步直推與 API 24–30 RemoteViewsService 共用）。
     */
    static RemoteViews buildCategoryItemView(
            Context context,
            int appWidgetId,
            CatEntry item,
            boolean isSelected,
            WidgetThemeHelper.Palette p
    ) {
        RemoteViews rv = new RemoteViews(context.getPackageName(), R.layout.keypad_cat_item);
        rv.setTextViewText(R.id.keypad_cat_item_name, truncateName(item.name, 4));

        // 優先使用 FontAwesome 真實字形繪製圓形彩色縮圖；無字形時改以向量圖示繪製圓形 Bitmap
        Bitmap badge = renderGlyphBadge(context, item.glyph, item.fontStyle, item.color);
        if (badge == null) {
            badge = renderVectorBadge(context, resolveIconRes(item.id, item.iconClass), item.color);
        }
        if (badge != null) {
            rv.setInt(R.id.keypad_cat_item_icon, "setBackgroundResource", 0);
            rv.setViewPadding(R.id.keypad_cat_item_icon, 0, 0, 0, 0);
            rv.setImageViewBitmap(R.id.keypad_cat_item_icon, badge);
        } else {
            int pad = Math.round(6f * context.getResources().getDisplayMetrics().density);
            rv.setViewPadding(R.id.keypad_cat_item_icon, pad, pad, pad, pad);
            rv.setImageViewResource(R.id.keypad_cat_item_icon, resolveIconRes(item.id, item.iconClass));
            rv.setInt(R.id.keypad_cat_item_icon, "setBackgroundResource", R.drawable.widget_circle_bg);
        }

        // 選中項目使用主題強調色高亮，未選中項目融入分類欄面板
        int itemBg = isSelected ? p.accent : WidgetThemeHelper.withAlpha(p.keyBg, p.isDark ? 190 : 210);
        int fallbackBg = isSelected
                ? R.drawable.widget_chip_pill_accent
                : (p.isDark ? R.drawable.widget_chip_pill_dark : R.drawable.widget_chip_pill_light);
        WidgetThemeHelper.applyTintedShape(rv, R.id.keypad_cat_item_root, R.drawable.widget_chip_pill, itemBg, fallbackBg);
        rv.setTextColor(R.id.keypad_cat_item_name, isSelected ? p.textOnAccent : p.textPrimary);

        // 填寫點擊事件資料（供 PendingIntentTemplate 接收）
        Intent fillIn = new Intent();
        fillIn.putExtra(QuickKeypadWidgetProvider.EXTRA_VALUE, item.id);
        fillIn.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        rv.setOnClickFillInIntent(R.id.keypad_cat_item_root, fillIn);

        return rv;
    }

    private static String truncateName(String s, int max) {
        if (s == null) return "";
        String t = s.trim();
        return t.length() <= max ? t : t.substring(0, max);
    }

    private static int resolveIconRes(String catId, String iconClass) {
        String ic = iconClass != null ? iconClass.toLowerCase(Locale.US) : "";
        String id = catId != null ? catId.toLowerCase(Locale.US) : "";

        if ("food".equals(id) || ic.contains("utensils") || ic.contains("coffee") || ic.contains("mug") || ic.contains("burger") || ic.contains("pizza")) {
            return R.drawable.ic_cat_food;
        }
        if ("traffic".equals(id) || "transport".equals(id) || ic.contains("car") || ic.contains("bus") || ic.contains("train") || ic.contains("motorcycle") || ic.contains("subway")) {
            return R.drawable.ic_cat_transport;
        }
        if ("fun".equals(id) || "entertainment".equals(id) || ic.contains("gamepad") || ic.contains("film") || ic.contains("music") || ic.contains("ticket")) {
            return R.drawable.ic_cat_entertainment;
        }
        if ("life".equals(id) || "daily".equals(id) || ic.contains("home") || ic.contains("house")) {
            return R.drawable.ic_cat_daily;
        }
        if ("shopping".equals(id) || ic.contains("shopping") || ic.contains("bag") || ic.contains("cart") || ic.contains("store")) {
            return R.drawable.ic_cat_shopping;
        }
        if ("medi".equals(id) || ic.contains("hospital") || ic.contains("medkit") || ic.contains("pills") || ic.contains("heart")) {
            return R.drawable.ic_cat_medi;
        }
        if ("edu".equals(id) || ic.contains("book") || ic.contains("graduation") || ic.contains("school")) {
            return R.drawable.ic_cat_edu;
        }
        if ("salary".equals(id) || ic.contains("money") || ic.contains("dollar") || ic.contains("coins")) {
            return R.drawable.ic_cat_salary;
        }
        if ("bonus".equals(id) || ic.contains("gift") || ic.contains("award") || ic.contains("star")) {
            return R.drawable.ic_cat_bonus;
        }
        if ("pocket".equals(id) || ic.contains("wallet")) {
            return R.drawable.ic_cat_pocket;
        }
        if ("parttime".equals(id) || ic.contains("clock") || ic.contains("briefcase")) {
            return R.drawable.ic_cat_parttime;
        }
        if ("invest".equals(id) || ic.contains("chart") || ic.contains("trending")) {
            return R.drawable.ic_cat_invest;
        }
        if ("interest".equals(id) || ic.contains("university") || ic.contains("landmark") || ic.contains("piggy")) {
            return R.drawable.ic_cat_interest;
        }
        return R.drawable.ic_cat_another;
    }

    static List<CatEntry> loadCategoryEntries(SharedPreferences pref, boolean isIncome) {
        List<CatEntry> result = new ArrayList<>();
        try {
            String json = pref.getString("widget_categories_json", "");
            if (json != null && !json.isEmpty()) {
                JSONObject root = new JSONObject(json);
                JSONArray arr = root.optJSONArray(isIncome ? "income" : "expense");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject o = arr.optJSONObject(i);
                        if (o != null) {
                            String id = o.optString("id", "");
                            String n = o.optString("n", "");
                            String ic = o.optString("ic", "");
                            int color = parseHex(o.optString("c", ""), defaultColorForId(id));
                            String glyph = o.optString("g", "");
                            String fontStyle = o.optString("s", "solid");
                            if (!id.isEmpty() && !n.isEmpty()) {
                                result.add(new CatEntry(id, n, ic, color, glyph, fontStyle));
                            }
                        }
                    }
                }
            }
        } catch (Exception ignored) {}

        if (result.isEmpty()) {
            if (isIncome) {
                result.add(new CatEntry("salary", "薪水", "fas fa-money-bill-wave", Color.parseColor("#16A34A"), "\uf53a", "solid"));
                result.add(new CatEntry("bonus", "獎金", "fas fa-gift", Color.parseColor("#EAB308"), "\uf06b", "solid"));
                result.add(new CatEntry("pocket", "零用錢", "fas fa-wallet", Color.parseColor("#F472B6"), "\uf555", "solid"));
                result.add(new CatEntry("parttime", "兼職", "fas fa-clock", Color.parseColor("#60A5FA"), "\uf017", "solid"));
                result.add(new CatEntry("invest", "投資", "fas fa-chart-line", Color.parseColor("#10B981"), "\uf201", "solid"));
                result.add(new CatEntry("interest", "利息", "fas fa-university", Color.parseColor("#06B6D4"), "\uf19c", "solid"));
                result.add(new CatEntry("another", "其他", "fas fa-box", Color.parseColor("#6B7280"), "\uf466", "solid"));
            } else {
                result.add(new CatEntry("food", "飲食", "fas fa-utensils", Color.parseColor("#EF4444"), "\uf2e7", "solid"));
                result.add(new CatEntry("life", "日常", "fas fa-home", Color.parseColor("#3B82F6"), "\uf015", "solid"));
                result.add(new CatEntry("traffic", "交通", "fas fa-car", Color.parseColor("#22C55E"), "\uf1b9", "solid"));
                result.add(new CatEntry("fun", "娛樂", "fas fa-gamepad", Color.parseColor("#A855F7"), "\uf11b", "solid"));
                result.add(new CatEntry("medi", "醫療", "fas fa-hospital", Color.parseColor("#EC4899"), "\uf0f8", "solid"));
                result.add(new CatEntry("edu", "教育", "fas fa-book", Color.parseColor("#6366F1"), "\uf02d", "solid"));
                result.add(new CatEntry("another", "其他", "fas fa-box", Color.parseColor("#6B7280"), "\uf466", "solid"));
            }
        }
        return result;
    }

    private static int parseHex(String hex, int fallback) {
        if (hex == null || hex.trim().isEmpty()) return fallback;
        try {
            return Color.parseColor(hex.trim());
        } catch (IllegalArgumentException e) {
            return fallback;
        }
    }

    private static int defaultColorForId(String id) {
        if ("food".equals(id)) return Color.parseColor("#EF4444");
        if ("life".equals(id)) return Color.parseColor("#3B82F6");
        if ("traffic".equals(id)) return Color.parseColor("#22C55E");
        if ("fun".equals(id)) return Color.parseColor("#A855F7");
        if ("medi".equals(id)) return Color.parseColor("#EC4899");
        if ("edu".equals(id)) return Color.parseColor("#6366F1");
        if ("salary".equals(id)) return Color.parseColor("#16A34A");
        if ("bonus".equals(id)) return Color.parseColor("#EAB308");
        if ("pocket".equals(id)) return Color.parseColor("#F472B6");
        if ("parttime".equals(id)) return Color.parseColor("#60A5FA");
        if ("invest".equals(id)) return Color.parseColor("#10B981");
        if ("interest".equals(id)) return Color.parseColor("#06B6D4");
        return Color.parseColor("#6B7280");
    }
}
