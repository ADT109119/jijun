package com.walkingfish.easyaccounting;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 內部非導出（android:exported="false"）廣播接收器，專門處理桌面小工具按鈕與列表點擊事件。
 * App 自行建立的 PendingIntent 經由 Launcher 派發時以本 App 身分執行，可正常觸發本接收器，
 * 同時完全阻隔裝置上其他第三方 App 偽造小工具寫入或狀態切換廣播。
 */
public class WidgetActionReceiver extends BroadcastReceiver {
    private static final ExecutorService SAVE_EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null || intent.getAction() == null) {
            return;
        }

        String action = intent.getAction();
        if (CalendarWidgetProvider.ACTION_PREV_MONTH.equals(action)
                || CalendarWidgetProvider.ACTION_NEXT_MONTH.equals(action)
                || CalendarWidgetProvider.ACTION_RESET_MONTH.equals(action)
                || CalendarWidgetProvider.ACTION_CYCLE_CATEGORY.equals(action)) {
            CalendarWidgetProvider.handleAction(context, intent);
        } else if (QuickKeypadWidgetProvider.ACTION_SAVE.equals(action)) {
            // 離線儲存涉及 JSON 序列化與同步 .commit()，透過 goAsync() 移至背景單執行緒避免阻塞主執行緒或 ANR
            final PendingResult pendingResult = goAsync();
            final Context appContext = context.getApplicationContext();
            final Intent safeIntent = new Intent(intent);
            SAVE_EXECUTOR.execute(() -> {
                try {
                    QuickKeypadWidgetProvider.handleAction(appContext, safeIntent);
                } finally {
                    pendingResult.finish();
                }
            });
        } else if (QuickKeypadWidgetProvider.ACTION_DIGIT.equals(action)
                || QuickKeypadWidgetProvider.ACTION_OP.equals(action)
                || QuickKeypadWidgetProvider.ACTION_DEL.equals(action)
                || QuickKeypadWidgetProvider.ACTION_CLEAR.equals(action)
                || QuickKeypadWidgetProvider.ACTION_TOGGLE_TYPE.equals(action)
                || QuickKeypadWidgetProvider.ACTION_SELECT_CAT.equals(action)
                || QuickKeypadWidgetProvider.ACTION_DATE_PREV.equals(action)
                || QuickKeypadWidgetProvider.ACTION_DATE_NEXT.equals(action)
                || QuickKeypadWidgetProvider.ACTION_DATE_TODAY.equals(action)) {
            QuickKeypadWidgetProvider.handleAction(context, intent);
        }
    }
}
