# 輕鬆記帳 (Easy Accounting) 擴充功能開發指南

歡迎使用輕鬆記帳擴充功能系統！本文件將引導您開發自己的插件，擴充 App 的功能。

## 1. 插件結構

一個標準的插件是一個 `.js` 檔案，必須預設匯出 (`export default`) 一個包含 `meta` 資訊與 `init` 方法的 JavaScript 物件。

```javascript
// my-plugin.js
export default {
    meta: {
        id: 'com.yourname.pluginname', // 唯一識別碼
        name: '插件名稱',
        version: '1.0',
        description: '插件描述',
        author: '作者名稱',
    },
    init(context) {
        // 插件初始化入口
        console.log('Plugin Initialized')
    },
    destroy() {
        // (選填) 插件卸載時清理 DOM、計時器或全域監聽器
    },
}
```

## 2. 插件權限聲明 (New in v2.1.2.2)

為了保護使用者隱私與系統安全，您必須在 `meta` 資訊中明確聲明插件所需要的權限，否則這些功能將在沙盒內遭到阻擋。

```javascript
// my-plugin.js
export default {
    meta: {
        id: 'com.yourname.pluginname',
        name: '插件名稱',
        version: '1.0',
        description: '插件描述',
        author: '作者名稱',
        permissions: ['ui', 'storage', 'data:read'], // 列出需要的權限
    },
    init(context) {
        /* ... */
    },
}
```

### 可用權限列表

未宣告權限時，插件預設只能監聽 `context.events` 基礎事件，若呼叫越權 API，將會拋出 `Permission Denied` 錯誤。

- **`storage`**：允許呼叫 `context.storage.*` 方法，在插件專屬層級讀取與寫入本機資料。
- **`data:read`**：允許呼叫 `context.data` 內的各種讀取 API，如 `getRecords()`, `getDebts()`, `getAccounts()`, `getCategories()`, `getContacts()`。
- **`data:write`**：允許呼叫 `context.data` 內的各種寫入與修改 API，如 `addRecord()`, `addDebt()`, `addContact()`, `updateRecord()`, `updateDebt()`。
- **`ui`**：允許與介面相關的操作，如 `context.ui.registerPage()`, `showToast()`, `showConfirm()`, `registerHomeWidget()`。
- **`network`**：允許插件呼叫外部網路 API，如 `fetch()`, `XMLHttpRequest`, `WebSocket`, `EventSource`（未聲明此權限將在沙盒內直接被覆蓋攔截）。

---

## 3. Context API

`init(context)` 方法會接收一個 `context` 物件，提供與 App 互動的介面。

### `context.ui`

- `showToast(msg, type)`: 顯示提示訊息。`type` 可為 `'success'`, `'error'`, `'info'`。
- `registerPage(routeId, title, renderFn)`: 註冊一個自訂頁面。
    - `routeId`: 路由 ID (例如 `'my-page'`)，註冊後可透過 `#my-page` 訪問。
    - `title`: 頁面標題。
    - `renderFn(container)`: 渲染函式，接收一個 DOM 容器元素。
- `registerHomeWidget(id, renderFn)`: 註冊首頁的小工具。
    - `id`: 小工具唯一 ID。
    - `renderFn(container)`: 渲染函式。
- `navigateTo(hash)`: 導航至指定頁面 (例如 `'#home'`)。
- `showConfirm(title, message)`: 顯示確認對話框 (Return `Promise<boolean>`)。
- `showAlert(title, message)`: 顯示警告對話框 (Return `Promise<boolean>`)。

### `context.data`

- `getRecords()`: 取得所有記帳紀錄。
- `addRecord(record)`: 新增一筆記帳紀錄。
- `updateRecord(id, updates)`: 更新指定 ID 的記帳紀錄。
- `getAccounts()`: 取得所有帳戶資訊。
- `getDebts()`: 取得所有欠款紀錄。
- `addDebt(debt)`: 新增一筆欠款紀錄。
- `updateDebt(id, updates)`: 更新指定 ID 的欠款紀錄。
- `getContacts()`: 取得所有聯絡人。
- `addContact(contact)`: 新增一位聯絡人。
- `getCategories(type)`: 取得分類列表 (`'expense'` 或 `'income'`)。
- `getCategory(type, id)`: 取得特定分類資訊。

### `context.events`

- `on(hookName, callback)`: 註冊事件監聽器。
- `off(hookName, callback)`: 移除事件監聽器。

### `context.utils` 與 `context.lib` (New in v2.1.9.4)

- `context.utils.escapeHTML(str)`: 將字串轉義為安全 HTML 實體，供組合 DOM 字串時防範 XSS。
- `context.lib.Chart`: 內建 `Chart.js` 建構子。
- `context.lib.decodeQrCanvas(canvas)`: 非同步離線 QR Code 解碼輔助函式（回傳字串或 `null`）。

### `context.storage` (New in v2.1.2.1, Upgrade in v2.1.4.4)

為了確保插件資料的安全性與隔離性，插件 **無法** 直接存取全域的 `localStorage` 或 `IndexedDB`。請使用 `context.storage` 進行資料存取。每個插件都擁有受沙箱保護且獨立的儲存空間。

- `setItem(key, value)`: 儲存字串資料。
- `getItem(key)`: 讀取字串資料。
- `removeItem(key)`: 刪除指定 key 的資料。
- `clear()`: 清空該插件的所有資料。
- `setJSON(key, object)`: 儲存 JSON 物件 (自動 stringify)。
- `getJSON(key)`: 讀取 JSON 物件 (自動 parse)。

> [!NOTE]
> **儲存引擎升級 (v2.1.4.4+)**：底層已由同步 `localStorage` 升級為非同步 `IndexedDB` 儲存，大幅提升大數據存取效能。為保持向下相容性，本 API 透過記憶體快取 (In-Memory Cache) 相容層實作，**依然提供完全同步的操作體驗，開發者不需要將其改為 `await` 呼叫**。此外，內部快取已進行安全性強化，使用無原型鏈物件（`Object.create(null)`）防止屬性污染漏洞。
>
> 嘗試直接在插件中使用全域的 `window.localStorage`、`indexedDB`、`window.app` 或 `importScripts()` 將會拋出 `Access Denied` 錯誤（自 v2.1.6.2 起阻擋 `importScripts`，自 v2.1.9.4 起阻擋 `window.app` 並於授權前僅靜態解析 `meta`）。

## 3. 事件 Hook 列表

您可以使用 `context.events.on` 監聽 App 的生命週期與資料事件。

### UI 事件

- **`onPageRenderBefore`**: 頁面渲染前觸發。
    - Payload: `pageName` (e.g., `'home'`, `'records'`, `'my-page'`)
- **`onPageRenderAfter`**: 頁面渲染後觸發。
    - Payload: `pageName`
- **`onPageClick`**: 全站點擊事件。
    - Payload: `MouseEvent`

### 資料事件 (DataService)

這些事件發生在資料寫入資料庫前後。

- **`onRecordSaveBefore`**: 新增紀錄前觸發。
    - Payload: `record` 物件 (包含 `amount`, `category`, `type` 等)。
    - **攔截**: 若回傳 `null`，將取消儲存 (支援 async/await，可用於跳出確認視窗)。
    - **修改**: 若回傳修改後的 `record` 物件，將儲存修改後的資料。
- **`onRecordSaveAfter`**: 新增紀錄後觸發。
    - Payload: `record` 物件 (包含新生成的 `id`)。

- **`onRecordUpdateBefore`**: 更新紀錄前觸發。
    - Payload: `{ old: oldRecord, updates: newValues }`。
    - **修改**: 若回傳 `{ updates: modifiedUpdates }`，將應用修改後的更新。
- **`onRecordUpdateAfter`**: 更新紀錄後觸發。
    - Payload: 更新後的完整 `record`。

- **`onRecordDeleteBefore`**: 刪除紀錄前觸發。
    - Payload: `{ id: recordId }`。
    - **攔截**: 若回傳 `false` (非 falsy 即可，但建議用 boolean)，取消刪除。
- **`onRecordDeleteAfter`**: 刪除紀錄後觸發。
    - Payload: `{ id: recordId }`。

## 4. 範例：記帳攔截插件

以下範例會檢查新增的支出金額，若超過 10,000 元則發出警告並阻止儲存（模擬預算超支）。

```javascript
export default {
    meta: {
        id: 'com.example.budgetguard',
        name: '預算守衛',
        version: '1.0',
        description: '防止單筆高額消費',
    },
    init(context) {
        context.events.on('onRecordSaveBefore', async record => {
            if (record.type === 'expense' && record.amount > 10000) {
                // 使用確認對話框
                const confirmed = await context.ui.showConfirm(
                    '⚠️ 高額消費確認',
                    `金額 $${record.amount} 超過 $10,000，確定要儲存嗎？`
                )

                if (!confirmed) {
                    return null // 使用者選擇取消，攔截儲存
                }
            }
            return record // 允許儲存
        })
    },
}
```

## 5. 範例：自訂頁面插件

```javascript
export default {
    meta: {
        id: 'com.example.dashboard',
        name: '自訂儀表板',
        version: '1.0',
    },
    init(context) {
        context.ui.registerPage('dashboard', '我的儀表板', container => {
            container.innerHTML = `
                <div class="p-4">
                    <h1 class="text-2xl font-bold">歡迎回來</h1>
                    <p>這是一個由插件產生的頁面。</p>
                    <button id="go-home" class="bg-blue-500 text-white p-2 rounded mt-4">回首頁</button>
                </div>
            `

            container
                .querySelector('#go-home')
                .addEventListener('click', () => {
                    context.ui.navigateTo('#home')
                })
        })
    },
}
```
