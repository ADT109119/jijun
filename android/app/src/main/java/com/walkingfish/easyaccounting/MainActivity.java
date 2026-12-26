package com.walkingfish.easyaccounting;

import android.content.res.Configuration;
import android.os.Bundle;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(WidgetStoragePlugin.class); // 必須在 super.onCreate 之前呼叫以註冊插件
        registerPlugin(NativeSqlitePlugin.class); // 原生 SQLite 持久化儲存插件
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // 系統深淺色切換時立即刷新所有桌面小工具
        WidgetStoragePlugin.triggerAllWidgets(this);
    }
}
