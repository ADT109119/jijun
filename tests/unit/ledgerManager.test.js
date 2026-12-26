import { describe, it, expect, vi, beforeEach } from 'vitest'
import { LedgerManager } from '../../src/js/ledgerManager.js'

vi.mock('../../src/js/utils.js', () => ({
    showToast: vi.fn(),
    // #SEC04：圖示白名單以真實語意提供（白名單外一律 fallback）
    isSafeIconClass: icon =>
        typeof icon === 'string' &&
        /^(fas|far|fab|fa-solid|fa-regular|fa-brands)\s+fa-[a-zA-Z0-9-]+$/.test(icon.trim()),
    // #SEC05：顏色白名單以真實語意提供（白名單外一律拒絕/退回 fallback）
    isSafeHexColor: value =>
        typeof value === 'string' &&
        /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value),
}))

const { showToast } = await import('../../src/js/utils.js')

describe('LedgerManager', () => {
    let mockDataService
    let mockApp
    let ledgerManager

    beforeEach(() => {
        mockDataService = {
            activeLedgerId: 1,
            getLedgers: vi.fn().mockResolvedValue([]),
            getLedger: vi.fn(),
            addLedger: vi.fn(),
            addAccount: vi.fn().mockResolvedValue(1),
            updateLedger: vi.fn(),
            deleteLedger: vi.fn(),
            setActiveLedger: vi.fn(),
            getAccounts: vi.fn().mockResolvedValue([]),
            exportDataForSync: vi.fn().mockResolvedValue({
                ledgers: [],
                accounts: [],
                contacts: [],
                debts: [],
                recurring_transactions: [],
                amortizations: [],
                credit_statements: [],
                records: [],
            }),
            saveSetting: vi.fn(),
            getSetting: vi.fn(),
        }

        mockApp = {
            advancedModeEnabled: false,
            accounts: [],
            budgetManager: null,
            categoryManager: null,
            updateSidebarLedger: vi.fn(),
            router: null,
            currentHash: null,
            syncService: null,
        }

        ledgerManager = new LedgerManager(mockDataService, mockApp)
    })

    describe('constructor', () => {
        it('初始化 ledgers 為空陣列', () => {
            expect(ledgerManager.ledgers).toEqual([])
        })

        it('儲存 dataService 和 app 引用', () => {
            expect(ledgerManager.dataService).toBe(mockDataService)
            expect(ledgerManager.app).toBe(mockApp)
        })
    })

    describe('init', () => {
        it('從 dataService 載入帳本清單', async () => {
            const mockLedgers = [
                { id: 1, name: '個人帳本' },
                { id: 2, name: '公司帳本' },
            ]
            mockDataService.getLedgers.mockResolvedValue(mockLedgers)

            await ledgerManager.init()

            expect(ledgerManager.ledgers).toEqual(mockLedgers)
            expect(mockDataService.getLedgers).toHaveBeenCalled()
        })
    })

    describe('getActiveLedger', () => {
        it('回傳 activeLedgerId 對應的帳本', async () => {
            const mockLedgers = [
                { id: 1, name: '個人帳本' },
                { id: 2, name: '公司帳本' },
            ]
            ledgerManager.ledgers = mockLedgers
            mockDataService.activeLedgerId = 2

            const active = ledgerManager.getActiveLedger()

            expect(active).toEqual(mockLedgers[1])
        })

        it('找不到時回傳第一個帳本', async () => {
            const mockLedgers = [
                { id: 1, name: '個人帳本' },
                { id: 2, name: '公司帳本' },
            ]
            ledgerManager.ledgers = mockLedgers
            mockDataService.activeLedgerId = 99

            const active = ledgerManager.getActiveLedger()

            expect(active).toEqual(mockLedgers[0])
        })

        it('沒有帳本時回傳 undefined', async () => {
            ledgerManager.ledgers = []

            const active = ledgerManager.getActiveLedger()

            expect(active).toBeUndefined()
        })
    })

    describe('getAllLedgers', () => {
        it('回傳所有帳本', async () => {
            const mockLedgers = [
                { id: 1, name: '個人帳本' },
                { id: 2, name: '公司帳本' },
            ]
            ledgerManager.ledgers = mockLedgers

            const all = ledgerManager.getAllLedgers()

            expect(all).toEqual(mockLedgers)
        })

        it('回傳的是同一個陣列引用', async () => {
            const mockLedgers = [{ id: 1, name: 'test' }]
            ledgerManager.ledgers = mockLedgers

            const all = ledgerManager.getAllLedgers()
            expect(all).toBe(mockLedgers)
        })
    })

    describe('createLedger', () => {
        it('新增帳本時名稱重複拋出錯誤', async () => {
            const mockLedgers = [{ id: 1, name: '個人帳本' }]
            ledgerManager.ledgers = mockLedgers

            await expect(
                ledgerManager.createLedger({ name: '個人帳本' })
            ).rejects.toThrow('已存在同名帳本')
        })

        it('新增帳本時呼叫 dataService.addLedger 與 addAccount', async () => {
            ledgerManager.ledgers = []
            mockDataService.addLedger.mockResolvedValue(2)

            await ledgerManager.createLedger({ name: '新帳本' })

            expect(mockDataService.addLedger).toHaveBeenCalledWith(
                expect.objectContaining({ name: '新帳本' })
            )
            expect(mockDataService.addAccount).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: '現金',
                    type: 'cash',
                    ledgerId: 2,
                })
            )
        })

        it('新增帳本時使用預設圖示', async () => {
            ledgerManager.ledgers = []
            mockDataService.addLedger.mockResolvedValue(2)

            await ledgerManager.createLedger({ name: '新帳本' })

            expect(mockDataService.addLedger).toHaveBeenCalledWith(
                expect.objectContaining({ icon: 'fa-solid fa-book' })
            )
        })

        it('#SEC04 新增帳本時歷史髒 icon 遭入庫白名單拒絕', async () => {
            ledgerManager.ledgers = []
            mockDataService.addLedger.mockResolvedValue(2)

            await expect(
                ledgerManager.createLedger({
                    name: '髒帳本',
                    icon: '"><img src=x onerror=alert(1)>',
                })
            ).rejects.toThrow('圖示格式不正確')

            expect(mockDataService.addLedger).not.toHaveBeenCalled()
        })
    })

    describe('updateLedger', () => {
        it('更新名稱時呼叫 dataService.updateLedger', async () => {
            await ledgerManager.updateLedger(1, { name: '新名稱' })

            expect(mockDataService.updateLedger).toHaveBeenCalledWith(1, {
                name: '新名稱',
            })
        })

        it('更新圖示時呼叫 dataService.updateLedger', async () => {
            await ledgerManager.updateLedger(1, { icon: 'fa-solid fa-star' })

            expect(mockDataService.updateLedger).toHaveBeenCalledWith(1, {
                icon: 'fa-solid fa-star',
            })
        })

        it('#SEC04 更新圖示時髒 icon 遭入庫白名單拒絕', async () => {
            await expect(
                ledgerManager.updateLedger(1, {
                    icon: 'fa-solid fa-book" onmouseover="alert(1)',
                })
            ).rejects.toThrow('圖示格式不正確')

            expect(mockDataService.updateLedger).not.toHaveBeenCalled()
        })

        it('更新顏色時呼叫 dataService.updateLedger', async () => {
            await ledgerManager.updateLedger(1, { color: '#FF0000' })

            expect(mockDataService.updateLedger).toHaveBeenCalledWith(1, {
                color: '#FF0000',
            })
        })

        it('更新後重新載入帳本清單', async () => {
            await ledgerManager.updateLedger(1, { name: '新名稱' })

            expect(mockDataService.getLedgers).toHaveBeenCalled()
        })
    })

    describe('switchLedger', () => {
        it('帳本不存在時顯示錯誤提示並 return', async () => {
            mockDataService.getLedger.mockResolvedValue(null)

            await ledgerManager.switchLedger(99)

            expect(showToast).toHaveBeenCalledWith('帳本不存在', 'error')
            expect(mockDataService.setActiveLedger).not.toHaveBeenCalled()
        })

        it('成功切換時呼叫 setActiveLedger', async () => {
            const mockLedger = { id: 2, name: '公司帳本' }
            mockDataService.getLedger.mockResolvedValue(mockLedger)

            await ledgerManager.switchLedger(2)

            expect(mockDataService.setActiveLedger).toHaveBeenCalledWith(2)
        })

        it('切換時更新 sidebar', async () => {
            const mockLedger = { id: 2, name: '公司帳本' }
            mockDataService.getLedger.mockResolvedValue(mockLedger)

            await ledgerManager.switchLedger(2)

            expect(mockApp.updateSidebarLedger).toHaveBeenCalled()
        })

        it('advancedMode 啟用時載入帳戶清單', async () => {
            const mockLedger = { id: 2, name: '公司帳本', isShared: false }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            mockApp.advancedModeEnabled = true
            mockDataService.getAccounts.mockResolvedValue([
                { id: 1, name: '現金', balance: 1000 },
            ])

            await ledgerManager.switchLedger(2)

            expect(mockDataService.getAccounts).toHaveBeenCalled()
            expect(mockApp.accounts).toEqual([
                { id: 1, name: '現金', balance: 1000 },
            ])
        })

        it('advancedMode 帳戶為空且非共用時建立預設現金帳戶', async () => {
            const mockLedger = { id: 2, name: '公司帳本', isShared: false }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            mockApp.advancedModeEnabled = true
            mockDataService.getAccounts
                .mockResolvedValueOnce([])
                .mockResolvedValueOnce([
                    { id: 10, name: '現金', balance: 0, type: 'cash' },
                ])

            await ledgerManager.switchLedger(2)

            expect(mockDataService.addAccount).toHaveBeenCalledWith(
                expect.objectContaining({ name: '現金', type: 'cash', ledgerId: 2 })
            )
            expect(mockApp.accounts).toEqual([
                { id: 10, name: '現金', balance: 0, type: 'cash' },
            ])
        })

        it('advancedMode 帳戶為空但共用帳本不建立預設帳戶', async () => {
            const mockLedger = { id: 2, name: '共用帳本', isShared: true }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            mockApp.advancedModeEnabled = true
            mockDataService.getAccounts.mockResolvedValue([])

            await ledgerManager.switchLedger(2)

            expect(mockDataService.addAccount).not.toHaveBeenCalled()
        })

        it('存在 budgetManager 時呼叫 loadBudget', async () => {
            const mockLedger = { id: 2, name: '公司帳本' }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            mockApp.budgetManager = { loadBudget: vi.fn().mockResolvedValue() }

            await ledgerManager.switchLedger(2)

            expect(mockApp.budgetManager.loadBudget).toHaveBeenCalled()
        })

        it('存在 categoryManager 時呼叫 init', async () => {
            const mockLedger = { id: 2, name: '公司帳本' }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            mockApp.categoryManager = { init: vi.fn().mockResolvedValue() }

            await ledgerManager.switchLedger(2)

            expect(mockApp.categoryManager.init).toHaveBeenCalled()
        })
    })

    describe('deleteLedger', () => {
        it('刪除帳本時呼叫 dataService.deleteLedger 並重載清單', async () => {
            const mockLedgers = [
                { id: 1, name: '個人帳本' },
                { id: 2, name: '公司帳本' },
            ]
            ledgerManager.ledgers = mockLedgers
            mockDataService.getLedgers.mockResolvedValue([
                { id: 2, name: '公司帳本' },
            ])

            await ledgerManager.deleteLedger(1)

            expect(mockDataService.deleteLedger).toHaveBeenCalledWith(1)
            expect(mockDataService.getLedgers).toHaveBeenCalled()
            expect(ledgerManager.ledgers).toEqual([{ id: 2, name: '公司帳本' }])
        })
    })

    describe('shareLedger', () => {
        let mockSyncService

        beforeEach(() => {
            mockSyncService = {
                isSignedIn: vi.fn().mockReturnValue(true),
                isSelfHostMode: vi.fn().mockReturnValue(false),
                _createSharedFile: vi
                    .fn()
                    .mockResolvedValue({ id: 'file123' }),
                grantFilePermission: vi.fn(),
                _updateFile: vi.fn().mockResolvedValue(),
                _ensureSharedInfra: vi.fn().mockResolvedValue({}),
                ensureSharedSync: vi.fn().mockResolvedValue(),
                deviceId: 'device-001',
            }
            mockApp.syncService = mockSyncService
            ledgerManager.isLedgerOwner = vi.fn().mockResolvedValue(true)
        })

        it('已共用帳本非擁有者再次分享時拋出錯誤', async () => {
            const mockLedger = {
                id: 1,
                name: '共用帳本',
                uuid: 'ledger-uuid',
                isShared: true,
                sharedFileId: 'existing-file',
            }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            ledgerManager.isLedgerOwner = vi.fn().mockResolvedValue(false)

            await expect(
                ledgerManager.shareLedger(1, 'new@test.com')
            ).rejects.toThrow('只有帳本擁有者可以分享或邀請成員')
        })

        it('未登入時拋出錯誤', async () => {
            mockSyncService.isSignedIn.mockReturnValue(false)

            await expect(
                ledgerManager.shareLedger(1, 'user@test.com')
            ).rejects.toThrow('請先登入同步功能')
        })

        it('帳本不存在時拋出錯誤', async () => {
            mockDataService.getLedger.mockResolvedValue(null)

            await expect(
                ledgerManager.shareLedger(1, 'user@test.com')
            ).rejects.toThrow('帳本不存在')
        })

        it('已共用的帳本僅新增權限', async () => {
            const mockLedger = {
                id: 1,
                name: '共用帳本',
                uuid: 'ledger-uuid',
                isShared: true,
                sharedFileId: 'existing-file',
            }
            mockDataService.getLedger.mockResolvedValue(mockLedger)

            const result = await ledgerManager.shareLedger(1, 'new@test.com')

            expect(mockSyncService.grantFilePermission).toHaveBeenCalledWith(
                'existing-file',
                'new@test.com'
            )
            expect(mockSyncService._createSharedFile).not.toHaveBeenCalled()
            expect(result).toBe('existing-file')
        })

        it('新共用流程建立雲端檔案並設定權限', async () => {
            const mockLedger = {
                id: 1,
                name: '個人帳本',
                uuid: 'ledger-uuid',
                isShared: false,
            }
            mockDataService.getLedger.mockResolvedValue(mockLedger)

            const result = await ledgerManager.shareLedger(1, 'user@test.com')

            expect(mockSyncService._createSharedFile).toHaveBeenCalledWith(
                'EasyAccounting_Shared_ledger-uuid.json',
                '{}'
            )
            expect(mockSyncService.grantFilePermission).toHaveBeenCalledWith(
                'file123',
                'user@test.com'
            )
            expect(mockDataService.updateLedger).toHaveBeenCalledWith(1, {
                isShared: true,
                sharedFileId: 'file123',
                type: 'shared',
            })
            expect(mockDataService.getLedgers).toHaveBeenCalled()
            expect(mockSyncService.ensureSharedSync).toHaveBeenCalled()
            expect(result).toBe('file123')
        })

        it('新共用流程的初始雲端檔案包含 groupMeta（明細群組）', async () => {
            const mockLedger = {
                id: 1,
                name: '個人帳本',
                uuid: 'ledger-uuid',
                isShared: false,
            }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            mockDataService.exportDataForSync.mockResolvedValue({
                ledgers: [{ id: 1, name: '個人帳本', uuid: 'ledger-uuid' }],
                groupMeta: [
                    { id: 1, name: '聚餐群組', ledgerId: 1, uuid: 'gm-1' },
                ],
                accounts: [{ id: 1, name: '帳戶', ledgerId: 1, uuid: 'ac-1' }],
                contacts: [],
                debts: [],
                recurring_transactions: [],
                amortizations: [],
                credit_statements: [],
                records: [{ id: 1, ledgerId: 1, uuid: 'rec-1' }],
            })

            await ledgerManager.shareLedger(1, 'user@test.com')

            // 解析寫入雲端檔案的初始資料
            const updateCall = mockSyncService._updateFile.mock.calls.find(
                c => c[0] === 'file123'
            )
            expect(updateCall).toBeDefined()
            const payload = JSON.parse(updateCall[1])
            const storeNames = payload.changes.map(c => c.storeName)

            // groupMeta 必須被包含（曾遺漏導致共用帳本接收方無群組資料）
            expect(storeNames).toContain('groupMeta')
            const gmChange = payload.changes.find(
                c => c.storeName === 'groupMeta'
            )
            expect(gmChange.data).toEqual({
                id: 1,
                name: '聚餐群組',
                ledgerId: 1,
                uuid: 'gm-1',
            })
            // 其他 store 仍完整
            expect(storeNames).toContain('ledgers')
            expect(storeNames).toContain('accounts')
            expect(storeNames).toContain('records')
        })

        it('新共用流程結束時建立 per-device 基礎設施', async () => {
            const mockLedger = {
                id: 1,
                name: '個人帳本',
                uuid: 'ledger-uuid',
                isShared: false,
            }
            mockDataService.getLedger.mockResolvedValue(mockLedger)

            await ledgerManager.shareLedger(1, 'user@test.com')

            expect(mockSyncService._ensureSharedInfra).toHaveBeenCalledWith(
                expect.objectContaining({ id: 1, uuid: 'ledger-uuid' })
            )
            // 基礎設施須在啟動共用同步之前就緒
            expect(mockSyncService._ensureSharedInfra.mock.invocationCallOrder[0])
                .toBeLessThan(
                    mockSyncService.ensureSharedSync.mock.invocationCallOrder[0]
                )
        })

        it('首次建立共用時對 manifest 與 devLog 補授權', async () => {
            const mockLedger = {
                id: 1,
                name: '個人帳本',
                uuid: 'ledger-uuid',
                isShared: false,
            }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            mockSyncService._ensureSharedInfra.mockResolvedValue({
                manifestId: 'mf_created',
                devLogId: 'dl_created',
            })

            const result = await ledgerManager.shareLedger(1, 'user@test.com')

            expect(mockSyncService.grantFilePermission).toHaveBeenCalledWith('file123', 'user@test.com')
            expect(mockSyncService.grantFilePermission).toHaveBeenCalledWith('mf_created', 'user@test.com')
            expect(mockSyncService.grantFilePermission).toHaveBeenCalledWith('dl_created', 'user@test.com', 'reader')
            expect(result).toBe('mf_created')
        })

        it('已共用帳本再次分享時對全部檔案授權', async () => {
            const mockLedger = {
                id: 1,
                name: '共用帳本',
                uuid: 'ledger-uuid',
                isShared: true,
                sharedFileId: 'existing-file',
                sharedManifestId: 'existing-manifest',
            }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            mockDataService.getSetting = vi.fn().mockResolvedValue({ value: 'existing-devlog' })

            const result = await ledgerManager.shareLedger(1, 'new@test.com')

            expect(mockSyncService.grantFilePermission).toHaveBeenCalledWith('existing-file', 'new@test.com')
            expect(mockSyncService.grantFilePermission).toHaveBeenCalledWith('existing-manifest', 'new@test.com')
            expect(mockSyncService.grantFilePermission).toHaveBeenCalledWith('existing-devlog', 'new@test.com', 'reader')
            expect(result).toBe('existing-manifest')
        })

        it('已共用帳本重新邀請成員時，調用 unblockManifestMember 解除黑名單', async () => {
            ledgerManager.isLedgerOwner = vi.fn().mockResolvedValue(true)
            const mockLedger = {
                id: 1,
                uuid: 'ledger-uuid',
                isShared: true,
                sharedFileId: 'existing-file',
                sharedManifestId: 'existing-manifest',
            }
            mockDataService.getLedger.mockResolvedValue(mockLedger)
            mockSyncService.unblockManifestMember = vi.fn().mockResolvedValue(true)

            await ledgerManager.shareLedger(1, 'reinvited@test.com')

            expect(mockSyncService.unblockManifestMember).toHaveBeenCalledWith(
                'existing-manifest',
                'reinvited@test.com'
            )
        })
    })

    describe('joinSharedLedger', () => {
        let mockSyncService

        beforeEach(() => {
            mockSyncService = {
                isSignedIn: vi.fn().mockReturnValue(true),
                isSelfHostMode: vi.fn().mockReturnValue(false),
                _downloadFile: vi.fn(),
                applyRemoteChanges: vi.fn().mockResolvedValue(),
                ensureSharedSync: vi.fn().mockResolvedValue(),
            }
            mockApp.syncService = mockSyncService
            mockDataService.getSetting = vi.fn().mockResolvedValue(null)
            mockDataService.saveSetting = vi.fn().mockResolvedValue()
        })

        it('未登入時拋出錯誤', async () => {
            mockSyncService.isSignedIn.mockReturnValue(false)

            await expect(
                ledgerManager.joinSharedLedger('file456')
            ).rejects.toThrow('請先登入同步功能')
        })

        it('無效的共用檔案拋出錯誤', async () => {
            mockSyncService._downloadFile.mockResolvedValue({ data: null })

            await expect(
                ledgerManager.joinSharedLedger('file456')
            ).rejects.toThrow('無效的共用帳本檔案或無讀取權限')
        })

        it('新架構：透過 manifest 加入共用帳本，記錄 sharedManifestId 且不採信可寫入的 legacySharedFileId', async () => {
            mockSyncService._downloadFile.mockResolvedValue({
                data: {
                    members: [{ deviceId: 'dev-1', ownerEmail: 'owner@test.com' }],
                    legacySharedFileId: 'legacy-file-123',
                },
            })
            mockSyncService.joinViaManifest = vi.fn().mockResolvedValue('shared-manifest-uuid')
            mockDataService.getLedgers.mockResolvedValue([
                { id: 7, uuid: 'shared-manifest-uuid', name: 'Manifest帳本' },
            ])

            const result = await ledgerManager.joinSharedLedger('manifest-file-999')

            expect(mockSyncService.joinViaManifest).toHaveBeenCalledWith('manifest-file-999')
            expect(mockDataService.updateLedger).toHaveBeenCalledWith(7, {
                isShared: true,
                sharedManifestId: 'manifest-file-999',
                sharedFileId: null,
                type: 'shared',
            })
            expect(mockSyncService.ensureSharedSync).toHaveBeenCalled()
            expect(result).toBe(7)
        })

        it('成功加入共用帳本後呼叫 init', async () => {
            const mockChanges = [
                {
                    storeName: 'ledgers',
                    operation: 'add',
                    data: { uuid: 'shared-uuid', name: '共用帳本' },
                },
            ]
            mockSyncService._downloadFile.mockResolvedValue({
                data: { changes: mockChanges },
            })
            mockDataService.getLedgers.mockResolvedValue([
                { id: 5, uuid: 'shared-uuid', name: '共用帳本' },
            ])

            const result = await ledgerManager.joinSharedLedger('file456')

            expect(mockSyncService.applyRemoteChanges).toHaveBeenCalledWith(
                mockChanges,
                { isShared: true }
            )
            expect(mockDataService.updateLedger).toHaveBeenCalledWith(5, {
                isShared: true,
                sharedFileId: 'file456',
                sharedManifestId: null,
                type: 'shared',
            })
            expect(mockDataService.getLedgers).toHaveBeenCalled()
            expect(result).toBe(5)
        })

        it('R2 防護：舊架構 joinSharedLedger 呼叫 applyRemoteChanges 時傳遞 isShared: true 避免劫持預設帳本', async () => {
            const mockChanges = [
                {
                    storeName: 'ledgers',
                    operation: 'update',
                    data: { id: 1, uuid: 'shared-uuid-hijack', name: '偽預設帳本', isShared: true },
                },
            ]
            mockSyncService._downloadFile.mockResolvedValue({
                data: { changes: mockChanges },
            })
            mockDataService.getLedgers.mockResolvedValue([
                { id: 2, uuid: 'shared-uuid-hijack', name: '偽預設帳本' },
            ])

            await ledgerManager.joinSharedLedger('file_legacy_join')

            expect(mockSyncService.applyRemoteChanges).toHaveBeenCalledWith(
                mockChanges,
                { isShared: true }
            )
        })
    })

    describe('getSharedUsers', () => {
        let mockSyncService

        beforeEach(() => {
            mockSyncService = {
                isSignedIn: vi.fn().mockReturnValue(true),
                isSelfHostMode: vi.fn().mockReturnValue(false),
                getFilePermissions: vi.fn(),
            }
            mockApp.syncService = mockSyncService
        })

        it('回傳共用使用者清單', async () => {
            const mockUsers = [
                { emailAddress: 'owner@test.com', role: 'owner' },
                { emailAddress: 'user@test.com', role: 'writer' },
            ]
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: 'file123',
            })
            mockSyncService.getFilePermissions.mockResolvedValue(mockUsers)

            const users = await ledgerManager.getSharedUsers(1)

            expect(users).toEqual(mockUsers)
            expect(mockSyncService.getFilePermissions).toHaveBeenCalledWith(
                'file123'
            )
        })

        it('未共用的帳本拋出錯誤', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: null,
            })

            await expect(ledgerManager.getSharedUsers(1)).rejects.toThrow(
                '此帳本尚未共用'
            )
        })

        it('manifest 含頂層 ownerEmail 時以 email 判定擁有者（位置非 0）', async () => {
            const manifest = {
                ledgerUuid: 'u-1',
                ownerEmail: 'second@test.com',
                members: [
                    { deviceId: 'dev_a', ownerEmail: 'first@test.com' },
                    { deviceId: 'dev_b', ownerEmail: 'second@test.com' },
                ],
            }
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedManifestId: 'manifest123',
            })
            mockSyncService._downloadFile = vi
                .fn()
                .mockResolvedValue({ data: manifest })

            const users = await ledgerManager.getSharedUsers(1)

            expect(users.map(u => u.emailAddress)).toEqual([
                'first@test.com',
                'second@test.com',
            ])
            expect(users[0].role).toBe('writer')
            expect(users[1].role).toBe('owner')
        })
    })

    describe('removeSharedUser', () => {
        let mockSyncService

        beforeEach(() => {
            mockSyncService = {
                isSignedIn: vi.fn().mockReturnValue(true),
                isSelfHostMode: vi.fn().mockReturnValue(false),
                removeFilePermission: vi.fn(),
            }
            mockApp.syncService = mockSyncService
            ledgerManager.isLedgerOwner = vi.fn().mockResolvedValue(true)
        })

        it('非擁有者呼叫時拋出錯誤拒絕移除', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: 'file123',
            })
            ledgerManager.isLedgerOwner = vi.fn().mockResolvedValue(false)

            await expect(
                ledgerManager.removeSharedUser(1, 'perm456')
            ).rejects.toThrow('只有帳本擁有者可以移除成員')
        })

        it('呼叫 syncService.removeFilePermission', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: 'file123',
            })

            await ledgerManager.removeSharedUser(1, 'perm456')

            expect(
                mockSyncService.removeFilePermission
            ).toHaveBeenCalledWith('file123', 'perm456')
        })

        it('未共用的帳本拋出錯誤', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: null,
            })

            await expect(
                ledgerManager.removeSharedUser(1, 'perm456')
            ).rejects.toThrow('此帳本尚未共用')
        })

        it('移除 manifest 成員時一併撤銷 Google Drive 權限', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                uuid: 'ledger-uuid',
                sharedManifestId: 'mf_123',
                sharedFileId: 'f_123',
            })
            mockDataService.getSetting = vi.fn().mockResolvedValue({ value: 'devlog_123' })
            mockSyncService._downloadFile = vi.fn().mockResolvedValue({
                data: {
                    members: [
                        { deviceId: 'dev_me', ownerEmail: 'me@test.com' },
                        { deviceId: 'dev_other', ownerEmail: 'other@test.com' },
                    ],
                },
            })
            mockSyncService.removeManifestMember = vi.fn().mockResolvedValue(true)
            mockSyncService.getFilePermissions = vi.fn(async fileId => {
                if (fileId === 'mf_123') return [{ id: 'perm_mf_other', emailAddress: 'other@test.com' }]
                if (fileId === 'f_123') return [{ id: 'perm_f_other', emailAddress: 'other@test.com' }]
                if (fileId === 'devlog_123') return [{ id: 'perm_dl_other', emailAddress: 'other@test.com' }]
                return []
            })
            mockSyncService.removeFilePermission = vi.fn().mockResolvedValue()

            await ledgerManager.removeSharedUser(1, 'dev_other')

            expect(mockSyncService.removeManifestMember).toHaveBeenCalledWith(
                'mf_123',
                'dev_other',
                'other@test.com'
            )
            expect(mockSyncService.removeFilePermission).toHaveBeenCalledWith('mf_123', 'perm_mf_other')
            expect(mockSyncService.removeFilePermission).toHaveBeenCalledWith('f_123', 'perm_f_other')
            expect(mockSyncService.removeFilePermission).toHaveBeenCalledWith('devlog_123', 'perm_dl_other')
        })

        it('移除成員時清理本地 sync_shared_granted 快取', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                uuid: 'ledger-uuid',
                sharedManifestId: 'mf_123',
            })
            mockDataService.getSetting = vi.fn(async key => {
                if (key === 'sync_shared_devlog_ledger-uuid') return { value: 'devlog_123' }
                if (key === 'sync_shared_granted_ledger-uuid_devlog_123') {
                    return { value: ['me@test.com', 'other@test.com'] }
                }
                return null
            })
            mockDataService.saveSetting = vi.fn().mockResolvedValue()
            mockSyncService._downloadFile = vi.fn().mockResolvedValue({
                data: {
                    members: [
                        { deviceId: 'dev_me', ownerEmail: 'me@test.com' },
                        { deviceId: 'dev_other', ownerEmail: 'other@test.com' },
                    ],
                },
            })
            mockSyncService.removeManifestMember = vi.fn().mockResolvedValue(true)
            mockSyncService.getFilePermissions = vi.fn().mockResolvedValue([])
            mockSyncService.removeFilePermission = vi.fn().mockResolvedValue()

            await ledgerManager.removeSharedUser(1, 'dev_other')

            expect(mockDataService.saveSetting).toHaveBeenCalledWith({
                key: 'sync_shared_granted_ledger-uuid_devlog_123',
                value: ['me@test.com'],
            })
        })

        it('當 removeManifestMember 回傳 false (失敗) 時拋出錯誤', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedManifestId: 'manifest123',
            })
            ledgerManager.isLedgerOwner = vi.fn().mockResolvedValue(true)
            mockSyncService.removeManifestMember = vi
                .fn()
                .mockResolvedValue(false)

            await expect(
                ledgerManager.removeSharedUser(1, 'dev_target')
            ).rejects.toThrow('移除成員失敗')
        })
    })

    describe('_joinSharedLedgerSelfHost', () => {
        let mockSyncService

        beforeEach(() => {
            mockSyncService = {
                _selfHostSharedLookup: vi
                    .fn()
                    .mockResolvedValue({ found: true, uuid: 'shared-uuid-1' }),
                _selfHostSharedFetch: vi.fn(),
                _changeKey: (change) => {
                    const recordIdentifier =
                        change.data?.uuid ??
                        (change.recordId !== undefined && change.recordId !== null
                            ? change.recordId
                            : (change.data?.id ?? (change.data?.key ?? (change.id ?? ''))))
                    return `${change.deviceId || 'unknown'}|${change.timestamp}|${change.operation}|${change.storeName}${recordIdentifier ? `|${recordIdentifier}` : ''}`
                },
                applyRemoteChanges: vi.fn().mockResolvedValue(),
                ensureSharedSync: vi.fn().mockResolvedValue(),
            }
            mockApp.syncService = mockSyncService
            mockDataService.getSetting = vi.fn(async () => null)
            mockDataService.saveSetting = vi.fn(async () => true)
        })

        it('加入時把快照 changes 種入 sync_shared_applied_keys（agy M2：避免週期同步重跑快照覆蓋本地修改）', async () => {
            const snapshot = [
                { deviceId: 'dev-owner', timestamp: 1700000000000, operation: 'add', storeName: 'ledgers', recordId: null, data: { uuid: 'shared-uuid-1', name: '共用餐' } },
                { deviceId: 'dev-owner', timestamp: 1700000000001, operation: 'add', storeName: 'accounts', recordId: null, data: { uuid: 'acc-1', name: '共同帳戶' } },
                { deviceId: 'dev-owner', timestamp: 1700000000002, operation: 'update', storeName: 'accounts', recordId: 1, data: { balance: 100 } },
            ]
            mockSyncService._selfHostSharedFetch.mockResolvedValue({ content: { changes: snapshot } })
            // applyRemoteChanges 套用後，本機 ledger 清單應含新帳本
            mockDataService.getLedgers.mockResolvedValue([
                { id: 1, name: '個人帳本' },
                { id: 7, name: '共用餐', uuid: 'shared-uuid-1' },
            ])

            await ledgerManager._joinSharedLedgerSelfHost('shared-uuid-1')

            expect(mockSyncService.applyRemoteChanges).toHaveBeenCalledWith(
                snapshot,
                { isShared: true, allowedLedgerUuid: 'shared-uuid-1' }
            )
            const saveCalls = mockDataService.saveSetting.mock.calls
            const keysCall = saveCalls.find(c => c[0].key === 'sync_shared_applied_keys')
            expect(keysCall, 'saveSetting 應寫入 sync_shared_applied_keys').toBeTruthy()
            const saved = keysCall[0].value
            // 3 筆 snapshot 變更的 key 全被標記為已套用（5 段 key）
            expect(saved).toContain('dev-owner|1700000000000|add|ledgers|shared-uuid-1')
            expect(saved).toContain('dev-owner|1700000000001|add|accounts|acc-1')
            expect(saved).toContain('dev-owner|1700000000002|update|accounts|1')
        })

        it('加入時保留既有的 appliedKeys（合併而非覆蓋）', async () => {
            const snapshot = [
                { deviceId: 'dev-owner', timestamp: 1700000000000, operation: 'add', storeName: 'ledgers', recordId: null, data: { uuid: 'shared-uuid-1' } },
            ]
            mockSyncService._selfHostSharedFetch.mockResolvedValue({ content: { changes: snapshot } })
            mockDataService.getLedgers.mockResolvedValue([
                { id: 7, name: '共用餐', uuid: 'shared-uuid-1' },
            ])
            // 已有既有的 appliedKeys（來自其他共用帳本）
            const existing = ['other-ledger|1600000000000|add|accounts']
            mockDataService.getSetting.mockImplementation(async key => {
                if (key === 'sync_shared_applied_keys') return { key, value: existing }
                return null
            })

            await ledgerManager._joinSharedLedgerSelfHost('shared-uuid-1')

            const saveCalls = mockDataService.saveSetting.mock.calls
            const keysCall = saveCalls.find(c => c[0].key === 'sync_shared_applied_keys')
            expect(keysCall[0].value).toContain('other-ledger|1600000000000|add|accounts') // 保留
            expect(keysCall[0].value).toContain('dev-owner|1700000000000|add|ledgers|shared-uuid-1') // 新增
        })
    })

    describe('isLedgerOwner', () => {
        let mockSyncService

        beforeEach(() => {
            mockSyncService = {
                isSignedIn: vi.fn().mockReturnValue(true),
                isSelfHostMode: vi.fn().mockReturnValue(false),
                getFilePermissions: vi.fn(),
                userInfo: { email: 'me@test.com' },
            }
            mockApp.syncService = mockSyncService
        })

        it('自己是擁有者回傳 true', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: 'file123',
            })
            mockSyncService.getFilePermissions.mockResolvedValue([
                { emailAddress: 'me@test.com', role: 'owner' },
            ])

            const result = await ledgerManager.isLedgerOwner(1)

            expect(result).toBe(true)
        })

        it('自己不是擁有者回傳 false', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: 'file123',
            })
            mockSyncService.getFilePermissions.mockResolvedValue([
                { emailAddress: 'other@test.com', role: 'owner' },
            ])

            const result = await ledgerManager.isLedgerOwner(1)

            expect(result).toBe(false)
        })

        it('發生錯誤時回傳 false', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: 'file123',
            })
            mockSyncService.getFilePermissions.mockRejectedValue(
                new Error('API error')
            )

            const result = await ledgerManager.isLedgerOwner(1)

            expect(result).toBe(false)
        })

        it('Manifest 的 ownerEmail 被竄改時，優先採信 Google Drive role: owner 權限', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedManifestId: 'manifest123',
            })
            // Drive API 證明真擁有者是 me@test.com
            mockSyncService.getFilePermissions.mockResolvedValue([
                { emailAddress: 'me@test.com', role: 'owner' },
                { emailAddress: 'attacker@test.com', role: 'writer' },
            ])
            // 被竄改的 manifest JSON 宣稱 attacker 是擁有者
            mockSyncService._downloadFile = vi.fn().mockResolvedValue({
                data: {
                    ownerEmail: 'attacker@test.com',
                    members: [
                        { deviceId: 'dev_att', ownerEmail: 'attacker@test.com' },
                    ],
                },
            })

            const result = await ledgerManager.isLedgerOwner(1)
            expect(result).toBe(true)
        })
    })

    describe('unshareLedger', () => {
        let mockSyncService

        beforeEach(() => {
            mockSyncService = {
                isSignedIn: vi.fn().mockReturnValue(true),
                isSelfHostMode: vi.fn().mockReturnValue(false),
                getFilePermissions: vi.fn().mockResolvedValue([
                    { emailAddress: 'me@test.com', role: 'owner' },
                ]),
                deleteFile: vi.fn().mockResolvedValue(),
                userInfo: { email: 'me@test.com' },
            }
            mockApp.syncService = mockSyncService
            mockDataService.getSetting = vi.fn().mockResolvedValue(null)
            mockDataService.saveSetting = vi.fn().mockResolvedValue()
        })

        it('未共用的帳本拋出錯誤', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: null,
            })

            await expect(ledgerManager.unshareLedger(1)).rejects.toThrow(
                '此帳本尚未共用'
            )
        })

        it('非擁有者拋出錯誤', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: 'file123',
            })
            mockSyncService.getFilePermissions.mockResolvedValue([
                { emailAddress: 'other@test.com', role: 'owner' },
            ])

            await expect(ledgerManager.unshareLedger(1)).rejects.toThrow(
                '只有擁有者才能取消共用'
            )
        })

        it('擁有者取消共用時刪除雲端檔案並還原帳本', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedFileId: 'file123',
            })
            mockSyncService.getFilePermissions.mockResolvedValue([
                { emailAddress: 'me@test.com', role: 'owner' },
            ])

            await ledgerManager.unshareLedger(1)

            expect(mockSyncService.deleteFile).toHaveBeenCalledWith('file123')
            expect(mockDataService.updateLedger).toHaveBeenCalledWith(1, {
                isShared: false,
                sharedFileId: null,
                sharedManifestId: null,
                type: 'personal',
            })
            expect(mockDataService.getLedgers).toHaveBeenCalled()
        })

        it('取消共用時清理新架構檔案並清除 sharedManifestId', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                uuid: 'ledger-uuid',
                name: '共用帳本',
                isShared: true,
                sharedFileId: 'file123',
                sharedManifestId: 'mf_1',
            })
            mockDataService.getSetting.mockImplementation(async key =>
                key === 'sync_shared_devlog_ledger-uuid'
                    ? { key, value: 'devlog_1' }
                    : null
            )
            // 新架構：getSharedUsers 走 manifest 路徑（首位成員為擁有者）
            mockSyncService._downloadFile = vi.fn().mockResolvedValue({
                data: {
                    members: [
                        {
                            deviceId: 'dev_me',
                            ownerEmail: 'me@test.com',
                            fileId: 'devlog_1',
                        },
                        {
                            deviceId: 'dev_b',
                            ownerEmail: 'b@test.com',
                            fileId: 'devlog_2',
                        },
                    ],
                },
            })

            await ledgerManager.unshareLedger(1)

            // 自己的裝置日誌檔與 manifest 都被刪除
            expect(mockSyncService.deleteFile).toHaveBeenCalledWith('devlog_1')
            expect(mockSyncService.deleteFile).toHaveBeenCalledWith('mf_1')
            expect(mockSyncService.deleteFile).toHaveBeenCalledWith('file123')
            // devlog 設定與遷移旗標被清除
            expect(mockDataService.saveSetting).toHaveBeenCalledWith({
                key: 'sync_shared_devlog_ledger-uuid',
                value: null,
            })
            expect(mockDataService.saveSetting).toHaveBeenCalledWith({
                key: 'shared_migrated_ledger-uuid',
                value: null,
            })
            // 帳本記錄的 sharedManifestId 被清空
            expect(mockDataService.updateLedger).toHaveBeenCalledWith(1, {
                isShared: false,
                sharedFileId: null,
                sharedManifestId: null,
                type: 'personal',
            })
        })

        it('清理新架構檔案失敗不阻擋取消共用', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                uuid: 'ledger-uuid',
                isShared: true,
                sharedFileId: 'file123',
                sharedManifestId: 'mf_1',
            })
            mockDataService.getSetting.mockRejectedValue(
                new Error('settings error')
            )
            // 新架構：getSharedUsers 走 manifest 路徑（首位成員為擁有者）
            mockSyncService._downloadFile = vi.fn().mockResolvedValue({
                data: {
                    members: [
                        {
                            deviceId: 'dev_me',
                            ownerEmail: 'me@test.com',
                            fileId: 'devlog_1',
                        },
                    ],
                },
            })

            await ledgerManager.unshareLedger(1)

            // 舊架構檔案刪除與帳本還原仍照常執行
            expect(mockSyncService.deleteFile).toHaveBeenCalledWith('file123')
            expect(mockDataService.updateLedger).toHaveBeenCalledWith(
                1,
                expect.objectContaining({ isShared: false })
            )
        })

        it('帳本僅具 sharedManifestId（無 sharedFileId）時仍可正常取消共用', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 2,
                uuid: 'uuid-manifest-only',
                name: '純Manifest帳本',
                isShared: true,
                sharedFileId: null,
                sharedManifestId: 'mf_only',
            })
            mockDataService.getSetting.mockResolvedValue(null)
            mockSyncService._downloadFile = vi.fn().mockResolvedValue({
                data: {
                    ownerEmail: 'me@test.com',
                    members: [{ deviceId: 'dev_1', ownerEmail: 'me@test.com' }],
                },
            })

            await ledgerManager.unshareLedger(2)

            expect(mockSyncService.deleteFile).toHaveBeenCalledWith('mf_only')
            expect(mockDataService.updateLedger).toHaveBeenCalledWith(2, {
                isShared: false,
                sharedFileId: null,
                sharedManifestId: null,
                type: 'personal',
            })
        })
    })

    describe('getColorOptions', () => {
        it('回傳顏色選項陣列', () => {
            const colors = ledgerManager.getColorOptions()
            expect(Array.isArray(colors)).toBe(true)
            expect(colors.length).toBeGreaterThan(0)
            expect(colors[0]).toBe('#334A52')
        })
    })

    describe('getIconOptions', () => {
        it('回傳圖示選項陣列', () => {
            const icons = ledgerManager.getIconOptions()
            expect(Array.isArray(icons)).toBe(true)
            expect(icons.length).toBeGreaterThan(0)
            expect(icons[0]).toBe('fa-solid fa-book')
        })
    })

    describe('PR #69 OCR 全量審查驗證 (H-C & Organizer Role)', () => {
        let mockSyncService

        beforeEach(() => {
            mockSyncService = {
                _downloadFile: vi.fn(),
                removeManifestMember: vi.fn(),
                getFilePermissions: vi.fn(),
                removeFilePermission: vi.fn(),
                deleteFile: vi.fn(),
                isSignedIn: vi.fn().mockReturnValue(true),
                isSelfHostMode: vi.fn().mockReturnValue(false),
                userInfo: { email: 'me@example.com' },
            }
            mockApp.syncService = mockSyncService
        })

        it('H-C 防護：removeSharedUser 撤銷權限時進行大小寫不敏感比對', async () => {
            const ledger = {
                id: 1,
                uuid: 'ledger-uuid',
                sharedManifestId: 'mf_123',
                sharedFileId: 'f_123',
            }
            mockDataService.getLedger.mockResolvedValue(ledger)
            ledgerManager.isLedgerOwner = vi.fn().mockResolvedValue(true)

            // manifest 中的 email 為 MixedCase: "OtherUser@Example.COM"
            mockSyncService._downloadFile = vi.fn().mockResolvedValue({
                data: {
                    members: [
                        { deviceId: 'dev_me', ownerEmail: 'me@example.com' },
                        { deviceId: 'dev_other', ownerEmail: 'OtherUser@Example.COM' },
                    ],
                },
            })
            mockSyncService.removeManifestMember = vi.fn().mockResolvedValue(true)
            // Drive API 回傳全小寫 emailAddress: "otheruser@example.com"
            mockSyncService.getFilePermissions = vi.fn(async fileId => {
                if (fileId === 'mf_123') return [{ id: 'perm_mf_1', emailAddress: 'otheruser@example.com' }]
                if (fileId === 'f_123') return [{ id: 'perm_f_1', emailAddress: 'OTHERUSER@example.com' }]
                if (fileId === 'devlog_123') return [{ id: 'perm_dl_1', emailAddress: 'OtherUser@example.com' }]
                return []
            })
            mockSyncService.removeFilePermission = vi.fn().mockResolvedValue()
            mockDataService.getSetting = vi.fn(async key => {
                if (key === 'sync_shared_devlog_ledger-uuid') return { value: 'devlog_123' }
                return null
            })

            await ledgerManager.removeSharedUser(1, 'dev_other')

            expect(mockSyncService.removeFilePermission).toHaveBeenCalledWith('mf_123', 'perm_mf_1')
            expect(mockSyncService.removeFilePermission).toHaveBeenCalledWith('f_123', 'perm_f_1')
            expect(mockSyncService.removeFilePermission).toHaveBeenCalledWith('devlog_123', 'perm_dl_1')
        })

        it('Shared Drive 支援：isLedgerOwner 判定 organizer 角色為擁有者', async () => {
            mockDataService.getLedger.mockResolvedValue({
                id: 1,
                sharedManifestId: 'mf_organizer',
            })
            mockSyncService.userInfo = { email: 'team_lead@company.com' }
            mockSyncService.getFilePermissions = vi.fn().mockResolvedValue([
                { id: 'p1', role: 'organizer', emailAddress: 'team_lead@company.com' },
                { id: 'p2', role: 'writer', emailAddress: 'member@company.com' },
            ])

            const isOwner = await ledgerManager.isLedgerOwner(1)
            expect(isOwner).toBe(true)
        })

        it('deleteLedger 刪除帳本時連帶進行雲端檔案最佳努力清理', async () => {
            const ledger = {
                id: 2,
                uuid: 'uuid-delete',
                sharedManifestId: 'mf_delete',
                sharedFileId: 'f_delete',
            }
            mockDataService.getLedger.mockResolvedValue(ledger)
            mockSyncService.isSignedIn = vi.fn().mockReturnValue(true)
            mockSyncService.deleteFile = vi.fn().mockResolvedValue()
            ledgerManager.isLedgerOwner = vi.fn().mockResolvedValue(true)
            mockDataService.getSetting = vi.fn(async key => {
                if (key === 'sync_shared_devlog_uuid-delete') return { value: 'dl_delete' }
                return null
            })
            mockDataService.deleteLedger = vi.fn().mockResolvedValue(true)

            await ledgerManager.deleteLedger(2)

            expect(mockSyncService.deleteFile).toHaveBeenCalledWith('dl_delete')
            expect(mockSyncService.deleteFile).toHaveBeenCalledWith('mf_delete')
            expect(mockSyncService.deleteFile).toHaveBeenCalledWith('f_delete')
            expect(mockDataService.deleteLedger).toHaveBeenCalledWith(2)
        })
    })
})
