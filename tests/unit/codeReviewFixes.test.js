import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'

import {
    formatDate,
    roundMoney,
    safeJsonParse,
    deepClone,
    stripDangerousKeys,
} from '../../src/js/utils.js'
import { getHistoricalDataset } from '../../src/js/historicalReturns.js'
import { ThemeManager } from '../../src/js/themeManager.js'
import { DebtManager } from '../../src/js/debtManager.js'
import { PluginManager } from '../../src/js/pluginManager.js'
import { PluginStorage } from '../../src/js/pluginStorage.js'
import { Router } from '../../src/js/router.js'
import { HomePage } from '../../src/js/pages/homePage.js'
import DataService from '../../src/js/dataService.js'
import { SyncService } from '../../src/js/syncService.js'

function clearMockData() {
    if (globalThis.indexedDB && globalThis.indexedDB._storeData) {
        for (const name of Object.keys(globalThis.indexedDB._storeData)) {
            globalThis.indexedDB._storeData[name].length = 0
        }
    }
}

describe('Batch A/B Code Review 回歸測試', () => {
    beforeEach(() => {
        clearMockData()
        localStorage.clear()
        document.body.innerHTML = ''
    })

    // ── P1-01: XSS & formatDate ──────────────────────────────
    describe('P1-01: formatDate 與 DebtManager XSS / 空值防護', () => {
        it('formatDate 遇非法日期字串回傳空字串，不原樣輸出 HTML', () => {
            expect(
                formatDate('</textarea><script>alert(1)</script>', 'short')
            ).toBe('')
            expect(formatDate('<img src=x onerror=alert(1)>', 'long')).toBe('')
        })

        it('DebtManager.updateSummaryCards 跳脫 selectedContact', async () => {
            const payloadName = '<img src=x onerror=alert(1)>'
            const mockDs = {
                getDebts: vi.fn().mockResolvedValue([]),
                getRecords: vi.fn().mockResolvedValue([]),
                getContacts: vi
                    .fn()
                    .mockResolvedValue([{ id: 7, name: payloadName }]),
                getGroups: vi.fn().mockResolvedValue([]),
            }
            const dm = new DebtManager(mockDs)
            const container = document.createElement('div')
            container.innerHTML = '<div id="summary-cards-container"></div>'
            dm.container = container
            dm.currentContactFilter = 7

            await dm.updateSummaryCards()

            expect(container.querySelector('img')).toBeNull()
            expect(container.innerHTML).toContain('&lt;img')
        })

        it('DebtManager.showReminderModal 以 .value 賦值防 </textarea> 逃逸，且對不存在欠款安全返回', async () => {
            const mockDs = {
                getDebt: vi
                    .fn()
                    .mockResolvedValueOnce(null)
                    .mockResolvedValueOnce({
                        id: 1,
                        contactId: 2,
                        type: 'receivable',
                        remainingAmount: 100,
                        date: '</textarea><img src=x onerror=alert(1)>',
                        description: '餐費',
                    }),
                getContact: vi.fn().mockResolvedValue({ id: 2, name: 'Bob' }),
            }
            const dm = new DebtManager(mockDs)

            await expect(dm.showReminderModal(999)).resolves.toBeUndefined()
            await dm.showReminderModal(1)

            const modal = document.getElementById('reminder-modal')
            expect(modal).not.toBeNull()
            expect(modal.querySelector('img')).toBeNull()
            expect(modal.querySelector('#reminder-text').value).toContain(
                '</textarea>'
            )
            modal.remove()
        })
    })

    // ── P1-02: HomePage widget modal & PluginManager context.utils ──
    describe('P1-02: 首頁小工具排序彈窗與外掛工具跳脫', () => {
        it('HomePage.showWidgetOrderModal 跳脫惡意小工具 id 與名稱', () => {
            const evilId = 'w" onclick="alert(1)'
            const evilName = '<img src=x onerror=alert(1)>'
            const app = {
                pluginManager: {
                    homeWidgets: new Map([[evilId, vi.fn()]]),
                    widgetOrder: [evilId],
                    hiddenWidgets: [],
                    getPluginName: () => evilName,
                    saveWidgetOrder: vi.fn(),
                    saveHiddenWidgets: vi.fn(),
                    renderHomeWidgets: vi.fn(),
                },
            }
            const page = new HomePage(app)
            page.showWidgetOrderModal()

            const list = document.getElementById('widget-order-list')
            expect(list).not.toBeNull()
            expect(list.querySelector('img')).toBeNull()
            expect(list.innerHTML).toContain('&lt;img')
            list.closest('.fixed')?.remove()
        })

        it('PluginManager.createPluginContext 暴露 context.utils.escapeHTML', () => {
            const pm = new PluginManager(
                { activeLedgerId: 1 },
                { categoryManager: {} }
            )
            const ctx = pm.createPluginContext('p1', ['ui'])
            expect(typeof ctx.utils?.escapeHTML).toBe('function')
            expect(ctx.utils.escapeHTML('<script>"x"</script>')).toBe(
                '&lt;script&gt;&quot;x&quot;&lt;/script&gt;'
            )
        })
    })

    // ── P1-03: ThemeManager.sanitizeSVG 白名單 & 選擇器容錯 ──
    describe('P1-03: ThemeManager SVG 白名單與非法選擇器保護', () => {
        it('移除 SMIL animate/set、use 與 data:image/svg+xml 屬性', () => {
            const tm = new ThemeManager({})
            const malicious = `<svg viewBox="0 0 24 24">
                <animate attributeName="href" to="javascript:alert(1)" />
                <set attributeName="onmouseover" to="alert(1)" />
                <use href="data:image/svg+xml,<svg/>" />
                <a href="data:image/svg+xml;base64,PHN2Zz4="><circle r="4"/></a>
                <a href="  \tjava\nscript:alert(1)"><path d="M0 0"/></a>
            </svg>`
            const svg = tm.sanitizeSVG(malicious)
            expect(svg).not.toBeNull()
            expect(svg.querySelector('animate')).toBeNull()
            expect(svg.querySelector('set')).toBeNull()
            expect(svg.querySelector('use')).toBeNull()
            for (const a of svg.querySelectorAll('a')) {
                expect(a.hasAttribute('href')).toBe(false)
            }
            expect(svg.querySelector('circle')).not.toBeNull()
            expect(svg.querySelector('path')).not.toBeNull()
        })

        it('applyIconReplacements 遇到非法 CSS 選擇器不拋例外', () => {
            const tm = new ThemeManager({})
            document.body.innerHTML = '<div><i class="fa-home"></i></div>'
            expect(() =>
                tm.applyIconReplacements({
                    '>>>invalid[[selector': {
                        type: 'fontawesome',
                        className: 'fas fa-star',
                    },
                    '.fa-home': {
                        type: 'fontawesome',
                        className: 'fas fa-star',
                    },
                })
            ).not.toThrow()
            expect(
                document.querySelector('.theme-icon-replacement')
            ).not.toBeNull()
        })
    })

    // ── P1-05: 財務精度與 settleDebt(0) 防呆 ─────────────────
    describe('P1-05: roundMoney 與 settleDebt 金額校驗', () => {
        it('roundMoney 消除浮點尾差並正規化 -0', () => {
            expect(roundMoney(100.3 - 100.1 - 0.2)).toBe(0)
            expect(Object.is(roundMoney(-0), 0)).toBe(true)
            expect(roundMoney(1.005)).toBe(1.01)
        })

        it('settleDebt 拒絕 0 / 負數 / NaN，且小數結清不留浮點塵埃', async () => {
            const ds = new DataService()
            ds.db = await globalThis.idb.openDB()
            const contactId = await ds.addContact({ name: 'Alice' })
            const debtId = await ds.addDebt({
                contactId,
                type: 'receivable',
                amount: 100.3,
                remainingAmount: 100.3,
                date: '2026-01-01',
                description: '測試',
            })

            await expect(ds.settleDebt(debtId, 0)).rejects.toThrow(/無效/)
            await expect(ds.settleDebt(debtId, -50)).rejects.toThrow(/無效/)
            await expect(ds.settleDebt(debtId, NaN)).rejects.toThrow(/無效/)

            // 兩筆小數還款合計 100.3 → 乾淨結清
            await ds.settleDebt(debtId, 100.1)
            const settled = await ds.settleDebt(debtId, 0.2)
            expect(settled.remainingAmount).toBe(0)
            expect(settled.settled).toBe(true)
        })
    })

    // ── P1-06 + CRITICAL toArray() 修復 & P1-07 併發鎖 ───────
    describe('P1-06 / P1-07: _exportFullBackup getAll()、Tx Hook 順序、Single-Flight 與併發鎖', () => {
        it('_exportFullBackup 在僅有 getAll()（無 toArray）的真實 idb store 正常備份且遇錯不吞沒', async () => {
            const ds = new DataService()
            const fakeRecords = [{ id: 1, amount: 500 }]
            ds.db = {
                objectStoreNames: { contains: () => true },
                transaction: vi.fn(storeName => ({
                    store: {
                        // 刻意不提供 toArray()，模擬真實 idb@^8.0.0
                        getAll: vi
                            .fn()
                            .mockResolvedValue(
                                storeName === 'records' ? fakeRecords : []
                            ),
                    },
                    done: Promise.resolve(),
                })),
            }

            const backup = await ds._exportFullBackup()
            expect(backup.records).toEqual(fakeRecords)

            // 若其中一個 store 失敗，應明確拋錯而非靜默吞沒
            ds.db.transaction = vi.fn(storeName => ({
                store: {
                    getAll: vi.fn(() =>
                        storeName === 'debts'
                            ? Promise.reject(new Error('IDB read error'))
                            : Promise.resolve([])
                    ),
                },
                done: Promise.resolve(),
            }))
            await expect(ds._exportFullBackup()).rejects.toThrow(
                'IDB read error'
            )
        })

        it('updateRecord 在 readwrite 交易外觸發 onRecordUpdateBefore hook', async () => {
            const ds = new DataService()
            ds.db = await globalThis.idb.openDB()
            const id = await ds.addRecord({
                type: 'expense',
                amount: 100,
                category: 'food',
                date: '2026-01-01',
                description: '午餐',
            })

            const txModes = []
            const origTx = ds.db.transaction.bind(ds.db)
            ds.db.transaction = vi.fn((stores, mode) => {
                txModes.push({ stores, mode })
                return origTx(stores, mode)
            })

            let readwriteCountDuringHook = -1
            ds.setHookProvider(async (hookName, payload) => {
                if (hookName === 'onRecordUpdateBefore') {
                    readwriteCountDuringHook = txModes.filter(
                        t => t.stores === 'records' && t.mode === 'readwrite'
                    ).length
                    return payload
                }
                return payload
            })

            await ds.updateRecord(id, { amount: 200 })
            expect(readwriteCountDuringHook).toBe(0)
        })

        it('併發 settleDebt 序列化執行，不會建立重複還款紀錄', async () => {
            const ds = new DataService()
            ds.db = await globalThis.idb.openDB()
            const contactId = await ds.addContact({ name: 'Bob' })
            const debtId = await ds.addDebt({
                contactId,
                type: 'receivable',
                amount: 300,
                remainingAmount: 300,
                date: '2026-01-01',
                description: '代墊',
            })

            await Promise.all([ds.settleDebt(debtId), ds.settleDebt(debtId)])
            const records = await ds.getRecords({ allLedgers: true })
            const collections = records.filter(
                r => r.category === 'debt_collection'
            )
            expect(collections).toHaveLength(1)
        })

        it('SyncService.refreshAccessToken 併發呼叫只發出一次 fetch，且登出後不寫回舊 token', async () => {
            const ds = new DataService()
            ds.db = await globalThis.idb.openDB()
            const ss = new SyncService(ds)
            ss.refreshToken = 'rt_1'
            ss.serverUrl = 'https://sync.example.com'

            let resolveFetch
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
                () =>
                    new Promise(r => {
                        resolveFetch = r
                    })
            )

            const p1 = ss.refreshAccessToken()
            const p2 = ss.refreshAccessToken()
            expect(fetchSpy).toHaveBeenCalledTimes(1)

            // 模擬刷新進行中登出
            const signOutPromise = ss.signOut()
            resolveFetch({
                ok: true,
                status: 200,
                json: async () => ({
                    access_token: 'stale_token',
                    expires_in: 3600,
                }),
            })
            await Promise.all([p1, p2, signOutPromise])
            expect(ss.accessToken).toBeNull()
            fetchSpy.mockRestore()
        })

        it('SyncService.markAllRemoteChangesAsPulled 下載失敗時不推進 checkedMap，成功時才推進', async () => {
            const ds = new DataService()
            ds.db = await globalThis.idb.openDB()
            const ss = new SyncService(ds)
            ss.accessToken = 'at_1'
            ss.tokenExpiresAt = Date.now() + 600_000
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
                ok: true,
                json: async () => ({
                    files: [
                        {
                            id: 'file-fail',
                            name: 'sync_log_other.json',
                            modifiedTime: '2026-01-01T00:00:00Z',
                        },
                        {
                            id: 'file-ok',
                            name: 'sync_log_good.json',
                            modifiedTime: '2026-01-02T00:00:00Z',
                        },
                    ],
                }),
            })
            const dlSpy = vi
                .spyOn(ss, '_downloadFile')
                .mockImplementation(async id => {
                    if (id === 'file-fail') throw new Error('network error')
                    return { data: { changes: [] } }
                })

            await ss.markAllRemoteChangesAsPulled()
            expect(dlSpy).toHaveBeenCalledTimes(2)
            const checked = await ds.getSetting('sync_personal_checked_map')
            expect(checked?.value?.['file-fail']).toBeUndefined()
            expect(checked?.value?.['file-ok']).toBe(
                new Date('2026-01-02T00:00:00Z').getTime()
            )
            fetchSpy.mockRestore()
        })
    })

    // ── P1-08 & P2-03: PluginManager / PluginStorage / Router ──
    describe('P1-08 / P2-03: 外掛沙盒加固、靜態 meta、卸載清理與 Router destroy', () => {
        it('_getSandboxWrapper 不在詞法頂層暴露 _realGlobal 且阻擋 window.app', () => {
            const pm = new PluginManager(
                { activeLedgerId: 1 },
                { categoryManager: {} }
            )
            const wrapper = pm._getSandboxWrapper([])
            expect(wrapper).toContain("if (prop === 'app')")
            expect(wrapper).toContain('const window = (() => {')
            const probe = new Function(
                `${wrapper}; return { realGlobalType: typeof _realGlobal, appBlocked: (() => { try { void window.app; return false } catch (e) { return /Access Denied/.test(e.message) } })() }`
            )()
            expect(probe.realGlobalType).toBe('undefined')
            expect(probe.appBlocked).toBe(true)
        })

        it('_extractStaticMeta 不執行程式碼即可解析 meta 與 permissions', () => {
            const pm = new PluginManager(
                { activeLedgerId: 1 },
                { categoryManager: {} }
            )
            const src = `
                window.__PWNED__ = true;
                export default {
                    meta: {
                        id: 'com.test.safe',
                        name: '測試外掛',
                        version: '1.2.3',
                        permissions: ['storage', 'ui']
                    },
                    init() {}
                }
            `
            const meta = pm._extractStaticMeta(src)
            expect(meta.id).toBe('com.test.safe')
            expect(meta.name).toBe('測試外掛')
            expect(meta.permissions).toEqual(['storage', 'ui'])
            expect(window.__PWNED__).toBeUndefined()
        })

        it('PluginStorage clear() 後立刻 destroy() 仍會 flush 空狀態至 DB', async () => {
            const ds = new DataService()
            ds.db = await globalThis.idb.openDB()
            const storage = new PluginStorage('test-plugin', ds)
            await storage.init()
            storage.setItem('k1', 'v1')
            await storage.flush()

            storage.clear()
            await storage.destroy()

            const reloaded = new PluginStorage('test-plugin', ds)
            await reloaded.init()
            expect(reloaded.getItem('k1')).toBeNull()
        })

        it('PluginManager.uninstallPlugin 呼叫 destroy、清 widgets/pages/hooks 且不復活 DB 紀錄', async () => {
            const ds = new DataService()
            ds.db = await globalThis.idb.openDB()
            const pm = new PluginManager(ds, { categoryManager: {} })
            const storage = new PluginStorage('p-del', ds)
            await storage.init()
            storage.setItem('draft', '1') // 啟動 50ms debounce timer

            const destroySpy = vi.fn()
            pm.plugins.set('p-del', { meta: { name: 'P' }, destroy: destroySpy })
            pm.pluginStorages.set('p-del', storage)
            const ctx = pm.createPluginContext('p-del', ['ui', 'storage'], storage)
            ctx.ui.registerHomeWidget('w-del', vi.fn())
            ctx.ui.registerPage('page-del', 'Del', vi.fn())
            const hookCb = vi.fn()
            ctx.events.on('onPageRenderAfter', hookCb)

            await pm.uninstallPlugin('p-del')
            await new Promise(r => setTimeout(r, 80))

            expect(destroySpy).toHaveBeenCalledTimes(1)
            expect(pm.homeWidgets.has('w-del')).toBe(false)
            expect(pm.customPages.has('page-del')).toBe(false)
            expect(pm.hooks.get('onPageRenderAfter').has(hookCb)).toBe(false)
            const stored = await ds.db.get('plugins', 'p-del')
            expect(stored).toBeNull()
        })

        it('Router 換頁時呼叫舊頁面 destroy()', async () => {
            const destroyA = vi.fn()
            const app = {
                appContainer: document.createElement('div'),
                pluginManager: {
                    triggerHook: vi.fn().mockResolvedValue(),
                    getCustomPage: vi.fn(),
                },
                guideManager: null,
            }
            const router = new Router(app)
            router.register('a', { render: vi.fn(), destroy: destroyA })
            router.register('b', { render: vi.fn() })

            window.location.hash = '#a'
            await router.handleRouteChange()
            expect(destroyA).not.toHaveBeenCalled()

            window.location.hash = '#b'
            await router.handleRouteChange()
            expect(destroyA).toHaveBeenCalledTimes(1)
        })
    })

    // ── P4-02: Prototype Pollution 與原型鍵防護 ──────────────
    describe('P4-02: safeJsonParse / deepClone / historicalReturns 原型防護', () => {
        it('safeJsonParse / stripDangerousKeys / deepClone 過濾 __proto__ 與 constructor', () => {
            const parsed = safeJsonParse(
                '{"ok":1,"__proto__":{"polluted":true},"constructor":{"bad":1}}'
            )
            expect(parsed.ok).toBe(1)
            expect(Object.prototype.hasOwnProperty.call(parsed, '__proto__')).toBe(
                false
            )
            expect(
                Object.prototype.hasOwnProperty.call(parsed, 'constructor')
            ).toBe(false)
            expect(({}).polluted).toBeUndefined()

            const raw = JSON.parse('{"a":1,"__proto__":{"x":2}}')
            const cloned = deepClone(raw)
            expect(Object.prototype.hasOwnProperty.call(cloned, '__proto__')).toBe(
                false
            )
            const stripped = stripDangerousKeys(raw)
            expect(
                Object.prototype.hasOwnProperty.call(stripped, '__proto__')
            ).toBe(false)
        })

        it('getHistoricalDataset 拒絕 Object.prototype 繼承鍵', () => {
            expect(() => getHistoricalDataset('toString')).toThrow()
            expect(() => getHistoricalDataset('constructor')).toThrow()
            expect(() => getHistoricalDataset('__proto__')).toThrow()
        })
    })

    // ── P2-01: Service Worker 強化 ───────────────────────────
    describe('P2-01: Service Worker precache 檢查、主題快取策略、icon 路徑與 db.close()', () => {
        it('SW 不再引用不存在的 icon-192x192.png 且不依 hostname===localhost 判定 dev', () => {
            const swSource = readFileSync(
                resolve(process.cwd(), 'public/serviceWorker.js'),
                'utf-8'
            )
            expect(swSource).not.toContain('icon-192x192.png')
            expect(swSource).not.toContain("hostname === 'localhost'")
        })

        it('install 不快取 404/500、/themes/*.json 走 networkFirst、不快取 ?t= 並支援 getTodayTotal 關閉 db', async () => {
            const listeners = {}
            const store = new Map()
            const getBucket = name => {
                if (!store.has(name)) store.set(name, new Map())
                return store.get(name)
            }
            const cachesMock = {
                open: vi.fn(async name => {
                    const bucket = getBucket(name)
                    return {
                        put: vi.fn(async (req, res) => {
                            const url = typeof req === 'string' ? req : req.url
                            bucket.set(url, res)
                        }),
                        delete: vi.fn(async req => {
                            const url = typeof req === 'string' ? req : req.url
                            return bucket.delete(url)
                        }),
                        keys: vi.fn(async () =>
                            [...bucket.keys()].map(url => ({ url }))
                        ),
                    }
                }),
                keys: vi.fn(async () => [...store.keys()]),
                delete: vi.fn(async name => store.delete(name)),
                match: vi.fn(async req => {
                    const url = typeof req === 'string' ? req : req.url
                    for (const bucket of store.values()) {
                        if (bucket.has(url)) return bucket.get(url)
                    }
                    return undefined
                }),
            }

            const fetchMock = vi.fn(async url => {
                const u = typeof url === 'string' ? url : url.url
                if (u === '/manifest.json') {
                    return { ok: false, status: 404, type: 'basic' }
                }
                return {
                    ok: true,
                    status: 200,
                    type: 'basic',
                    json: async () => ({ assets: [] }),
                    clone() {
                        return { ...this }
                    },
                }
            })

            const closeSpy = vi.fn()
            const today = new Date()
            const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
            const fakeRecords = [
                { date: todayStr, type: 'expense', category: 'food', amount: 120, ledgerId: 1 },
                { date: todayStr, type: 'expense', category: 'transfer', amount: 500, ledgerId: 1 },
                { date: todayStr, type: 'expense', category: 'food', amount: 999, ledgerId: 2 },
            ]
            const indexedDBMock = {
                open: vi.fn(() => {
                    const req = {}
                    setTimeout(() => {
                        req.onsuccess?.({
                            target: {
                                result: {
                                    close: closeSpy,
                                    objectStoreNames: {
                                        contains: n =>
                                            n === 'records' || n === 'settings',
                                    },
                                    transaction: () => ({
                                        objectStore: name => {
                                            if (name === 'settings') {
                                                return {
                                                    get: () => {
                                                        const r = {}
                                                        setTimeout(() => {
                                                            r.result = {
                                                                key: 'activeLedgerId',
                                                                value: 1,
                                                            }
                                                            r.onsuccess?.()
                                                        }, 0)
                                                        return r
                                                    },
                                                }
                                            }
                                            return {
                                                openCursor: () => {
                                                    const cr = {}
                                                    let idx = 0
                                                    const step = () => {
                                                        if (
                                                            idx <
                                                            fakeRecords.length
                                                        ) {
                                                            const value =
                                                                fakeRecords[
                                                                    idx++
                                                                ]
                                                            cr.onsuccess?.({
                                                                target: {
                                                                    result: {
                                                                        value,
                                                                        continue:
                                                                            () =>
                                                                                setTimeout(
                                                                                    step,
                                                                                    0
                                                                                ),
                                                                    },
                                                                },
                                                            })
                                                        } else {
                                                            cr.onsuccess?.({
                                                                target: {
                                                                    result: null,
                                                                },
                                                            })
                                                        }
                                                    }
                                                    setTimeout(step, 0)
                                                    return cr
                                                },
                                            }
                                        },
                                    }),
                                },
                            },
                        })
                    }, 0)
                    return req
                }),
            }

            const selfObj = {
                location: { origin: 'https://jijun.the-walking-fish.com' },
                skipWaiting: vi.fn(async () => {}),
                clients: {
                    claim: vi.fn(async () => {}),
                    matchAll: vi.fn(async () => []),
                },
                addEventListener: vi.fn((t, h) => {
                    if (!listeners[t]) listeners[t] = []
                    listeners[t].push(h)
                }),
            }

            const context = vm.createContext({
                self: selfObj,
                caches: cachesMock,
                fetch: fetchMock,
                indexedDB: indexedDBMock,
                URL,
                Response,
                Headers,
                console: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
                setTimeout: (...a) => globalThis.setTimeout(...a),
                clearTimeout: (...a) => globalThis.clearTimeout(...a),
            })

            const swSource = readFileSync(
                resolve(process.cwd(), 'public/serviceWorker.js'),
                'utf-8'
            )
            vm.runInContext(swSource, context)

            // 1. install 不應快取 404 的 /manifest.json
            const installWaits = []
            listeners.install.forEach(h =>
                h({ waitUntil: p => installWaits.push(p) })
            )
            await Promise.all(installWaits)
            const appBucketKey = [...store.keys()].find(k =>
                k.startsWith('app-v')
            )
            const appBucket = appBucketKey ? store.get(appBucketKey) : undefined
            expect(appBucket?.has('/manifest.json')).toBe(false)
            expect(appBucket?.has('/index.html')).toBe(true)

            // 2. ?t= cache-buster 不應寫入 DYNAMIC_CACHE
            const bustUrl =
                'https://jijun.the-walking-fish.com/themes/index.json?t=123456'
            let respPromise = null
            listeners.fetch.forEach(h =>
                h({
                    request: {
                        url: bustUrl,
                        method: 'GET',
                        mode: 'cors',
                        cache: 'default',
                        destination: '',
                        headers: new Headers(),
                    },
                    respondWith: p => {
                        respPromise = p
                    },
                    waitUntil: vi.fn(),
                })
            )
            await respPromise
            const dynamicBucketKey = [...store.keys()].find(k =>
                k.startsWith('dynamic-v')
            )
            expect(
                (dynamicBucketKey && store.get(dynamicBucketKey)?.has(bustUrl)) ||
                    false
            ).toBe(false)

            // 3. getTodayTotal 排除 transfer 與非 activeLedgerId 並關閉 db
            const total = await context.getTodayTotal()
            expect(total).toEqual({ income: 0, expense: 120 })
            expect(closeSpy).toHaveBeenCalledTimes(1)
        })
    })
})
