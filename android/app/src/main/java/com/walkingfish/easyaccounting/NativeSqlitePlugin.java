package com.walkingfish.easyaccounting;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteProgram;
import android.database.sqlite.SQLiteStatement;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * NativeSqlitePlugin — 輕鬆記帳 Android 原生 SQLite 儲存插件
 *
 * 設計重點：
 * 1. 零第三方相依：直接使用 Android 內建 SQLiteOpenHelper（相容 minSdk 23 ~ targetSdk 35）。
 * 2. 啟用 WAL（Write-Ahead Logging）+ busy_timeout=5000，於 onConfigure 統一設定。
 * 3. 單執行緒 FIFO ExecutorService：所有讀寫與交易皆在背景執行緒依序執行，避免阻塞 UI，
 *    並支援 beginTransaction / commitTransaction / rollbackTransaction 真正 ACID 交易。
 * 4. 查詢改用 rawQueryWithFactory + SQLiteProgram 型別綁定，徹底消除 rawQuery(String[]) 遇 null 崩潰。
 * 5. 提供 writeFileBlob / readFileBlob / deleteFileBlob 將大附件存於 filesDir/jijun_files/，
 *    完全避開 Android CursorWindow 2 MB 單列上限。
 * 6. App 進入背景（handleOnPause）時自動觸發 TRUNCATE WAL checkpoint，確保單一 .db 檔可安全備份。
 */
@CapacitorPlugin(name = "NativeSqlite")
public class NativeSqlitePlugin extends Plugin {
    private static final String TAG = "NativeSqlite";
    private static final int DB_HELPER_VERSION = 1;
    private static final double JS_MAX_SAFE_INTEGER = 9007199254740991.0; // 2^53 - 1
    private static final String BLOB_SUBDIR = "jijun_files";
    private static final long MAX_BLOB_BYTES = 20L * 1024L * 1024L; // 20 MB 防 OOM 上限

    private final ExecutorService dbExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean destroyed = new AtomicBoolean(false);
    private SQLiteOpenHelper dbHelper;
    private SQLiteDatabase database;
    private String currentDbName;

    private void submitTask(PluginCall call, Runnable task) {
        if (destroyed.get() || dbExecutor.isShutdown()) {
            if (call != null) {
                call.reject("NativeSqlitePlugin is shutting down");
            }
            return;
        }
        try {
            dbExecutor.execute(task);
        } catch (RejectedExecutionException e) {
            if (call != null) {
                call.reject("NativeSqlitePlugin executor unavailable: " + e.getMessage());
            }
        }
    }

    @PluginMethod
    public void open(PluginCall call) {
        final String requestedName = call.getString("dbName", "EasyAccountingDB");
        final String safeFileName = sanitizeDbFileName(requestedName);

        submitTask(call, () -> {
            try {
                if (database != null && database.isOpen() && safeFileName.equals(currentDbName)) {
                    if (database.inTransaction()) {
                        Log.w(TAG, "Detected dangling SQLite transaction on reopen; rolling back");
                        while (database.inTransaction()) {
                            database.endTransaction();
                        }
                    }
                    JSObject res = new JSObject();
                    res.put("ok", true);
                    res.put("dbName", safeFileName);
                    res.put("dbPath", database.getPath());
                    res.put("sqliteVersion", querySqliteVersion(database));
                    call.resolve(res);
                    return;
                }

                closeInternal();

                Context ctx = getContext().getApplicationContext();
                dbHelper = new SQLiteOpenHelper(ctx, safeFileName, null, DB_HELPER_VERSION) {
                    @Override
                    public void onConfigure(SQLiteDatabase db) {
                        super.onConfigure(db);
                        db.enableWriteAheadLogging();
                        execPragma(db, "PRAGMA synchronous = NORMAL");
                        execPragma(db, "PRAGMA busy_timeout = 5000");
                    }

                    @Override
                    public void onCreate(SQLiteDatabase db) {
                        ensureSystemTables(db);
                    }

                    @Override
                    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
                        ensureSystemTables(db);
                    }
                };
                dbHelper.setWriteAheadLoggingEnabled(true);

                database = dbHelper.getWritableDatabase();
                currentDbName = safeFileName;
                ensureSystemTables(database);

                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("dbName", safeFileName);
                res.put("dbPath", database.getPath());
                res.put("sqliteVersion", querySqliteVersion(database));
                Log.i(TAG, "Opened native SQLite DB: " + database.getPath());
                call.resolve(res);
            } catch (Exception e) {
                closeInternal();
                Log.e(TAG, "Failed to open SQLite DB", e);
                call.reject("Failed to open SQLite DB: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        submitTask(call, () -> {
            try {
                closeInternal();
                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to close SQLite DB: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void beginTransaction(PluginCall call) {
        submitTask(call, () -> {
            try {
                SQLiteDatabase db = requireOpenDb();
                db.beginTransactionNonExclusive();
                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "beginTransaction failed", e);
                call.reject("beginTransaction failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void commitTransaction(PluginCall call) {
        submitTask(call, () -> {
            try {
                SQLiteDatabase db = requireOpenDb();
                if (db.inTransaction()) {
                    db.setTransactionSuccessful();
                    db.endTransaction();
                }
                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "commitTransaction failed", e);
                call.reject("commitTransaction failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void rollbackTransaction(PluginCall call) {
        submitTask(call, () -> {
            try {
                SQLiteDatabase db = requireOpenDb();
                if (db.inTransaction()) {
                    db.endTransaction();
                }
                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "rollbackTransaction failed", e);
                call.reject("rollbackTransaction failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void run(PluginCall call) {
        final String sql = call.getString("sql");
        if (sql == null || sql.trim().isEmpty()) {
            call.reject("Missing sql parameter");
            return;
        }
        final JSArray params = call.getArray("params", new JSArray());

        submitTask(call, () -> {
            try {
                SQLiteDatabase db = requireOpenDb();
                JSObject result = executeSingleWrite(db, sql, params);
                call.resolve(result);
            } catch (Exception e) {
                Log.e(TAG, "SQL run failed: " + sql, e);
                call.reject("SQL run failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void query(PluginCall call) {
        final String sql = call.getString("sql");
        if (sql == null || sql.trim().isEmpty()) {
            call.reject("Missing sql parameter");
            return;
        }
        final JSArray params = call.getArray("params", new JSArray());

        submitTask(call, () -> {
            Cursor cursor = null;
            try {
                SQLiteDatabase db = requireOpenDb();
                // 使用 rawQueryWithFactory + SQLiteProgram 綁定原生型別與 NULL，
                // 避免 Android rawQuery(sql, String[]) 遇 null 拋 IllegalArgumentException
                cursor = db.rawQueryWithFactory(
                        (sqLiteDb, masterQuery, editTable, query) -> {
                            try {
                                bindParams(query, params);
                            } catch (JSONException e) {
                                throw new RuntimeException(e);
                            }
                            return new SQLiteCursor(masterQuery, editTable, query);
                        },
                        sql,
                        null,
                        null
                );
                JSArray rows = cursorToJsArray(cursor);
                JSObject res = new JSObject();
                res.put("rows", rows);
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "SQL query failed: " + sql, e);
                call.reject("SQL query failed: " + e.getMessage(), e);
            } finally {
                if (cursor != null) {
                    cursor.close();
                }
            }
        });
    }

    @PluginMethod
    public void executeBatch(PluginCall call) {
        final JSArray statements = call.getArray("statements");
        if (statements == null) {
            call.reject("Missing statements parameter");
            return;
        }

        submitTask(call, () -> {
            SQLiteDatabase db;
            try {
                db = requireOpenDb();
            } catch (Exception e) {
                call.reject(e.getMessage(), e);
                return;
            }

            JSArray results = new JSArray();
            db.beginTransactionNonExclusive();
            try {
                for (int i = 0; i < statements.length(); i++) {
                    JSONObject stmtObj = statements.getJSONObject(i);
                    String sql = stmtObj.optString("sql", "");
                    JSONArray params = stmtObj.optJSONArray("params");
                    if (sql.trim().isEmpty()) {
                        JSObject empty = new JSObject();
                        empty.put("changes", 0);
                        empty.put("lastInsertRowId", -1);
                        results.put(empty);
                        continue;
                    }
                    JSObject res = executeSingleWrite(db, sql, params);
                    results.put(res);
                }
                db.setTransactionSuccessful();
                JSObject out = new JSObject();
                out.put("results", results);
                call.resolve(out);
            } catch (Exception e) {
                Log.e(TAG, "SQL batch failed", e);
                call.reject("SQL batch failed: " + e.getMessage(), e);
            } finally {
                db.endTransaction();
            }
        });
    }

    @PluginMethod
    public void checkpoint(PluginCall call) {
        submitTask(call, () -> {
            try {
                SQLiteDatabase db = requireOpenDb();
                JSObject cp = runWalCheckpoint(db, "TRUNCATE");
                cp.put("ok", true);
                call.resolve(cp);
            } catch (Exception e) {
                call.reject("WAL checkpoint failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void writeFileBlob(PluginCall call) {
        final String fileName = sanitizeBlobFileName(call.getString("fileName"));
        final String base64 = call.getString("base64");
        if (fileName == null || base64 == null) {
            call.reject("Missing fileName or base64");
            return;
        }

        submitTask(call, () -> {
            try {
                // Base64 約為原位元組 4/3 倍，先以字元長度粗篩再精確檢查解碼後位元組數
                if (base64.length() > (MAX_BLOB_BYTES * 4L) / 3L + 64L) {
                    call.reject("Blob exceeds maximum size limit (20 MB)");
                    return;
                }
                File dir = getBlobDir();
                File target = new File(dir, fileName);
                File tmp = new File(dir, fileName + ".tmp");
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (bytes.length > MAX_BLOB_BYTES) {
                    call.reject("Blob exceeds maximum size limit (20 MB)");
                    return;
                }
                boolean written = false;
                try {
                    try (FileOutputStream fos = new FileOutputStream(tmp)) {
                        fos.write(bytes);
                        fos.getFD().sync();
                    }
                    if (!tmp.renameTo(target)) {
                        if (target.exists() && !target.delete()) {
                            throw new IllegalStateException("Failed to replace existing blob file: " + fileName);
                        }
                        if (!tmp.renameTo(target)) {
                            throw new IllegalStateException("Failed to rename temp blob file: " + fileName);
                        }
                    }
                    written = true;
                } finally {
                    if (!written && tmp.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                }
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("fileName", fileName);
                res.put("size", bytes.length);
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "writeFileBlob failed", e);
                call.reject("writeFileBlob failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void readFileBlob(PluginCall call) {
        final String fileName = sanitizeBlobFileName(call.getString("fileName"));
        if (fileName == null) {
            call.reject("Missing fileName");
            return;
        }

        submitTask(call, () -> {
            try {
                File target = new File(getBlobDir(), fileName);
                if (!target.exists()) {
                    JSObject res = new JSObject();
                    res.put("exists", false);
                    res.put("base64", "");
                    call.resolve(res);
                    return;
                }
                if (target.length() > MAX_BLOB_BYTES) {
                    call.reject("Blob exceeds maximum size limit (20 MB)");
                    return;
                }
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buffer = new byte[16384];
                try (FileInputStream fis = new FileInputStream(target)) {
                    int n;
                    while ((n = fis.read(buffer)) != -1) {
                        baos.write(buffer, 0, n);
                    }
                }
                JSObject res = new JSObject();
                res.put("exists", true);
                res.put("base64", Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP));
                call.resolve(res);
            } catch (Exception e) {
                Log.e(TAG, "readFileBlob failed", e);
                call.reject("readFileBlob failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void deleteFileBlob(PluginCall call) {
        final String fileName = sanitizeBlobFileName(call.getString("fileName"));
        if (fileName == null) {
            call.reject("Missing fileName");
            return;
        }

        submitTask(call, () -> {
            try {
                File target = new File(getBlobDir(), fileName);
                boolean deleted = !target.exists() || target.delete();
                JSObject res = new JSObject();
                res.put("ok", deleted);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("deleteFileBlob failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void getStats(PluginCall call) {
        submitTask(call, () -> {
            try {
                SQLiteDatabase db = requireOpenDb();
                File dbFile = new File(db.getPath());
                File walFile = new File(db.getPath() + "-wal");

                JSObject res = new JSObject();
                res.put("dbPath", db.getPath());
                res.put("dbSizeBytes", dbFile.exists() ? dbFile.length() : 0);
                res.put("walSizeBytes", walFile.exists() ? walFile.length() : 0);
                res.put("sqliteVersion", querySqliteVersion(db));

                JSObject tableCounts = new JSObject();
                Cursor c = db.rawQuery(
                        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
                        null
                );
                try {
                    while (c.moveToNext()) {
                        String tbl = c.getString(0);
                        Cursor cnt = db.rawQuery("SELECT COUNT(*) FROM \"" + tbl.replace("\"", "\"\"") + "\"", null);
                        try {
                            if (cnt.moveToFirst()) {
                                tableCounts.put(tbl, cnt.getLong(0));
                            }
                        } finally {
                            cnt.close();
                        }
                    }
                } finally {
                    c.close();
                }
                res.put("tables", tableCounts);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Failed to get stats: " + e.getMessage(), e);
            }
        });
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // App 進入背景時進行 TRUNCATE WAL checkpoint，將所有已提交資料刷進單一 .db 檔供 Auto Backup
        if (destroyed.get() || dbExecutor.isShutdown()) {
            return;
        }
        try {
            dbExecutor.execute(() -> {
                if (database != null && database.isOpen() && !database.inTransaction()) {
                    try {
                        runWalCheckpoint(database, "TRUNCATE");
                    } catch (Exception e) {
                        Log.w(TAG, "Background WAL checkpoint warning: " + e.getMessage());
                    }
                }
            });
        } catch (RejectedExecutionException ignored) {
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        if (!destroyed.compareAndSet(false, true)) {
            return;
        }
        try {
            dbExecutor.execute(this::closeInternal);
        } catch (RejectedExecutionException ignored) {
        }
        dbExecutor.shutdown();
        try {
            if (!dbExecutor.awaitTermination(2, TimeUnit.SECONDS)) {
                Log.w(TAG, "Timed out waiting for SQLite executor shutdown");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    // ─────────────────────── Internal Helpers ───────────────────────

    private SQLiteDatabase requireOpenDb() {
        if (database == null || !database.isOpen()) {
            throw new IllegalStateException("SQLite database is not open. Call open() first.");
        }
        return database;
    }

    private File getBlobDir() {
        File dir = new File(getContext().getApplicationContext().getFilesDir(), BLOB_SUBDIR);
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private void closeInternal() {
        if (database != null) {
            try {
                if (database.isOpen()) {
                    while (database.inTransaction()) {
                        database.endTransaction();
                    }
                    runWalCheckpoint(database, "TRUNCATE");
                    database.close();
                }
            } catch (Exception e) {
                Log.w(TAG, "Error closing database", e);
            }
            database = null;
        }
        if (dbHelper != null) {
            try {
                dbHelper.close();
            } catch (Exception ignored) {
            }
            dbHelper = null;
        }
        currentDbName = null;
    }

    private void ensureSystemTables(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS _meta (key TEXT PRIMARY KEY, value TEXT)");
        db.execSQL("CREATE TABLE IF NOT EXISTS _kv_backup (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)");
    }

    private static String stripLeadingSqlComments(String sql) {
        int i = 0;
        int n = sql.length();
        while (i < n) {
            while (i < n && Character.isWhitespace(sql.charAt(i))) i++;
            if (i + 1 < n && sql.charAt(i) == '-' && sql.charAt(i + 1) == '-') {
                i += 2;
                while (i < n && sql.charAt(i) != '\n') i++;
            } else if (i + 1 < n && sql.charAt(i) == '/' && sql.charAt(i + 1) == '*') {
                int end = sql.indexOf("*/", i + 2);
                if (end < 0) return "";
                i = end + 2;
            } else {
                break;
            }
        }
        return sql.substring(i);
    }

    private JSObject executeSingleWrite(SQLiteDatabase db, String sql, JSONArray params) throws JSONException {
        String trimmed = sql.trim();
        String upper = stripLeadingSqlComments(trimmed).toUpperCase(Locale.ROOT);
        JSObject res = new JSObject();

        if (upper.startsWith("PRAGMA")) {
            execPragma(db, trimmed);
            res.put("changes", 0);
            res.put("lastInsertRowId", -1);
            return res;
        }

        boolean isInsert = upper.startsWith("INSERT") || upper.startsWith("REPLACE");
        boolean isUpdateOrDelete = upper.startsWith("UPDATE") || upper.startsWith("DELETE");

        if (isInsert || isUpdateOrDelete) {
            SQLiteStatement stmt = db.compileStatement(trimmed);
            try {
                bindParams(stmt, params);
                if (isInsert) {
                    long rowId = stmt.executeInsert();
                    res.put("lastInsertRowId", rowId);
                    res.put("changes", rowId == -1 ? 0 : 1);
                } else {
                    int changes = stmt.executeUpdateDelete();
                    res.put("changes", changes);
                    res.put("lastInsertRowId", -1);
                }
            } finally {
                stmt.close();
            }
        } else {
            if (params != null && params.length() > 0) {
                Object[] objArgs = toObjectArgs(params);
                db.execSQL(trimmed, objArgs);
            } else {
                db.execSQL(trimmed);
            }
            res.put("changes", 0);
            res.put("lastInsertRowId", -1);
        }
        return res;
    }

    private void bindParams(SQLiteProgram stmt, JSONArray params) throws JSONException {
        if (params == null) return;
        for (int i = 0; i < params.length(); i++) {
            int idx = i + 1;
            if (params.isNull(i)) {
                stmt.bindNull(idx);
                continue;
            }
            Object val = params.get(i);
            if (val instanceof Boolean) {
                stmt.bindLong(idx, ((Boolean) val) ? 1L : 0L);
            } else if (val instanceof Integer) {
                stmt.bindLong(idx, ((Integer) val).longValue());
            } else if (val instanceof Long) {
                stmt.bindLong(idx, (Long) val);
            } else if (val instanceof Double || val instanceof Float) {
                double d = ((Number) val).doubleValue();
                if (d == Math.rint(d) && !Double.isInfinite(d) && Math.abs(d) <= JS_MAX_SAFE_INTEGER) {
                    stmt.bindLong(idx, (long) d);
                } else {
                    stmt.bindDouble(idx, d);
                }
            } else {
                stmt.bindString(idx, String.valueOf(val));
            }
        }
    }

    private Object[] toObjectArgs(JSONArray params) throws JSONException {
        Object[] args = new Object[params.length()];
        for (int i = 0; i < params.length(); i++) {
            if (params.isNull(i)) {
                args[i] = null;
            } else {
                Object val = params.get(i);
                if (val instanceof Boolean) {
                    args[i] = ((Boolean) val) ? 1 : 0;
                } else {
                    args[i] = val;
                }
            }
        }
        return args;
    }

    private JSArray cursorToJsArray(Cursor cursor) {
        JSArray rows = new JSArray();
        int colCount = cursor.getColumnCount();
        String[] colNames = cursor.getColumnNames();

        while (cursor.moveToNext()) {
            JSObject row = new JSObject();
            for (int i = 0; i < colCount; i++) {
                int type = cursor.getType(i);
                switch (type) {
                    case Cursor.FIELD_TYPE_NULL:
                        row.put(colNames[i], JSONObject.NULL);
                        break;
                    case Cursor.FIELD_TYPE_INTEGER:
                        row.put(colNames[i], cursor.getLong(i));
                        break;
                    case Cursor.FIELD_TYPE_FLOAT:
                        row.put(colNames[i], cursor.getDouble(i));
                        break;
                    case Cursor.FIELD_TYPE_BLOB:
                        byte[] blob = cursor.getBlob(i);
                        row.put(colNames[i], Base64.encodeToString(blob, Base64.NO_WRAP));
                        break;
                    case Cursor.FIELD_TYPE_STRING:
                    default:
                        row.put(colNames[i], cursor.getString(i));
                        break;
                }
            }
            rows.put(row);
        }
        return rows;
    }

    private void execPragma(SQLiteDatabase db, String pragma) {
        Cursor c = db.rawQuery(pragma, null);
        try {
            c.moveToFirst();
        } finally {
            c.close();
        }
    }

    private JSObject runWalCheckpoint(SQLiteDatabase db, String mode) {
        JSObject out = new JSObject();
        Cursor c = db.rawQuery("PRAGMA wal_checkpoint(" + mode + ")", null);
        try {
            if (c.moveToFirst() && c.getColumnCount() >= 3) {
                out.put("busy", c.getInt(0));
                out.put("log", c.getInt(1));
                out.put("checkpointed", c.getInt(2));
            }
        } finally {
            c.close();
        }
        return out;
    }

    private String querySqliteVersion(SQLiteDatabase db) {
        Cursor c = db.rawQuery("SELECT sqlite_version()", null);
        try {
            if (c.moveToFirst()) {
                return c.getString(0);
            }
        } finally {
            c.close();
        }
        return "unknown";
    }

    private String sanitizeDbFileName(String name) {
        String base = (name == null || name.trim().isEmpty()) ? "EasyAccountingDB" : name.trim();
        base = base.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (base.contains("..") || ".".equals(base) || base.isEmpty()) {
            base = "EasyAccountingDB";
        }
        if (!base.endsWith(".db")) {
            base = base + ".db";
        }
        return base;
    }

    private String sanitizeBlobFileName(String name) {
        if (name == null || name.trim().isEmpty()) return null;
        String clean = name.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
        if (clean.contains("..") || ".".equals(clean) || clean.isEmpty()) return null;
        return clean;
    }
}
