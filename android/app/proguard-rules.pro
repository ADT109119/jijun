# Chart.js
-keep class org.knowm.xchart.** { *; }
-dontwarn org.knowm.xchart.**

# IndexedDB / IDB
-keep class idb.** { *; }

# Capacitor
-keep class com.getcapacitor.** { *; }
-keep interface com.getcapacitor.** { *; }

# AdMob & WebView Native UI Engine (Native Ads)
-keep class com.google.android.gms.ads.** { *; }
-keep class com.google.android.gms.common.** { *; }
-keep class io.github.webview_native_ui.** { *; }

# Widget & Native Plugins
-keep class com.walkingfish.easyaccounting.** { *; }

# JavaScript interface (WebView JS bridge)
-keepclassmembers class com.getcapacitor.BridgeActivity {
    <methods>;
}

# 保留所有 CapacitorPlugin 類別與 PluginMethod 註解的方法
-keepattributes RuntimeVisibleAnnotations
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public *;
}
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
}

# 保留 SourceFile 和 LineNumberTable 以便除錯
-keepattributes SourceFile,LineNumberTable
