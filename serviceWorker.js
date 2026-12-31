// 現代化 Service Worker（v2：precache + opaque cache-first）
// 使用統一的版本號和 build hash 命名快取
const APP_VERSION = '2.1.10.2' // build 時自動注入 package.json 的版本號
const BUILD_HASH = 'ff73c727' // build 時自動注入（assets 清單的 hash；dev 模式固定 'dev'）

// 快取命名帶 BUILD_HASH：新 build 的 SW 用新快取，舊快取在 activate 時清理
const APP_CACHE = `app-v${APP_VERSION}-${BUILD_HASH}` // install 時的 precache（本機 assets + 核心 + CDN）
const DYNAMIC_CACHE = `dynamic-v${APP_VERSION}-${BUILD_HASH}` // 執行期快取
const MAX_DYNAMIC_CACHE_ENTRIES = 60 // 執行期快取最大筆數上限，避免無限膨脹
const NETWORK_TIMEOUT_MS = 5000 // 有快取時網路載入超過 5 秒即直接使用快取開啟

async function trimDynamicCache(cache) {
    try {
        const keys = await cache.keys()
        if (keys.length > MAX_DYNAMIC_CACHE_ENTRIES) {
            const overflow = keys.length - MAX_DYNAMIC_CACHE_ENTRIES
            await Promise.all(
                keys.slice(0, overflow).map(req => cache.delete(req))
            )
        }
    } catch (_) {
        // 忽略清理過程錯誤，不影響主請求回應
    }
}

// 核心檔案（本機伺服）
const CORE_URLS = [
    '/',
    '/index.html',
    '/manifest.json',
    '/icon/icon.png',
    '/icon/icon-512.png',
    '/widgets/template.json',
    '/widgets/data.json',
]

// 外部 CDN 資源（cross-origin → opaque 回應，cache.put 仍可儲存）
// 批次 2 後為空：Tailwind 已改 PostCSS 本地 build（CSS 進 /assets/* 被 precache）。
// 僅剩 Google OAuth/Drive（accounts.google.com/apis.google.com）在 index.html，
// 但那是登入/同步功能才動的、不屬首屏關鍵資源，不需 precache。
const CDN_URLS = []

// 安裝事件：per-URL precache（單一資源失敗不讓整個 SW 安裝失敗）
self.addEventListener('install', event => {
    console.log(`Service Worker v${APP_VERSION} (build ${BUILD_HASH}) 安裝中...`)

    event.waitUntil(
        (async () => {
            const cache = await caches.open(APP_CACHE)

            // 1) 本機 build assets（dist/precachemanifest.json，由 vite plugin 生成；dev 模式不存在 → 空）
            let assetUrls = []
            try {
                const r = await fetch('/precachemanifest.json', { cache: 'no-cache' })
                if (r.ok) assetUrls = (await r.json()).assets || []
            } catch (e) {
                // dev 或 manifest 不可用：只預快取 CORE + CDN
            }

            // 2) 逐 URL put（僅快取 2xx 或 opaque 回應，避免 404/500 污染 precache）
            const put = async url => {
                try {
                    const res = await fetch(url, { cache: 'no-cache' })
                    if (res && (res.ok || res.type === 'opaque')) {
                        await cache.put(url, res)
                    } else {
                        console.warn(
                            'precache 跳過非 2xx 回應:',
                            url,
                            res?.status
                        )
                    }
                } catch (err) {
                    console.warn('precache 失敗（首次使用會走網路）:', url)
                }
            }
            // 分批預快取（每批 6 個），避免一次並發數十個請求阻塞首屏網路
            const allUrls = [...new Set([...CORE_URLS, ...assetUrls, ...CDN_URLS])]
            const BATCH_SIZE = 6
            for (let i = 0; i < allUrls.length; i += BATCH_SIZE) {
                await Promise.all(allUrls.slice(i, i + BATCH_SIZE).map(put))
            }

            console.log(
                `Service Worker v${APP_VERSION} (build ${BUILD_HASH}) 安裝完成（${assetUrls.length} 個本機 assets）`
            )
            // 若目前尚未有任何舊版 SW 控制頁面（首次安裝），直接接管；
            // 若為版本升級，保留 waiting 狀態讓 App 內「檢查更新 / 發現新版本」橫幅優雅觸發 SKIP_WAITING，
            // 避免舊頁面尚未重整就刪除舊版 build assets 導致動態模組 404。
            if (!self.registration?.active) {
                return self.skipWaiting()
            }
        })()
    )
})

// 啟用事件
self.addEventListener('activate', event => {
    console.log(`Service Worker v${APP_VERSION} (build ${BUILD_HASH}) 啟用中...`)

    event.waitUntil(
        Promise.all([
            // 清理舊版本快取
            caches.keys().then(cacheNames => {
                return Promise.all(
                    cacheNames.map(cacheName => {
                        if (cacheName !== APP_CACHE && cacheName !== DYNAMIC_CACHE) {
                            console.log('刪除舊快取:', cacheName)
                            return caches.delete(cacheName)
                        }
                    })
                )
            }),
            // 清理當前 DYNAMIC_CACHE 中殘留的非同源或 API 快取（如早期誤存的 Google Drive 備份列表）
            caches.open(DYNAMIC_CACHE).then(cache =>
                cache.keys().then(requests =>
                    Promise.all(
                        requests
                            .filter(req => {
                                try {
                                    const u = new URL(req.url)
                                    return (
                                        u.origin !== self.location.origin ||
                                        u.pathname.startsWith('/api/') ||
                                        u.pathname.includes('/api/')
                                    )
                                } catch (_) {
                                    return true
                                }
                            })
                            .map(req => cache.delete(req))
                    )
                )
            ).catch(() => {}),
            // 立即控制所有客戶端
            self.clients.claim(),
            // 啟用時更新所有小工具
            updateAllWidgets(),
        ]).then(() => {
            console.log(`Service Worker v${APP_VERSION} 啟用完成`)

            // 通知所有客戶端更新完成
            self.clients.matchAll().then(clients => {
                clients.forEach(client => {
                    client.postMessage({
                        type: 'SW_UPDATED',
                        version: APP_VERSION,
                    })
                    // 同時發送版本資訊
                    client.postMessage({
                        type: 'VERSION_INFO',
                        version: APP_VERSION,
                    })
                })
            })
        })
    )
})

// 攔截請求
self.addEventListener('fetch', event => {
    // 只處理 GET 請求
    if (event.request.method !== 'GET') {
        return
    }

    // 跳過 Chrome 擴充功能和其他協議的請求
    if (!event.request.url.startsWith('http')) {
        return
    }

    // 帶認證標頭（Authorization）或明確要求不快取（no-store）的請求一律放行
    if (
        event.request.headers.has('authorization') ||
        event.request.cache === 'no-store'
    ) {
        return
    }

    const reqUrl = new URL(event.request.url)

    // 跨域請求一律放行、不經 SW 快取：
    // Google Drive API (/drive/v3/files...)、OAuth (/oauth2/...)、Google SDK、
    // 自架同步伺服器、GitHub API、遠端商店與 AI 模型等皆為動態或外部資源；
    // 本機靜態資源皆已同源打包，若對跨域 GET 執行 cache-first 會導致
    // 備份清單與同步日誌永久命中舊快取。
    if (reqUrl.origin !== self.location.origin) {
        return
    }

    // API 請求一律放行、不經 SW 快取（含同源反代 /api/）：
    // 同步狀態 / admin 帳號列表 / 備份清單等是動態資料，
    // cache-first 會讓 PUT/POST 變更後的 GET 讀到 SW 舊快取
    // （瀏覽器 cache:'no-store' 對 SW 攔截無效）。
    if (reqUrl.pathname.includes('/api/')) {
        return
    }

    // 導覽請求（index.html / /）一律網路優先：
    // HTML 是入口，cache-first 會讓舊 SW 在更新後仍提供舊 index.html，
    // 載入舊 JS 開新版本 DB → VersionError → 資料「看似消失」的根因鏈之一；
    // 同時設定 5 秒逾時，若已有快取且網路極慢，立即改用快取開啟。
    if (event.request.mode === 'navigate') {
        event.respondWith(networkFirst(event.request, event))
        return
    }

    // 開發模式（僅以 BUILD_HASH === 'dev' 判定，避免 Capacitor 原生 https://localhost 誤判）：
    // /src/ 源代碼或 JS 腳本一律網路優先，防止熱修復時代碼被靜態快取截斷
    const isLocalDev = BUILD_HASH === 'dev'
    if (
        isLocalDev &&
        (reqUrl.pathname.startsWith('/src/') || reqUrl.pathname.endsWith('.js'))
    ) {
        event.respondWith(networkFirst(event.request, event))
        return
    }

    // 商店清單、主題 JSON、內建推廣設定等可熱更新資料走網路優先，避免舊快取卡死更新
    if (
        reqUrl.pathname === '/internal-ads.json' ||
        (reqUrl.pathname.startsWith('/plugins/') &&
            reqUrl.pathname.endsWith('.json')) ||
        (reqUrl.pathname.startsWith('/themes/') &&
            reqUrl.pathname.endsWith('.json'))
    ) {
        event.respondWith(networkFirst(event.request, event))
        return
    }

    // 其餘同源靜態資源（assets、icon 等）：cache-first
    event.respondWith(cacheFirst(event.request))
})

// 網路優先策略（僅導覽與開發腳本用；有快取且網路逾 5 秒時直接以快取開啟）
async function networkFirst(request, event) {
    // 立即發起網路請求與快取查詢，確保網路正常時零額外延遲
    const networkFetch = fetch(request)
    const cachedResponse =
        (await caches.match(request)) ||
        (request.destination === 'document'
            ? await caches.match('/index.html')
            : null)

    const networkTask = (async () => {
        try {
            const networkResponse = await networkFetch
            if (networkResponse && networkResponse.status === 200) {
                // 成功獲取，更新快取（只存同源，且忽略 ?t= cache-buster 避免膨脹 DYNAMIC_CACHE）
                const parsedUrl = new URL(request.url)
                if (
                    parsedUrl.origin === self.location.origin &&
                    !parsedUrl.searchParams.has('t')
                ) {
                    const cache = await caches.open(DYNAMIC_CACHE)
                    await cache
                        .put(request, networkResponse.clone())
                        .catch(() => {})
                    await trimDynamicCache(cache)
                }
                return networkResponse
            }
            // 無快取時保留真實 HTTP 回應（例如 404），避免一概轉成 503
            if (!cachedResponse && networkResponse) {
                return networkResponse
            }
        } catch (error) {
            console.log('網路請求失敗，嘗試從快取獲取:', request.url)
        }
        return null
    })()

    // 無任何快取時只能等待網路回應，不提前在 5 秒中斷
    if (!cachedResponse) {
        const fresh = await networkTask
        if (fresh) return fresh
        return new Response('離線狀態，無法載入資源', {
            status: 503,
            statusText: 'Service Unavailable',
        })
    }

    // 有快取時與 5 秒逾時競速：網路失敗或超過 5 秒即刻以快取開啟
    let timeoutId = null
    let timedOut = false
    const raceNetwork = networkTask.then(res => res || cachedResponse)
    const timeoutTask = new Promise(resolve => {
        timeoutId = setTimeout(() => {
            timedOut = true
            console.log('網路載入超過 5 秒，直接使用快取開啟:', request.url)
            resolve(cachedResponse)
        }, NETWORK_TIMEOUT_MS)
    })

    try {
        return await Promise.race([raceNetwork, timeoutTask])
    } finally {
        if (timeoutId !== null) clearTimeout(timeoutId)
        if (timedOut && event && typeof event.waitUntil === 'function') {
            // 若逾時已先行用快取開啟，允許背景完成更新快取供下次使用
            event.waitUntil(networkTask.catch(() => {}))
        }
    }
}

// 快取優先策略（其餘全部請求用）
async function cacheFirst(request) {
    // 先從快取獲取（opaque 回應也能 match 到）
    const cachedResponse = await caches.match(request)
    if (cachedResponse) {
        return cachedResponse
    }

    try {
        // 快取中沒有，從網路獲取
        const networkResponse = await fetch(request)

        // 僅快取同源且成功的靜態回應，嚴禁快取跨域回應與 ?t= cache-buster 鍵
        const parsedUrl = new URL(request.url)
        if (
            networkResponse &&
            networkResponse.ok &&
            parsedUrl.origin === self.location.origin &&
            !parsedUrl.searchParams.has('t')
        ) {
            const cache = await caches.open(DYNAMIC_CACHE)
            cache
                .put(request, networkResponse.clone())
                .then(() => trimDynamicCache(cache))
                .catch(() => {})
        }
        return networkResponse
    } catch (error) {
        console.log('網路和快取都失敗:', request.url)

        // 如果是頁面請求，返回離線頁面
        if (request.destination === 'document') {
            return caches.match('/index.html')
        }

        return new Response('資源無法載入', {
            status: 503,
            statusText: 'Service Unavailable',
        })
    }
}

// 處理訊息
self.addEventListener('message', event => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting()
    }

    if (event.data && event.data.type === 'GET_VERSION') {
        // 回應版本資訊請求
        event.ports[0]?.postMessage({
            type: 'VERSION_INFO',
            version: APP_VERSION,
        }) ||
            event.source?.postMessage({
                type: 'VERSION_INFO',
                version: APP_VERSION,
            })
    }

    // Handle Local PWA Notification Scheduling
    if (event.data && event.data.type === 'SCHEDULE_REMINDER') {
        const { title, body, timestamp } = event.data.payload

        // Try to use experimental TimestampTrigger for offline scheduling
        if ('showTrigger' in Notification.prototype) {
            self.registration
                .showNotification(title, {
                    tag: 'daily-reminder',
                    body: body,
                    icon: '/icon/icon.png',
                    showTrigger: new TimestampTrigger(timestamp),
                })
                .catch(err =>
                    console.error(
                        'Failed to schedule via TimestampTrigger:',
                        err
                    )
                )
        } else {
            // Fallback: In browsers without offline triggers, just
            // set a timeout. This only works reliably while the browser/SW is kept alive.
            const delay = timestamp - Date.now()
            if (delay > 0) {
                // Clear previous fallback timeout if exists
                if (self.reminderTimeout) clearTimeout(self.reminderTimeout)

                self.reminderTimeout = setTimeout(() => {
                    self.registration.showNotification(title, {
                        tag: 'daily-reminder',
                        body: body,
                        icon: '/icon/icon.png',
                    })
                }, delay)
            }
        }
    }

    if (event.data && event.data.type === 'CANCEL_REMINDER') {
        self.registration
            .getNotifications({ tag: 'daily-reminder' })
            .then(notifications => {
                notifications.forEach(n => n.close())
            })
        if (self.reminderTimeout) {
            clearTimeout(self.reminderTimeout)
            self.reminderTimeout = null
        }
    }
})

// 推送通知（未來功能）
self.addEventListener('push', event => {
    if (event.data) {
        const options = {
            body: event.data.text(),
            icon: '/icon/icon.png',
            badge: '/icon/icon.png',
            vibrate: [100, 50, 100],
            data: {
                dateOfArrival: Date.now(),
                primaryKey: 1,
            },
        }

        event.waitUntil(self.registration.showNotification('輕鬆記帳', options))
    }
})

// 通知點擊處理
self.addEventListener('notificationclick', event => {
    console.log('通知點擊:', event.notification.tag)
    event.notification.close()

    event.waitUntil(clients.openWindow('/'))
})

// === Microsoft Edge PWA Widget Background Handling ===

// Helper: query IndexedDB for today's totals
function getTodayTotal() {
    const EXCLUDED_CATEGORIES = new Set([
        'transfer',
        'balance_adjustment',
        'debt_collection',
        'debt_repayment',
    ])
    return new Promise(resolve => {
        // Open without version parameter to automatically use the latest active DB version
        const request = indexedDB.open('EasyAccountingDB')
        // 關鍵防護：若主程式尚未初始化資料庫，SW 絕不可建立空的 v1 資料庫（否則後續升級可能跳過 v1 store 建立）
        request.onupgradeneeded = event => {
            try {
                event.target.transaction?.abort()
            } catch (_) {
                // ignore abort errors
            }
        }
        request.onerror = () => resolve({ income: 0, expense: 0 })
        request.onsuccess = event => {
            const db = event.target.result
            let settled = false
            const finish = result => {
                if (settled) return
                settled = true
                try {
                    db.close()
                } catch (_) {
                    // ignore close errors
                }
                resolve(result)
            }

            if (!db.objectStoreNames.contains('records')) {
                finish({ income: 0, expense: 0 })
                return
            }
            try {
                const hasSettings = db.objectStoreNames.contains('settings')
                const storeNames = hasSettings
                    ? ['records', 'settings']
                    : ['records']
                const transaction = db.transaction(storeNames, 'readonly')
                const recordStore = transaction.objectStore('records')

                // Use local timezone instead of UTC to avoid early morning widget calculations showing yesterday's data
                const d = new Date()
                const year = d.getFullYear()
                const month = String(d.getMonth() + 1).padStart(2, '0')
                const date = String(d.getDate()).padStart(2, '0')
                const todayStr = `${year}-${month}-${date}`

                let income = 0
                let expense = 0

                const scanRecords = activeLedgerId => {
                    const cursorRequest = recordStore.openCursor()
                    cursorRequest.onsuccess = e => {
                        const cursor = e.target.result
                        if (cursor) {
                            const record = cursor.value
                            const recLedgerId = Number(record.ledgerId ?? 1)
                            if (
                                record.date === todayStr &&
                                recLedgerId === activeLedgerId &&
                                !EXCLUDED_CATEGORIES.has(record.category) &&
                                record.type !== 'transfer'
                            ) {
                                const amount = parseFloat(record.amount) || 0
                                if (record.type === 'income') {
                                    income += amount
                                } else if (record.type === 'expense') {
                                    expense += amount
                                }
                            }
                            cursor.continue()
                        } else {
                            finish({ income, expense })
                        }
                    }
                    cursorRequest.onerror = () =>
                        finish({ income: 0, expense: 0 })
                }

                transaction.onerror = () => finish({ income: 0, expense: 0 })
                transaction.onabort = () => finish({ income: 0, expense: 0 })

                if (hasSettings) {
                    const settingsStore = transaction.objectStore('settings')
                    const ledgerReq = settingsStore.get('activeLedgerId')
                    ledgerReq.onsuccess = () => {
                        const val = Number(ledgerReq.result?.value)
                        scanRecords(
                            Number.isFinite(val) && val > 0 ? val : 1
                        )
                    }
                    ledgerReq.onerror = () => scanRecords(1)
                } else {
                    scanRecords(1)
                }
            } catch (err) {
                console.error('Error querying IndexedDB in SW:', err)
                finish({ income: 0, expense: 0 })
            }
        }
    })
}

// Helper: update widget by instance ID or tag
async function updateWidgetInstance(instanceId, tag) {
    if (!self.widgets) return
    try {
        // Fetch the Adaptive Card template
        const templateResponse = await fetch('/widgets/template.json')
        const templateText = await templateResponse.text()

        // Query today's totals
        const total = await getTodayTotal()
        const dataText = JSON.stringify({
            expense: total.expense.toLocaleString('zh-TW'),
            income: total.income.toLocaleString('zh-TW'),
        })

        // Update widget using standard Adaptive Card payload (must be stringified JSON)
        if (instanceId) {
            await self.widgets.updateByInstanceId(instanceId, {
                template: templateText,
                data: dataText,
            })
            console.log(`Widget instance ${instanceId} updated successfully.`)
        } else if (tag) {
            await self.widgets.updateByTag(tag, {
                template: templateText,
                data: dataText,
            })
            console.log(`Widget tag ${tag} updated successfully.`)
        }
    } catch (err) {
        console.error(`Failed to update widget:`, err)
    }
}

// Helper: update all installed widgets
async function updateAllWidgets() {
    if (!self.widgets) return
    try {
        const widgets = await self.widgets.matchAll({ installed: true })
        for (const widget of widgets) {
            for (const instance of widget.instances) {
                await updateWidgetInstance(instance.id)
            }
        }
    } catch (err) {
        console.error('Failed to update all widgets:', err)
    }
}

// Widget lifecycle events
self.addEventListener('widgetinstall', event => {
    const tag = event.widget?.definition?.tag || 'easy-accounting-widget'
    event.waitUntil(updateWidgetInstance(event.instanceId, tag))
})

self.addEventListener('widgetuninstall', event => {
    console.log(`Widget uninstalled:`, event.widget?.definition?.tag)
})

self.addEventListener('widgetclick', event => {
    if (event.action === 'refresh' || event.verb === 'refresh') {
        event.waitUntil(updateWidgetInstance(null, event.tag))
    }
})

// Listen to periodicsync events to update all widget instances periodically.
self.addEventListener('periodicsync', event => {
    event.waitUntil(updateWidgetInstance(null, event.tag))
})
