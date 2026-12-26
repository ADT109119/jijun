package com.walkingfish.easyaccounting;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;
import java.util.Locale;

public class InvoiceCarrierWidgetProvider extends AppWidgetProvider {
    private static final String TAG = "CarrierWidget";

    private static final String[] CHARACTERS = {
        "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
        "A", "B", "C", "D", "E", "F", "G", "H", "I", "J",
        "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T",
        "U", "V", "W", "X", "Y", "Z",
        "-", ".", " ", "$", "/", "+", "%", "*"
    };

    private static final String[] ENCODINGS = {
        "000110100", "100100001", "001100001", "101100000", "000110001",
        "100110000", "001110000", "000100101", "100100100", "001100100",
        "100001001", "001001001", "101001000", "000011001", "100011000",
        "001011000", "000001101", "100001100", "001001100", "000011100",
        "100000011", "001000011", "101000010", "000010011", "100010010",
        "001010010", "000000111", "100000110", "001000110", "000010110",
        "110000001", "011000001", "111000000", "010010001", "110010000",
        "011010000",
        "010000101", "110000100", "011000100", "010101000", "010100100",
        "010010100", "000101010", "010001100"
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateAppWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private void updateAppWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        SharedPreferences sharedPref = context.getSharedPreferences(WidgetStoragePlugin.PREF_NAME, Context.MODE_PRIVATE);
        String carrierCode = sharedPref.getString("carrier_code", "");
        if (carrierCode == null) carrierCode = "";
        WidgetThemeHelper.Palette p = WidgetThemeHelper.resolve(context);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.carrier_widget_layout);
        WidgetThemeHelper.applyCardBackground(views, R.id.widget_root, p);
        WidgetThemeHelper.applyTintedShape(
                views,
                R.id.widget_carrier_header,
                R.drawable.widget_carrier_header_top,
                p.accent,
                R.drawable.widget_carrier_header_top_accent
        );
        views.setTextColor(R.id.widget_carrier_title, p.textOnAccent);
        views.setTextColor(R.id.widget_barcode_text, p.textPrimary);

        String trimmedCode = carrierCode.trim();
        if (trimmedCode.isEmpty()) {
            views.setTextViewText(R.id.widget_barcode_text, "請在設定頁配置發票載具");
            views.setImageViewBitmap(R.id.widget_barcode_img, null);
            views.setViewVisibility(R.id.widget_barcode_img, View.GONE);
        } else {
            views.setTextViewText(R.id.widget_barcode_text, trimmedCode);
            Bitmap barcodeBmp = generateCode39(trimmedCode);
            if (barcodeBmp != null) {
                views.setViewVisibility(R.id.widget_barcode_img, View.VISIBLE);
                views.setImageViewBitmap(R.id.widget_barcode_img, barcodeBmp);
            } else {
                views.setImageViewBitmap(R.id.widget_barcode_img, null);
                views.setViewVisibility(R.id.widget_barcode_img, View.GONE);
                views.setTextViewText(R.id.widget_barcode_text, "載具格式不支援");
            }
        }

        // 點擊卡片開啟應用程式（方便首次點擊提示文字前往設定發票載具）
        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent launchPi = PendingIntent.getActivity(
                context,
                appWidgetId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_root, launchPi);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private Bitmap generateCode39(String rawCode) {
        try {
            String code = "*" + rawCode.trim().toUpperCase(Locale.US) + "*";
            int length = code.length();

            int narrowWidth = 2;
            int wideWidth = 6;
            int charGap = 2;
            // Code 39 規格要求左右靜區至少為 10 倍窄條寬度，確保超商掃描槍可正確判讀
            int quietZone = narrowWidth * 10;

            int charWidth = (3 * wideWidth) + (6 * narrowWidth);
            int totalWidth = (quietZone * 2) + (length * charWidth) + ((length - 1) * charGap);
            int height = 80;

            Bitmap bitmap = Bitmap.createBitmap(totalWidth, height, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            canvas.drawColor(Color.WHITE);

            Paint paint = new Paint();
            paint.setColor(Color.BLACK);
            paint.setStyle(Paint.Style.FILL);

            int currentX = quietZone;

            for (int i = 0; i < length; i++) {
                char c = code.charAt(i);
                String encoding = getEncoding(c);
                if (encoding == null) {
                    return null;
                }

                for (int element = 0; element < 9; element++) {
                    boolean isBar = (element % 2 == 0);
                    boolean isWide = (encoding.charAt(element) == '1');
                    int elementWidth = isWide ? wideWidth : narrowWidth;

                    if (isBar) {
                        canvas.drawRect(currentX, 0, currentX + elementWidth, height, paint);
                    }
                    currentX += elementWidth;
                }

                currentX += charGap;
            }

            return bitmap;
        } catch (Exception e) {
            Log.e(TAG, "Error generating Code 39 barcode", e);
            return null;
        }
    }

    private String getEncoding(char c) {
        String s = String.valueOf(c);
        for (int i = 0; i < CHARACTERS.length; i++) {
            if (CHARACTERS[i].equals(s)) {
                return ENCODINGS[i];
            }
        }
        return null;
    }

    public static void triggerUpdate(Context context) {
        int[] ids = AppWidgetManager.getInstance(context).getAppWidgetIds(
            new ComponentName(context, InvoiceCarrierWidgetProvider.class)
        );
        if (ids == null || ids.length == 0) return;
        Intent intent = new Intent(context, InvoiceCarrierWidgetProvider.class);
        intent.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        context.sendBroadcast(intent);
    }
}
