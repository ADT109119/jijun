// ==================== SyncService 單元測試 ====================
// 測試重點：isSignedIn、isTokenExpiringSoon、getDeviceId、getServerUrl、setServerUrl
// 涉及網路的 method (signIn, backupToDrive, sync 等) 不在此測試

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── Mocks ────────────────────────────────────────────

// 避免實際載入原生 Google Auth 模組
vi.mock('@codetrix-studio/capacitor-google-auth', () => ({
    GoogleAuth: {
        initialize: vi.fn(),
        signIn: vi.fn(),
        signOut: vi.fn(),
    },
}))

// Mock utils.js
vi.mock('../../src/js/utils.js', () => ({
    showToast: vi.fn(),
    customConfirm: vi.fn(() => Promise.resolve(true)),
    customAlert: vi.fn(),
}))

// 模擬 Capacitor — 非原生
vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => false },
}))

// 在 import SyncService 之前設定 globalThis.Capacitor
globalThis.Capacitor = { isNativePlatform: () => false }

// 注意: vi.stubGlobal('import.meta.env') 對已載入模組無效（import.meta.env 是 Vite
// build 時注入的常量）。此 stub 僅表意，實際 env 值取決於 .env.local 是否存在。
// 若未來加入 .env.local 設定 VITE_SYNC_SERVER_URL，需要改用 vi.stubEnv。
vi.stubGlobal('import.meta.env', {
    VITE_GOOGLE_CLIENT_ID: 'test-client-id',
    VITE_GOOGLE_API_KEY: 'test-api-key',
    VITE_SYNC_SERVER_URL: undefined,
})

import { SyncService } from '../../src/js/syncService.js'
import DataService from '../../src/js/dataService.js'

// ── Helpers ──────────────────────────────────────────

/** 建立最小化 DataService mock */
function createMockDataService(overrides = {}) {
    const settings = {}
    const ledgers = []
    return {
        activeLedgerId: 1,
        getSetting: vi.fn(async key => {
            const val = settings[key]
            return val !== undefined ? { key, value: val } : null
        }),
        saveSetting: vi.fn(async ({ key, value }) => {
            settings[key] = value
            return true
        }),
        getCategorySetting: vi.fn(async () => null),
        saveCategorySetting: vi.fn(async () => true),
        logChange: vi.fn(),
        getLedgers: vi.fn(async () => ledgers),
        addLedger: vi.fn(async ledger => {
            ledgers.push(ledger)
            return ledgers.length
        }),
        updateLedger: vi.fn(async () => true),
        exportDataForSync: vi.fn(async () => ({ records: [] })),
        importDataFromSync: vi.fn(async () => true),
        deleteSyncLogsByIds: vi.fn(async () => true),
        clearSyncLog: vi.fn(async () => true),
        ...overrides,
    }
}

/** 建立 SyncService 實例 */
function createSyncService(ds) {
    return new SyncService(ds)
}

// ── 測試 ─────────────────────────────────────────────

describe('SyncService', () => {
    let ss, ds

    beforeEach(() => {
        localStorage.clear()
        vi.clearAllMocks()
        vi.restoreAllMocks()
        ds = createMockDataService()
        ss = createSyncService(ds)
    })

    afterEach(() => {
        // 清理定時器
        ss.stopAutoSync()
        ss.stopAutoBackup()
    })

    // ── Constructor ──────────────────────────────────

    describe('constructor', () => {
        it('初始狀態正確', () => {
            expect(ss.accessToken).toBeNull()
            expect(ss.refreshToken).toBeNull()
            expect(ss.tokenExpiresAt).toBeNull()
            expect(ss.userInfo).toBeNull()
            expect(ss._syncing).toBe(false)
        })

        it('使用預設伺服器 URL', () => {
            expect(ss.getServerUrl()).toBe(
                'https://jijun-server.the-walking-fish.com'
            )
        })

        it('產生 deviceId 並存入 localStorage', () => {
            const id = ss.deviceId
            expect(id).toBeDefined()
            expect(typeof id).toBe('string')
            expect(id.startsWith('dev_')).toBe(true)
            expect(localStorage.getItem('sync_device_id')).toBe(id)
        })

        it('讀取已有的 deviceId 從 localStorage', () => {
            localStorage.setItem('sync_device_id', 'dev_existing_12345')
            const ss2 = createSyncService(createMockDataService())
            expect(ss2.deviceId).toBe('dev_existing_12345')
            ss2.stopAutoSync()
            ss2.stopAutoBackup()
        })
    })

    // ── isSignedIn ───────────────────────────────────

    describe('isSignedIn', () => {
        it('沒有 token 時回傳 false', () => {
            expect(ss.isSignedIn()).toBe(false)
        })

        it('只有 accessToken 時回傳 false', () => {
            ss.accessToken = 'abc123'
            expect(ss.isSignedIn()).toBe(false)
        })

        it('只有 refreshToken 時回傳 false', () => {
            ss.refreshToken = 'xyz789'
            expect(ss.isSignedIn()).toBe(false)
        })

        it('兩個 token 都有時回傳 true', () => {
            ss.accessToken = 'abc123'
            ss.refreshToken = 'xyz789'
            expect(ss.isSignedIn()).toBe(true)
        })
    })

    // ── isTokenExpiringSoon ──────────────────────────

    describe('isTokenExpiringSoon', () => {
        it('沒有 expiresAt 時回傳 true（視為即將過期）', () => {
            ss.tokenExpiresAt = null
            expect(ss.isTokenExpiringSoon()).toBe(true)
        })

        it('token 遠未過期時回傳 false', () => {
            // 3600 秒後過期
            ss.tokenExpiresAt = Date.now() + 3600 * 1000
            expect(ss.isTokenExpiringSoon()).toBe(false)
        })

        it('token 剛好 5 分鐘後過期時回傳 false（臨界值不算過期）', () => {
            const now = Date.now()
            ss.tokenExpiresAt = now + 5 * 60 * 1000 + 100
            expect(ss.isTokenExpiringSoon()).toBe(false)
        })

        it('token 已過期時回傳 true', () => {
            ss.tokenExpiresAt = Date.now() - 1000
            expect(ss.isTokenExpiringSoon()).toBe(true)
        })

        it('token 4 分鐘 59 秒後過期時回傳 true', () => {
            ss.tokenExpiresAt = Date.now() + 4 * 60 * 1000 + 59 * 1000
            expect(ss.isTokenExpiringSoon()).toBe(true)
        })

        it('token 5 分鐘零 1 秒後過期時回傳 false', () => {
            ss.tokenExpiresAt = Date.now() + 5 * 60 * 1000 + 1 * 1000
            expect(ss.isTokenExpiringSoon()).toBe(false)
        })
    })

    // ── getDeviceId ──────────────────────────────────

    describe('getDeviceId', () => {
        it('第一次呼叫產生新 ID 並存入 localStorage', () => {
            localStorage.removeItem('sync_device_id')
            const ss2 = createSyncService(createMockDataService())
            const id = ss2.getDeviceId()
            expect(id).toBeDefined()
            expect(localStorage.getItem('sync_device_id')).toBe(id)
            ss2.stopAutoSync()
            ss2.stopAutoBackup()
        })

        it('第二次呼叫回傳相同的 ID', () => {
            localStorage.setItem('sync_device_id', 'dev_persistent_id')
            const ss2 = createSyncService(createMockDataService())
            const id1 = ss2.getDeviceId()
            const id2 = ss2.getDeviceId()
            expect(id1).toBe(id2)
            expect(id1).toBe('dev_persistent_id')
            ss2.stopAutoSync()
            ss2.stopAutoBackup()
        })

        it('ID 格式為 dev_ 開頭', () => {
            localStorage.removeItem('sync_device_id')
            const ss2 = createSyncService(createMockDataService())
            const id = ss2.getDeviceId()
            expect(id).toMatch(/^dev_/)
            ss2.stopAutoSync()
            ss2.stopAutoBackup()
        })
    })

    // ── getServerUrl / setServerUrl ──────────────────

    describe('getServerUrl / setServerUrl', () => {
        it('預設回傳 DEFAULT_SERVER_URL', () => {
            expect(ss.getServerUrl()).toBe(
                'https://jijun-server.the-walking-fish.com'
            )
        })

        it('setServerUrl 更新 URL', async () => {
            await ss.setServerUrl('https://custom.server.com')
            expect(ss.getServerUrl()).toBe('https://custom.server.com')
            expect(ds.saveSetting).toHaveBeenCalledWith({
                key: 'sync_server_url',
                value: 'https://custom.server.com',
            })
        })

        it('setServerUrl 移除結尾斜線', async () => {
            await ss.setServerUrl('https://custom.server.com/')
            expect(ss.getServerUrl()).toBe('https://custom.server.com')
        })

        it('setServerUrl 移除多個結尾斜線', async () => {
            await ss.setServerUrl('https://custom.server.com///')
            expect(ss.getServerUrl()).toBe('https://custom.server.com')
        })
    })

    // ── saveTokens ───────────────────────────────────

    describe('saveTokens', () => {
        it('正確呼叫 saveSetting 儲存 token 資料', async () => {
            ss.accessToken = 'access_token_123'
            ss.refreshToken = 'refresh_token_456'
            ss.tokenExpiresAt = Date.now() + 3600000
            ss.userInfo = { email: 'test@example.com' }

            await ss.saveTokens()

            expect(ds.saveSetting).toHaveBeenCalledWith({
                key: 'sync_tokens',
                value: {
                    access_token: 'access_token_123',
                    refresh_token: 'refresh_token_456',
                    expires_at: expect.any(Number),
                    user_info: { email: 'test@example.com' },
                    updated_at: expect.any(Number),
                },
            })
        })
    })

    // ── signOut ──────────────────────────────────────

    describe('signOut', () => {
        it('清除所有 token 和狀態', async () => {
            ss.accessToken = 'access_token'
            ss.refreshToken = 'refresh_token'
            ss.tokenExpiresAt = Date.now() + 1000
            ss.userInfo = { email: 'test@test.com' }

            await ss.signOut()

            expect(ss.accessToken).toBeNull()
            expect(ss.refreshToken).toBeNull()
            expect(ss.tokenExpiresAt).toBeNull()
            expect(ss.userInfo).toBeNull()
        })

        it('清除相關設定', async () => {
            ss.accessToken = 'access_token'
            ss.refreshToken = 'refresh_token'

            await ss.signOut()

            // 檢查 sync_tokens 被設為 null
            const saveCalls = ds.saveSetting.mock.calls
            expect(
                saveCalls.some(
                    c => c[0].key === 'sync_tokens' && c[0].value === null
                )
            ).toBe(true)
            expect(
                saveCalls.some(
                    c =>
                        c[0].key === 'sync_auto_enabled' && c[0].value === false
                )
            ).toBe(true)
            expect(
                saveCalls.some(
                    c =>
                        c[0].key === 'sync_auto_backup_enabled' &&
                        c[0].value === false
                )
            ).toBe(true)
            expect(
                saveCalls.some(
                    c =>
                        c[0].key === 'sync_drive_file_authorized' &&
                        c[0].value === false
                )
            ).toBe(true)
        })
    })

    // ── stopAutoSync / stopAutoBackup ────────────────

    describe('stopAutoSync / stopAutoBackup', () => {
        it('stopAutoSync 在非原生平台上安全執行', () => {
            expect(() => ss.stopAutoSync()).not.toThrow()
        })

        it('stopAutoBackup 安全執行', () => {
            expect(() => ss.stopAutoBackup()).not.toThrow()
        })

        it('多次呼叫 stopAutoSync 不丟錯', () => {
            ss.stopAutoSync()
            ss.stopAutoSync()
            ss.stopAutoSync()
        })

        it('多次呼叫 stopAutoBackup 不丟錯', () => {
            ss.stopAutoBackup()
            ss.stopAutoBackup()
        })
    })

    // ── isSharingAuthorized / ensureSharingPermission ─

    describe('isSharingAuthorized', () => {
        it('沒有設定時回傳 false', async () => {
            const result = await ss.isSharingAuthorized()
            expect(result).toBe(false)
        })

        it('設定為 true 時回傳 true', async () => {
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_drive_file_authorized') {
                    return { key, value: true }
                }
                return null
            })
            const result = await ss.isSharingAuthorized()
            expect(result).toBe(true)
        })

        it('設定為 false 時回傳 false', async () => {
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_drive_file_authorized') {
                    return { key, value: false }
                }
                return null
            })
            const result = await ss.isSharingAuthorized()
            expect(result).toBe(false)
        })
    })

    // ── ensureValidToken ─────────────────────────────

    describe('ensureValidToken', () => {
        it('有有效 token 時不拋錯', async () => {
            ss.accessToken = 'valid_token'
            ss.refreshToken = 'refresh_token'
            ss.tokenExpiresAt = Date.now() + 3600000 // 1 小時後過期

            // 需要 mock refreshAccessToken 避免實際呼叫
            ss.refreshAccessToken = vi.fn().mockResolvedValue(undefined)

            await expect(ss.ensureValidToken()).resolves.not.toThrow()
        })

        it('沒有 accessToken 時拋錯', async () => {
            ss.accessToken = null
            ss.refreshToken = null

            await expect(ss.ensureValidToken()).rejects.toThrow('Not signed in')
        })

        it('token 過期但有 refreshToken 時嘗試刷新', async () => {
            ss.accessToken = 'old_token'
            ss.refreshToken = 'refresh_token'
            ss.tokenExpiresAt = Date.now() - 1000 // 已過期

            const refreshSpy = vi.fn().mockResolvedValue(undefined)
            ss.refreshAccessToken = refreshSpy

            await ss.ensureValidToken()
            expect(refreshSpy).toHaveBeenCalled()
        })
    })

    // ── P01: UUID-based update for recurring_transactions ──
    describe('P01: _applyUpdate recurring_transactions uses UUID lookup', () => {
        let ds, ss
        const recurringUuid = 'rt-uuid-001'

        beforeEach(() => {
            vi.clearAllMocks()
            ds = createMockDataService({
                getByUUID: vi.fn(async (storeName, uuid) => {
                    // _applyUpdate 內部會查, 我的 fix 也會查 — 回傳相同的
                    if (storeName === 'recurring_transactions' && uuid === recurringUuid) {
                        return { id: 42, uuid: recurringUuid }
                    }
                    return null
                }),
                updateRecurringTransaction: vi.fn(async () => true),
                addRecurringTransaction: vi.fn(async () => 1),
                getAccounts: vi.fn(async () => []),
                getLedgers: vi.fn(async () => []),
            })
            ss = createSyncService(ds)
        })

        it('當 UUID 存在時，用 getByUUID 找到本地 ID 並更新', async () => {
            await ss._applyUpdate(
                'recurring_transactions',
                999, // 遠端 ID
                { uuid: recurringUuid, amount: 200 }
            )

            // _applyUpdate 內部 getByUUID → _applyUpdateWithId(42) → 我的 fix getByUUID(42)
            expect(ds.updateRecurringTransaction).toHaveBeenCalledWith(
                42,
                expect.any(Object),
                true
            )
            // 不應走 _applyAdd
            expect(ds.addRecurringTransaction).not.toHaveBeenCalled()
        })

        it('沒有 UUID 的資料時，走 legacy fallback（不更新）', async () => {
            await ss._applyUpdate(
                'recurring_transactions',
                55,
                { amount: 300 } // 沒有 uuid
            )

            // Legacy: 沒有 UUID 就只是 console.warn，不執行更新
            expect(ds.updateRecurringTransaction).not.toHaveBeenCalled()
            expect(ds.addRecurringTransaction).not.toHaveBeenCalled()
        })
    })

    // ── P01: _applyAdd for recurring_transactions ──
    describe('P01: _applyAdd recurring_transactions', () => {
        let ds, ss

        beforeEach(() => {
            vi.clearAllMocks()
            ds = createMockDataService({
                addRecurringTransaction: vi.fn(async () => 42),
                getByUUID: vi.fn(async () => null),
                getLedgers: vi.fn(async () => []),
                getAccounts: vi.fn(async () => []),
            })
            ss = createSyncService(ds)
        })

        it('_applyAdd("recurring_transactions", data) 應呼叫 addRecurringTransaction', async () => {
            await ss._applyAdd('recurring_transactions', {
                type: 'expense',
                amount: 100,
                frequency: 'monthly',
                interval: 1,
                nextDueDate: '2026-08-01',
                uuid: 'rt-uuid-add-1',
            })

            expect(ds.addRecurringTransaction).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'expense',
                    amount: 100,
                    uuid: 'rt-uuid-add-1',
                }),
                true
            )
        })

        it('應先解析 ledgerId 和 accountId（透過 _resolveLedgerId 與 _resolveRecurringAccountId）', async () => {
            ds.getLedgers = vi.fn(async () => [
                { id: 5, uuid: 'ledger-uu-5', name: '工作帳本' },
            ])
            ds.getAccounts = vi.fn(async () => [
                { id: 20, uuid: 'acc-uu-20', name: '銀行' },
            ])

            await ss._applyAdd('recurring_transactions', {
                type: 'expense',
                amount: 200,
                frequency: 'weekly',
                interval: 2,
                nextDueDate: '2026-08-15',
                ledgerUuid: 'ledger-uu-5',
                accountUuid: 'acc-uu-20',
                uuid: 'rt-uuid-add-2',
            })

            expect(ds.addRecurringTransaction).toHaveBeenCalledWith(
                expect.objectContaining({
                    ledgerId: 5,
                    accountId: 20,
                    amount: 200,
                }),
                true
            )
        })
    })

    // ── P01: _applyDelete for recurring_transactions ──
    describe('P01: _applyDelete recurring_transactions uses UUID lookup', () => {
        let ds, ss

        beforeEach(() => {
            vi.clearAllMocks()
        })

        it('_applyDelete("recurring_transactions", id, {uuid}) 應透過 UUID 查找後刪除', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async (storeName, uuid) => {
                    if (storeName === 'recurring_transactions' && uuid === 'rt-uuid-del-1') {
                        return { id: 77, uuid: 'rt-uuid-del-1' }
                    }
                    return null
                }),
                deleteRecurringTransaction: vi.fn(async () => true),
            })
            ss = createSyncService(ds)

            await ss._applyDelete('recurring_transactions', 999, {
                uuid: 'rt-uuid-del-1',
            })

            expect(ds.getByUUID).toHaveBeenCalledWith(
                'recurring_transactions',
                'rt-uuid-del-1'
            )
            expect(ds.deleteRecurringTransaction).toHaveBeenCalledWith(77, true)
        })

        it('UUID 不存在時應靜默跳過', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async () => null),
                deleteRecurringTransaction: vi.fn(async () => true),
            })
            ss = createSyncService(ds)

            await ss._applyDelete('recurring_transactions', 999, {
                uuid: 'rt-uuid-nonexistent',
            })

            expect(ds.getByUUID).toHaveBeenCalledWith(
                'recurring_transactions',
                'rt-uuid-nonexistent'
            )
            expect(ds.deleteRecurringTransaction).not.toHaveBeenCalled()
        })
    })

    // ── #SYNC-AMORT: amortizations 套用分支（分期計畫跨裝置/共用帳本同步）──
    describe('#SYNC-AMORT: _applyAdd amortizations', () => {
        let ds, ss

        beforeEach(() => {
            vi.clearAllMocks()
            ds = createMockDataService({
                addAmortization: vi.fn(async () => 88),
                getByUUID: vi.fn(async () => null),
                getLedgers: vi.fn(async () => [
                    { id: 5, uuid: 'ledger-uu-5', name: '工作帳本' },
                ]),
                getAccounts: vi.fn(async () => [
                    { id: 20, uuid: 'acc-uu-20', name: '台新卡' },
                ]),
            })
            ss = createSyncService(ds)
        })

        it('_applyAdd("amortizations", data) 應以 skipLog=true 呼叫 addAmortization', async () => {
            await ss._applyAdd('amortizations', {
                name: '手機分期',
                type: '分期',
                periods: 12,
                amount: 1000,
                uuid: 'am-uuid-add-1',
            })

            expect(ds.addAmortization).toHaveBeenCalledTimes(1)
            const [payload, skipLog] =
                ds.addAmortization.mock.calls[0]
            expect(skipLog).toBe(true)
            expect(payload).toEqual(
                expect.objectContaining({
                    name: '手機分期',
                    periods: 12,
                    uuid: 'am-uuid-add-1',
                })
            )
        })

        it('應移除遠端整數 id（本機 autoIncrement 產生，防撞名 ConstraintError）', async () => {
            await ss._applyAdd('amortizations', {
                id: 999, // 來源裝置整數 id
                name: '遠端分期',
                periods: 6,
                uuid: 'am-uuid-add-id',
            })

            const [payload] = ds.addAmortization.mock.calls[0]
            expect(payload.id).toBeUndefined()
            expect(payload.uuid).toBe('am-uuid-add-id')
        })

        it('應解析 ledgerUuid→ledgerId 與 accountUuid→accountId', async () => {
            await ss._applyAdd('amortizations', {
                name: '分期-with外鍵',
                periods: 3,
                ledgerUuid: 'ledger-uu-5',
                accountUuid: 'acc-uu-20',
                uuid: 'am-uuid-add-2',
            })

            const [payload] = ds.addAmortization.mock.calls[0]
            expect(payload.ledgerId).toBe(5)
            expect(payload.accountId).toBe(20)
        })

        it('_resolveAmortizationAccountId：uuid 比對不到應清為 null（防掛錯帳戶）', async () => {
            const resolved = await ss._resolveAmortizationAccountId({
                accountId: 777,
                accountUuid: 'acc-uu-not-exist',
            })
            expect(resolved.accountId).toBeNull()
        })

        it('_resolveAmortizationAccountId：無 accountUuid 舊資料保持不動', async () => {
            const resolved = await ss._resolveAmortizationAccountId({
                accountId: 42,
            })
            expect(resolved.accountId).toBe(42)
        })

        it('credit_statements 應被刻意跳過（本機計算產物，不落 dataService 寫入）', async () => {
            ds.addAmortization = vi.fn()
            ds.addRecord = vi.fn()
            const warnSpy = vi
                .spyOn(console, 'warn')
                .mockImplementation(() => {})

            await ss._applyAdd('credit_statements', {
                id: 7,
                accountId: 3,
                amount: 5000,
                uuid: 'cs-uuid-1',
            })

            expect(ds.addAmortization).not.toHaveBeenCalled()
            expect(ds.addRecord).not.toHaveBeenCalled()
            // 不應再走 default 的 Unknown store warn
            expect(
                warnSpy.mock.calls.some(c =>
                    String(c[0]).includes('Unknown store')
                )
            ).toBe(false)
        })
    })

    describe('#SYNC-AMORT: _applyUpdate amortizations', () => {
        let ds, ss
        const amortUuid = 'am-uuid-001'

        beforeEach(() => {
            vi.clearAllMocks()
            ds = createMockDataService({
                getByUUID: vi.fn(async (storeName, uuid) => {
                    if (storeName === 'amortizations' && uuid === amortUuid) {
                        return { id: 42, uuid: amortUuid }
                    }
                    return null
                }),
                updateAmortization: vi.fn(async () => ({})),
                addAmortization: vi.fn(async () => 1),
                getAccounts: vi.fn(async () => []),
                getLedgers: vi.fn(async () => []),
            })
            ss = createSyncService(ds)
        })

        it('當 UUID 存在時，套用端套用本地 ID 而非遠端整數 id', async () => {
            await ss._applyUpdate(
                'amortizations',
                999, // 遠端 ID
                { uuid: amortUuid, completedPeriods: 3 }
            )

            expect(ds.updateAmortization).toHaveBeenCalledWith(
                42,
                expect.objectContaining({ completedPeriods: 3 }),
                true
            )
            expect(ds.addAmortization).not.toHaveBeenCalled()
        })

        it('_applyUpdateWithId 本地找不到 UUID 時應跳過更新', async () => {
            await ss._applyUpdateWithId(
                'amortizations',
                999,
                { uuid: 'am-uuid-not-local', completedPeriods: 2 }
            )

            expect(ds.updateAmortization).not.toHaveBeenCalled()
        })

        it('credit_statements update 應被刻意跳過', async () => {
            await ss._applyUpdateWithId(
                'credit_statements',
                7,
                { uuid: 'cs-uuid-1', status: 'paid' }
            )
            expect(ds.updateAmortization).not.toHaveBeenCalled()
        })
    })

    describe('#SYNC-AMORT: _applyDelete amortizations', () => {
        beforeEach(() => {
            vi.clearAllMocks()
        })

        it('_applyDelete("amortizations", id, {uuid}) 應透過 UUID 查找後以本地 ID 刪除', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async (storeName, uuid) => {
                    if (
                        storeName === 'amortizations' &&
                        uuid === 'am-uuid-del-1'
                    ) {
                        return { id: 77, uuid: 'am-uuid-del-1' }
                    }
                    return null
                }),
                deleteAmortization: vi.fn(async () => true),
            })
            ss = createSyncService(ds)

            await ss._applyDelete('amortizations', 999, {
                uuid: 'am-uuid-del-1',
            })

            expect(ds.getByUUID).toHaveBeenCalledWith(
                'amortizations',
                'am-uuid-del-1'
            )
            expect(ds.deleteAmortization).toHaveBeenCalledWith(77, true)
        })

        it('UUID 不存在時應靜默跳過', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async () => null),
                deleteAmortization: vi.fn(async () => true),
            })
            ss = createSyncService(ds)

            await ss._applyDelete('amortizations', 999, {
                uuid: 'am-uuid-nonexistent',
            })

            expect(ds.deleteAmortization).not.toHaveBeenCalled()
        })

        it('credit_statements delete 應被刻意跳過', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async () => ({ id: 9 })),
                deleteAmortization: vi.fn(async () => true),
            })
            ss = createSyncService(ds)

            await ss._applyDeleteWithId('credit_statements', 9)
            expect(ds.deleteAmortization).not.toHaveBeenCalled()
        })
    })

    describe('#SYNC-AMORT: applyRemoteChanges 拓撲排序', () => {
        it('相同 timestamp 與操作時 accounts 先於 amortizations（外鍵先就位）', async () => {
            const order = []
            ss._applyAdd = vi.fn(async storeName => order.push(storeName))

            await ss.applyRemoteChanges([
                {
                    operation: 'add',
                    storeName: 'amortizations',
                    recordId: 2,
                    data: { id: 2 },
                    timestamp: 100,
                },
                {
                    operation: 'add',
                    storeName: 'accounts',
                    recordId: 1,
                    data: { id: 1 },
                    timestamp: 100,
                },
            ])

            expect(order).toEqual(['accounts', 'amortizations'])
        })
    })

    // ── P03: _applyUpdate upsert（UUID 不存在 → _applyAdd）──
    describe('P03: _applyUpdate upsert branch', () => {
        it('UUID 找不到時應轉為 _applyAdd（upsert）', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async () => null),
            })
            ss = createSyncService(ds)
            const applyAddSpy = vi.spyOn(ss, '_applyAdd').mockResolvedValue()

            await ss._applyUpdate('accounts', 999, {
                uuid: 'acc-uuid-new-1',
                name: '新帳戶',
            })

            expect(applyAddSpy).toHaveBeenCalledWith(
                'accounts',
                expect.objectContaining({ uuid: 'acc-uuid-new-1' }),
                expect.anything()
            )
        })

        it('UUID 存在時走 _applyUpdateWithId 而非 _applyAdd', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async (storeName, uuid) =>
                    uuid === 'acc-uuid-exist' ? { id: 42, uuid: 'acc-uuid-exist' } : null
                ),
            })
            ss = createSyncService(ds)
            const updateWithIdSpy = vi
                .spyOn(ss, '_applyUpdateWithId')
                .mockResolvedValue()
            const applyAddSpy = vi.spyOn(ss, '_applyAdd').mockResolvedValue()

            await ss._applyUpdate('accounts', 999, {
                uuid: 'acc-uuid-exist',
                name: '既有帳戶',
            })

            expect(updateWithIdSpy).toHaveBeenCalledWith(
                'accounts',
                42,
                expect.objectContaining({ uuid: 'acc-uuid-exist' }),
                {}
            )
            expect(applyAddSpy).not.toHaveBeenCalled()
        })
    })

    // ── P03: refreshAccessToken（401 → signOut）──
    describe('refreshAccessToken', () => {
        const originalFetch = globalThis.fetch

        beforeEach(() => {
            ss.refreshToken = 'refresh_token_123'
        })

        afterEach(() => {
            globalThis.fetch = originalFetch
        })

        it('沒有 refreshToken 時拋錯', async () => {
            ss.refreshToken = null
            await expect(ss.refreshAccessToken()).rejects.toThrow(
                'No refresh token'
            )
        })

        it('401 回應時呼叫 signOut 並拋出 Session expired', async () => {
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue({ ok: false, status: 401 })
            const signOutSpy = vi.spyOn(ss, 'signOut').mockResolvedValue()

            await expect(ss.refreshAccessToken()).rejects.toThrow(
                'Session expired, please sign in again'
            )
            expect(signOutSpy).toHaveBeenCalledTimes(1)
        })

        it('400 回應時也呼叫 signOut', async () => {
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue({ ok: false, status: 400 })
            const signOutSpy = vi.spyOn(ss, 'signOut').mockResolvedValue()

            await expect(ss.refreshAccessToken()).rejects.toThrow(
                'Session expired, please sign in again'
            )
            expect(signOutSpy).toHaveBeenCalledTimes(1)
        })

        it('其他狀態碼拋出 Token refresh failed 且不 signOut', async () => {
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue({ ok: false, status: 500 })
            const signOutSpy = vi.spyOn(ss, 'signOut').mockResolvedValue()

            await expect(ss.refreshAccessToken()).rejects.toThrow(
                'Token refresh failed (500)'
            )
            expect(signOutSpy).not.toHaveBeenCalled()
        })

        it('成功時更新 accessToken 並呼叫 saveTokens', async () => {
            globalThis.fetch = vi.fn().mockResolvedValue({
                ok: true,
                json: async () => ({
                    access_token: 'new_access_token',
                    expires_in: 7200,
                }),
            })
            ss.saveTokens = vi.fn().mockResolvedValue()

            await ss.refreshAccessToken()

            expect(ss.accessToken).toBe('new_access_token')
            expect(ss.tokenExpiresAt).toBeGreaterThan(Date.now())
            expect(ss.saveTokens).toHaveBeenCalledTimes(1)
        })
    })

    // ── P03: init() 流程 ──
    describe('init()', () => {
        it('從設定還原 token 與 serverUrl', async () => {
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_tokens') {
                    return {
                        key,
                        value: {
                            access_token: 'restored_access',
                            refresh_token: 'restored_refresh',
                            expires_at: Date.now() + 3600000,
                            user_info: { email: 'user@example.com' },
                        },
                    }
                }
                if (key === 'sync_server_url') {
                    return { key, value: 'https://custom.server.com' }
                }
                return null
            })
            ds.getLedgers = vi.fn(async () => [])

            await ss.init()

            expect(ss.accessToken).toBe('restored_access')
            expect(ss.refreshToken).toBe('restored_refresh')
            expect(ss.tokenExpiresAt).toBeTruthy()
            expect(ss.userInfo).toEqual({ email: 'user@example.com' })
            expect(ss.getServerUrl()).toBe('https://custom.server.com')
        })

        it('已登入且 token 即將過期時自動刷新', async () => {
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_tokens') {
                    return {
                        key,
                        value: {
                            access_token: 'expiring_access',
                            refresh_token: 'expiring_refresh',
                            expires_at: Date.now() - 1000, // 已過期
                        },
                    }
                }
                return null
            })
            ds.getLedgers = vi.fn(async () => [])
            const refreshSpy = vi
                .spyOn(ss, 'refreshAccessToken')
                .mockResolvedValue()

            await ss.init()

            expect(refreshSpy).toHaveBeenCalledTimes(1)
        })

        it('自動同步啟用且已登入時啟動 startAutoSync', async () => {
            const startAutoSyncSpy = vi
                .spyOn(ss, 'startAutoSync')
                .mockImplementation(() => {})
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_tokens') {
                    return {
                        key,
                        value: {
                            access_token: 'acc',
                            refresh_token: 'ref',
                            expires_at: Date.now() + 3600000,
                        },
                    }
                }
                if (key === 'sync_auto_enabled') return { key, value: true }
                return null
            })
            ds.getLedgers = vi.fn(async () => [])

            await ss.init()

            expect(startAutoSyncSpy).toHaveBeenCalledTimes(1)
        })

        it('未登入時即使自動同步啟用也不啟動', async () => {
            const startAutoSyncSpy = vi
                .spyOn(ss, 'startAutoSync')
                .mockImplementation(() => {})
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_auto_enabled') return { key, value: true }
                return null
            })
            ds.getLedgers = vi.fn(async () => [])

            await ss.init()

            expect(startAutoSyncSpy).not.toHaveBeenCalled()
        })

        it('自動備份啟用且已登入時啟動 startAutoBackup 並帶間隔', async () => {
            const startAutoBackupSpy = vi
                .spyOn(ss, 'startAutoBackup')
                .mockImplementation(() => {})
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_tokens') {
                    return {
                        key,
                        value: {
                            access_token: 'acc',
                            refresh_token: 'ref',
                            expires_at: Date.now() + 3600000,
                        },
                    }
                }
                if (key === 'sync_auto_backup_enabled')
                    return { key, value: true }
                if (key === 'sync_auto_backup_interval')
                    return { key, value: 'weekly' }
                return null
            })
            ds.getLedgers = vi.fn(async () => [])

            await ss.init()

            expect(startAutoBackupSpy).toHaveBeenCalledWith('weekly')
        })

        it('有共用帳本且未設定 sync_drive_file_authorized 時補設為 true', async () => {
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_tokens') {
                    return {
                        key,
                        value: {
                            access_token: 'acc',
                            refresh_token: 'ref',
                            expires_at: Date.now() + 3600000,
                        },
                    }
                }
                if (key === 'sync_drive_file_authorized') return null
                return null
            })
            ds.getLedgers = vi.fn(async () => [
                { id: 1, name: '共用帳本', isShared: true },
            ])
            const saveSpy = ds.saveSetting

            await ss.init()

            expect(saveSpy).toHaveBeenCalledWith({
                key: 'sync_drive_file_authorized',
                value: true,
            })
        })
    })

    // ── P03: cleanupOldBackups 保留策略 ──
    describe('cleanupOldBackups', () => {
        const day = 24 * 60 * 60 * 1000

        afterEach(() => {
            vi.useRealTimers()
        })

        it('沒有備份時直接返回', async () => {
            ss.listBackups = vi.fn().mockResolvedValue([])
            const deleteSpy = vi.spyOn(ss, 'deleteBackup').mockResolvedValue()

            await ss.cleanupOldBackups()

            expect(deleteSpy).not.toHaveBeenCalled()
        })

        it('近 7 天內的備份全部保留', async () => {
            vi.useFakeTimers()
            vi.setSystemTime(new Date('2026-06-15T00:00:00Z'))
            ss.listBackups = vi.fn().mockResolvedValue([
                { id: 'a', name: 'backup_a', createdTime: '2026-06-14T00:00:00Z' },
                { id: 'b', name: 'backup_b', createdTime: '2026-06-10T00:00:00Z' },
            ])
            const deleteSpy = vi.spyOn(ss, 'deleteBackup').mockResolvedValue()

            await ss.cleanupOldBackups()

            expect(deleteSpy).not.toHaveBeenCalled()
        })

        it('7 天~1 年：同月份僅保留最早一筆', async () => {
            vi.useFakeTimers()
            vi.setSystemTime(new Date('2026-06-15T00:00:00Z'))
            // 5 月兩筆備份（更晚的那筆 05-20 應被刪除，保留 05-05）
            ss.listBackups = vi.fn().mockResolvedValue([
                { id: 'later', createdTime: '2026-05-20T00:00:00Z' },
                { id: 'earlier', createdTime: '2026-05-05T00:00:00Z' },
            ])
            const deleteSpy = vi.spyOn(ss, 'deleteBackup').mockResolvedValue()

            await ss.cleanupOldBackups()

            expect(deleteSpy).toHaveBeenCalledTimes(1)
            expect(deleteSpy).toHaveBeenCalledWith('later')
        })

        it('7 天~1 年：不同月份各保留一筆', async () => {
            vi.useFakeTimers()
            vi.setSystemTime(new Date('2026-06-15T00:00:00Z'))
            ss.listBackups = vi.fn().mockResolvedValue([
                { id: 'may', createdTime: '2026-05-10T00:00:00Z' },
                { id: 'apr', createdTime: '2026-04-10T00:00:00Z' },
            ])
            const deleteSpy = vi.spyOn(ss, 'deleteBackup').mockResolvedValue()

            await ss.cleanupOldBackups()

            expect(deleteSpy).not.toHaveBeenCalled()
        })

        it('超過 1 年的備份一律刪除', async () => {
            vi.useFakeTimers()
            vi.setSystemTime(new Date('2026-06-15T00:00:00Z'))
            ss.listBackups = vi.fn().mockResolvedValue([
                { id: 'old', createdTime: '2024-06-10T00:00:00Z' },
            ])
            const deleteSpy = vi.spyOn(ss, 'deleteBackup').mockResolvedValue()

            await ss.cleanupOldBackups()

            expect(deleteSpy).toHaveBeenCalledTimes(1)
            expect(deleteSpy).toHaveBeenCalledWith('old')
        })

        it('混合情境：近 7 天保留 + 同月刪晚 + 跨月保留 + 逾 1 年刪除', async () => {
            vi.useFakeTimers()
            vi.setSystemTime(new Date('2026-06-15T00:00:00Z'))
            ss.listBackups = vi.fn().mockResolvedValue([
                { id: 'recent', createdTime: '2026-06-12T00:00:00Z' }, // 保留
                { id: 'may-later', createdTime: '2026-05-20T00:00:00Z' }, // 刪除（同月晚）
                { id: 'may-early', createdTime: '2026-05-02T00:00:00Z' }, // 保留（同月早）
                { id: 'apr', createdTime: '2026-04-10T00:00:00Z' }, // 保留（不同月）
                { id: 'year-old', createdTime: '2024-06-01T00:00:00Z' }, // 刪除（逾 1 年）
            ])
            const deleteSpy = vi.spyOn(ss, 'deleteBackup').mockResolvedValue()

            await ss.cleanupOldBackups()

            expect(deleteSpy).toHaveBeenCalledTimes(2)
            const deletedIds = deleteSpy.mock.calls.map(c => c[0]).sort()
            expect(deletedIds).toEqual(['may-later', 'year-old'])
        })
    })

    // ── P03: applyRemoteChanges 排序 ──
    describe('applyRemoteChanges 排序', () => {
        it('空變更列表直接返回', async () => {
            const addSpy = vi.spyOn(ss, '_applyAdd').mockResolvedValue()
            await ss.applyRemoteChanges([])
            expect(addSpy).not.toHaveBeenCalled()
        })

        it('依 timestamp 由舊到新套用', async () => {
            const order = []
            ss._applyAdd = vi.fn(async () => order.push('add'))
            ss._applyUpdate = vi.fn(async () => order.push('update'))
            ss._applyDelete = vi.fn(async () => order.push('delete'))

            await ss.applyRemoteChanges([
                { operation: 'update', storeName: 'records', recordId: 1, data: { id: 1 }, timestamp: 200 },
                { operation: 'add', storeName: 'records', recordId: 2, data: { id: 2 }, timestamp: 100 },
                { operation: 'delete', storeName: 'records', recordId: 3, data: { id: 3 }, timestamp: 300 },
            ])

            expect(order).toEqual(['add', 'update', 'delete'])
        })

        it('相同 timestamp 時依 add > update > delete 排序', async () => {
            const order = []
            ss._applyAdd = vi.fn(async () => order.push('add'))
            ss._applyUpdate = vi.fn(async () => order.push('update'))
            ss._applyDelete = vi.fn(async () => order.push('delete'))

            await ss.applyRemoteChanges([
                { operation: 'delete', storeName: 'records', recordId: 3, data: { id: 3 }, timestamp: 100 },
                { operation: 'update', storeName: 'records', recordId: 2, data: { id: 2 }, timestamp: 100 },
                { operation: 'add', storeName: 'records', recordId: 1, data: { id: 1 }, timestamp: 100 },
            ])

            expect(order).toEqual(['add', 'update', 'delete'])
        })

        it('相同 timestamp 與操作時依 topoOrder（ledgers 先於 accounts 先於 records）', async () => {
            const order = []
            ss._applyAdd = vi.fn(async (storeName) => order.push(storeName))

            await ss.applyRemoteChanges([
                { operation: 'add', storeName: 'records', recordId: 3, data: { id: 3 }, timestamp: 100 },
                { operation: 'add', storeName: 'ledgers', recordId: 1, data: { id: 1 }, timestamp: 100 },
                { operation: 'add', storeName: 'accounts', recordId: 2, data: { id: 2 }, timestamp: 100 },
            ])

            expect(order).toEqual(['ledgers', 'accounts', 'records'])
        })

        it('add 且 UUID 已存在時應視為冪等略過（不調用 _applyUpdateWithId 覆蓋較新本機資料）', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async (storeName, uuid) =>
                    uuid === 'existing-uuid' ? { id: 5, uuid: 'existing-uuid' } : null
                ),
            })
            ss = createSyncService(ds)
            const updateWithIdSpy = vi
                .spyOn(ss, '_applyUpdateWithId')
                .mockResolvedValue()
            const addSpy = vi.spyOn(ss, '_applyAdd').mockResolvedValue()

            await ss.applyRemoteChanges([
                {
                    operation: 'add',
                    storeName: 'records',
                    recordId: 999,
                    data: { id: 999, uuid: 'existing-uuid' },
                    timestamp: 100,
                },
            ])

            expect(updateWithIdSpy).not.toHaveBeenCalled()
            expect(addSpy).not.toHaveBeenCalled()
        })

        it('_applyAdd 在 UUID 已存在時直接略過不覆蓋', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async (storeName, uuid) =>
                    uuid === 'existing-uuid' ? { id: 5, uuid: 'existing-uuid', amount: 200 } : null
                ),
            })
            ss = createSyncService(ds)
            const updateWithIdSpy = vi
                .spyOn(ss, '_applyUpdateWithId')
                .mockResolvedValue()

            await ss._applyAdd('records', { id: 999, uuid: 'existing-uuid', amount: 100 })

            expect(updateWithIdSpy).not.toHaveBeenCalled()
        })

        it('支援 groupMeta 的拓撲排序與 _applyAdd / _applyUpdate / _applyDelete 分支呼叫', async () => {
            const saveGMSpy = vi.fn().mockResolvedValue()
            const deleteGMSpy = vi.fn().mockResolvedValue()
            ds = createMockDataService({
                saveGroupMeta: saveGMSpy,
                deleteGroupMeta: deleteGMSpy,
                getByUUID: vi.fn(async (storeName, uuid) =>
                    uuid === 'g-uuid-1' ? { id: 'g1', uuid: 'g-uuid-1' } : null
                ),
            })
            ss = createSyncService(ds)

            await ss._applyAdd('groupMeta', { uuid: 'g-uuid-new', name: '新群組' })
            expect(saveGMSpy).toHaveBeenCalledWith(
                expect.objectContaining({ uuid: 'g-uuid-new', name: '新群組' }),
                true
            )

            await ss._applyUpdateWithId('groupMeta', 'g1', { name: '已修改群組' })
            expect(saveGMSpy).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'g1', name: '已修改群組' }),
                true
            )

            await ss._applyDeleteWithId('groupMeta', 'g1')
            expect(deleteGMSpy).toHaveBeenCalledWith('g1', true)
        })

        it('_resolveAllForeignKeys 能正確將 record 的 groupUuid 解析為本地 groupId', async () => {
            ds = createMockDataService({
                getByUUID: vi.fn(async (storeName, uuid) =>
                    storeName === 'groupMeta' && uuid === 'g-uuid-100'
                        ? { id: 'local-g-100', uuid: 'g-uuid-100' }
                        : null
                ),
            })
            ss = createSyncService(ds)

            const resolved = await ss._resolveAllForeignKeys('records', {
                description: '群組交易',
                groupUuid: 'g-uuid-100',
            })

            expect(resolved.groupId).toBe('local-g-100')
        })
    })

    // ── Self-Hosted Sync（純自架 transport）──
    describe('self-host sync', () => {
        const originalFetch = globalThis.fetch

        afterEach(() => {
            globalThis.fetch = originalFetch
        })

        function jsonRes(status, body, extra = {}) {
            return {
                ok: status >= 200 && status < 300,
                status,
                json: async () => body,
                text: async () => JSON.stringify(body),
                ...extra,
            }
        }

        it('selfHostToken 存在時 isSignedIn() = true 且 isSelfHostMode() = true', () => {
            ss = createSyncService(createMockDataService())
            expect(ss.isSignedIn()).toBe(false)
            ss.selfHostToken = 'jijun_test_token'
            expect(ss.isSignedIn()).toBe(true)
            expect(ss.isSelfHostMode()).toBe(true)
        })

        it('selfHostLogin 成功：存入 token 與 username、清除 Google tokens、持久化到 settings', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.accessToken = 'old_google_access'
            ss.refreshToken = 'old_google_refresh'
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(
                    jsonRes(200, { token: 'sh-token-1', username: 'alice' })
                )
            const performSyncSpy = vi
                .spyOn(ss, 'performSync')
                .mockResolvedValue()

            await ss.selfHostLogin('alice', '1234')

            expect(ss.selfHostToken).toBe('sh-token-1')
            expect(ss.selfHostUsername).toBe('alice')
            expect(ss.accessToken).toBeNull()
            expect(ss.refreshToken).toBeNull()
            const url = globalThis.fetch.mock.calls[0][0]
            expect(url).toContain('/api/selfhost/login')
            expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body)).toEqual(
                expect.objectContaining({ username: 'alice', pin: '1234' })
            )
            // 憑證已持久化（含互斥防禦用的 updated_at 時間戳）
            const saved = await ds.getSetting('sync_selfhost')
            expect(saved.value).toEqual(
                expect.objectContaining({
                    token: 'sh-token-1',
                    username: 'alice',
                })
            )
            expect(typeof saved.value.updated_at).toBe('number')
            expect(performSyncSpy).toHaveBeenCalledWith(true)
        })

        it('selfHostLogin 401：拋錯且不存 token', async () => {
            ss = createSyncService(createMockDataService())
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(401, { error: 'Invalid username or PIN' }))
            await expect(ss.selfHostLogin('alice', 'wrong')).rejects.toThrow(
                'Invalid username or PIN'
            )
            expect(ss.selfHostToken).toBeNull()
        })

        it('selfHostRegister 201：同樣存入憑證', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(201, {
                    token: 'sh-token-new',
                    username: 'bob',
                    deviceId: ss.deviceId,
                })
            )
            vi.spyOn(ss, 'performSync').mockResolvedValue()

            await ss.selfHostRegister('bob', 'pin1234')

            expect(ss.selfHostToken).toBe('sh-token-new')
            expect(globalThis.fetch.mock.calls[0][0]).toContain(
                '/api/selfhost/register'
            )
            const body = JSON.parse(globalThis.fetch.mock.calls[0][1].body)
            expect(body.deviceId).toBe(ss.deviceId)
        })

        it('pushChanges 在 self-host 模式走 /push 並更新 last_push_timestamp', async () => {
            const pending = [
                {
                    deviceId: 'other',
                    operation: 'add',
                    storeName: 'records',
                    recordId: 9,
                    timestamp: 1700000000000,
                    data: { uuid: 'u-1' },
                },
            ]
            // 模擬真實 getChangesSince：since 推進後回空（>= 邊界）
            const getChangesSince = vi.fn(async since =>
                pending.filter(c => c.timestamp >= (since || 0))
            )
            ds = createMockDataService({ getChangesSince })
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(200, { added: 1, total: 1 }))
            const ensureSpy = vi.spyOn(ss, 'ensureValidToken')

            await ss.pushChanges()

            expect(ensureSpy).not.toHaveBeenCalled()
            // 只推一次（推完 since 推進後無變更）
            expect(globalThis.fetch).toHaveBeenCalledTimes(1)
            const call = globalThis.fetch.mock.calls[0]
            expect(call[0]).toContain('/api/selfhost/push')
            expect(call[1].headers.Authorization).toBe('Bearer sh-token-1')
            const body = JSON.parse(call[1].body)
            expect(body.deviceId).toBe(ss.deviceId)
            expect(body.changes).toHaveLength(1)
            const lastPush = await ds.getSetting('sync_last_push_timestamp')
            expect(lastPush.value).toBe(1700000000000)
        })

        it('pushChanges 超過 5000 筆時從最舊分批推完（早期變更不遺失）', async () => {
            // 5200 筆變更（timestamp 1..5200），跨 2 批
            const pending = Array.from({ length: 5200 }, (_, i) => ({
                deviceId: 'other',
                operation: 'add',
                storeName: 'records',
                recordId: i + 1,
                timestamp: i + 1,
                data: { uuid: `u-${i + 1}` },
            }))
            const getChangesSince = vi.fn(async since =>
                pending.filter(c => c.timestamp >= (since || 0))
            )
            ds = createMockDataService({ getChangesSince })
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            const pushedBatches = []
            globalThis.fetch = vi.fn(async (url, opts) => {
                pushedBatches.push(JSON.parse(opts.body).changes)
                return jsonRes(200, { added: 0, total: 0 })
            })

            await ss.pushChanges()

            // 兩批：5000 + 200，第一批是最舊 5000 筆（timestamp 1..5000）
            expect(globalThis.fetch).toHaveBeenCalledTimes(2)
            expect(pushedBatches[0]).toHaveLength(5000)
            expect(pushedBatches[0][0].timestamp).toBe(1)
            expect(pushedBatches[0][4999].timestamp).toBe(5000)
            expect(pushedBatches[1]).toHaveLength(200)
            expect(pushedBatches[1][0].timestamp).toBe(5001)
            expect(pushedBatches[1][199].timestamp).toBe(5200)
            // 5200 筆全部推送成功（早期變更不再被 slice(-5000) 丟棄）
            expect(
                pushedBatches.reduce((n, b) => n + b.length, 0)
            ).toBe(5200)
            const lastPush = await ds.getSetting('sync_last_push_timestamp')
            expect(lastPush.value).toBe(5200)
        })

        it('pushChanges 超過 5000 筆且切在同時間戳邊界時，同時間戳變更完整推送不被 maxTimestamp + 1 漏掉', async () => {
            // 前 4995 筆 timestamp 為 1..4995，後 200 筆（4996..5195）具有完全相同的 timestamp (5000)
            const pending = [
                ...Array.from({ length: 4995 }, (_, i) => ({
                    deviceId: 'other',
                    operation: 'add',
                    storeName: 'records',
                    recordId: i + 1,
                    timestamp: i + 1,
                    data: { uuid: `u-${i + 1}` },
                })),
                ...Array.from({ length: 200 }, (_, i) => ({
                    deviceId: 'other',
                    operation: 'add',
                    storeName: 'records',
                    recordId: 4996 + i,
                    timestamp: 5000,
                    data: { uuid: `u-same-${i + 1}` },
                })),
            ]
            const getChangesSince = vi.fn(async since =>
                pending.filter(c => c.timestamp >= (since || 0))
            )
            ds = createMockDataService({ getChangesSince })
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            const pushedBatches = []
            globalThis.fetch = vi.fn(async (url, opts) => {
                pushedBatches.push(JSON.parse(opts.body).changes)
                return jsonRes(200, { added: 0, total: 0 })
            })

            await ss.pushChanges()

            // 總共 5195 筆，分批推送且無任何一筆被跳過
            const totalPushed = pushedBatches.reduce((n, b) => n + b.length, 0)
            expect(totalPushed).toBe(5195)
            // 第一批在交界處切分（4995 筆），第二批處理所有同 timestamp 5000 的變更（200 筆）
            expect(pushedBatches[0]).toHaveLength(4995)
            expect(pushedBatches[1]).toHaveLength(200)
            expect(pushedBatches[1].every(c => c.timestamp === 5000)).toBe(true)
        })

        it('pushChanges 批次失敗時不推進 last_push_timestamp（下輪重推同一批）', async () => {
            const pending = [
                {
                    deviceId: 'other',
                    operation: 'add',
                    storeName: 'records',
                    recordId: 9,
                    timestamp: 1700000000000,
                    data: { uuid: 'u-1' },
                },
            ]
            const getChangesSince = vi.fn(async since =>
                pending.filter(c => c.timestamp >= (since || 0))
            )
            ds = createMockDataService({ getChangesSince })
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(500, { error: 'boom' }))

            await expect(ss.pushChanges()).rejects.toThrow()
            // 失敗時 cursor 未推進 → 下次同步會重推
            const lastPush = await ds.getSetting('sync_last_push_timestamp')
            expect(lastPush).toBeNull()
        })

        it('pushChanges 無變更時不打 fetch', async () => {
            ds = createMockDataService({
                getChangesSince: vi.fn(async () => []),
            })
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi.fn()

            await ss.pushChanges()

            expect(globalThis.fetch).not.toHaveBeenCalled()
        })

        it('pullChanges 在 self-host 模式走 /pull 並套用遠端變更', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            const recentTs = Date.now() - 1000
            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    devices: [
                        {
                            deviceId: 'dev_other',
                            changes: [
                                {
                                    deviceId: 'dev_other',
                                    operation: 'update',
                                    storeName: 'accounts',
                                    recordId: 2,
                                    timestamp: recentTs,
                                    data: { name: '新帳戶名' },
                                },
                            ],
                        },
                    ],
                })
            )
            const applySpy = vi
                .spyOn(ss, 'applyRemoteChanges')
                .mockResolvedValue()

            await ss.pullChanges()

            const url = globalThis.fetch.mock.calls[0][0]
            expect(url).toContain('/api/selfhost/pull')
            expect(url).toContain(`deviceId=${encodeURIComponent(ss.deviceId)}`)
            // 不再帶 since=本機時間（舊實作會用 Date.now() 過濾遠端變更時間戳，
            // 離線裝置的變更會被永久漏失）
            expect(url).not.toContain('since=')
            expect(applySpy).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({ storeName: 'accounts', recordId: 2 }),
                ])
            )
            // 已套用鍵持久化（appliedKeys 去重，與共用帳本相同模式）
            const applied = await ds.getSetting('sync_selfhost_applied_keys')
            expect(applied.value).toContain(
                `dev_other|${recentTs}|update|accounts|2`
            )
        })

        it('pullChanges 已套用過的遠端變更不重複套用（appliedKeys 去重）', async () => {
            ds = createMockDataService({
                getSetting: vi.fn(async key => {
                    if (key === 'sync_selfhost_applied_keys')
                        return {
                            key,
                            value: [`dev_other|1700000000001|update|accounts`],
                        }
                    return null
                }),
            })
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    devices: [
                        {
                            deviceId: 'dev_other',
                            changes: [
                                {
                                    deviceId: 'dev_other',
                                    operation: 'update',
                                    storeName: 'accounts',
                                    recordId: 2,
                                    timestamp: 1700000000001,
                                    data: { name: '新帳戶名' },
                                },
                            ],
                        },
                    ],
                })
            )
            const applySpy = vi
                .spyOn(ss, 'applyRemoteChanges')
                .mockResolvedValue()

            await ss.pullChanges()

            // 該變更 key 已在 appliedKeys → 不再套用
            expect(applySpy).not.toHaveBeenCalled()
        })

        it('Drive pullChanges：離線裝置的舊 timestamp 變更不被本機時間過濾掉（D1 / agy 發現）', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.accessToken = 'drive-token'
            ss.refreshToken = 'r'
            ss.tokenExpiresAt = Date.now() + 3600000
            const recentTs = Date.now() - 1000
            // 離線變更：5 天前（遠早於 lastPullTime=1 天前，舊過濾法會漏失；
            // 大於 30 天前，能通過 trim）
            const offlineTs = Date.now() - 5 * 24 * 60 * 60 * 1000
            const offlineChange = {
                operation: 'add',
                storeName: 'records',
                recordId: 5,
                timestamp: offlineTs, // 遠早於上次拉取時間（離線期間產生）
                data: { uuid: 'u-offline' },
            }
            // 檔案層：modifiedTime 較新（需下載）；舊過濾法下
            // c.timestamp(offlineTs) < lastPullTime(1 天前) 會被永久漏失
            const lastPullTime = Date.now() - 24 * 60 * 60 * 1000
            const pullTimestamps = { 'sync_log_dev_B.json': lastPullTime }
            const files = [
                {
                    id: 'file-B',
                    name: 'sync_log_dev_B.json',
                    modifiedTime: new Date(recentTs).toISOString(),
                },
            ]
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(
                    jsonRes(200, { files, __marker: 'list' })
                )
            ss._downloadFile = vi.fn(async () => ({
                data: { deviceId: 'dev_B', timestamp: recentTs, changes: [offlineChange] },
            }))
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_personal_applied_keys')
                    return { key, value: [] }
                return null
            })
            const applySpy = vi
                .spyOn(ss, 'applyRemoteChanges')
                .mockResolvedValue()

            await ss.pullChanges()

            // 離線變更被套用（舊實作會因 timestamp 過濾而漏掉）
            expect(applySpy).toHaveBeenCalledTimes(1)
            expect(applySpy.mock.calls[0][0]).toEqual([offlineChange])
            // 去重鍵持久化（新架構：sync_personal_applied_keys，
            // _changeKey 含 uuid 後綴；來源裝置缺 change.deviceId 時為 unknown）
            const keysSave = ds.saveSetting.mock.calls.find(
                c => c[0].key === 'sync_personal_applied_keys'
            )
            expect(keysSave, 'saveSetting 應寫入 sync_personal_applied_keys').toBeTruthy()
            expect(keysSave[0].value).toContain(
                `unknown|${offlineTs}|add|records|u-offline`
            )
        })

        it('Drive pullChanges：appliedKeys 已含的變更不重複套用（冪等重放）', async () => {
            const recentTs = Date.now() - 1000
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.accessToken = 'drive-token'
            ss.refreshToken = 'r'
            ss.tokenExpiresAt = Date.now() + 3600000
            const knownChange = {
                operation: 'update',
                storeName: 'accounts',
                recordId: 2,
                timestamp: recentTs,
                data: { name: '舊' },
            }
            const newChange = {
                operation: 'add',
                storeName: 'records',
                recordId: 9,
                timestamp: recentTs + 1,
                data: { uuid: 'u-new' },
            }
            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    files: [
                        {
                            id: 'file-B',
                            name: 'sync_log_dev_B.json',
                            modifiedTime: new Date(recentTs + 5).toISOString(),
                        },
                    ],
                })
            )
            ss._downloadFile = vi.fn(async () => ({
                data: {
                    deviceId: 'dev_B',
                    timestamp: recentTs + 5,
                    changes: [knownChange, newChange],
                },
            }))
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_personal_applied_keys')
                    return { key, value: [`unknown|${recentTs}|update|accounts|2`] }
                return null
            })
            const applySpy = vi
                .spyOn(ss, 'applyRemoteChanges')
                .mockResolvedValue()

            await ss.pullChanges()

            // 只套用新變更，已知的跳過
            expect(applySpy).toHaveBeenCalledTimes(1)
            expect(applySpy.mock.calls[0][0]).toEqual([newChange])
        })

        it('401 回應時自動清除 self-host token（自動登出）', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(401, { error: 'Unauthorized' }))

            await expect(ss.listBackups()).rejects.toThrow()
            expect(ss.selfHostToken).toBeNull()
            const saved = await ds.getSetting('sync_selfhost')
            expect(saved?.value).toBeNull()
        })

        it('backupToDrive 在 self-host 模式走 /backup 端點', async () => {
            ds = createMockDataService({
                exportDataForSync: vi.fn(async () => ({ records: [{ a: 1 }] })),
            })
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(
                    jsonRes(201, { id: 1, fileName: 'x.json', size: 10 })
                )
            const ensureSpy = vi.spyOn(ss, 'ensureValidToken')

            await ss.backupToDrive()

            expect(ensureSpy).not.toHaveBeenCalled()
            const call = globalThis.fetch.mock.calls[0]
            expect(call[0]).toContain('/api/selfhost/backup')
            const body = JSON.parse(call[1].body)
            expect(body.fileName).toMatch(/^backup_/)
            const content = JSON.parse(body.content)
            expect(content.records).toEqual([{ a: 1 }])
            expect(content.backup_device).toBe(ss.deviceId)
            expect(body.deviceId).toBe(ss.deviceId)
        })

        it('listBackups 在 self-host 模式回傳 Drive 相容欄位', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    backups: [
                        {
                            id: '5',
                            name: 'backup_x.json',
                            size: '123',
                            createdTime: '2026-01-01T00:00:00.000Z',
                        },
                    ],
                })
            )

            const backups = await ss.listBackups()

            expect(backups[0].id).toBe('5')
            expect(backups[0].name).toBe('backup_x.json')
        })

        it('restoreFromDrive 在 self-host 模式走 GET /backups/:id', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'sh-token-1'
            const backupPayload = { records: [] }
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(
                    jsonRes(200, backupPayload, {
                        json: async () => backupPayload,
                    })
                )

            const data = await ss.restoreFromDrive('5')

            expect(globalThis.fetch.mock.calls[0][0]).toContain(
                '/api/selfhost/backups/5'
            )
            expect(data).toEqual(backupPayload)
        })

        it('deleteBackup 在 self-host 模式走 DELETE /backups/:id', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(200, { deleted: true }))

            await ss.deleteBackup('5')

            const call = globalThis.fetch.mock.calls[0]
            expect(call[0]).toContain('/api/selfhost/backups/5')
            expect(call[1].method).toBe('DELETE')
        })

        it('selfHostCheckServer：health.selfHosted=true → true；false → false', async () => {
            ss = createSyncService(createMockDataService())
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(200, { selfHosted: true }))
            expect(await ss.selfHostCheckServer()).toBe(true)

            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(200, { selfHosted: false }))
            expect(await ss.selfHostCheckServer()).toBe(false)
        })

        it('init() 還原 self-host 憑證', async () => {
            // getLedgers 回傳空避免 startAutoSync 副作用
            ds = createMockDataService({
                getLedgers: vi.fn(async () => []),
            })
            const stored = {
                key: 'sync_selfhost',
                value: { token: 'sh-restored', username: 'carol' },
            }
            ds.getSetting.mockImplementation(async key =>
                key === 'sync_selfhost' ? stored : null
            )
            ss = createSyncService(ds)
            await ss.init()

            expect(ss.selfHostToken).toBe('sh-restored')
            expect(ss.selfHostUsername).toBe('carol')
        })

        it('signOut() 清除 self-host 憑證與 settings', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            ss.selfHostUsername = 'dave'

            await ss.signOut()

            expect(ss.selfHostToken).toBeNull()
            expect(ss.selfHostUsername).toBeNull()
            const saved = await ds.getSetting('sync_selfhost')
            expect(saved?.value).toBeNull()
        })

        // ── Shared Ledgers（跨帳號共用帳本）──

        it('_selfHostSharedFetch：200 回傳 {uuid,name,content}；404 → null', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    uuid: 'u-1',
                    name: '家庭支出',
                    content: { deviceId: 'd1', timestamp: 1, changes: [] },
                })
            )
            const res = await ss._selfHostSharedFetch('u-1')
            expect(res.uuid).toBe('u-1')
            expect(globalThis.fetch.mock.calls[0][0]).toContain(
                '/api/selfhost/shared/u-1'
            )

            globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(404, {}))
            expect(await ss._selfHostSharedFetch('nope')).toBeNull()
        })

        it('_selfHostSharedPut：PUT content；失敗拋 server error', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi
                .fn()
                .mockResolvedValueOnce(jsonRes(200, { modifiedAt: 123 }))
            const content = { deviceId: 'd1', timestamp: 1, changes: [] }
            await ss._selfHostSharedPut('u-1', content)
            const call = globalThis.fetch.mock.calls[0]
            expect(call[1].method).toBe('PUT')
            expect(JSON.parse(call[1].body)).toEqual({ content })

            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(403, { error: 'Not a member' }))
            await expect(ss._selfHostSharedPut('u-1', content)).rejects.toThrow(
                'Not a member'
            )
        })

        it('_selfHostSharedCreate：POST 帶 ledgerUuid/name/content', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(201, { uuid: 'u-1' }))
            await ss._selfHostSharedCreate('u-1', '家庭支出', { changes: [] })
            const call = globalThis.fetch.mock.calls[0]
            expect(call[0]).toContain('/api/selfhost/shared')
            expect(call[1].method).toBe('POST')
            expect(JSON.parse(call[1].body)).toEqual({
                ledgerUuid: 'u-1',
                name: '家庭支出',
                content: { changes: [] },
            })
        })

        it('_selfHostSharedLookup：回傳 {found, uuid}', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, { found: true, uuid: 'u-1', name: 'x' })
            )
            const res = await ss._selfHostSharedLookup('u-1-abc')
            expect(res.found).toBe(true)
            expect(globalThis.fetch.mock.calls[0][0]).toContain(
                '/api/selfhost/shared/lookup?code=u-1-abc'
            )
        })

        it('_selfHostSharedAddMember / ListMembers / RemoveMember / Delete', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'sh-token-1'
            globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, {}))

            await ss._selfHostSharedAddMember('u-1', 'bob')
            expect(globalThis.fetch.mock.calls[0][1].method).toBe('POST')
            expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body)).toEqual({
                username: 'bob',
            })

            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    members: [{ username: 'alice', isOwner: true }],
                    isOwner: true,
                })
            )
            const list = await ss._selfHostSharedListMembers('u-1')
            expect(list.members.length).toBe(1)
            expect(list.isOwner).toBe(true)

            globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, {}))
            await ss._selfHostSharedRemoveMember('u-1', 'bob')
            expect(globalThis.fetch.mock.calls[0][1].method).toBe('DELETE')
            expect(globalThis.fetch.mock.calls[0][0]).toContain(
                '/members/bob'
            )

            globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, {}))
            await ss._selfHostSharedDelete('u-1')
            expect(globalThis.fetch.mock.calls[0][1].method).toBe('DELETE')
            expect(globalThis.fetch.mock.calls[0][0]).toContain(
                '/api/selfhost/shared/u-1'
            )
        })

        it('pushSharedLedgerChanges 在 self-host 模式走完整比對式 PUT', async () => {
            ds = createMockDataService({
                getChangesSince: vi
                    .fn()
                    .mockResolvedValue([
                        {
                            deviceId: 'dev_me',
                            operation: 'add',
                            storeName: 'records',
                            timestamp: 100,
                            data: { uuid: 'r1' },
                        },
                    ]),
            })
            ds.getLedgers.mockResolvedValue([
                {
                    id: 1,
                    name: '家庭支出',
                    uuid: 'ledger-uuid-1',
                    isShared: true,
                    sharedFileId: 'ledger-uuid-1',
                    type: 'shared',
                },
            ])
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            ss.deviceId = 'dev_me'

            // fetch: 先 GET shared（空 log），再 PUT merged
            globalThis.fetch = vi
                .fn()
                .mockResolvedValueOnce(
                    jsonRes(200, {
                        uuid: 'ledger-uuid-1',
                        content: { deviceId: 'x', timestamp: 0, changes: [] },
                    })
                )
                .mockResolvedValueOnce(jsonRes(200, { modifiedAt: 1 }))

            await ss.pushSharedLedgerChanges()

            const calls = globalThis.fetch.mock.calls
            expect(calls[0][0]).toContain('/api/selfhost/shared/ledger-uuid-1')
            expect(calls[1][1].method).toBe('PUT')
            const putBody = JSON.parse(calls[1][1].body).content
            expect(putBody.changes.length).toBe(1)
            expect(putBody.changes[0].deviceId).toBe('dev_me')
        })

        it('pullSharedLedgerChanges 在 self-host 模式套用他裝置變更並記錄 appliedKeys', async () => {
            ds = createMockDataService()
            ds.getLedgers.mockResolvedValue([
                {
                    id: 1,
                    name: '家庭支出',
                    uuid: 'ledger-uuid-1',
                    isShared: true,
                    sharedFileId: 'ledger-uuid-1',
                    type: 'shared',
                },
            ])
            ds.getSetting.mockResolvedValue({ value: [] })
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            ss.deviceId = 'dev_me'
            const applySpy = vi.spyOn(ss, 'applyRemoteChanges').mockResolvedValue()

            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    uuid: 'ledger-uuid-1',
                    content: {
                        deviceId: 'x',
                        timestamp: 0,
                        changes: [
                            {
                                deviceId: 'dev_other',
                                operation: 'add',
                                storeName: 'records',
                                timestamp: 200,
                                data: { uuid: 'r2' },
                            },
                            {
                                deviceId: 'dev_me',
                                operation: 'add',
                                storeName: 'records',
                                timestamp: 100,
                                data: { uuid: 'r1' },
                            },
                        ],
                    },
                })
            )

            await ss.pullSharedLedgerChanges()

            // 只套用其他裝置的 1 筆（自己的略過）
            expect(applySpy).toHaveBeenCalledTimes(1)
            expect(applySpy.mock.calls[0][0].length).toBe(1)
            expect(applySpy.mock.calls[0][0][0].deviceId).toBe('dev_other')
            // appliedKeys 已持久化
            expect(ds.saveSetting).toHaveBeenCalledWith(
                expect.objectContaining({ key: 'sync_shared_applied_keys' })
            )
        })

        it('pullSharedLedgerChanges 在遇到 null 或缺少欄位的畸形 change 時安全略過不拋錯 (P2-01)', async () => {
            ds = createMockDataService()
            ds.getLedgers.mockResolvedValue([
                {
                    id: 1,
                    name: '家庭支出',
                    uuid: 'ledger-uuid-1',
                    isShared: true,
                    sharedFileId: 'ledger-uuid-1',
                    type: 'shared',
                },
            ])
            ds.getSetting.mockResolvedValue({ value: [] })
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-token-1'
            ss.deviceId = 'dev_me'
            const applySpy = vi.spyOn(ss, 'applyRemoteChanges').mockResolvedValue()

            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    uuid: 'ledger-uuid-1',
                    content: {
                        deviceId: 'x',
                        timestamp: 0,
                        changes: [
                            null,
                            undefined,
                            {},
                            { invalid: true },
                            {
                                deviceId: 'dev_other',
                                operation: 'add',
                                storeName: 'records',
                                timestamp: 200,
                                data: { uuid: 'r2' },
                            },
                        ],
                    },
                })
            )

            await expect(ss.pullSharedLedgerChanges()).resolves.not.toThrow()
            expect(applySpy).toHaveBeenCalledTimes(1)
            expect(applySpy.mock.calls[0][0].length).toBe(1)
            expect(applySpy.mock.calls[0][0][0].data.uuid).toBe('r2')
        })

        // ── Admin（帳號管理）──

        it('adminCreateUser：POST /admin/users 回傳 pin', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'admin-token'
            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(201, { id: 2, username: 'bob', pin: 'bob-pin-1' })
            )
            const res = await ss.adminCreateUser('bob', 'bob-pin-1')
            expect(res.username).toBe('bob')
            expect(res.pin).toBe('bob-pin-1')
            expect(globalThis.fetch.mock.calls[0][0]).toContain(
                '/api/selfhost/admin/users'
            )
        })

        it('adminListUsers：403 → 需要管理員權限', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'user-token'
            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(403, { error: 'Admin access required' }))
            await expect(ss.adminListUsers()).rejects.toThrow('需要管理員權限')
        })

        it('adminResetPin / adminDeleteUser / adminSetRegister', async () => {
            ss = createSyncService(createMockDataService())
            ss.selfHostToken = 'admin-token'

            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, { username: 'bob', pin: 'new-pin' })
            )
            await ss.adminResetPin('bob', 'new-pin')
            expect(globalThis.fetch.mock.calls[0][0]).toContain(
                '/admin/users/bob/reset-pin'
            )
            expect(globalThis.fetch.mock.calls[0][1].method).toBe('POST')

            globalThis.fetch = vi.fn().mockResolvedValue(jsonRes(200, {}))
            await ss.adminDeleteUser('bob')
            expect(globalThis.fetch.mock.calls[0][1].method).toBe('DELETE')

            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(jsonRes(200, { registerEnabled: true }))
            const res = await ss.adminSetRegister(true)
            expect(res.registerEnabled).toBe(true)
            expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body)).toEqual({
                enabled: true,
            })
        })
    })

    // ── 雙通道互斥：Google 登入必須清除自架憑證（2026-09-04 修復單向互斥）──
    describe('handleAuthCallback 清除自架憑證（雙通道互斥）', () => {
        const originalFetch = globalThis.fetch

        afterEach(() => {
            globalThis.fetch = originalFetch
        })

        function jsonRes(status, body) {
            return {
                ok: status >= 200 && status < 300,
                status,
                json: async () => body,
                text: async () => JSON.stringify(body),
            }
        }

        it('Google 登入成功時清除 selfHostToken / selfHostUsername 並持久化 sync_selfhost=null', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            // 模擬已登入自架帳號（殘留狀態）
            ss.selfHostToken = 'sh-zombie-token'
            ss.selfHostUsername = 'alice'
            // fetchUserInfo 走 googleapis，mock 掉（fetchUserInfo 失敗只 warn，不影響）
            vi.spyOn(ss, 'fetchUserInfo').mockResolvedValue()

            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    access_token: 'g-access',
                    refresh_token: 'g-refresh',
                    expires_in: 3600,
                })
            )

            await ss.handleAuthCallback('auth-code-123')

            // Google token 已設定
            expect(ss.accessToken).toBe('g-access')
            expect(ss.refreshToken).toBe('g-refresh')
            // 自架憑證已清除（核心修復驗證）
            expect(ss.selfHostToken).toBeNull()
            expect(ss.selfHostUsername).toBeNull()
            expect(ss.isSelfHostMode()).toBe(false)
            // 持久化：sync_selfhost 已清空
            const saved = await ds.getSetting('sync_selfhost')
            expect(saved?.value ?? null).toBeNull()
        })

        it('token exchange 失敗時不會清除自架憑證（維持原值）', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.selfHostToken = 'sh-zombie-token'
            ss.selfHostUsername = 'alice'

            globalThis.fetch = vi.fn().mockResolvedValue(
                jsonRes(500, { error: 'Token exchange failed' })
            )

            await expect(ss.handleAuthCallback('bad-code')).rejects.toThrow(
                'Token exchange failed'
            )
            // 失敗時不觸發清除（避免登入失敗卻把自架憑證清掉）
            expect(ss.selfHostToken).toBe('sh-zombie-token')
            expect(ss.selfHostUsername).toBe('alice')
            expect(ss.accessToken).toBeNull()
        })

        it('原生登入傳入空 redirectUri 時送出 redirect_uri: ""，預設送出 postmessage', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            const fetchSpy = vi.fn().mockResolvedValue(
                jsonRes(200, {
                    access_token: 'g-access',
                    refresh_token: 'g-refresh',
                    expires_in: 3600,
                })
            )
            globalThis.fetch = fetchSpy

            await ss.handleAuthCallback('native-code', '')
            const nativeBody = JSON.parse(fetchSpy.mock.calls[0][1].body)
            expect(nativeBody).toEqual({
                code: 'native-code',
                redirect_uri: '',
            })

            fetchSpy.mockClear()
            await ss.handleAuthCallback('web-code')
            const webBody = JSON.parse(fetchSpy.mock.calls[0][1].body)
            expect(webBody).toEqual({
                code: 'web-code',
                redirect_uri: 'postmessage',
            })
        })

        it('對稱性驗證：自架登入清除 Google token（既有行為回歸）', async () => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.accessToken = 'g-access'
            ss.refreshToken = 'g-refresh'

            globalThis.fetch = vi
                .fn()
                .mockResolvedValue(
                    jsonRes(200, { token: 'sh-token-x', username: 'bob' })
                )
            vi.spyOn(ss, 'performSync').mockResolvedValue()

            await ss.selfHostLogin('bob', '1234')

            expect(ss.selfHostToken).toBe('sh-token-x')
            expect(ss.accessToken).toBeNull()
            expect(ss.refreshToken).toBeNull()
        })
    })
})

describe('SyncService per-device helpers', () => {
    let ss, ds
    const originalFetch = globalThis.fetch

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
    })

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    it('_changeKey 使用 deviceId|timestamp|operation|storeName 格式', () => {
        const k = ss._changeKey({
            deviceId: 'dev_a',
            timestamp: 123,
            operation: 'add',
            storeName: 'records',
        })
        expect(k).toBe('dev_a|123|add|records')
    })

    it('_changeKey 對缺少 deviceId 的變更改用 unknown', () => {
        const k = ss._changeKey({ timestamp: 5, operation: 'delete', storeName: 'debts' })
        expect(k).toBe('unknown|5|delete|debts')
    })

    it('_manifestFileName 取 uuid 前 8 碼', () => {
        expect(ss._manifestFileName('abcdefghijk-1234')).toBe(
            'EasyAccounting_SharedManifest_abcdefgh.json'
        )
    })

    it('_deviceLogFileName 含 uuid 前 8 碼與 deviceId', () => {
        ss.deviceId = 'dev_x'
        expect(ss._deviceLogFileName('abcdefghijk-1234')).toBe(
            'EasyAccounting_SharedLog_abcdefgh_dev_x.json'
        )
    })

    it('_findFileInDrive 遇 403 授權錯誤時拋出（不誤判為檔案不存在）', async () => {
        ss.accessToken = 'tok'
        globalThis.fetch = vi
            .fn()
            .mockResolvedValue({ ok: false, status: 403 })

        await expect(
            ss._findFileInDrive('EasyAccounting_SharedManifest_abcdefgh.json')
        ).rejects.toThrow('Drive search failed (403)')
    })
})

describe('SyncService _appendToDeviceLog', () => {
    let ss, ds
    const originalFetch = globalThis.fetch

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
    })

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    it('合併雲端沒有的變更並回傳筆數', async () => {
        const now = Date.now()
        const cloud = {
            ledgerUuid: 'u1',
            deviceId: 'dev_x',
            changes: [{ deviceId: 'dev_x', timestamp: now - 60000, operation: 'add', storeName: 'records', data: {} }],
        }
        globalThis.fetch = vi.fn(async (_url, opts) => {
            if (opts?.method === 'PATCH') return { ok: true, json: async () => ({}) }
            return { ok: true, json: async () => cloud }
        })
        const n = await ss._appendToDeviceLog('file_1', [
            cloud.changes[0], // 已存在
            { deviceId: 'dev_x', timestamp: now, operation: 'add', storeName: 'records', data: {} }, // 新
        ])
        expect(n).toBe(1)
        const patchCall = globalThis.fetch.mock.calls.find(c => c[1]?.method === 'PATCH')
        const sent = JSON.parse(patchCall[1].body)
        expect(sent.changes).toHaveLength(2)
    })

    it('全量保留歷史變更（不進行 90 天裁切）', async () => {
        const old = Date.now() - 91 * 24 * 60 * 60 * 1000
        globalThis.fetch = vi.fn(async (_url, opts) => {
            if (opts?.method === 'PATCH') return { ok: true, json: async () => ({}) }
            return {
                ok: true,
                json: async () => ({
                    changes: [{ deviceId: 'a', timestamp: old, operation: 'add', storeName: 'records' }],
                }),
            }
        })
        await ss._appendToDeviceLog('file_1', [
            { deviceId: 'x', timestamp: Date.now(), operation: 'add', storeName: 'records' },
        ])
        const patchCall = globalThis.fetch.mock.calls.find(c => c[1]?.method === 'PATCH')
        const sent = JSON.parse(patchCall[1].body)
        expect(sent.changes).toHaveLength(2) // 舊變更完整保留，不進行 90 天裁切
        expect(sent.changes.some(c => c.timestamp === old)).toBe(true)
    })

    it('超過 90 天的未同步本地變更仍全數寫入雲端不被裁切', async () => {
        const veryOld = Date.now() - 120 * 24 * 60 * 60 * 1000
        globalThis.fetch = vi.fn(async (_url, opts) => {
            if (opts?.method === 'PATCH') return { ok: true, json: async () => ({}) }
            return {
                ok: true,
                json: async () => ({
                    changes: [],
                }),
            }
        })
        const n = await ss._appendToDeviceLog('file_1', [
            { deviceId: 'x', timestamp: veryOld, operation: 'add', storeName: 'records', data: { id: 1 } },
        ])
        expect(n).toBe(1)
        const patchCall = globalThis.fetch.mock.calls.find(c => c[1]?.method === 'PATCH')
        const sent = JSON.parse(patchCall[1].body)
        expect(sent.changes).toHaveLength(1)
        expect(sent.changes[0].timestamp).toBe(veryOld)
    })

    it('雲端既有變更即使超過 90 天，所有 store（包含 ledgers 與 records）皆永久保留不被裁切', async () => {
        const veryOld = Date.now() - 150 * 24 * 60 * 60 * 1000
        globalThis.fetch = vi.fn(async (_url, opts) => {
            if (opts?.method === 'PATCH') return { ok: true, json: async () => ({}) }
            return {
                ok: true,
                json: async () => ({
                    changes: [
                        { deviceId: 'a', timestamp: veryOld, operation: 'add', storeName: 'ledgers', data: { uuid: 'u1' } },
                        { deviceId: 'a', timestamp: veryOld, operation: 'add', storeName: 'records', data: { uuid: 'r1' } },
                    ],
                }),
            }
        })
        await ss._appendToDeviceLog('file_1', [
            { deviceId: 'x', timestamp: Date.now(), operation: 'add', storeName: 'records', data: { uuid: 'r2' } },
        ])
        const patchCall = globalThis.fetch.mock.calls.find(c => c[1]?.method === 'PATCH')
        const sent = JSON.parse(patchCall[1].body)
        // 舊 ledgers、舊 records 與新 records 皆完整保留
        expect(sent.changes).toHaveLength(3)
        expect(sent.changes.find(c => c.storeName === 'ledgers')).toBeDefined()
        expect(sent.changes.find(c => c.data?.uuid === 'r1')).toBeDefined()
        expect(sent.changes.find(c => c.data?.uuid === 'r2')).toBeDefined()
    })

    it('下載失敗時拋出且不送出 PATCH', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500 }))
        await expect(
            ss._appendToDeviceLog('file_1', [
                { deviceId: 'x', timestamp: Date.now(), operation: 'add', storeName: 'records' },
            ])
        ).rejects.toThrow('Failed to download file (500)')
        expect(globalThis.fetch.mock.calls.some(c => c[1]?.method === 'PATCH')).toBe(false)
    })

    it('空參數早退', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }))
        const n = await ss._appendToDeviceLog(null, [
            { deviceId: 'x', timestamp: Date.now(), operation: 'add', storeName: 'records' },
        ])
        expect(n).toBe(0)
        expect(globalThis.fetch).not.toHaveBeenCalled()
    })

    it('批次內重複鍵只附加一筆', async () => {
        const ts = Date.now()
        globalThis.fetch = vi.fn(async (_url, opts) => {
            if (opts?.method === 'PATCH') return { ok: true, json: async () => ({}) }
            return { ok: true, json: async () => ({ deviceId: 'dev_x', changes: [] }) }
        })
        const n = await ss._appendToDeviceLog('file_1', [
            { deviceId: 'dev_x', timestamp: ts, operation: 'add', storeName: 'records', data: {} },
            { deviceId: 'dev_x', timestamp: ts, operation: 'add', storeName: 'records', data: {} },
        ])
        expect(n).toBe(1)
        const patchCall = globalThis.fetch.mock.calls.find(c => c[1]?.method === 'PATCH')
        const sent = JSON.parse(patchCall[1].body)
        expect(sent.changes).toHaveLength(1)
    })
})

describe('SyncService manifest 管理', () => {
    let ss, ds
    const originalFetch = globalThis.fetch

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        ss.userInfo = { email: 'me@test.com' }
        ss.deviceId = 'dev_me'
    })

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    it('_registerSelfInManifest 加入自己且不重複', async () => {
        let stored = { members: [] }
        globalThis.fetch = vi.fn(async (_url, opts) => {
            if (opts?.method === 'PATCH') {
                stored = JSON.parse(opts.body)
                return { ok: true, json: async () => ({}) }
            }
            return { ok: true, json: async () => stored }
        })
        const ok = await ss._registerSelfInManifest('mf_1', 'log_1')
        expect(ok).toBe(true)
        expect(stored.members).toEqual([
            { deviceId: 'dev_me', ownerEmail: 'me@test.com', fileId: 'log_1' },
        ])
    })

    it('_removeManifestMember 移除指定 deviceId 並將其與 email 記錄於 removedMembers', async () => {
        let stored = {
            members: [
                { deviceId: 'dev_a', ownerEmail: 'a@t.com', fileId: 'l1' },
                { deviceId: 'dev_b', ownerEmail: 'b@t.com', fileId: 'l2' },
            ],
        }
        globalThis.fetch = vi.fn(async (_url, opts) => {
            if (opts?.method === 'PATCH') {
                stored = JSON.parse(opts.body)
                return { ok: true, json: async () => ({}) }
            }
            return { ok: true, json: async () => stored }
        })
        const ok = await ss._removeManifestMember('mf_1', 'dev_a')
        expect(ok).toBe(true)
        expect(stored.members.map(m => m.deviceId)).toEqual(['dev_b'])
        expect(stored.removedMembers).toEqual([
            { deviceId: 'dev_a', email: 'a@t.com' },
        ])
    })

    it('_unblockManifestMember 同時解除 email 與其關聯之 deviceId，並允許原裝置重新註冊', async () => {
        let stored = {
            members: [
                { deviceId: 'dev_b', ownerEmail: 'b@t.com', fileId: 'l2' },
            ],
            removedMembers: [
                { deviceId: 'dev_a', email: 'a@t.com' },
            ],
        }
        globalThis.fetch = vi.fn(async (_url, opts) => {
            if (opts?.method === 'PATCH') {
                stored = JSON.parse(opts.body)
                return { ok: true, json: async () => ({}) }
            }
            return { ok: true, json: async () => stored }
        })

        // 1. 解除封鎖 a@t.com
        const okUnblock = await ss._unblockManifestMember('mf_1', 'a@t.com')
        expect(okUnblock).toBe(true)
        expect(stored.removedMembers).toEqual([])

        // 2. 原裝置 dev_a 重新註冊
        ss.deviceId = 'dev_a'
        ss.userInfo = { email: 'a@t.com' }
        const okRegister = await ss._registerSelfInManifest('mf_1', 'l1_new')
        expect(okRegister).toBe(true)
        expect(stored.members.some(m => m.deviceId === 'dev_a')).toBe(true)
    })

    it('_registerSelfInManifest 下載失敗時重試且不覆寫成員清單', async () => {
        const warnSpy = vi
            .spyOn(console, 'warn')
            .mockImplementation(() => {})
        const errorSpy = vi
            .spyOn(console, 'error')
            .mockImplementation(() => {})
        globalThis.fetch = vi.fn(async (_url, opts) => {
            if (opts?.method === 'PATCH') {
                return { ok: true, json: async () => ({}) }
            }
            return { ok: false, status: 500 }
        })
        try {
            const ok = await ss._registerSelfInManifest('mf_1', 'log_1')
            expect(ok).toBe(false)
            expect(
                globalThis.fetch.mock.calls.some(
                    c => c[1]?.method === 'PATCH'
                )
            ).toBe(false)
        } finally {
            warnSpy.mockRestore()
            errorSpy.mockRestore()
        }
    })

    it('_registerSelfInManifest 遭遇 ETag 412 衝突時自動重試並成功', async () => {
        let attempts = 0
        let stored = {
            members: [
                { deviceId: 'other', ownerEmail: 'o@t.com', fileId: 'f1' },
            ],
        }
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            globalThis.fetch = vi.fn(async (_url, opts) => {
                if (opts?.method === 'PATCH') {
                    attempts++
                    if (attempts === 1) {
                        // 第一次 PATCH 模擬 ETag 412 衝突
                        return {
                            ok: false,
                            status: 412,
                            json: async () => ({
                                error: { message: 'Precondition Failed' },
                            }),
                        }
                    }
                    stored = JSON.parse(opts.body)
                    return { ok: true, json: async () => ({}) }
                }
                // 下載回傳目前內容副本與 ETag
                return {
                    ok: true,
                    headers: {
                        get: name =>
                            name.toLowerCase() === 'etag'
                                ? `etag_${attempts}`
                                : null,
                    },
                    json: async () => JSON.parse(JSON.stringify(stored)),
                }
            })

            const ok = await ss._registerSelfInManifest('mf_1', 'my_log')
            expect(ok).toBe(true)
            expect(attempts).toBe(2)
            expect(stored.members.some(m => m.deviceId === ss.deviceId)).toBe(
                true
            )
        } finally {
            warnSpy.mockRestore()
            errorSpy.mockRestore()
        }
    })
})

describe('SyncService _ensureSharedInfra', () => {
    let ss, ds
    const originalFetch = globalThis.fetch

    beforeEach(() => {
        ds = createMockDataService()
        ds.getLedger = vi.fn()
        ds.updateLedger = vi.fn(async () => true)
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        ss.userInfo = { email: 'me@test.com' }
        ss.deviceId = 'dev_me'
        // _createSharedFile / deleteFile 內部會走共享授權流程，測試中直接放行
        ss.ensureSharingPermission = vi.fn(async () => true)
        // 預設 mock：避免 _ensureSharedInfra 內的註冊行為打到 fetch 路徑
        ss._registerSelfInManifest = vi.fn(async () => true)
        // 預設自己是舊共用檔擁有者（正常遷移路徑）
        ss.getFilePermissions = vi.fn(async () => [
            { role: 'owner', emailAddress: 'me@test.com' },
        ])
    })

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    it('首次呼叫：讀舊檔歷史、建立 manifest 與日誌檔、種入 appliedKeys、寫遷移旗標', async () => {
        const legacyChanges = [
            { deviceId: 'old', timestamp: 111, operation: 'add', storeName: 'records', data: {} },
        ]
        const createdFiles = []
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('/files?q=')) {
                return { ok: true, json: async () => ({ files: [] }) }
            }
            if (url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({ changes: legacyChanges }),
                }
            }
            if (url.includes('uploadType=multipart')) {
                const id = `new_${createdFiles.length++}`
                return { ok: true, json: async () => ({ id }) }
            }
            return { ok: true, json: async () => ({}) }
        })
        ss._updateFile = vi.fn(async () => {})
        ss._appendToDeviceLog = vi.fn(async (_id, changes) => changes.length)
        ss._grantDevLogPermissions = vi.fn(async () => {})

        const ledger = {
            id: 1,
            uuid: 'uuuuuuuu-1',
            isShared: true,
            sharedFileId: 'old_file',
        }
        const infra = await ss._ensureSharedInfra(ledger)

        expect(infra.manifestId).toBe('new_0')
        expect(infra.devLogId).toBe('new_1')
        // 歷史被併入自己的日誌
        expect(ss._appendToDeviceLog).toHaveBeenCalled()
        // appliedKeys 種入舊變更
        const keys = (await ds.getSetting('sync_shared_applied_keys')).value
        expect(keys).toContain('old|111|add|records')
        // 帳本記錄寫入 sharedManifestId
        expect(ds.updateLedger).toHaveBeenCalledWith(
            1,
            { sharedManifestId: 'new_0' },
            true
        )
        // 遷移旗標
        expect((await ds.getSetting('shared_migrated_uuuuuuuu-1')).value).toBe(true)
    })

    it('舊檔已被他機註冊 manifest 時採用贏家的 manifestFileId', async () => {
        let mediaReads = 0
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('alt=media')) {
                mediaReads++
                // 第一次讀：舊檔尚無指標（自己因此先建立了 manifest）；
                // 寫回指標前再讀：發現他機已搶先註冊贏家 manifest
                return {
                    ok: true,
                    json: async () =>
                        mediaReads === 1
                            ? { changes: [] }
                            : { manifestFileId: 'winner_manifest', changes: [] },
                }
            }
            if (url.includes('uploadType=multipart')) {
                return { ok: true, json: async () => ({ id: 'orphan' }) }
            }
            return { ok: true, json: async () => ({ files: [] }) }
        })
        ss._appendToDeviceLog = vi.fn(async () => 0)
        ss._grantDevLogPermissions = vi.fn(async () => {})
        ss.deleteFile = vi.fn(async () => {})

        const ledger = {
            id: 2,
            uuid: 'uuuuuuuu-2',
            isShared: true,
            sharedFileId: 'old_file',
        }
        const infra = await ss._ensureSharedInfra(ledger)
        expect(infra.manifestId).toBe('winner_manifest')
        expect(ss.deleteFile).toHaveBeenCalledWith('orphan')
    })

    it('舊檔已有 manifest 指標時直接採用，不重複建立', async () => {
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        manifestFileId: 'existing_manifest',
                        changes: [],
                    }),
                }
            }
            if (url.includes('uploadType=multipart')) {
                return { ok: true, json: async () => ({ id: 'dev_log_created' }) }
            }
            return { ok: true, json: async () => ({ files: [] }) }
        })
        ss._appendToDeviceLog = vi.fn(async () => 0)
        ss._grantDevLogPermissions = vi.fn(async () => {})

        const ledger = {
            id: 3,
            uuid: 'uuuuuuuu-3',
            isShared: true,
            sharedFileId: 'old_file',
        }
        const infra = await ss._ensureSharedInfra(ledger)
        expect(infra.manifestId).toBe('existing_manifest')
        // 僅建立自己的裝置日誌（一次 multipart），不重複建立 manifest
        const creates = globalThis.fetch.mock.calls.filter(c =>
            c[0].includes('uploadType=multipart')
        )
        expect(creates).toHaveLength(1)
    })

    it('首次建立 manifest：擁有者從舊共用檔權限寫入頂層 ownerEmail 並授予協作成員權限 (C4/H1)', async () => {
        ss.userInfo = { email: 'creator@t.com' }
        ss.getFilePermissions = vi.fn(async () => [
            { role: 'writer', emailAddress: 'member1@test.com' },
            { role: 'owner', emailAddress: 'creator@t.com' },
        ])
        ss.grantFilePermission = vi.fn(async () => ({}))
        const contents = []
        ss._createSharedFile = vi.fn(async (_name, content) => {
            contents.push(JSON.parse(content))
            return { id: `new_${contents.length - 1}` }
        })
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('/files?q=')) {
                return { ok: true, json: async () => ({ files: [] }) }
            }
            if (url.includes('alt=media')) {
                return { ok: true, json: async () => ({ changes: [] }) }
            }
            return { ok: true, json: async () => ({}) }
        })
        ss._updateFile = vi.fn(async () => {})
        ss._grantDevLogPermissions = vi.fn(async () => {})

        const ledger = {
            id: 9,
            name: '共用專案',
            uuid: 'uuuuuuuu-9',
            isShared: true,
            sharedFileId: 'old_file',
        }
        const infra = await ss._ensureSharedInfra(ledger)

        expect(infra.manifestId).toBe('new_0')
        expect(ss.getFilePermissions).toHaveBeenCalledWith('old_file')
        expect(contents[0].ownerEmail).toBe('creator@t.com')
        expect(contents[0].members[0]).toMatchObject({
            deviceId: 'dev_me',
            ownerEmail: 'creator@t.com',
        })
        // C4: 擁有者建立 manifest 後，自動對舊檔協作成員批次授予 writer 權限
        expect(ss.grantFilePermission).toHaveBeenCalledWith(
            'new_0',
            'member1@test.com',
            'writer'
        )
    })

    it('H1 防護：非舊共用檔擁有者禁止搶先建立 manifest，拋出等待遷移錯誤', async () => {
        ss.userInfo = { email: 'me@test.com' }
        ss.getFilePermissions = vi.fn(async () => [
            { role: 'writer', emailAddress: 'me@test.com' },
            { role: 'owner', emailAddress: 'creator@t.com' },
        ])
        globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ files: [] }) }))
        const ledger = {
            id: 9,
            name: '共用專案',
            uuid: 'uuuuuuuu-9',
            isShared: true,
            sharedFileId: 'old_file',
        }
        await expect(ss._ensureSharedInfra(ledger)).rejects.toThrow(
            '尚未由擁有者完成新版遷移，請等待擁有者升級'
        )
    })

    it('建立日誌檔後將自己註冊進 manifest', async () => {
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('/files?q=')) {
                return { ok: true, json: async () => ({ files: [] }) }
            }
            if (url.includes('alt=media')) {
                return { ok: true, json: async () => ({ changes: [] }) }
            }
            if (url.includes('uploadType=multipart')) {
                return { ok: true, json: async () => ({ id: 'new_log' }) }
            }
            return { ok: true, json: async () => ({}) }
        })
        ss._updateFile = vi.fn(async () => {})
        ss._appendToDeviceLog = vi.fn(async () => 0)
        ss._grantDevLogPermissions = vi.fn(async () => {})

        const ledger = {
            id: 4,
            uuid: 'uuuuuuuu-4',
            isShared: true,
            sharedFileId: 'old_file',
        }
        const infra = await ss._ensureSharedInfra(ledger)

        expect(ss._registerSelfInManifest).toHaveBeenCalledWith(
            infra.manifestId,
            infra.devLogId
        )
    })

    it('日誌檔已存在時仍補授權並註冊（晚加入成員）', async () => {
        await ds.saveSetting({
            key: 'sync_shared_devlog_uuuuuuuu-5',
            value: 'known_log',
        })
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        manifestFileId: 'mf_known',
                        changes: [],
                    }),
                }
            }
            return { ok: true, json: async () => ({ files: [] }) }
        })
        ss._appendToDeviceLog = vi.fn(async () => 0)
        ss._grantDevLogPermissions = vi.fn(async () => {})

        const ledger = {
            id: 5,
            uuid: 'uuuuuuuu-5',
            isShared: true,
            sharedFileId: 'old_file',
            sharedManifestId: 'mf_known',
        }
        const infra = await ss._ensureSharedInfra(ledger)

        expect(infra.devLogId).toBe('known_log')
        // 日誌檔已存在仍要補授權（manifest 可能已有新成員）
        expect(ss._grantDevLogPermissions).toHaveBeenCalledWith(
            'uuuuuuuu-5',
            'mf_known',
            'known_log'
        )
        expect(ss._registerSelfInManifest).toHaveBeenCalledWith(
            'mf_known',
            'known_log'
        )
    })

    it('既有 manifest 指標與帳本記錄不一致時採用舊檔指標', async () => {
        // 建立分支不應被觸發（權限查詢/搜尋若被呼叫即失敗）
        ss.getFilePermissions = vi.fn(async () => {
            throw new Error('getFilePermissions should not be called')
        })
        ss._findFileInDrive = vi.fn(async () => null)
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        manifestFileId: 'winner_mf',
                        changes: [],
                    }),
                }
            }
            return { ok: true, json: async () => ({ files: [] }) }
        })
        ss._createSharedFile = vi.fn(async () => ({ id: 'dev_log_6' }))
        ss._appendToDeviceLog = vi.fn(async () => 0)
        ss._grantDevLogPermissions = vi.fn(async () => {})

        const ledger = {
            id: 6,
            uuid: 'uuuuuuuu-6',
            isShared: true,
            sharedFileId: 'old_file',
            sharedManifestId: 'stale_mf',
        }
        const infra = await ss._ensureSharedInfra(ledger)

        expect(infra.manifestId).toBe('winner_mf')
        // 步驟 5 的帳本記錄更新應持久化校正後的指標
        expect(ds.updateLedger).toHaveBeenCalledWith(
            6,
            { sharedManifestId: 'winner_mf' },
            true
        )
        // 穩態：整輪只對舊檔做一次 GET
        const oldReads = globalThis.fetch.mock.calls.filter(c =>
            c[0].includes('files/old_file')
        )
        expect(oldReads).toHaveLength(1)
    })
})

describe('SyncService pushSharedLedgerChanges (per-device)', () => {
    let ss, ds

    beforeEach(async () => {
        ds = createMockDataService({
            getLedgers: vi.fn(async () => [
                {
                    id: 1,
                    uuid: 'u-12345678',
                    name: 'S',
                    isShared: true,
                    sharedFileId: 'f1',
                },
            ]),
            getChangesSince: vi.fn(async () => [
                {
                    id: 101,
                    deviceId: 'other',
                    timestamp: 500,
                    operation: 'add',
                    storeName: 'records',
                    data: {},
                },
            ]),
        })
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        await ds.saveSetting({
            key: 'sync_drive_file_authorized',
            value: true,
        })
        ds.clearSyncLog = vi.fn(async () => true)
    })

    it('推送後回傳最大時間戳，且 deviceId 一律改成自己並以 ID 精準清除本地日誌 (C1)', async () => {
        ss.ensureValidToken = vi.fn(async () => {})
        ss._ensureSharedInfra = vi.fn(async ledger => ({
            ledger,
            devLogId: 'dl',
            manifestId: 'mf',
        }))
        ss._appendToDeviceLog = vi.fn(async (_id, changes) => changes.length)

        const max = await ss.pushSharedLedgerChanges()
        expect(max).toBe(500)
        expect(ss._appendToDeviceLog.mock.calls[0][1][0].deviceId).toBe(
            ss.deviceId
        )
        expect(ds.deleteSyncLogsByIds).toHaveBeenCalledWith([101])
    })

    it('未授權時回傳 null', async () => {
        await ds.saveSetting({ key: 'sync_drive_file_authorized', value: false })
        ss.ensureValidToken = vi.fn(async () => {})
        expect(await ss.pushSharedLedgerChanges()).toBeNull()
    })

    it('任一帳本推送失敗時回傳 null 以保留本地日誌', async () => {
        ds.getLedgers = vi.fn(async () => [
            {
                id: 1,
                uuid: 'u-1',
                name: 'A',
                isShared: true,
                sharedFileId: 'f1',
            },
            {
                id: 2,
                uuid: 'u-2',
                name: 'B',
                isShared: true,
                sharedFileId: 'f2',
            },
        ])
        ss.ensureValidToken = vi.fn(async () => {})
        ss._ensureSharedInfra = vi.fn(async ledger => {
            if (ledger.id === 2) throw new Error('infra fail')
            return { ledger, devLogId: `dl-${ledger.id}`, manifestId: 'mf' }
        })
        ss._appendToDeviceLog = vi.fn(async (_id, changes) => changes.length)

        const result = await ss.pushSharedLedgerChanges()
        expect(result).toBeNull()
    })

    it('performSync 協調個人與共用推送，不執行跨帳本 timestamp cutoff 清理避免掉單 (C1)', async () => {
        ss.ensureValidToken = vi.fn(async () => {})
        ss.pushChanges = vi.fn(async () => 700)
        ss.pushSharedLedgerChanges = vi.fn(async () => 500)
        ss.pullChanges = vi.fn(async () => {})
        ss.pullSharedLedgerChanges = vi.fn(async () => {})

        await ss.performSync(true)
        expect(ss.pushChanges).toHaveBeenCalled()
        expect(ss.pushSharedLedgerChanges).toHaveBeenCalled()
        expect(ds.clearSyncLog).not.toHaveBeenCalled()
    })

    it('自動同步開啟時同時執行個人與共用推送', async () => {
        ss.ensureValidToken = vi.fn(async () => {})
        ss.pushChanges = vi.fn(async () => 900)
        ss.pushSharedLedgerChanges = vi.fn(async () => 400)
        ss.pullChanges = vi.fn()
        ss.pullSharedLedgerChanges = vi.fn()
        await ds.saveSetting({ key: 'sync_auto_enabled', value: true })

        await ss.performSync(false)
        expect(ss.pushChanges).toHaveBeenCalledTimes(1)
        expect(ss.pushSharedLedgerChanges).toHaveBeenCalledTimes(1)
        expect(ds.clearSyncLog).not.toHaveBeenCalled()
    })

    it('個人同步關閉時僅執行共用推送且不清理個人日誌', async () => {
        ss.ensureValidToken = vi.fn(async () => {})
        ss.pushChanges = vi.fn()
        ss.pullChanges = vi.fn()
        ss.pushSharedLedgerChanges = vi.fn(async () => 300)
        ss.pullSharedLedgerChanges = vi.fn(async () => {})
        await ds.saveSetting({ key: 'sync_auto_enabled', value: false })

        await ss.performSync(false)
        expect(ss.pushChanges).not.toHaveBeenCalled()
        expect(ss.pullChanges).not.toHaveBeenCalled()
        expect(ss.pushSharedLedgerChanges).toHaveBeenCalled()
        expect(ds.clearSyncLog).not.toHaveBeenCalled()
    })

    it('帳本僅具 sharedManifestId（無 sharedFileId）仍可正常推送', async () => {
        ds.getLedgers = vi.fn(async () => [
            {
                id: 10,
                uuid: 'u-manifest-only',
                name: 'ManifestOnly',
                isShared: true,
                sharedFileId: null,
                sharedManifestId: 'mf_only_10',
            },
        ])
        ss.ensureValidToken = vi.fn(async () => {})
        ss._ensureSharedInfra = vi.fn(async ledger => ({
            ledger,
            devLogId: 'dl-10',
            manifestId: 'mf_only_10',
        }))
        ss._appendToDeviceLog = vi.fn(async (_id, changes) => changes.length)

        const max = await ss.pushSharedLedgerChanges()
        expect(max).toBe(500)
        expect(ss._ensureSharedInfra).toHaveBeenCalledWith(
            expect.objectContaining({ id: 10 })
        )
    })

    it('本地變更皆已在雲端（appended===0）時仍回傳 maxPushed', async () => {
        ss.ensureValidToken = vi.fn(async () => {})
        ss._ensureSharedInfra = vi.fn(async ledger => ({
            ledger,
            devLogId: 'dl',
            manifestId: 'mf',
        }))
        ss._appendToDeviceLog = vi.fn(async () => 0)

        const max = await ss.pushSharedLedgerChanges()
        expect(max).toBe(500)
    })
})

describe('SyncService pullSharedLedgerChanges', () => {
    let ss, ds
    const originalFetch = globalThis.fetch

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        ss.deviceId = 'dev_me'
        ds.saveSetting({
            key: 'sync_drive_file_authorized',
            value: true,
        })
        ds.getLedgers = vi.fn(async () => [
            {
                id: 1,
                uuid: 'u-1',
                name: 'S',
                isShared: true,
                sharedFileId: 'f1',
                sharedManifestId: 'mf1',
            },
        ])
        ss.applyRemoteChanges = vi.fn(async () => {})
    })

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    it('套用他人變更、略過自己推的、appliedKeys 去重', async () => {
        // 使用新鮮時間戳：appliedKeys 持久化時會裁剪 30 天前的鍵，
        // 過舊的字面值時間戳會導致第二次拉取重複套用
        const now = Date.now()
        const memberChanges = [
            {
                deviceId: 'dev_me',
                timestamp: now - 5000,
                operation: 'add',
                storeName: 'records',
                data: {},
            },
            {
                deviceId: 'dev_b',
                timestamp: now - 1000,
                operation: 'add',
                storeName: 'records',
                data: { uuid: 'r1', ledgerUuid: 'u-1' },
            },
        ]
        ss._ensureSharedInfra = vi.fn(async ledger => ({
            ledger,
            devLogId: 'my_log',
            manifestId: ledger.sharedManifestId,
        }))
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('mf1') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        members: [
                            { deviceId: 'dev_me', ownerEmail: 'me@t', fileId: 'my_log' },
                            { deviceId: 'dev_b', ownerEmail: 'b@t', fileId: 'b_log' },
                        ],
                    }),
                }
            }
            if (url.includes('b_log') && url.includes('alt=media')) {
                return { ok: true, json: async () => ({ changes: memberChanges }) }
            }
            if (url.includes('fields=modifiedTime')) {
                return { ok: true, json: async () => ({ modifiedTime: new Date().toISOString() }) }
            }
            return { ok: true, json: async () => ({}) }
        })

        await ss.pullSharedLedgerChanges()
        expect(ss.applyRemoteChanges).toHaveBeenCalledTimes(1)
        const applied = ss.applyRemoteChanges.mock.calls[0][0]
        // 只剩 dev_b 的那筆
        expect(applied).toHaveLength(1)
        expect(applied[0].deviceId).toBe('dev_b')

        // 第二次拉取：同內容不重複套用（appliedKeys 已持久化）
        await ss.pullSharedLedgerChanges()
        expect(ss.applyRemoteChanges).toHaveBeenCalledTimes(1)
    })

    it('成員檔抓不到時跳過不中斷', async () => {
        ss._ensureSharedInfra = vi.fn(async ledger => ({
            ledger,
            devLogId: 'my_log',
            manifestId: ledger.sharedManifestId,
        }))
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('mf1') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        members: [
                            { deviceId: 'dev_me', ownerEmail: 'me@t', fileId: 'my_log' },
                            { deviceId: 'dev_b', ownerEmail: 'b@t', fileId: 'gone_log' },
                        ],
                    }),
                }
            }
            if (url.includes('gone_log') && url.includes('fields=modifiedTime')) {
                return { ok: false, status: 404 }
            }
            return { ok: true, json: async () => ({}) }
        })

        await expect(ss.pullSharedLedgerChanges()).resolves.toBeUndefined()
        expect(ss.applyRemoteChanges).not.toHaveBeenCalled()
    })

    it('帳本僅具 sharedManifestId（無 sharedFileId）仍可正常拉取', async () => {
        ds.getLedgers = vi.fn(async () => [
            {
                id: 11,
                uuid: 'u-manifest-only',
                name: 'ManifestOnly',
                isShared: true,
                sharedFileId: null,
                sharedManifestId: 'mf1',
            },
        ])
        ss._ensureSharedInfra = vi.fn(async ledger => ({
            ledger,
            devLogId: 'my_log',
            manifestId: ledger.sharedManifestId,
        }))
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('mf1') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        members: [
                            { deviceId: 'dev_b', fileId: 'f_b' },
                        ],
                    }),
                }
            }
            if (url.includes('f_b') && url.includes('fields=modifiedTime')) {
                return {
                    ok: true,
                    json: async () => ({ modifiedTime: new Date().toISOString() }),
                }
            }
            if (url.includes('f_b') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        changes: [
                            {
                                deviceId: 'dev_b',
                                timestamp: Date.now() - 100,
                                operation: 'add',
                                storeName: 'records',
                                data: {
                                    uuid: 'rec-pull',
                                    ledgerUuid: 'u-manifest-only',
                                },
                            },
                        ],
                    }),
                }
            }
            return { ok: true, json: async () => ({}) }
        })

        await ss.pullSharedLedgerChanges()

        expect(ss.applyRemoteChanges).toHaveBeenCalledWith(
            [
                expect.objectContaining({
                    data: expect.objectContaining({ uuid: 'rec-pull' }),
                }),
            ],
            { isShared: true }
        )
    })
})

describe('SyncService pullChanges (appliedKeys 版)', () => {
    let ss, ds
    const originalFetch = globalThis.fetch

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        ss.deviceId = 'dev_me'
        ss.applyRemoteChanges = vi.fn(async () => {})
    })

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    it('對方時鐘較慢的舊時間戳變更不再被丟棄', async () => {
        const past = Date.now() - 60 * 60 * 1000 // 1 小時前（模擬慢時鐘裝置）
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('spaces=appDataFolder')) {
                return {
                    ok: true,
                    json: async () => ({
                        files: [{ id: 'f_other', name: 'sync_log_dev_slow.json' }],
                    }),
                }
            }
            if (url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        changes: [
                            { deviceId: 'dev_slow', timestamp: past, operation: 'add', storeName: 'records', data: {} },
                        ],
                    }),
                }
            }
            return { ok: true, json: async () => ({}) }
        })

        await ss.pullChanges()
        expect(ss.applyRemoteChanges).toHaveBeenCalledTimes(1)
        expect(ss.applyRemoteChanges.mock.calls[0][0]).toHaveLength(1)
    })

    it('同一變更第二次拉取不重複套用', async () => {
        // 使用新鮮時間戳：appliedKeys 持久化時會裁剪 30 天前的鍵，
        // 過舊的字面值時間戳會導致第二次拉取重複套用
        const change = { deviceId: 'dev_s', timestamp: Date.now() - 1000, operation: 'add', storeName: 'records', data: {} }
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('spaces=appDataFolder')) {
                return {
                    ok: true,
                    json: async () => ({ files: [{ id: 'f1', name: 'sync_log_dev_s.json' }] }),
                }
            }
            if (url.includes('alt=media')) {
                return { ok: true, json: async () => ({ changes: [change] }) }
            }
            return { ok: true, json: async () => ({}) }
        })
        await ss.pullChanges()
        await ss.pullChanges()
        expect(ss.applyRemoteChanges).toHaveBeenCalledTimes(1)
    })
})

describe('SyncService joinViaManifest', () => {
    let ss, ds
    const originalFetch = globalThis.fetch

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        ss.userInfo = { email: 'me@test.com' }
        ss.deviceId = 'dev_me'
        // _createSharedFile 內部會走共享授權流程，測試中直接放行
        ss.ensureSharingPermission = vi.fn(async () => true)
    })

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    it('加入成功：套用排序後變更、建立自己的日誌檔、種入 appliedKeys、回傳帳本 uuid', async () => {
        const memberLog = {
            changes: [
                { deviceId: 'dev_a', timestamp: 200, operation: 'add', storeName: 'records', data: {} },
                { deviceId: 'dev_a', timestamp: 100, operation: 'add', storeName: 'ledgers', data: { uuid: 'uuuuuuuu-9' } },
            ],
        }
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('files/mf_1') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        members: [
                            { deviceId: 'dev_me', ownerEmail: 'me@test.com', fileId: null },
                            { deviceId: 'dev_a', ownerEmail: 'a@t.com', fileId: 'log_a' },
                        ],
                    }),
                }
            }
            if (url.includes('files/log_a') && url.includes('alt=media')) {
                return { ok: true, json: async () => memberLog }
            }
            if (url.includes('/files?q=')) {
                return { ok: true, json: async () => ({ files: [] }) }
            }
            if (url.includes('uploadType=multipart')) {
                return { ok: true, json: async () => ({ id: 'my_new_log' }) }
            }
            return { ok: true, json: async () => ({}) }
        })
        ss.applyRemoteChanges = vi.fn(async () => {})
        ss._grantDevLogPermissions = vi.fn(async () => {})
        ss._registerSelfInManifest = vi.fn(async () => true)

        const uuid = await ss.joinViaManifest('mf_1')

        expect(uuid).toBe('uuuuuuuu-9')
        // 變更按時間戳升冪套用
        const applied = ss.applyRemoteChanges.mock.calls[0][0]
        expect(applied.map(c => c.timestamp)).toEqual([100, 200])
        expect(applied[0].storeName).toBe('ledgers')
        // 自己的日誌檔被建立並持久化（fileId 為 null 的成員被跳過）
        expect(
            (await ds.getSetting('sync_shared_devlog_uuuuuuuu-9')).value
        ).toBe('my_new_log')
        // 授權與註冊以正確參數呼叫
        expect(ss._grantDevLogPermissions).toHaveBeenCalledWith(
            'uuuuuuuu-9',
            'mf_1',
            'my_new_log'
        )
        expect(ss._registerSelfInManifest).toHaveBeenCalledWith(
            'mf_1',
            'my_new_log'
        )
        // appliedKeys 種入所有已見變更，之後 pull 不會重複套用
        const keys = (await ds.getSetting('sync_shared_applied_keys')).value
        expect(keys).toContain('dev_a|100|add|ledgers|uuuuuuuu-9')
        expect(keys).toContain('dev_a|200|add|records')
    })

    it('套用後併入而非覆蓋既有 appliedKeys', async () => {
        // 預先存在的鍵（其他共用帳本）不可被清除
        await ds.saveSetting({
            key: 'sync_shared_applied_keys',
            value: ['other|1|add|records'],
        })
        const memberLog = {
            changes: [
                { deviceId: 'dev_a', timestamp: 200, operation: 'add', storeName: 'records', data: {} },
                { deviceId: 'dev_a', timestamp: 100, operation: 'add', storeName: 'ledgers', data: { uuid: 'uuuuuuuu-9' } },
            ],
        }
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('files/mf_1') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        members: [
                            { deviceId: 'dev_me', ownerEmail: 'me@test.com', fileId: null },
                            { deviceId: 'dev_a', ownerEmail: 'a@t.com', fileId: 'log_a' },
                        ],
                    }),
                }
            }
            if (url.includes('files/log_a') && url.includes('alt=media')) {
                return { ok: true, json: async () => memberLog }
            }
            if (url.includes('/files?q=')) {
                return { ok: true, json: async () => ({ files: [] }) }
            }
            if (url.includes('uploadType=multipart')) {
                return { ok: true, json: async () => ({ id: 'my_new_log' }) }
            }
            return { ok: true, json: async () => ({}) }
        })
        ss.applyRemoteChanges = vi.fn(async () => {})
        ss._grantDevLogPermissions = vi.fn(async () => {})
        ss._registerSelfInManifest = vi.fn(async () => true)

        await ss.joinViaManifest('mf_1')

        const keys = (await ds.getSetting('sync_shared_applied_keys')).value
        // 既有鍵保留 + 新鍵併入
        expect(keys).toContain('other|1|add|records')
        expect(keys).toContain('dev_a|100|add|ledgers|uuuuuuuu-9')
        expect(keys).toContain('dev_a|200|add|records')
    })

    it('無效的 manifest（缺 members）拋出錯誤且不套用任何變更', async () => {
        globalThis.fetch = vi.fn(async _url => ({
            ok: true,
            json: async () => ({ changes: [] }),
        }))
        ss.applyRemoteChanges = vi.fn(async () => {})

        await expect(ss.joinViaManifest('bad_mf')).rejects.toThrow(
            '無效的共用帳本清單檔'
        )
        expect(ss.applyRemoteChanges).not.toHaveBeenCalled()
    })

    it('重複變更改用 key 去重；成員檔抓不到不阻擋加入', async () => {
        const recordChange = {
            deviceId: 'dev_b',
            timestamp: 10,
            operation: 'add',
            storeName: 'records',
            data: { uuid: 'r1' },
        }
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('files/mf_2') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        members: [
                            { deviceId: 'dev_b', ownerEmail: 'b@t.com', fileId: 'log_b' },
                            { deviceId: 'dev_c', ownerEmail: 'c@t.com', fileId: null },
                            { deviceId: 'dev_d', ownerEmail: 'd@t.com', fileId: 'log_d' },
                            { deviceId: 'dev_e', ownerEmail: 'e@t.com', fileId: 'log_e' },
                        ],
                    }),
                }
            }
            if (url.includes('files/log_b') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        changes: [
                            { deviceId: 'dev_b', timestamp: 5, operation: 'add', storeName: 'ledgers', data: { uuid: 'uuuuuuuu-8' } },
                            recordChange,
                        ],
                    }),
                }
            }
            if (url.includes('files/log_d') && url.includes('alt=media')) {
                // 與 dev_b 完全相同的變更（同 key）→ 應被去重
                return { ok: true, json: async () => ({ changes: [recordChange] }) }
            }
            // log_e：下載失敗 → 不阻擋加入流程
            if (url.includes('files/log_e')) {
                return { ok: false, status: 404, json: async () => ({}) }
            }
            if (url.includes('/files?q=')) {
                return { ok: true, json: async () => ({ files: [] }) }
            }
            if (url.includes('uploadType=multipart')) {
                return { ok: true, json: async () => ({ id: 'my_log_2' }) }
            }
            return { ok: true, json: async () => ({}) }
        })
        ss.applyRemoteChanges = vi.fn(async () => {})
        ss._grantDevLogPermissions = vi.fn(async () => {})
        ss._registerSelfInManifest = vi.fn(async () => true)

        const uuid = await ss.joinViaManifest('mf_2')

        expect(uuid).toBe('uuuuuuuu-8')
        const applied = ss.applyRemoteChanges.mock.calls[0][0]
        expect(applied).toHaveLength(2)
        expect(applied.map(c => c.timestamp)).toEqual([5, 10])
        const keys = (await ds.getSetting('sync_shared_applied_keys')).value
        expect(keys).toHaveLength(2)
        expect(keys).toContain('dev_b|10|add|records|r1')
    })

    it('成員日誌遇到 500 等暫時性錯誤時拋出例外終止加入（不建立殘缺帳本）', async () => {
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('files/mf_err') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        members: [
                            { deviceId: 'dev_b', ownerEmail: 'b@t.com', fileId: 'log_b' },
                        ],
                    }),
                }
            }
            if (url.includes('files/log_b')) {
                return { ok: false, status: 500 }
            }
            return { ok: true, json: async () => ({}) }
        })
        ss.applyRemoteChanges = vi.fn(async () => {})
        ss._registerSelfInManifest = vi.fn(async () => true)

        await expect(ss.joinViaManifest('mf_err')).rejects.toThrow(
            'Failed to download file (500)'
        )
        expect(ss.applyRemoteChanges).not.toHaveBeenCalled()
        expect(ss._registerSelfInManifest).not.toHaveBeenCalled()
    })

    it('日誌中缺乏 ledgers 變更（如因 90 天前建立已被舊版裁剪）時，成功從 manifest.ledgerMeta 快照還原帳本', async () => {
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('files/mf_fallback') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        ledgerUuid: 'u-fallback-99',
                        ledgerMeta: {
                            name: '久遠的共用帳本',
                            color: '#10b981',
                            icon: 'fa-wallet',
                            currency: 'USD',
                        },
                        members: [
                            { deviceId: 'dev_b', ownerEmail: 'b@t.com', fileId: 'log_b' },
                        ],
                    }),
                }
            }
            if (url.includes('files/log_b') && url.includes('alt=media')) {
                // 日誌中只有 records，沒有 ledgers
                return {
                    ok: true,
                    json: async () => ({
                        changes: [
                            { deviceId: 'dev_b', timestamp: 50, operation: 'add', storeName: 'records', data: { uuid: 'r99' } },
                        ],
                    }),
                }
            }
            if (url.includes('/files?q=')) {
                return { ok: true, json: async () => ({ files: [] }) }
            }
            if (url.includes('uploadType=multipart')) {
                return { ok: true, json: async () => ({ id: 'my_log_fb' }) }
            }
            return { ok: true, json: async () => ({}) }
        })
        ss.applyRemoteChanges = vi.fn(async () => {})
        ss._grantDevLogPermissions = vi.fn(async () => {})
        ss._registerSelfInManifest = vi.fn(async () => true)

        const uuid = await ss.joinViaManifest('mf_fallback')

        expect(uuid).toBe('u-fallback-99')
        const addedLedger = (await ds.getLedgers()).find(l => l.uuid === 'u-fallback-99')
        expect(addedLedger).toBeDefined()
        expect(addedLedger.name).toBe('久遠的共用帳本')
        expect(addedLedger.currency).toBe('USD')
    })
})

describe('SyncService _applyUpdateWithId ledgers 保護欄位', () => {
    it('遠端更新缺少 sharedManifestId 時保留本地值', async () => {
        const ds = createMockDataService({
            getLedger: vi.fn(async () => ({
                id: 1,
                isShared: true,
                sharedFileId: 'f',
                sharedManifestId: 'mf',
            })),
            updateLedger: vi.fn(async () => true),
        })
        const ss = createSyncService(ds)

        await ss._applyUpdateWithId('ledgers', 1, { uuid: 'x', name: 'n' })

        expect(ds.updateLedger).toHaveBeenCalledWith(
            1,
            expect.objectContaining({ sharedManifestId: 'mf' }),
            true
        )
    })

    it('遠端明確提供 sharedManifestId 時採用遠端值', async () => {
        const ds = createMockDataService({
            getLedger: vi.fn(async () => ({
                id: 1,
                isShared: true,
                sharedFileId: 'f',
                sharedManifestId: 'mf_local',
            })),
            updateLedger: vi.fn(async () => true),
        })
        const ss = createSyncService(ds)

        await ss._applyUpdateWithId('ledgers', 1, {
            uuid: 'x',
            sharedManifestId: 'mf_remote',
        })

        expect(ds.updateLedger).toHaveBeenCalledWith(
            1,
            expect.objectContaining({ sharedManifestId: 'mf_remote' }),
            true
        )
    })
})

describe('PR #69 External Review Verified Fixes', () => {
    let ss, ds
    const originalFetch = globalThis.fetch

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'test-token'
        ss.deviceId = 'dev_me'
        ss.userInfo = { email: 'me@test.com' }
        ss.ensureSharingPermission = vi.fn(async () => true)
        ss.isSharingAuthorized = vi.fn(async () => true)
    })

    afterEach(() => {
        globalThis.fetch = originalFetch
    })

    describe('Issue 1 & 2: pullSharedLedgerChanges premature appliedKeys and checkedMap cache', () => {
        it('當 applyRemoteChanges 僅成功部分變更時，僅將成功的鍵寫入 appliedKeys', async () => {
            const now = Date.now()
            const memberLog = {
                changes: [
                    {
                        deviceId: 'dev_b',
                        timestamp: now - 1000,
                        operation: 'add',
                        storeName: 'records',
                        data: { uuid: 'rec1', ledgerUuid: 'led-1' },
                    },
                    {
                        deviceId: 'dev_b',
                        timestamp: now,
                        operation: 'add',
                        storeName: 'records',
                        data: { uuid: 'rec2', ledgerUuid: 'led-1' },
                    },
                ],
            }

            ss._ensureSharedInfra = vi.fn(async ledger => ({
                ledger,
                devLogId: 'my_log',
                manifestId: ledger.sharedManifestId,
            }))
            ss._getFileModifiedTime = vi.fn(async () => 5000)
            ss._downloadFile = vi.fn(async id => {
                if (id === 'mf1') {
                    return {
                        data: {
                            members: [
                                { deviceId: 'dev_me', fileId: 'my_log' },
                                { deviceId: 'dev_b', fileId: 'b_log' },
                            ],
                        },
                    }
                }
                if (id === 'b_log') {
                    return { data: memberLog }
                }
                return null
            })

            // 模擬 applyRemoteChanges 僅成功第一筆
            const key1 = ss._changeKey(memberLog.changes[0])
            ss.applyRemoteChanges = vi.fn(async () => new Set([key1]))

            ds.getLedgers = vi.fn(async () => [
                { id: 1, uuid: 'led-1', name: 'L1', isShared: true, sharedManifestId: 'mf1' },
            ])

            await ss.pullSharedLedgerChanges()

            const applied = (await ds.getSetting('sync_shared_applied_keys'))?.value || []
            expect(applied).toContain(key1)
            expect(applied).not.toContain(ss._changeKey(memberLog.changes[1]))
            // 關鍵回歸驗證：部分套用失敗時，checkedMap 不應前進，使下一輪能重新下載並重試失敗項目
            const checkedMap = (await ds.getSetting('sync_shared_member_checked_led-1'))?.value || {}
            expect(checkedMap['b_log']).toBeUndefined()
        })

        it('當 member log 所有變更成功套用時，checkedMap 正確推進時間戳', async () => {
            const now = Date.now()
            const memberLog = {
                changes: [
                    {
                        deviceId: 'dev_b',
                        timestamp: now,
                        operation: 'add',
                        storeName: 'records',
                        data: { uuid: 'rec1', ledgerUuid: 'led-1' },
                    },
                ],
            }
            ss._ensureSharedInfra = vi.fn(async ledger => ({
                ledger,
                devLogId: 'my_log',
                manifestId: ledger.sharedManifestId,
            }))
            ss._getFileModifiedTime = vi.fn(async () => 5000)
            ss._downloadFile = vi.fn(async id => {
                if (id === 'mf1') {
                    return {
                        data: {
                            members: [
                                { deviceId: 'dev_me', fileId: 'my_log' },
                                { deviceId: 'dev_b', fileId: 'b_log' },
                            ],
                        },
                    }
                }
                if (id === 'b_log') return { data: memberLog }
                return null
            })
            const key1 = ss._changeKey(memberLog.changes[0])
            ss.applyRemoteChanges = vi.fn(async () => new Set([key1]))
            ds.getLedgers = vi.fn(async () => [
                { id: 1, uuid: 'led-1', name: 'L1', isShared: true, sharedManifestId: 'mf1' },
            ])

            await ss.pullSharedLedgerChanges()

            const checkedMap = (await ds.getSetting('sync_shared_member_checked_led-1'))?.value || {}
            expect(checkedMap['b_log']).toBe(5000)
        })

        it('當 member log 下載失敗時，不更新 checkedMap 以便後續重試', async () => {
            ss._ensureSharedInfra = vi.fn(async ledger => ({
                ledger,
                devLogId: 'my_log',
                manifestId: ledger.sharedManifestId,
            }))
            ss._getFileModifiedTime = vi.fn(async () => 5000)
            ss._downloadFile = vi.fn(async id => {
                if (id === 'mf1') {
                    return {
                        data: {
                            members: [
                                { deviceId: 'dev_me', fileId: 'my_log' },
                                { deviceId: 'dev_b', fileId: 'b_log' },
                            ],
                        },
                    }
                }
                if (id === 'b_log') {
                    return null // 模擬下載失敗
                }
                return null
            })
            ss.applyRemoteChanges = vi.fn(async () => new Set())

            ds.getLedgers = vi.fn(async () => [
                { id: 1, uuid: 'led-1', name: 'L1', isShared: true, sharedManifestId: 'mf1' },
            ])

            await ss.pullSharedLedgerChanges()

            const checkedMap = (await ds.getSetting('sync_shared_member_checked_led-1'))?.value || {}
            expect(checkedMap['b_log']).toBeUndefined()
        })
    })

    describe('Issue 3 & 4: _ensureSharedInfra legacy migration and manifest registration failure', () => {
        it('舊式共用檔下載失敗（非 404）時拋錯且不寫入 shared_migrated 旗標', async () => {
            const ledger = {
                id: 1,
                uuid: 'u-mig-fail',
                name: 'Test Ledger',
                isShared: true,
                sharedFileId: 'legacy-file-id',
            }

            ss._downloadFileStrict = vi.fn(async id => {
                if (id === 'legacy-file-id') {
                    throw new Error('Failed to download file (500)')
                }
                return {}
            })

            await expect(ss._ensureSharedInfra(ledger)).rejects.toThrow('Failed to download legacy shared file')
            const migrated = await ds.getSetting('shared_migrated_u-mig-fail')
            expect(migrated).toBeNull()
        })

        it('舊式共用檔回傳 404 時視為無歷史資料，可安全完成遷移並標記 migrated', async () => {
            const ledger = {
                id: 1,
                uuid: 'u-mig-404',
                name: 'Test Ledger',
                isShared: true,
                sharedFileId: 'legacy-404-id',
            }

            ss._downloadFileStrict = vi.fn(async id => {
                if (id === 'legacy-404-id') {
                    throw new Error('Failed to download file (404)')
                }
                return {}
            })
            ss._findFileInDrive = vi.fn(async () => 'found-mf')
            ss._registerSelfInManifest = vi.fn(async () => true)
            ss._grantDevLogPermissions = vi.fn(async () => {})
            ss._createSharedFile = vi.fn(async () => ({ id: 'new-dev-log' }))
            ds.updateLedger = vi.fn(async () => true)

            const infra = await ss._ensureSharedInfra(ledger)
            expect(infra.manifestId).toBe('found-mf')
            const migrated = await ds.getSetting('shared_migrated_u-mig-404')
            expect(migrated?.value).toBe(true)
        })

        it('若 _registerSelfInManifest 重試用盡失敗，_ensureSharedInfra 應拋出錯誤', async () => {
            const ledger = {
                id: 1,
                uuid: 'u-reg-fail',
                name: 'Register Fail Ledger',
                isShared: true,
                sharedManifestId: 'mf-exists',
            }

            ss._downloadFileStrict = ss._downloadFile = vi.fn(async () => ({
                data: { members: [] },
            }))
            ss._registerSelfInManifest = vi.fn(async () => false)
            ss._grantDevLogPermissions = vi.fn(async () => {})
            ss._findFileInDrive = vi.fn(async () => 'my-dev-log')

            await expect(ss._ensureSharedInfra(ledger)).rejects.toThrow('Failed to register device in manifest')
        })
    })

    describe('Issue 5: _appendToDeviceLog ETag CAS optimistic lock', () => {
        it('遭遇 412 併發衝突時自動重試並在第二次成功帶入最新 ETag', async () => {
            let attempt = 0
            const patchCalls = []

            globalThis.fetch = vi.fn(async (url, opts) => {
                if (opts?.method === 'PATCH') {
                    patchCalls.push(opts)
                    if (attempt === 0) {
                        attempt++
                        return { ok: false, status: 412, json: async () => ({ error: { message: 'etag mismatch' } }) }
                    }
                    return { ok: true, json: async () => ({}) }
                }
                // GET request
                const etag = attempt === 0 ? '"etag-v1"' : '"etag-v2"'
                return {
                    ok: true,
                    headers: new Headers({ ETag: etag }),
                    json: async () => ({
                        deviceId: 'dev_me',
                        changes: attempt === 0 ? [] : [{ deviceId: 'dev_me', timestamp: 10, operation: 'add', storeName: 'records' }],
                    }),
                }
            })

            const now = Date.now()
            const incoming = [
                { deviceId: 'dev_me', timestamp: now, operation: 'add', storeName: 'records', data: { uuid: 'r2' } },
            ]

            const written = await ss._appendToDeviceLog('log-id', incoming)
            expect(written).toBe(1)
            expect(patchCalls).toHaveLength(2)
            expect(patchCalls[0].headers['If-Match']).toBe('"etag-v1"')
            expect(patchCalls[1].headers['If-Match']).toBe('"etag-v2"')
        })
    })

    describe('Issue 6: _changeKey 同毫秒防碰撞', () => {
        it('同毫秒內不同 record UUID 能產生相異鍵', () => {
            const ts = 1700000000000
            const change1 = {
                deviceId: 'dev_a',
                timestamp: ts,
                operation: 'add',
                storeName: 'records',
                data: { uuid: 'uuid-alpha' },
            }
            const change2 = {
                deviceId: 'dev_a',
                timestamp: ts,
                operation: 'add',
                storeName: 'records',
                data: { uuid: 'uuid-beta' },
            }

            const k1 = ss._changeKey(change1)
            const k2 = ss._changeKey(change2)

            expect(k1).not.toBe(k2)
            expect(k1).toBe(`dev_a|${ts}|add|records|uuid-alpha`)
            expect(k2).toBe(`dev_a|${ts}|add|records|uuid-beta`)
        })

        it('支援使用 recordId 作為識別碼且相容 30 天時間戳解析', () => {
            const ts = 1700000000000
            const change = {
                deviceId: 'dev_b',
                timestamp: ts,
                operation: 'update',
                storeName: 'accounts',
                recordId: 42,
            }
            const k = ss._changeKey(change)
            expect(k).toBe(`dev_b|${ts}|update|accounts|42`)

            const parsedTs = parseInt(k.split('|')[1], 10)
            expect(parsedTs).toBe(ts)
        })

        it('缺少 uuid 與 recordId 時，依序 fallback 到 data.id, data.key, change.id', () => {
            const ts = 1700000000000
            const kWithDataId = ss._changeKey({
                deviceId: 'dev_c',
                timestamp: ts,
                operation: 'add',
                storeName: 'records',
                data: { id: 101 },
            })
            expect(kWithDataId).toBe(`dev_c|${ts}|add|records|101`)

            const kWithDataKey = ss._changeKey({
                deviceId: 'dev_c',
                timestamp: ts,
                operation: 'update',
                storeName: 'settings',
                data: { key: 'category_order_1' },
            })
            expect(kWithDataKey).toBe(`dev_c|${ts}|update|settings|category_order_1`)

            const kWithChangeId = ss._changeKey({
                id: 888,
                deviceId: 'dev_c',
                timestamp: ts,
                operation: 'update',
                storeName: 'settings',
                data: {},
            })
            expect(kWithChangeId).toBe(`dev_c|${ts}|update|settings|888`)
        })
    })
})

describe('SyncService _grantDevLogPermissions 權限管理與撤銷對齊', () => {
    let ss, ds

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        ss.userInfo = { email: 'me@test.com' }
        ss.grantFilePermission = vi.fn(async () => ({}))
        ss.getFilePermissions = vi.fn(async () => [])
        ss.removeFilePermission = vi.fn(async () => {})
    })

    it('對新成員授予 reader 唯讀權限', async () => {
        ss.getFilePermissions = vi.fn(async () => [
            { emailAddress: 'me@test.com', role: 'owner' },
            { emailAddress: 'member1@test.com', role: 'writer' },
        ])
        ss._downloadFileStrict = ss._downloadFile = vi.fn(async () => ({
            data: {
                members: [
                    { ownerEmail: 'me@test.com', fileId: 'my_log' },
                    { ownerEmail: 'member1@test.com', fileId: 'log_1' },
                ],
            },
        }))

        await ss._grantDevLogPermissions('u1', 'mf_1', 'my_devlog')

        expect(ss.grantFilePermission).toHaveBeenCalledWith(
            'my_devlog',
            'member1@test.com',
            'reader'
        )
        const saved = (
            await ds.getSetting('sync_shared_granted_u1_my_devlog')
        ).value
        expect(saved).toContain('member1@test.com')
    })

    it('M3 防護：若 manifest 中成員未出現在 Google Drive 權限名單中，拒絕授予 DevLog 權限', async () => {
        ss.getFilePermissions = vi.fn(async () => [
            { emailAddress: 'me@test.com', role: 'owner' },
        ])
        ss._downloadFileStrict = ss._downloadFile = vi.fn(async () => ({
            data: {
                members: [
                    { ownerEmail: 'me@test.com', fileId: 'my_log' },
                    { ownerEmail: 'attacker@test.com', fileId: 'log_att' },
                ],
            },
        }))

        await ss._grantDevLogPermissions('u1', 'mf_1', 'my_devlog')

        expect(ss.grantFilePermission).not.toHaveBeenCalledWith(
            'my_devlog',
            'attacker@test.com',
            'reader'
        )
    })

    it('當既有成員從 manifest 與 Drive ACL 移除時，自動撤銷其對 DevLog 的權限', async () => {
        // 先前已經授權過 member2@test.com
        await ds.saveSetting({
            key: 'sync_shared_granted_u2_my_devlog',
            value: ['member2@test.com', 'keep@test.com'],
        })

        // 雲端 manifest 與 Drive ACL 中 member2 均已被擁有者移除，僅剩 keep@test.com
        ss._downloadFileStrict = ss._downloadFile = vi.fn(async () => ({
            data: {
                members: [
                    { ownerEmail: 'me@test.com', fileId: 'my_log' },
                    { ownerEmail: 'keep@test.com', fileId: 'log_k' },
                ],
            },
        }))

        // mock getFilePermissions：manifest ACL 不再包含 member2，而 my_devlog 仍殘留 perm_m2
        ss.getFilePermissions = vi.fn(async fileId => {
            if (fileId === 'mf_2') {
                return [
                    { id: 'perm_me', emailAddress: 'me@test.com', role: 'owner' },
                    { id: 'perm_keep', emailAddress: 'keep@test.com', role: 'writer' },
                ]
            }
            return [
                { id: 'perm_m2', emailAddress: 'member2@test.com', role: 'reader' },
                { id: 'perm_keep', emailAddress: 'keep@test.com', role: 'reader' },
            ]
        })

        await ss._grantDevLogPermissions('u2', 'mf_2', 'my_devlog')

        expect(ss.getFilePermissions).toHaveBeenCalledWith('my_devlog')
        expect(ss.removeFilePermission).toHaveBeenCalledWith('my_devlog', 'perm_m2')
        expect(ss.removeFilePermission).not.toHaveBeenCalledWith('my_devlog', 'perm_keep')

        const saved = (
            await ds.getSetting('sync_shared_granted_u2_my_devlog')
        ).value
        expect(saved).not.toContain('member2@test.com')
        expect(saved).toContain('keep@test.com')
    })

    it('P0-3 防護：若成員仍存在於 manifest 的 Drive ACL，僅竄改 manifest.members 不會誘導撤銷 DevLog 權限', async () => {
        await ds.saveSetting({
            key: 'sync_shared_granted_u2b_my_devlog',
            value: ['victim@test.com', 'keep@test.com'],
        })

        ss._downloadFileStrict = ss._downloadFile = vi.fn(async () => ({
            data: {
                members: [
                    { ownerEmail: 'me@test.com', fileId: 'my_log' },
                    { ownerEmail: 'keep@test.com', fileId: 'log_k' },
                ],
            },
        }))

        ss.getFilePermissions = vi.fn(async () => [
            { id: 'perm_v', emailAddress: 'victim@test.com', role: 'writer' },
            { id: 'perm_keep', emailAddress: 'keep@test.com', role: 'writer' },
        ])

        await ss._grantDevLogPermissions('u2b', 'mf_2b', 'my_devlog')

        expect(ss.removeFilePermission).not.toHaveBeenCalled()
    })

    it('manifest 下載失敗時防禦性中止，不撤銷任何既有成員權限', async () => {
        await ds.saveSetting({
            key: 'sync_shared_granted_u3_my_devlog',
            value: ['keep@test.com'],
        })
        ss._downloadFileStrict = vi.fn(async () => {
            throw new Error('Network error 500')
        })
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

        await ss._grantDevLogPermissions('u3', 'mf_3', 'my_devlog')

        expect(ss.removeFilePermission).not.toHaveBeenCalled()
        expect(ss.grantFilePermission).not.toHaveBeenCalled()
        const saved = (
            await ds.getSetting('sync_shared_granted_u3_my_devlog')
        ).value
        expect(saved).toEqual(['keep@test.com'])
        warnSpy.mockRestore()
    })
})

describe('SyncService performSync 單次同步基礎設施快取', () => {
    let ss, ds

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
    })

    it('performSync 在 push 與 pull 之間共用 _ensureSharedInfra 快取', async () => {
        const sharedLedger = {
            id: 1,
            name: '共用帳本',
            uuid: 'ledger-uuid-cache',
            isShared: true,
            sharedManifestId: 'mf-cache',
        }
        ds.getLedgers = vi.fn(async () => [sharedLedger])
        ds.getChangesSince = vi.fn(async () => [])
        ds.getSetting = vi.fn(async key => {
            if (key === 'sync_auto_enabled') return { value: false }
            return null
        })
        ss.isSharingAuthorized = vi.fn(async () => true)

        let ensureCount = 0
        ss._ensureSharedInfra = vi.fn(async ledger => {
            if (ss._syncInfraCache?.has(ledger.uuid)) {
                return ss._syncInfraCache.get(ledger.uuid)
            }
            ensureCount++
            const res = { ledger, devLogId: 'dl', manifestId: 'mf-cache' }
            ss._syncInfraCache?.set(ledger.uuid, res)
            return res
        })
        ss._downloadFile = vi.fn(async () => ({ data: { members: [] } }))

        await ss.performSync(false)

        // push 和 pull 都處理同一個共用帳本，但 _ensureSharedInfra 只實質計算一次
        expect(ensureCount).toBe(1)
        expect(ss._syncInfraCache).toBeNull() // 結束後清理快取
    })
})

describe('SyncService appliedKeys 完全保留不依時間裁剪 (C2 防護)', () => {
    let ss, ds

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        ss.deviceId = 'dev_me'
        ss.isSharingAuthorized = vi.fn(async () => true)
        ds.getLedgers = vi.fn(async () => [])
    })

    it('appliedKeys 完全保留（即使 110 天前的鍵也不被裁剪，防止幽靈復活）', async () => {
        const now = Date.now()
        const sixtyDaysAgo = now - 60 * 24 * 60 * 60 * 1000
        const oneHundredTenDaysAgo = now - 110 * 24 * 60 * 60 * 1000

        await ds.saveSetting({
            key: 'sync_shared_applied_keys',
            value: [
                `dev_a|${sixtyDaysAgo}|update|records|r1`,
                `dev_b|${oneHundredTenDaysAgo}|add|records|r2`,
            ],
        })

        await ss.pullSharedLedgerChanges()

        const saved = (await ds.getSetting('sync_shared_applied_keys'))?.value
        expect(saved).toContain(`dev_a|${sixtyDaysAgo}|update|records|r1`)
        expect(saved).toContain(
            `dev_b|${oneHundredTenDaysAgo}|add|records|r2`
        )
    })
})

describe('SyncService Architectural Hardening & Bug Fixes', () => {
    let ss, ds

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        ss.deviceId = 'dev_me'
        ss.isSharingAuthorized = vi.fn(async () => true)
        ss.ensureValidToken = vi.fn(async () => {})
    })

    it('performSync 在 pushSharedLedgerChanges 回傳 null (失敗) 時跳過 clearSyncLog', async () => {
        ss.pushChanges = vi.fn(async () => 700)
        ss.pushSharedLedgerChanges = vi.fn(async () => null)
        ss.pullChanges = vi.fn(async () => {})
        ss.pullSharedLedgerChanges = vi.fn(async () => {})
        ds.clearSyncLog = vi.fn(async () => true)

        await ss.performSync(true)
        expect(ds.clearSyncLog).not.toHaveBeenCalled()
    })

    it('joinViaManifest 僅將 applyRemoteChanges 成功套用的鍵記錄入 appliedKeys', async () => {
        const manifest = {
            ledgerUuid: 'u-strict',
            ledgerMeta: { id: 1, name: 'L1', uuid: 'u-strict' },
            members: [{ deviceId: 'dev_peer', fileId: 'f_peer' }],
        }
        ss._downloadFile = vi.fn(async () => ({ data: manifest }))
        const peerChanges = [
            { deviceId: 'dev_peer', timestamp: 100, operation: 'add', storeName: 'records', recordId: 'r1', data: { uuid: 'u-r1' } },
            { deviceId: 'dev_peer', timestamp: 200, operation: 'add', storeName: 'records', recordId: 'r2', data: { uuid: 'u-r2' } },
        ]
        ss._downloadFileStrict = vi.fn(async (fileId) => {
            if (fileId === 'f_peer') return { data: { changes: peerChanges } }
            if (fileId === 'mf_strict') return { data: manifest, etag: 'e1' }
            return { data: {} }
        })
        const key1 = ss._changeKey(peerChanges[0])
        // 模擬 applyRemoteChanges 只成功套用第 1 筆變更
        ss.applyRemoteChanges = vi.fn(async () => new Set([key1]))
        ss._findFileInDrive = vi.fn(async () => null)
        ss._createSharedFile = vi.fn(async () => ({ id: 'my_log_id' }))
        ss._grantDevLogPermissions = vi.fn(async () => {})
        ss._registerSelfInManifest = vi.fn(async () => true)

        await ss.joinViaManifest('mf_strict')

        const applied = (await ds.getSetting('sync_shared_applied_keys'))?.value
        expect(applied).toContain(key1)
        expect(applied).not.toContain(ss._changeKey(peerChanges[1]))
    })

    it('_grantDevLogPermissions 在 removeFilePermission 失敗時保留於 granted 快取', async () => {
        const ledgerUuid = 'u-grant-fail'
        const manifestId = 'mf-grant'
        const devLogId = 'dl-grant'

        await ds.saveSetting({
            key: `sync_shared_granted_${ledgerUuid}_${devLogId}`,
            value: ['left_member@test.com'],
        })

        // manifest 中已無 left_member@test.com
        ss._downloadFile = vi.fn(async () => ({
            data: { members: [{ deviceId: 'dev_me', ownerEmail: 'me@test.com' }] },
        }))
        ss.getFilePermissions = vi.fn(async () => [
            { id: 'perm-left', emailAddress: 'left_member@test.com' },
        ])
        ss.removeFilePermission = vi.fn(async () => {
            throw new Error('Network error on revoke')
        })

        await ss._grantDevLogPermissions(ledgerUuid, manifestId, devLogId)

        const granted = (
            await ds.getSetting(`sync_shared_granted_${ledgerUuid}_${devLogId}`)
        )?.value
        expect(granted).toContain('left_member@test.com')
    })

    it('_registerSelfInManifest 封鎖存在於 removedMembers 黑名單的裝置與 email', async () => {
        ss.userInfo = { email: 'kicked@test.com' }
        ss.deviceId = 'dev_kicked'
        const manifest = {
            ledgerUuid: 'u-block',
            members: [],
            removedMembers: ['dev_kicked', 'kicked@test.com'],
        }
        ss._downloadFileStrict = vi.fn(async () => ({ data: manifest, etag: 'e1' }))
        ss._updateFile = vi.fn(async () => {})

        const res = await ss._registerSelfInManifest('mf_block', 'dl_any')
        expect(res).toBe(false)
        expect(ss._updateFile).not.toHaveBeenCalled()
    })

    it('_unblockManifestMember 將指定 email 自 removedMembers 移除', async () => {
        const manifest = {
            ledgerUuid: 'u-unblock',
            members: [],
            removedMembers: ['reinvited@test.com', 'other@test.com'],
        }
        ss._downloadFileStrict = vi.fn(async () => ({ data: manifest, etag: 'e1' }))
        ss._updateFile = vi.fn(async () => {})

        const res = await ss._unblockManifestMember('mf_unblock', 'reinvited@test.com')
        expect(res).toBe(true)
        expect(manifest.removedMembers).toEqual(['other@test.com'])
        expect(ss._updateFile).toHaveBeenCalledWith(
            'mf_unblock',
            expect.stringContaining('"other@test.com"'),
            'e1'
        )
    })

    it('pushChanges 全量保留歷史日誌（不進行 90 天裁切），避免已刪除紀錄復活或歷史紀錄遺失', async () => {
        const now = Date.now()
        const oneHundredDaysAgo = now - 100 * 24 * 60 * 60 * 1000
        const oldChanges = [
            {
                deviceId: 'dev_me',
                storeName: 'ledgers',
                recordId: 1,
                timestamp: oneHundredDaysAgo,
                data: { id: 1, name: 'Old Ledger' },
            },
            {
                deviceId: 'dev_me',
                storeName: 'records',
                recordId: 99,
                timestamp: oneHundredDaysAgo,
                data: { id: 99, amount: 50 },
            },
        ]
        ss._findFile = vi.fn(async () => 'existing_log_file_id')
        ss._downloadFileStrict = ss._downloadFile = vi.fn(async () => ({
            changes: oldChanges,
        }))
        let updatedContent = null
        ss._updateFile = vi.fn(async (_id, content) => {
            updatedContent = JSON.parse(content)
        })

        // 本地新增一筆變更
        ds.getChangesSince = vi.fn(async () => [
            {
                deviceId: 'dev_me',
                storeName: 'records',
                recordId: 101,
                timestamp: now,
                data: { id: 101, amount: 200 },
            },
        ])

        await ss.pushChanges()

        expect(ss._updateFile).toHaveBeenCalled()
        const stores = updatedContent.changes.map(c => c.storeName)
        expect(stores).toContain('ledgers')
        expect(stores).toContain('records')
        // 舊 records (100 天前) 與舊 ledgers 均完整保留
        const oldRecord = updatedContent.changes.find(
            c => c.recordId === 99 && c.storeName === 'records'
        )
        const oldLedger = updatedContent.changes.find(
            c => c.recordId === 1 && c.storeName === 'ledgers'
        )
        expect(oldRecord).toBeDefined()
        expect(oldLedger).toBeDefined()
        expect(updatedContent.changes).toHaveLength(3)
    })

    it('pullChanges 藉由 sync_personal_checked_map 與 modifiedTime 跳過未變動的檔案', async () => {
        const fileList = [
            { id: 'f_peer1', name: 'sync_log_dev_peer1.json', modifiedTime: '2026-09-20T10:00:00Z' },
        ]
        global.fetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ files: fileList }),
        }))
        // 已檢查過相同的 modifiedTime
        await ds.saveSetting({
            key: 'sync_personal_checked_map',
            value: { f_peer1: new Date('2026-09-20T10:00:00Z').getTime() },
        })
        ss._downloadFile = vi.fn()

        await ss.pullChanges()

        expect(ss._downloadFile).not.toHaveBeenCalled()
    })

    it('_downloadFileStrict 在伺服器提供 Headers 但缺少 ETag 時以 null 回傳，避免 CORS 阻斷 (L2)', async () => {
        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({ test: true }),
        }))
        const result = await ss._downloadFileStrict('file_test', { withMeta: true })
        expect(result).toEqual({
            data: { test: true },
            etag: null,
        })
    })

    it('joinViaManifest 在成員日誌遭遇 403/404 時標記 incomplete 狀態，待後續同步補齊', async () => {
        const manifest = {
            ledgerUuid: 'u-partial',
            members: [
                { deviceId: 'dev_me', ownerEmail: 'me@test.com', fileId: null },
                { deviceId: 'dev_missing', ownerEmail: 'm@test.com', fileId: 'log_404' },
                { deviceId: 'dev_ok', ownerEmail: 'ok@test.com', fileId: 'log_ok' },
            ],
        }
        globalThis.fetch = vi.fn(async url => {
            if (url.includes('files/mf_partial') && url.includes('alt=media')) {
                return { ok: true, json: async () => manifest }
            }
            if (url.includes('files/log_404') && url.includes('alt=media')) {
                return { ok: false, status: 404 }
            }
            if (url.includes('files/log_ok') && url.includes('alt=media')) {
                return {
                    ok: true,
                    json: async () => ({
                        changes: [
                            {
                                deviceId: 'dev_ok',
                                timestamp: 100,
                                operation: 'add',
                                storeName: 'ledgers',
                                data: { uuid: 'u-partial', name: 'Shared Partial' },
                            },
                        ],
                    }),
                }
            }
            if (url.includes('/files?q=')) {
                return { ok: true, json: async () => ({ files: [] }) }
            }
            if (url.includes('uploadType=multipart')) {
                return { ok: true, json: async () => ({ id: 'my_new_log' }) }
            }
            return { ok: true, json: async () => ({}) }
        })
        ss.applyRemoteChanges = vi.fn(async () => {})
        ss._grantDevLogPermissions = vi.fn(async () => {})
        ss._registerSelfInManifest = vi.fn(async () => true)

        const uuid = await ss.joinViaManifest('mf_partial')
        expect(uuid).toBe('u-partial')

        const incompleteFlag = (
            await ds.getSetting('sync_shared_incomplete_u-partial')
        )?.value
        expect(incompleteFlag).toBe(true)
    })
})

describe('PR #69 External Code Review Hardening & Regression Tests', () => {
    let ss, ds

    beforeEach(() => {
        ds = createMockDataService()
        ss = createSyncService(ds)
        ss.accessToken = 'tok'
        ss.deviceId = 'dev_me'
    })

    it('C3 防護：共用帳本的預設帳本 (id: 1) 不會劫持本地個人預設帳本 (id: 1)', async () => {
        ds.getLedger = vi.fn(async id => {
            if (id === 1) return { id: 1, uuid: 'local-u1', name: '預設帳本', isShared: false }
            return null
        })
        ds.getByUUID = vi.fn(async () => null)
        ds.addLedger = vi.fn(async () => 2)
        ss._applyUpdateWithId = vi.fn()

        await ss._applyAdd(
            'ledgers',
            { id: 1, uuid: 'shared-u-default', name: '預設帳本', isShared: true },
            { isShared: true }
        )

        expect(ss._applyUpdateWithId).not.toHaveBeenCalledWith(
            'ledgers',
            1,
            expect.anything()
        )
        expect(ds.addLedger).toHaveBeenCalledWith(
            expect.objectContaining({ uuid: 'shared-u-default', isShared: true }),
            true
        )
    })

    it('M2 防護：pullSharedLedgerChanges 過濾掉非本共用帳本之 targetUuid/ledgerUuid 變更', async () => {
        ds.getLedgers = vi.fn(async () => [
            {
                id: 10,
                uuid: 'shared-ledger-A',
                name: '帳本A',
                isShared: true,
                sharedManifestId: 'mf_A',
            },
        ])
        ss.ensureValidToken = vi.fn(async () => {})
        ss.isSharingAuthorized = vi.fn(async () => true)
        ss._ensureSharedInfra = vi.fn(async ledger => ({
            ledger,
            manifestId: 'mf_A',
            devLogId: 'dl_A',
        }))
        ss._downloadFile = vi.fn(async fileId => {
            if (fileId === 'mf_A') {
                return {
                    data: {
                        ledgerUuid: 'shared-ledger-A',
                        members: [{ deviceId: 'dev_other', fileId: 'log_other' }],
                    },
                }
            }
            if (fileId === 'log_other') {
                return {
                    data: {
                        changes: [
                            {
                                deviceId: 'dev_other',
                                timestamp: 100,
                                operation: 'add',
                                storeName: 'records',
                                data: {
                                    uuid: 'rec-A',
                                    ledgerUuid: 'shared-ledger-A',
                                    amount: 100,
                                },
                            },
                            {
                                deviceId: 'dev_other',
                                timestamp: 101,
                                operation: 'add',
                                storeName: 'records',
                                data: {
                                    uuid: 'rec-B',
                                    ledgerUuid: 'shared-ledger-B',
                                    amount: 999,
                                },
                            },
                        ],
                    },
                }
            }
            return null
        })
        ss._getFileModifiedTime = vi.fn(async () => Date.now())
        ss.applyRemoteChanges = vi.fn(async () => {})

        await ss.pullSharedLedgerChanges()

        expect(ss.applyRemoteChanges).toHaveBeenCalledTimes(1)
        const appliedChanges = ss.applyRemoteChanges.mock.calls[0][0]
        expect(appliedChanges).toHaveLength(1)
        expect(appliedChanges[0].data.uuid).toBe('rec-A')
    })

    it('M6 防護：_ensureSharedInfra 發現雲端 manifest 404 時自動降級為個人帳本', async () => {
        const ledger = {
            id: 8,
            uuid: 'u-deleted-manifest',
            name: '已刪除的共用帳本',
            isShared: true,
            sharedManifestId: 'mf_deleted_404',
        }
        ss._downloadFileStrict = vi.fn(async () => {
            throw new Error('File not found: 404')
        })
        ds.updateLedger = vi.fn(async () => true)

        await expect(ss._ensureSharedInfra(ledger)).rejects.toThrow(
            '已被擁有者取消共用 (404)'
        )
        expect(ds.updateLedger).toHaveBeenCalledWith(
            8,
            {
                isShared: false,
                sharedManifestId: null,
                sharedFileId: null,
            },
            true
        )
        expect(ledger.isShared).toBe(false)
    })

    it('N1 防護：pullChanges 個人同步 appliedKeys 全量保留，不被 100 天時間窗口裁剪', async () => {
        const now = Date.now()
        const sixtyDaysAgo = now - 60 * 24 * 60 * 60 * 1000
        const oneHundredTenDaysAgo = now - 110 * 24 * 60 * 60 * 1000

        await ds.saveSetting({
            key: 'sync_personal_applied_keys',
            value: [
                `dev_a|${sixtyDaysAgo}|update|records|r1`,
                `dev_b|${oneHundredTenDaysAgo}|add|records|r2`,
            ],
        })

        globalThis.fetch = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({ files: [] }),
        }))

        await ss.pullChanges()

        const saved = (await ds.getSetting('sync_personal_applied_keys'))?.value
        expect(saved).toContain(`dev_a|${sixtyDaysAgo}|update|records|r1`)
        expect(saved).toContain(`dev_b|${oneHundredTenDaysAgo}|add|records|r2`)
    })

    it('N2 防護：_applyUpdate 遇到外來共用帳本的預設帳本 update 時，嚴禁覆寫本機個人預設帳本 #1', async () => {
        ds.getLedger = vi.fn(async id => {
            if (id === 1) return { id: 1, uuid: 'local-u1', name: '預設帳本', isShared: false }
            return null
        })
        ds.getByUUID = vi.fn(async () => null)
        ds.addLedger = vi.fn(async () => 2)
        ss._applyUpdateWithId = vi.fn()

        await ss._applyUpdate(
            'ledgers',
            1,
            { id: 1, uuid: 'shared-u-default-update', name: '預設帳本', isShared: true },
            { isShared: true }
        )

        expect(ss._applyUpdateWithId).not.toHaveBeenCalledWith(
            'ledgers',
            1,
            expect.anything()
        )
        expect(ds.addLedger).toHaveBeenCalledWith(
            expect.objectContaining({ uuid: 'shared-u-default-update', isShared: true }),
            true
        )
    })

    it('N3 防護：joinViaManifest 依據 manifest.ledgerUuid 過濾成員日誌與解析帳本，防止外來日誌污染', async () => {
        const manifest = {
            ledgerUuid: 'target-shared-uuid',
            ledgerMeta: { name: '正確目標帳本' },
            members: [{ deviceId: 'dev_peer', fileId: 'f_peer' }],
        }
        ss._downloadFile = vi.fn(async fileId => {
            if (fileId === 'mf_n3') return { data: manifest }
            return null
        })
        ss._downloadFileStrict = vi.fn(async fileId => {
            if (fileId === 'f_peer') {
                return {
                    changes: [
                        {
                            deviceId: 'dev_peer',
                            timestamp: 100,
                            operation: 'add',
                            storeName: 'records',
                            data: { uuid: 'rec-target', ledgerUuid: 'target-shared-uuid' },
                        },
                        {
                            deviceId: 'dev_peer',
                            timestamp: 101,
                            operation: 'add',
                            storeName: 'records',
                            data: { uuid: 'rec-foreign', ledgerUuid: 'foreign-uuid' },
                        },
                        {
                            deviceId: 'dev_peer',
                            timestamp: 102,
                            operation: 'add',
                            storeName: 'ledgers',
                            data: { uuid: 'foreign-ledger-uuid', name: '假帳本' },
                        },
                        {
                            deviceId: 'dev_peer',
                            timestamp: 103,
                            operation: 'add',
                            storeName: 'ledgers',
                            data: { uuid: 'target-shared-uuid', name: '正確目標帳本' },
                        },
                    ],
                }
            }
            return null
        })
        ss.applyRemoteChanges = vi.fn(async () => {})
        ss._grantDevLogPermissions = vi.fn(async () => {})
        ss._registerSelfInManifest = vi.fn(async () => true)
        ss._findFileInDrive = vi.fn(async () => 'my_devlog_id')
        ss._createSharedFile = vi.fn(async () => ({ id: 'my_devlog_id' }))

        const resultUuid = await ss.joinViaManifest('mf_n3')

        expect(resultUuid).toBe('target-shared-uuid')
        expect(ss.applyRemoteChanges).toHaveBeenCalledTimes(1)
        const passedChanges = ss.applyRemoteChanges.mock.calls[0][0]
        expect(passedChanges.some(c => c.data?.uuid === 'rec-foreign')).toBe(false)
        expect(passedChanges.some(c => c.data?.uuid === 'foreign-ledger-uuid')).toBe(false)
        expect(passedChanges.some(c => c.data?.uuid === 'rec-target')).toBe(true)
        expect(passedChanges.some(c => c.data?.uuid === 'target-shared-uuid')).toBe(true)
    })

    it('N4 防護：_ensureSharedInfra 在查詢舊共用檔權限失敗時拋錯中止 (Fail-Closed)，禁止搶建 manifest', async () => {
        const ledger = {
            id: 11,
            uuid: 'u-legacy-fail',
            name: '舊共用帳本',
            isShared: true,
            sharedFileId: 'f_legacy_error',
        }
        ss.getFilePermissions = vi.fn(async () => {
            throw new Error('Drive API 500 Network Error')
        })
        ss._findFileInDrive = vi.fn(async () => null)
        ss._createSharedFile = vi.fn()

        await expect(ss._ensureSharedInfra(ledger)).rejects.toThrow(
            '無法驗證舊共用檔擁有者權限，暫緩建立 manifest: Drive API 500 Network Error'
        )
        expect(ss._createSharedFile).not.toHaveBeenCalled()
    })

    it('N5 防護：deleteSyncLogsByIds 嚴格過濾非法鍵並回傳執行狀態', async () => {
        const realDs = new DataService()
        const deletedIds = []
        realDs.db = {
            transaction: () => ({
                store: {
                    delete: vi.fn(async id => deletedIds.push(id)),
                },
                done: Promise.resolve(),
            }),
        }

        const resEmpty = await realDs.deleteSyncLogsByIds([])
        expect(resEmpty).toBe(true)

        const resInvalid = await realDs.deleteSyncLogsByIds(['not-a-number', null, undefined, NaN])
        expect(resInvalid).toBe(true)
        expect(deletedIds).toHaveLength(0)

        const resValid = await realDs.deleteSyncLogsByIds([1, 2, 3])
        expect(resValid).toBe(true)
        expect(deletedIds).toEqual([1, 2, 3])

        // Mock error on transaction
        realDs.db = {
            transaction: () => {
                throw new Error('IDB transaction error')
            },
        }
        const resError = await realDs.deleteSyncLogsByIds([1, 2, 3])
        expect(resError).toBe(false)
    })

    describe('PR #69 Round 2 Incremental Review Hardening & Regression Tests', () => {
        it('P1-1 防護：joinViaManifest 在被移除成員嘗試加入時，於下載任何成員 DevLog 前立即拒絕 (Fail-Closed)', async () => {
            ss.ensureValidToken = vi.fn(async () => {})
            ss.userInfo = { email: 'KickedUser@Example.com' }
            ss.deviceId = 'dev_kicked_device'

            ss._downloadFile = vi.fn(async fileId => {
                if (fileId === 'mf_kicked') {
                    return {
                        data: {
                            ledgerUuid: 'shared-ledger-kicked',
                            members: [
                                { deviceId: 'dev_owner', fileId: 'owner_log' },
                                { deviceId: 'dev_c', fileId: 'c_log' },
                            ],
                            removedMembers: ['kickeduser@example.com'],
                        },
                    }
                }
                return null
            })
            ss._downloadFileStrict = vi.fn(async () => ({ changes: [] }))

            await expect(ss.joinViaManifest('mf_kicked')).rejects.toThrow(
                '此裝置或使用者已被從共用帳本中移除，無法加入'
            )
            // 核心驗證：完全未下載任何成員日誌
            expect(ss._downloadFileStrict).not.toHaveBeenCalled()
        })

        it('P1-2 防護：_ensureSharedInfra 在本機已被移出共用帳本時自動降級為個人帳本並清理本機 DevLog', async () => {
            const ledger = {
                id: 5,
                uuid: 'ledger-kicked-uuid',
                name: '被踢出的帳本',
                isShared: true,
                sharedManifestId: 'mf_kicked_infra',
            }
            ss.deviceId = 'dev_kicked_5'
            ss.userInfo = { email: 'me@example.com' }

            ss._downloadFileStrict = vi.fn(async fileId => {
                if (fileId === 'mf_kicked_infra') {
                    return {
                        data: {
                            ledgerUuid: 'ledger-kicked-uuid',
                            members: [{ deviceId: 'dev_owner', fileId: 'log_owner' }],
                            removedMembers: ['dev_kicked_5'],
                        },
                    }
                }
                return { changes: [] }
            })

            ds.updateLedger = vi.fn(async () => {})
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_shared_devlog_ledger-kicked-uuid') {
                    return { value: 'my_kicked_devlog_file' }
                }
                return null
            })
            ds.saveSetting = vi.fn(async () => {})
            ss.deleteFile = vi.fn(async () => {})

            await expect(ss._ensureSharedInfra(ledger)).rejects.toThrow(
                '您已被移出共用帳本 "被踢出的帳本"'
            )

            expect(ds.updateLedger).toHaveBeenCalledWith(
                5,
                expect.objectContaining({ isShared: false, sharedManifestId: null }),
                true
            )
            expect(ss.deleteFile).toHaveBeenCalledWith('my_kicked_devlog_file')
            expect(ds.saveSetting).toHaveBeenCalledWith({
                key: 'sync_shared_devlog_ledger-kicked-uuid',
                value: null,
            })
        })

        it('P2-1 防護：joinViaManifest 嚴格過濾缺少或不相符之 ledgerUuid，防止外來/惡意變更注入', async () => {
            ss.ensureValidToken = vi.fn(async () => {})
            ss.userInfo = { email: 'new_member@example.com' }
            ss.deviceId = 'dev_new_member'

            const targetUuid = 'target-shared-uuid'
            const manifest = {
                ledgerUuid: targetUuid,
                members: [{ deviceId: 'dev_peer', fileId: 'peer_log' }],
            }

            ss._downloadFile = vi.fn(async id => {
                if (id === 'mf_strict_filter') return { data: manifest }
                return null
            })

            const peerChanges = [
                {
                    deviceId: 'dev_peer',
                    timestamp: 1000,
                    operation: 'add',
                    storeName: 'records',
                    data: { uuid: 'rec-valid', ledgerUuid: targetUuid },
                },
                {
                    deviceId: 'dev_peer',
                    timestamp: 1001,
                    operation: 'add',
                    storeName: 'records',
                    data: { uuid: 'rec-wrong-uuid', ledgerUuid: 'foreign-uuid' },
                },
                {
                    deviceId: 'dev_peer',
                    timestamp: 1002,
                    operation: 'add',
                    storeName: 'records',
                    data: { uuid: 'rec-no-uuid' }, // 缺少 ledgerUuid
                },
                {
                    deviceId: 'dev_peer',
                    timestamp: 1003,
                    operation: 'add',
                    storeName: 'ledgers',
                    data: { uuid: targetUuid, name: '有效共用帳本' },
                },
            ]

            ss._downloadFileStrict = vi.fn(async id => {
                if (id === 'peer_log') return { changes: peerChanges }
                return { changes: [] }
            })

            ss._changeKey = vi.fn(c => `${c.deviceId}|${c.timestamp}|${c.operation}|${c.storeName}|${c.data?.uuid}`)
            ss.applyRemoteChanges = vi.fn(async changes => {
                return new Set(changes.map(c => ss._changeKey(c)))
            })
            ds.getLedgers = vi.fn(async () => [{ uuid: targetUuid, name: '有效共用帳本' }])
            ss._findFileInDrive = vi.fn(async () => 'my_dev_log')
            ss._grantDevLogPermissions = vi.fn(async () => {})
            ss._registerSelfInManifest = vi.fn(async () => true)

            const joinedUuid = await ss.joinViaManifest('mf_strict_filter')
            expect(joinedUuid).toBe(targetUuid)

            // 驗證套用的變更僅包含符合 targetUuid 的項目（rec-wrong-uuid 與 rec-no-uuid 皆被跳過）
            expect(ss.applyRemoteChanges).toHaveBeenCalledTimes(1)
            const appliedChanges = ss.applyRemoteChanges.mock.calls[0][0]
            const appliedUuids = appliedChanges.map(c => c.data.uuid)
            expect(appliedUuids).toContain('rec-valid')
            expect(appliedUuids).toContain(targetUuid)
            expect(appliedUuids).not.toContain('rec-wrong-uuid')
            expect(appliedUuids).not.toContain('rec-no-uuid')
        })

        it('P2-2 防護：pullChanges 完整遍歷 Google Drive 分頁 (nextPageToken)', async () => {
            ss.ensureValidToken = vi.fn(async () => {})
            ss.deviceId = 'dev_local'

            const fetchedUrls = []
            globalThis.fetch = vi.fn(async url => {
                fetchedUrls.push(url)
                if (url.includes('spaces=appDataFolder') && !url.includes('pageToken=')) {
                    return {
                        ok: true,
                        json: async () => ({
                            files: [
                                { id: 'file_page1', name: 'sync_log_dev_p1.json', modifiedTime: '2026-09-20T10:00:00Z' },
                            ],
                            nextPageToken: 'token_page_2',
                        }),
                    }
                }
                if (url.includes('pageToken=token_page_2')) {
                    return {
                        ok: true,
                        json: async () => ({
                            files: [
                                { id: 'file_page2', name: 'sync_log_dev_p2.json', modifiedTime: '2026-09-20T11:00:00Z' },
                            ],
                            nextPageToken: null,
                        }),
                    }
                }
                if (url.includes('alt=media')) {
                    return {
                        ok: true,
                        json: async () => ({
                            changes: [{ deviceId: 'dev_p1', timestamp: 100, operation: 'add', storeName: 'records', data: { uuid: 'r-p1' } }],
                        }),
                    }
                }
                return { ok: true, json: async () => ({}) }
            })

            ds.getSetting = vi.fn(async () => null)
            ss.applyRemoteChanges = vi.fn(async () => new Set())
            ds.saveSetting = vi.fn(async () => {})

            await ss.pullChanges()

            // 驗證 fetch 呼叫了兩次列表 API，包含第一頁與帶 pageToken 的第二頁
            expect(fetchedUrls.some(u => u.includes('pageToken=token_page_2'))).toBe(true)
        })

        it('P2-3 防護：joinViaManifest 在帳本變更套用失敗且無備用 meta 時，立即中止加入 (Fail-Closed)', async () => {
            ss.ensureValidToken = vi.fn(async () => {})
            const targetUuid = 'ledger-apply-fail-uuid'
            const manifest = {
                ledgerUuid: targetUuid,
                members: [{ deviceId: 'dev_peer', fileId: 'peer_log' }],
                // 不提供 ledgerMeta，迫使其依賴 ledgerChange
            }

            ss._downloadFile = vi.fn(async () => ({ data: manifest }))
            ss._downloadFileStrict = vi.fn(async () => ({
                changes: [
                    {
                        deviceId: 'dev_peer',
                        timestamp: 1000,
                        operation: 'add',
                        storeName: 'ledgers',
                        data: { uuid: targetUuid, name: '即將套用失敗的帳本' },
                    },
                ],
            }))

            // 模擬 applyRemoteChanges 失敗（回傳空集合，不含 ledgerChange 的 key）
            ss.applyRemoteChanges = vi.fn(async () => new Set())
            // 本地資料庫查無此帳本
            ds.getLedgers = vi.fn(async () => [])
            ss._registerSelfInManifest = vi.fn(async () => true)

            await expect(ss.joinViaManifest('mf_test_fail')).rejects.toThrow(
                '帳本建立失敗或未包含有效帳本定義，加入流程已中止'
            )
            // 驗證未繼續執行註冊進 manifest
            expect(ss._registerSelfInManifest).not.toHaveBeenCalled()
        })

        it('🟡 正規化：_grantDevLogPermissions 支援大小寫混合之 Email 正規化核對與快取', async () => {
            const manifestId = 'mf_case_norm'
            const devLogId = 'my_devlog_case'
            const ledgerUuid = 'uuid_case_norm'

            ds.getSetting = vi.fn(async () => ({
                value: ['EXISTING_USER@EXAMPLE.COM'],
            }))
            ds.saveSetting = vi.fn(async () => {})

            ss._downloadFileStrict = vi.fn(async () => ({
                data: {
                    members: [
                        { deviceId: 'dev_1', ownerEmail: 'UserOne@Example.COM' },
                        { deviceId: 'dev_2', ownerEmail: 'existing_user@example.com' },
                    ],
                },
            }))

            ss.userInfo = { email: 'Me@Example.COM' }

            // Google Drive 伺服器端名單（大小寫可能不拘）
            ss.getFilePermissions = vi.fn(async () => [
                { emailAddress: 'userone@example.com', id: 'p1' },
                { emailAddress: 'EXISTING_USER@EXAMPLE.COM', id: 'p2' },
                { emailAddress: 'me@example.com', id: 'p_me' },
            ])

            ss.grantFilePermission = vi.fn(async () => {})
            ss.removeFilePermission = vi.fn(async () => {})

            await ss._grantDevLogPermissions(ledgerUuid, manifestId, devLogId)

            // UserOne@Example.COM 應被成功授權（且不重複授權 existing_user）
            expect(ss.grantFilePermission).toHaveBeenCalledWith(
                devLogId,
                'UserOne@Example.COM',
                'reader'
            )
            // 不會誤撤銷 existing_user
            expect(ss.removeFilePermission).not.toHaveBeenCalled()

            // 快取儲存時皆小寫正規化
            expect(ds.saveSetting).toHaveBeenCalledWith(
                expect.objectContaining({
                    key: `sync_shared_granted_${ledgerUuid}_${devLogId}`,
                    value: expect.arrayContaining([
                        'userone@example.com',
                        'existing_user@example.com',
                    ]),
                })
            )
        })
    })

    describe('PR #69 審查修復驗證 (P1-P2 & Pagination & Telemetry)', () => {
        let ss, ds

        beforeEach(() => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.accessToken = 'tok_review_r3'
            ss.deviceId = 'dev_tester_r3'
        })

        it('🔴 P1-2: _ensureSharedInfra 遷移舊檔時，為缺少 ledgerUuid 之紀錄補齊 ledger.uuid', async () => {
            const targetUuid = 'ledger-legacy-uuid'
            const ledger = {
                id: 10,
                uuid: targetUuid,
                name: '舊共用帳本',
                isShared: true,
                sharedFileId: 'legacy_file_id',
            }

            // 模擬舊共用檔案內容，其中包含未帶 ledgerUuid 的 records 紀錄
            const legacyContent = {
                manifestFileId: 'mf_legacy',
                changes: [
                    {
                        storeName: 'records',
                        operation: 'add',
                        timestamp: 1000,
                        data: { id: 1, amount: 50, ledgerId: 10 }, // 缺少 ledgerUuid
                    },
                    {
                        storeName: 'ledgers',
                        operation: 'add',
                        timestamp: 900,
                        data: { uuid: targetUuid, name: '舊共用帳本' },
                    },
                ],
            }

            ss.getFilePermissions = vi.fn(async () => [
                { emailAddress: 'tester@example.com', role: 'owner' },
            ])
            ss.userInfo = { email: 'tester@example.com' }
            ss._downloadFileStrict = vi.fn(async (fileId, options) => {
                if (fileId === 'legacy_file_id') return legacyContent
                if (fileId === 'mf_legacy') {
                    const mf = {
                        ledgerUuid: targetUuid,
                        members: [{ deviceId: ss.deviceId, fileId: 'my_devlog' }],
                    }
                    return options?.withMeta ? { data: mf, etag: 'e1' } : mf
                }
                return { changes: [] }
            })
            ss._updateFile = vi.fn(async () => {})
            let appendedChanges = []
            ss._appendToDeviceLog = vi.fn(async (devLogId, changes) => {
                appendedChanges = changes
                return changes.length
            })
            ss._registerSelfInManifest = vi.fn(async () => true)
            ss._grantDevLogPermissions = vi.fn(async () => {})
            ss.ensureSharingPermission = vi.fn(async () => {})
            ss._findFileInDrive = vi.fn(async () => 'my_devlog')

            await ss._ensureSharedInfra(ledger)

            // 驗證寫入 DevLog 的歷史紀錄已補齊 ledgerUuid
            expect(appendedChanges.length).toBe(2)
            const recordChange = appendedChanges.find(c => c.storeName === 'records')
            expect(recordChange.data.ledgerUuid).toBe(targetUuid)
        })

        it('🔴 P1-2: joinViaManifest 對舊共享檔 (legacySharedFileId) 缺少 ledgerUuid 之變更正規化補齊，不被嚴格驗證誤剔除', async () => {
            const targetUuid = 'ledger-uuid-legacy-join'
            const manifestId = 'mf_legacy_join'

            const manifest = {
                ledgerUuid: targetUuid,
                members: [],
                legacySharedFileId: 'legacy_file_88',
            }

            // 舊版共享檔包含未帶 ledgerUuid 的舊變更
            const legacyShared = {
                changes: [
                    {
                        deviceId: 'dev_owner',
                        storeName: 'records',
                        operation: 'add',
                        timestamp: 2000,
                        data: { id: 88, amount: 200, categoryId: 'food' }, // 缺少 ledgerUuid
                    },
                    {
                        deviceId: 'dev_owner',
                        storeName: 'ledgers',
                        operation: 'add',
                        timestamp: 1000,
                        data: { uuid: targetUuid, name: '共同開銷' },
                    },
                ],
            }

            ss.ensureValidToken = vi.fn(async () => {})
            ss._downloadFile = vi.fn(async fileId => {
                if (fileId === manifestId) return { data: manifest }
                return null
            })
            ss._downloadFileStrict = vi.fn(async fileId => {
                if (fileId === 'legacy_file_88') return legacyShared
                return { changes: [] }
            })

            let applied = []
            ss.applyRemoteChanges = vi.fn(async changes => {
                applied = changes
                return new Set(changes.map(c => ss._changeKey(c)))
            })
            ds.getLedgers = vi.fn(async () => [{ uuid: targetUuid, id: 5 }])
            ss._grantDevLogPermissions = vi.fn(async () => {})
            ss._registerSelfInManifest = vi.fn(async () => true)
            ss._createSharedFile = vi.fn(async () => ({ id: 'new_devlog' }))
            ss._findFileInDrive = vi.fn(async () => null)

            const joinedUuid = await ss.joinViaManifest(manifestId)
            expect(joinedUuid).toBe(targetUuid)

            // 驗證缺少 ledgerUuid 的舊 record 變更成功被補齊並傳入 applyRemoteChanges
            expect(applied.length).toBe(2)
            const recordChange = applied.find(c => c.storeName === 'records')
            expect(recordChange).toBeDefined()
            expect(recordChange.data.ledgerUuid).toBe(targetUuid)
        })

        it('🟡 P2: joinViaManifest 下載 Manifest 遇 404 / 403 拋出明確語意例外', async () => {
            ss.ensureValidToken = vi.fn(async () => {})

            // 404 測試
            ss._downloadFile = vi.fn(async () => ({
                data: null,
                status: 404,
            }))
            await expect(ss.joinViaManifest('mf_404')).rejects.toThrow(
                '共用帳本清單檔不存在或已被刪除 (404)'
            )

            // 403 測試
            ss._downloadFile = vi.fn(async () => ({
                data: null,
                status: 403,
            }))
            await expect(ss.joinViaManifest('mf_403')).rejects.toThrow(
                '無權限存取此共用帳本，請確認擁有者已授權 (403)'
            )
        })

        it('🟡 分頁修復：listBackups 支援多頁 pageToken 遍歷', async () => {
            let callCount = 0
            global.fetch = vi.fn(async url => {
                callCount++
                if (url.includes('pageToken=page2')) {
                    return {
                        ok: true,
                        json: async () => ({
                            files: [{ id: 'b3', name: 'backup_3' }],
                            nextPageToken: null,
                        }),
                    }
                }
                return {
                    ok: true,
                    json: async () => ({
                        files: [
                            { id: 'b1', name: 'backup_1' },
                            { id: 'b2', name: 'backup_2' },
                        ],
                        nextPageToken: 'page2',
                    }),
                }
            })

            const backups = await ss.listBackups()
            expect(callCount).toBe(2)
            expect(backups.map(b => b.id)).toEqual(['b1', 'b2', 'b3'])
        })

        it('🟡 分頁修復：markAllRemoteChangesAsPulled 支援多頁 pageToken 遍歷', async () => {
            let listCount = 0
            global.fetch = vi.fn(async url => {
                if (url.includes('spaces=appDataFolder')) {
                    listCount++
                    if (url.includes('pageToken=token2')) {
                        return {
                            ok: true,
                            json: async () => ({
                                files: [{ id: 'f2', name: 'sync_log_dev2.json' }],
                                nextPageToken: null,
                            }),
                        }
                    }
                    return {
                        ok: true,
                        json: async () => ({
                            files: [{ id: 'f1', name: 'sync_log_dev1.json' }],
                            nextPageToken: 'token2',
                        }),
                    }
                }
                return { ok: true, json: async () => ({}) }
            })

            ss._downloadFile = vi.fn(async () => ({
                data: {
                    changes: [
                        { storeName: 'records', operation: 'add', timestamp: 1000, data: { id: 1 } },
                    ],
                },
            }))

            await ss.markAllRemoteChangesAsPulled()
            expect(listCount).toBe(2)
            expect(ss._downloadFile).toHaveBeenCalledWith('f1')
            expect(ss._downloadFile).toHaveBeenCalledWith('f2')
        })

        it('🟡 遙測警示：_downloadFileStrict withMeta 缺少 ETag 時輸出 console.warn', async () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            global.fetch = vi.fn(async () => ({
                ok: true,
                headers: { get: () => null },
                json: async () => ({ key: 'value' }),
            }))

            const res = await ss._downloadFileStrict('file_no_etag', { withMeta: true })
            expect(res.etag).toBeNull()
            expect(warnSpy).toHaveBeenCalledWith(
                expect.stringContaining('未能從回應標頭中取得 ETag')
            )
            warnSpy.mockRestore()
        })

        it('🟡 API 節流：pushSharedLedgerChanges 本地無變更時不呼叫 _ensureSharedInfra', async () => {
            const ledger = {
                id: 1,
                uuid: 'uuid-no-change',
                name: '無新變更帳本',
                isShared: true,
                sharedManifestId: 'mf_no_change',
            }
            ds.getLedgers = vi.fn(async () => [ledger])
            ds.getChangesSince = vi.fn(async () => []) // 0 筆本地待推送變更
            ss.isSharingAuthorized = vi.fn(async () => true)
            ss._ensureSharedInfra = vi.fn()

            await ss.pushSharedLedgerChanges()

            expect(ss._ensureSharedInfra).not.toHaveBeenCalled()
        })
    })

    describe('PR #69 修復輪審查驗證 (R1-R4)', () => {
        let ss, ds

        beforeEach(() => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.accessToken = 'tok_review_r4'
            ss.deviceId = 'dev_test_r4'
            ds.saveSetting({
                key: 'sync_drive_file_authorized',
                value: true,
            })
        })

        it('R1 防護：markAllRemoteChangesAsPulled 全量保留已套用鍵，不依 100 天裁切避免幽靈復活', async () => {
            const oldTimestamp = Date.now() - 200 * 24 * 60 * 60 * 1000 // 200 天前
            global.fetch = vi.fn(async () => ({
                ok: true,
                json: async () => ({
                    files: [{ id: 'f_old', name: 'sync_log_dev_other.json' }],
                }),
            }))
            ss._downloadFile = vi.fn(async () => ({
                data: {
                    changes: [
                        { storeName: 'records', operation: 'delete', timestamp: oldTimestamp, data: { id: 999 } },
                    ],
                },
            }))

            await ss.markAllRemoteChangesAsPulled()
            const savedSetting = await ds.getSetting('sync_personal_applied_keys')
            const keys = savedSetting?.value || []
            expect(keys.length).toBe(1)
            expect(keys[0]).toContain(String(oldTimestamp))
        })

        it('R3 防護：pushChanges 保留共用帳本 ledgers 變更日誌，由 pushSharedLedgerChanges 推送至 DevLog 後清除', async () => {
            const sharedLedger = { id: 2, uuid: 'shared-uuid-1', name: '共用帳本', isShared: true, sharedManifestId: 'mf_1' }
            ds.getLedgers = vi.fn(async () => [
                { id: 1, uuid: 'default-uuid', name: '預設帳本', isShared: false },
                sharedLedger,
            ])
            const sharedLedgerChange = {
                id: 101,
                storeName: 'ledgers',
                operation: 'update',
                recordId: 2,
                timestamp: 1000,
                data: sharedLedger,
            }
            const personalRecordChange = {
                id: 102,
                storeName: 'records',
                operation: 'add',
                recordId: 5,
                timestamp: 1005,
                data: { id: 5, ledgerUuid: 'default-uuid' },
            }

            ds.getChangesSince = vi.fn(async (_since, opts) => {
                if (opts?.sharedLedgerUuid === 'shared-uuid-1') {
                    return [sharedLedgerChange]
                }
                return [sharedLedgerChange, personalRecordChange]
            })

            ss._findFile = vi.fn(async () => null)
            ss._createFile = vi.fn(async () => ({ id: 'f_personal' }))
            ds.deleteSyncLogsByIds = vi.fn(async () => true)

            // 1. pushChanges 推送個人同步
            await ss.pushChanges()
            // 個人日誌包含兩筆變更
            expect(ss._createFile).toHaveBeenCalledWith(
                expect.stringContaining('sync_log_'),
                expect.stringContaining('shared-uuid-1')
            )
            // 精準刪除時排除共用帳本的 ledgers 變更 (保留 101，僅刪除 102)
            expect(ds.deleteSyncLogsByIds).toHaveBeenCalledWith([102])

            // 2. pushSharedLedgerChanges 推送共用同步
            ss.isSharingAuthorized = vi.fn(async () => true)
            ss._ensureSharedInfra = vi.fn(async () => ({
                ledger: sharedLedger,
                devLogId: 'dl_shared',
                manifestId: 'mf_1',
            }))
            ss._appendToDeviceLog = vi.fn(async () => 1)

            await ss.pushSharedLedgerChanges()
            // 推送至共用 DevLog
            expect(ss._appendToDeviceLog).toHaveBeenCalledWith(
                'dl_shared',
                expect.arrayContaining([expect.objectContaining({ id: 101 })])
            )
            // 共用推送完成後精準刪除 101
            expect(ds.deleteSyncLogsByIds).toHaveBeenCalledWith([101])
        })

        it('R4 防護：舊共用檔協作者遷移授權失敗時加入 pending 重試佇列，下次同步自動冪等補償', async () => {
            const ledger = {
                id: 3,
                uuid: 'shared-retry-uuid',
                name: '待重試共用帳本',
                isShared: true,
                sharedFileId: 'old_file_retry',
            }
            ss.userInfo = { email: 'owner@test.com' }
            ss.getFilePermissions = vi.fn(async () => [
                { role: 'owner', emailAddress: 'owner@test.com' },
                { role: 'writer', emailAddress: 'collaborator@test.com' },
            ])
            ss._createSharedFile = vi.fn(async () => ({ id: 'mf_retry_new' }))
            globalThis.fetch = vi.fn(async url => {
                if (url.includes('/files?q=')) return { ok: true, json: async () => ({ files: [] }) }
                return { ok: true, json: async () => ({}) }
            })
            ss._downloadFileStrict = vi.fn(async () => ({
                data: { changes: [], members: [] },
                etag: 'etag_old',
            }))
            ss._updateFile = vi.fn(async () => {})
            ss._grantDevLogPermissions = vi.fn(async () => {})
            ss._registerSelfInManifest = vi.fn(async () => true)

            // 第一次授權 collaborator@test.com 遭遇網路短暫異常
            let grantAttempts = 0
            ss.grantFilePermission = vi.fn(async (_fileId, email) => {
                grantAttempts++
                if (email === 'collaborator@test.com' && grantAttempts === 1) {
                    throw new Error('Network timeout during migration grant')
                }
                return {}
            })

            // 首次同步執行 _ensureSharedInfra
            const infra = await ss._ensureSharedInfra(ledger)
            expect(infra.manifestId).toBe('mf_retry_new')
            // 授權失敗後，collaborator@test.com 應留存在 pending 佇列中（記錄重試次數 1）
            const pendingSetting = await ds.getSetting('sync_manifest_pending_mf_retry_new')
            expect(pendingSetting?.value).toEqual([{ email: 'collaborator@test.com', retries: 1 }])

            // 第二次同步：模擬重試補償
            ledger.sharedManifestId = 'mf_retry_new'
            await ss._ensureSharedInfra(ledger)
            // 應再次嘗試授權 collaborator@test.com
            expect(grantAttempts).toBe(2)
            expect(ss.grantFilePermission).toHaveBeenCalledWith(
                'mf_retry_new',
                'collaborator@test.com',
                'writer'
            )
            // 成功後 pending 佇列應被清空為 null
            const updatedPending = await ds.getSetting('sync_manifest_pending_mf_retry_new')
            expect(updatedPending?.value).toBeNull()

            // 第三次同步：佇列已空，不再呼叫 grantFilePermission（節省 API 配額）
            const callsBefore = ss.grantFilePermission.mock.calls.length
            await ss._ensureSharedInfra(ledger)
            expect(ss.grantFilePermission.mock.calls.length).toBe(callsBefore)
        })

        it('N1 防護：pushChanges 使用 _changeKey 對個人雲端日誌去重，防止滯留日誌重複附加造成日誌膨脹', async () => {
            const now = Date.now()
            const existingChange = {
                deviceId: 'dev_test_r4',
                storeName: 'records',
                recordId: 10,
                timestamp: now - 1000,
                operation: 'add',
                data: { id: 10, amount: 100 },
            }
            ss._findFile = vi.fn(async () => 'file_personal_log')
            ss._downloadFileStrict = vi.fn(async () => ({
                changes: [existingChange],
            }))
            ss._updateFile = vi.fn(async () => {})

            // 本地拉出兩筆：一筆與雲端重複（如上次未授權滯留），一筆為全新變更
            const duplicateChange = { ...existingChange, id: 501 }
            const newChange = {
                deviceId: 'dev_test_r4',
                storeName: 'records',
                recordId: 11,
                timestamp: now,
                operation: 'add',
                id: 502,
                data: { id: 11, amount: 200 },
            }
            ds.getChangesSince = vi.fn(async () => [duplicateChange, newChange])
            ds.getLedgers = vi.fn(async () => [])
            ds.deleteSyncLogsByIds = vi.fn(async () => true)

            await ss.pushChanges()

            expect(ss._updateFile).toHaveBeenCalledTimes(1)
            const updated = JSON.parse(ss._updateFile.mock.calls[0][1])
            // 雲端日誌應只有 2 筆（原 1 筆 + 新 1 筆），重複項目不被重複 append
            expect(updated.changes.length).toBe(2)
            expect(updated.changes[1].recordId).toBe(11)
        })

        it('N2 防護：pushChanges 精準刪除以 sharedUuids 現況判定，離線取消共用之帳本變更不形成孤島', async () => {
            // 帳本現在已非共用（isShared: false）
            ds.getLedgers = vi.fn(async () => [
                { id: 2, uuid: 'unshared-uuid', name: '已取消共用帳本', isShared: false },
            ])
            // 但變更快照當時是共用帳本 (c.data.isShared: true)
            const ledgerChange = {
                id: 301,
                storeName: 'ledgers',
                operation: 'update',
                recordId: 2,
                timestamp: 1000,
                data: { id: 2, uuid: 'unshared-uuid', name: '改名', isShared: true },
            }
            ds.getChangesSince = vi.fn(async () => [ledgerChange])
            ss._findFile = vi.fn(async () => null)
            ss._createFile = vi.fn(async () => ({ id: 'f_p' }))
            ds.deleteSyncLogsByIds = vi.fn(async () => true)

            await ss.pushChanges()

            // 依帳本當前現況為個人帳本，應將 301 自 sync_log 刪除，不留作孤島
            expect(ds.deleteSyncLogsByIds).toHaveBeenCalledWith([301])
        })

        it('N3 防護：遷移授權若遇 400/404 永久失效 email 立即自 pending 佇列移除不再重試', async () => {
            const ledger = {
                id: 4,
                uuid: 'uuid-perm-fail',
                name: '失效帳本',
                isShared: true,
                sharedFileId: 'old_file_perm',
            }
            ss.userInfo = { email: 'owner@test.com' }
            ss.getFilePermissions = vi.fn(async () => [
                { role: 'owner', emailAddress: 'owner@test.com' },
                { role: 'writer', emailAddress: 'invalid_user@test.com' },
            ])
            ss._createSharedFile = vi.fn(async () => ({ id: 'mf_perm' }))
            globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ files: [] }) }))
            ss._downloadFileStrict = vi.fn(async () => ({ data: { changes: [], members: [] }, etag: 'e1' }))
            ss._updateFile = vi.fn(async () => {})
            ss._grantDevLogPermissions = vi.fn(async () => {})
            ss._registerSelfInManifest = vi.fn(async () => true)

            // 拋出 400 永久無效 Google 帳號錯誤
            ss.grantFilePermission = vi.fn(async () => {
                const err = new Error('Failed to grant permission (400): User not found')
                err.status = 400
                throw err
            })

            await ss._ensureSharedInfra(ledger)
            // 400 永久錯誤立即被丟棄，pending 佇列清空為 null
            const pendingSetting = await ds.getSetting('sync_manifest_pending_mf_perm')
            expect(pendingSetting?.value).toBeNull()
        })

        it('N3 防護：遷移授權在達重試上限 (3次) 後自動放棄，防止每輪同步浪費配額', async () => {
            const ledger = {
                id: 5,
                uuid: 'uuid-max-retries',
                name: '上限帳本',
                isShared: true,
                sharedManifestId: 'mf_max_retry',
            }
            // 佇列中已有重試過 2 次的項目
            await ds.saveSetting({
                key: 'sync_manifest_pending_mf_max_retry',
                value: [{ email: 'unreachable@test.com', retries: 2 }],
            })
            ss.grantFilePermission = vi.fn(async () => {
                throw new Error('500 Internal Server Error')
            })
            ss._downloadFileStrict = vi.fn(async () => ({ data: { changes: [], members: [] }, etag: 'e2' }))
            ss._updateFile = vi.fn(async () => {})
            ss._grantDevLogPermissions = vi.fn(async () => {})
            ss._registerSelfInManifest = vi.fn(async () => true)
            globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ files: [] }) }))

            await ss._ensureSharedInfra(ledger)

            // 第 3 次失敗後，因 retries >= 2，自動放棄，佇列清空為 null
            const pendingSetting = await ds.getSetting('sync_manifest_pending_mf_max_retry')
            expect(pendingSetting?.value).toBeNull()
        })

        it('N3 防護：ledgerManager.deleteLedger 刪除共用帳本時清理 pending 佇列', async () => {
            const ledger = {
                id: 6,
                uuid: 'shared-del-uuid',
                name: '待刪帳本',
                isShared: true,
                sharedManifestId: 'mf_to_delete',
            }
            await ds.saveSetting({
                key: 'sync_manifest_pending_mf_to_delete',
                value: ['someone@test.com'],
            })
            ds.getLedger = vi.fn(async id => (id === 6 ? ledger : null))
            ds.deleteLedger = vi.fn(async () => true)
            ds.init = vi.fn(async () => {})

            const { LedgerManager } = await import('../../src/js/ledgerManager.js')
            const lm = new LedgerManager(ds, { syncService: ss })
            lm.ledgers = [ledger]

            await lm.deleteLedger(6)

            const pending = await ds.getSetting('sync_manifest_pending_mf_to_delete')
            expect(pending?.value).toBeNull()
        })

        it('N4 防護：pullChanges 與 pullSharedLedgerChanges 在無新套用變更時不重複序列化寫入 appliedKeys', async () => {
            await ds.saveSetting({
                key: 'sync_personal_applied_keys',
                value: ['key1', 'key2'],
            })
            await ds.saveSetting({
                key: 'sync_shared_applied_keys',
                value: ['skey1'],
            })

            globalThis.fetch = vi.fn(async () => ({
                ok: true,
                status: 200,
                json: async () => ({ files: [] }),
            }))

            ds.saveSetting.mockClear()

            // pullChanges 無新變更
            await ss.pullChanges()
            expect(ds.saveSetting).not.toHaveBeenCalledWith(
                expect.objectContaining({ key: 'sync_personal_applied_keys' })
            )

            ds.saveSetting.mockClear()

            // pullSharedLedgerChanges 無新變更
            ds.getLedgers = vi.fn(async () => [])
            await ss.pullSharedLedgerChanges()
            expect(ds.saveSetting).not.toHaveBeenCalledWith(
                expect.objectContaining({ key: 'sync_shared_applied_keys' })
            )
        })

        it('H-A 防護：applyRemoteChanges 完整支援 amortizations 與 credit_statements 的 add/update/delete', async () => {
            ds.addAmortization = vi.fn(async () => 101)
            ds.updateAmortization = vi.fn(async () => ({ id: 101 }))
            ds.deleteAmortization = vi.fn(async () => true)

            ds.addCreditStatement = vi.fn(async () => 201)
            ds.updateCreditStatement = vi.fn(async () => ({ id: 201 }))
            ds.deleteCreditStatement = vi.fn(async () => true)

            ds.getByUUID = vi.fn(async (store, uuid) => {
                if (uuid === 'amort-uuid-2') return { id: 101, uuid }
                if (uuid === 'stmt-uuid-2') return { id: 201, uuid }
                return null
            })

            const now = Date.now()
            const changes = [
                {
                    storeName: 'amortizations',
                    operation: 'add',
                    recordId: 101,
                    timestamp: now,
                    data: { uuid: 'amort-uuid-1', name: '分期計畫 1' },
                },
                {
                    storeName: 'amortizations',
                    operation: 'update',
                    recordId: 101,
                    timestamp: now + 1,
                    data: { uuid: 'amort-uuid-2', name: '分期計畫更新' },
                },
                {
                    storeName: 'amortizations',
                    operation: 'delete',
                    recordId: 101,
                    timestamp: now + 2,
                    data: { uuid: 'amort-uuid-2' },
                },
                {
                    storeName: 'credit_statements',
                    operation: 'add',
                    recordId: 201,
                    timestamp: now + 3,
                    data: { uuid: 'stmt-uuid-1', period: '2026-09' },
                },
                {
                    storeName: 'credit_statements',
                    operation: 'update',
                    recordId: 201,
                    timestamp: now + 4,
                    data: { uuid: 'stmt-uuid-2', period: '2026-09-updated' },
                },
                {
                    storeName: 'credit_statements',
                    operation: 'delete',
                    recordId: 201,
                    timestamp: now + 5,
                    data: { uuid: 'stmt-uuid-2' },
                },
            ]

            const appliedKeys = await ss.applyRemoteChanges(changes)

            // amortizations 完整套用
            expect(ds.addAmortization).toHaveBeenCalledWith(
                expect.objectContaining({ uuid: 'amort-uuid-1' }),
                true
            )
            expect(ds.updateAmortization).toHaveBeenCalledWith(
                101,
                expect.objectContaining({ uuid: 'amort-uuid-2' }),
                true
            )
            expect(ds.deleteAmortization).toHaveBeenCalledWith(101, true)

            // credit_statements 明示跳過，防止生成重複帳單與雙重扣繳風險
            expect(ds.addCreditStatement).not.toHaveBeenCalled()
            expect(ds.updateCreditStatement).not.toHaveBeenCalled()
            expect(ds.deleteCreditStatement).not.toHaveBeenCalled()

            // 6 筆變更皆被正常確認，不阻擋 appliedKeys 推進
            expect(appliedKeys.size).toBe(6)
        })

        it('外鍵解析：_resolveRecordAmortizationId 正確將 amortizationUuid 轉換為本地 amortizationId', async () => {
            ds.getByUUID = vi.fn(async (store, uuid) => {
                if (store === 'amortizations' && uuid === 'amort-uuid-abc') {
                    return { id: 77, uuid: 'amort-uuid-abc' }
                }
                return null
            })

            const record = {
                amount: 1000,
                amortizationUuid: 'amort-uuid-abc',
            }

            const resolved = await ss._resolveRecordAmortizationId(record)
            expect(resolved.amortizationId).toBe(77)
        })

        it('N4 對稱性：_applyAdd 預設帳本合併分支完整透傳 options', async () => {
            const localLedger = { id: 1, name: '預設帳本', isShared: false }
            ds.getLedger = vi.fn(async id => (id === 1 ? localLedger : null))
            ss._applyUpdateWithId = vi.fn().mockResolvedValue()

            const remoteData = { id: 1, name: '預設帳本', isShared: false }
            await ss._applyAdd('ledgers', remoteData, { customOpt: true })

            expect(ss._applyUpdateWithId).toHaveBeenCalledWith(
                'ledgers',
                1,
                remoteData,
                { customOpt: true }
            )
        })

        it('H-B / P0-2 防護：_applyUpdate 共用帳本變更查無目標共用帳本時 Fail-Closed 拒絕，絕不回退至 activeLedgerId', async () => {
            const existingRecord = { id: 88, uuid: 'rec-target-uuid', ledgerId: 2 }
            ds.getByUUID = vi.fn(async (store, uuid) => {
                if (store === 'records' && uuid === 'rec-target-uuid') return existingRecord
                return null
            })
            // 本地帳本清單不包含遠端變更中的 ledgerUuid
            ds.getLedgers = vi.fn(async () => [
                { id: 1, uuid: 'personal-ledger-1', isShared: false },
            ])
            ds.activeLedgerId = 1
            ds.updateRecord = vi.fn(async () => ({ id: 88 }))

            const remoteData = {
                id: 88,
                uuid: 'rec-target-uuid',
                ledgerUuid: 'nonexistent-shared-ledger-uuid',
                amount: 500,
            }

            await ss._applyUpdate('records', 88, remoteData, { isShared: true })

            // P0-2 Fail-Closed：查無對應共用帳本時拒絕修改，絕不回退至 activeLedgerId (1)
            expect(ds.updateRecord).not.toHaveBeenCalled()

            // 當本地存在對應共用帳本時，應正確解析至該共用帳本 ID (2) 而非 activeLedgerId (1)
            ds.getLedgers = vi.fn(async () => [
                { id: 1, uuid: 'personal-ledger-1', isShared: false },
                { id: 2, uuid: 'valid-shared-ledger-uuid', isShared: true },
            ])
            await ss._applyUpdate(
                'records',
                88,
                { ...remoteData, ledgerUuid: 'valid-shared-ledger-uuid' },
                { isShared: true, allowedLedgerUuid: 'valid-shared-ledger-uuid' }
            )
            expect(ds.updateRecord).toHaveBeenCalledWith(
                88,
                expect.objectContaining({ ledgerId: 2 }),
                true
            )
        })

        it('Shared Drive 相容：_ensureSharedInfra 識別 organizer 角色為合法的舊檔擁有者', async () => {
            const ledger = {
                id: 10,
                uuid: 'uuid-shared-drive',
                name: '團隊共用帳本',
                isShared: true,
                sharedFileId: 'shared_drive_file_id',
            }
            ss.userInfo = { email: 'organizer@company.com' }
            // Google Workspace Shared Drive 回傳 role: 'organizer'
            ss.getFilePermissions = vi.fn(async () => [
                { role: 'organizer', emailAddress: 'organizer@company.com' },
                { role: 'writer', emailAddress: 'member@company.com' },
            ])
            ss._createSharedFile = vi.fn(async () => ({ id: 'mf_organizer' }))
            globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ files: [] }) }))
            ss._downloadFileStrict = vi.fn(async () => ({ data: { changes: [], members: [] }, etag: 'etag1' }))
            ss._updateFile = vi.fn(async () => {})
            ss._grantDevLogPermissions = vi.fn(async () => {})
            ss._registerSelfInManifest = vi.fn(async () => true)

            // 不應拋出「尚未由擁有者完成新版遷移」例外
            const infra = await ss._ensureSharedInfra(ledger)
            expect(infra.manifestId).toBe('mf_organizer')
        })
    })

    describe('Google Drive 備份列表與還原回歸修復', () => {
        let ss, ds

        beforeEach(() => {
            ds = createMockDataService()
            ss = createSyncService(ds)
            ss.accessToken = 'drive_acc_tok'
            ss.refreshToken = 'drive_ref_tok'
            ss.tokenExpiresAt = Date.now() + 3600_000
        })

        it('listBackups 帶 cache: no-store、不依賴 name contains 索引、過濾非備份/已刪除檔並依時間降冪排序', async () => {
            const fetchOpts = []
            globalThis.fetch = vi.fn(async (url, opts) => {
                fetchOpts.push({ url, opts })
                if (url.includes('pageToken=p2')) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({
                            files: [
                                {
                                    id: 'newest',
                                    name: 'backup_2026-11-26T13-50-51-000Z.json',
                                    createdTime: '2026-11-26T13:50:51.000Z',
                                },
                                {
                                    id: 'trashed_item',
                                    name: 'backup_2026-11-27T00-00-00-000Z.json',
                                    createdTime: '2026-11-27T00:00:00.000Z',
                                    trashed: true,
                                },
                            ],
                            nextPageToken: null,
                        }),
                    }
                }
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        files: [
                            {
                                id: 'old',
                                name: 'backup_2026-10-01T00-00-00-000Z.json',
                                createdTime: '2026-10-01T00:00:00.000Z',
                            },
                            {
                                id: 'sync_log',
                                name: 'sync_log_dev_1.json',
                                createdTime: '2026-11-27T10:00:00.000Z',
                            },
                            {
                                id: 'mid',
                                name: 'backup_2026-11-20T00-00-00-000Z.json',
                                createdTime: '2026-11-20T00:00:00.000Z',
                            },
                        ],
                        nextPageToken: 'p2',
                    }),
                }
            })

            const backups = await ss.listBackups()

            expect(fetchOpts.length).toBe(2)
            expect(fetchOpts[0].opts.cache).toBe('no-store')
            expect(fetchOpts[0].url).not.toContain('name contains')
            // 即使 Drive API 第二頁才回傳最新檔，仍正確排在第一筆，並過濾掉 sync_log 與 trashed 檔案
            expect(backups.map(b => b.id)).toEqual(['newest', 'mid', 'old'])
        })

        it('listBackups 遇到 401 時刷新 Access Token 並重試一次', async () => {
            ss.refreshAccessToken = vi.fn(async () => {
                ss.accessToken = 'refreshed_acc_tok'
            })
            let calls = 0
            globalThis.fetch = vi.fn(async (_url, opts) => {
                calls++
                if (calls === 1) {
                    expect(opts.headers.Authorization).toBe('Bearer drive_acc_tok')
                    return { ok: false, status: 401 }
                }
                expect(opts.headers.Authorization).toBe('Bearer refreshed_acc_tok')
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        files: [
                            {
                                id: 'b_recent',
                                name: 'backup_2026-11-26T13-50-51-000Z.json',
                                createdTime: '2026-11-26T13:50:51.000Z',
                            },
                        ],
                    }),
                }
            })

            const backups = await ss.listBackups()
            expect(ss.refreshAccessToken).toHaveBeenCalledTimes(1)
            expect(backups.map(b => b.id)).toEqual(['b_recent'])
        })

        it('backupToDrive 上傳成功並取得檔案 ID 後才儲存 sync_last_backup，並於之後執行 cleanupOldBackups', async () => {
            const callOrder = []
            ss.cleanupOldBackups = vi.fn(async () => {
                callOrder.push('cleanup')
            })
            globalThis.fetch = vi.fn(async () => {
                callOrder.push('upload')
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ id: 'drive_file_1', name: 'backup_x.json' }),
                }
            })

            const uploaded = await ss.backupToDrive()

            expect(uploaded.id).toBe('drive_file_1')
            expect(callOrder).toEqual(['upload', 'cleanup'])
            expect(ds.saveSetting).toHaveBeenCalledWith({
                key: 'sync_last_backup',
                value: expect.objectContaining({
                    fileId: 'drive_file_1',
                    provider: 'gdrive',
                    timestamp: expect.any(Number),
                }),
            })
        })

        it('backupToDrive 上傳失敗時不寫入 sync_last_backup 且不執行 cleanupOldBackups', async () => {
            ss.cleanupOldBackups = vi.fn()
            globalThis.fetch = vi.fn(async () => ({
                ok: false,
                status: 500,
                json: async () => ({ error: { message: 'Internal Error' } }),
            }))

            await expect(ss.backupToDrive()).rejects.toThrow('Internal Error')
            expect(ss.cleanupOldBackups).not.toHaveBeenCalled()
            expect(ds.saveSetting).not.toHaveBeenCalledWith(
                expect.objectContaining({ key: 'sync_last_backup' })
            )
        })

        it('cleanupOldBackups 遇到缺少或無效 createdTime 的項目應跳過而非誤刪', async () => {
            ss.listBackups = vi.fn(async () => [
                { id: 'missing_ts', name: 'backup_x.json' },
                { id: 'bad_ts', name: 'backup_y.json', createdTime: 'invalid-date' },
            ])
            const deleteSpy = vi.spyOn(ss, 'deleteBackup').mockResolvedValue()

            await ss.cleanupOldBackups()

            expect(deleteSpy).not.toHaveBeenCalled()
        })

        it('handleAuthCallback 同通道重新授權保留 sync_last_backup；從 self-host 切換過來才清除', async () => {
            globalThis.fetch = vi.fn(async url => {
                if (url.includes('/api/auth/token')) {
                    return {
                        ok: true,
                        json: async () => ({
                            access_token: 'new_at',
                            refresh_token: 'new_rt',
                            expires_in: 3600,
                        }),
                    }
                }
                return { ok: true, json: async () => ({ email: 'u@example.com' }) }
            })

            // 同通道重新授權（selfHostToken 為 null）→ 不清除 sync_last_backup
            await ss.handleAuthCallback('auth_code_1')
            expect(ds.saveSetting).not.toHaveBeenCalledWith({
                key: 'sync_last_backup',
                value: null,
            })

            // 從 self-host 切換到 Google → 清除舊通道的 sync_last_backup
            ds.saveSetting.mockClear()
            ss.selfHostToken = 'old_selfhost_tok'
            await ss.handleAuthCallback('auth_code_2')
            expect(ds.saveSetting).toHaveBeenCalledWith({
                key: 'sync_last_backup',
                value: null,
            })
        })

        it('refreshAccessToken 網路超過 5 秒無回應時自動中止並避免阻塞啟動，且不登出', async () => {
            vi.useFakeTimers()
            try {
                const signOutSpy = vi.spyOn(ss, 'signOut').mockResolvedValue()
                globalThis.fetch = vi.fn((_url, opts) => {
                    return new Promise((_resolve, reject) => {
                        opts.signal.addEventListener('abort', () => {
                            const err = new Error('Aborted')
                            err.name = 'AbortError'
                            reject(err)
                        })
                    })
                })

                const p = ss.refreshAccessToken()
                const caught = p.catch(err => err)
                await vi.advanceTimersByTimeAsync(5000)

                const err = await caught
                expect(err).toBeInstanceOf(Error)
                expect(err.name).toBe('AbortError')
                expect(signOutSpy).not.toHaveBeenCalled()
            } finally {
                vi.useRealTimers()
            }
        })

        it('init() 在 refreshAccessToken 失敗或逾時時仍繼續啟動自動同步與自動備份', async () => {
            ds.getSetting = vi.fn(async key => {
                if (key === 'sync_tokens') {
                    return {
                        key,
                        value: {
                            access_token: 'exp_at',
                            refresh_token: 'exp_rt',
                            expires_at: Date.now() - 1000,
                        },
                    }
                }
                if (key === 'sync_auto_enabled') return { key, value: true }
                if (key === 'sync_auto_backup_enabled') return { key, value: true }
                return null
            })
            ds.getLedgers = vi.fn(async () => [])
            vi.spyOn(ss, 'refreshAccessToken').mockRejectedValueOnce(new Error('timeout'))
            const autoSyncSpy = vi.spyOn(ss, 'startAutoSync').mockImplementation(() => {})
            const autoBackupSpy = vi.spyOn(ss, 'startAutoBackup').mockImplementation(() => {})

            await ss.init()

            expect(autoSyncSpy).toHaveBeenCalledTimes(1)
            expect(autoBackupSpy).toHaveBeenCalledWith('daily')
        })

        it('deleteAllCloudData（Google Drive 模式）分頁列出並刪除 appDataFolder 中所有檔案並重置同步游標', async () => {
            ss.accessToken = 'valid_at'
            ss.refreshToken = 'valid_rt'
            ss.tokenExpiresAt = Date.now() + 60 * 60 * 1000
            const deletedUrls = []
            globalThis.fetch = vi.fn(async (url, opts) => {
                if (opts?.method === 'DELETE') {
                    deletedUrls.push(url)
                    return { ok: true, status: 204 }
                }
                if (url.includes('pageToken=p2')) {
                    return {
                        ok: true,
                        json: async () => ({
                            files: [
                                { id: 'f3', name: 'sync_log_dev1.json', trashed: false },
                                { id: 'f_trash', name: 'old.json', trashed: true },
                            ],
                        }),
                    }
                }
                return {
                    ok: true,
                    json: async () => ({
                        nextPageToken: 'p2',
                        files: [
                            { id: 'f1', name: 'backup_1.json', trashed: false },
                            { id: 'f2', name: 'backup_2.json', trashed: false },
                        ],
                    }),
                }
            })

            const res = await ss.deleteAllCloudData()
            expect(res).toEqual({ provider: 'gdrive', deletedFiles: 3 })
            expect(deletedUrls).toHaveLength(3)
            expect(deletedUrls.some(u => u.includes('/f1'))).toBe(true)
            expect(deletedUrls.some(u => u.includes('/f2'))).toBe(true)
            expect(deletedUrls.some(u => u.includes('/f3'))).toBe(true)
            expect(ds.saveSetting).toHaveBeenCalledWith({
                key: 'sync_last_backup',
                value: null,
            })
            expect(ds.saveSetting).toHaveBeenCalledWith({
                key: 'sync_personal_applied_keys',
                value: [],
            })
        })

        it('deleteAllCloudData（Self-Host 模式）呼叫 DELETE /me/data 並於舊版 404 時退回逐筆刪除備份', async () => {
            ss.selfHostToken = 'sh_tok'
            ss.selfHostUsername = 'alice'
            ss.serverUrl = 'https://sync.example.com'

            // 1. 新版伺服器回傳 200
            globalThis.fetch = vi.fn(async (url, opts) => {
                expect(url).toBe('https://sync.example.com/api/selfhost/me/data')
                expect(opts.method).toBe('DELETE')
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        cleared: true,
                        deletedBackups: 4,
                        deletedDeviceLogs: 2,
                        deletedSyncChanges: 15,
                    }),
                }
            })
            const res = await ss.deleteAllCloudData()
            expect(res).toEqual({
                provider: 'selfhost',
                deletedBackups: 4,
                deletedDeviceLogs: 2,
                deletedSyncChanges: 15,
            })

            // 2. 舊版伺服器回傳 404 → 退回列出並逐筆刪除 backups
            const calls = []
            globalThis.fetch = vi.fn(async (url, opts) => {
                calls.push({ url, method: opts?.method || 'GET' })
                if (url.endsWith('/me/data')) {
                    return { ok: false, status: 404, json: async () => ({}) }
                }
                if (url.endsWith('/backups') && (!opts?.method || opts.method === 'GET')) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({ backups: [{ id: '11' }, { id: '12' }] }),
                    }
                }
                return { ok: true, status: 200, json: async () => ({ deleted: true }) }
            })
            const fallbackRes = await ss.deleteAllCloudData()
            expect(fallbackRes.provider).toBe('selfhost')
            expect(fallbackRes.fallback).toBe(true)
            expect(fallbackRes.deletedBackups).toBe(2)
            expect(calls.filter(c => c.method === 'DELETE' && c.url.includes('/backups/'))).toHaveLength(2)
        })
    })
})

