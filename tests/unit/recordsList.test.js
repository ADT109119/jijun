import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
    RecordsListManager,
    resetAppFirstLoaded,
    buildDebtBadgeInfo,
} from '../../src/js/recordsList.js'

// Mock utils.js for predictable dates
vi.mock('../../src/js/utils.js', async importOriginal => {
    const actual = await importOriginal()
    return {
        ...actual,
        getDateRange: vi.fn(period => {
            if (period === 'month')
                return { startDate: '2026-06-01', endDate: '2026-06-30' }
            if (period === 'week')
                return { startDate: '2026-06-28', endDate: '2026-07-04' }
            if (period === 'today')
                return { startDate: '2026-06-30', endDate: '2026-06-30' }
            if (period === 'last7days')
                return { startDate: '2026-06-24', endDate: '2026-06-30' }
            if (period === 'year')
                return { startDate: '2026-01-01', endDate: '2026-12-31' }
            return { startDate: '2026-06-01', endDate: '2026-06-30' }
        }),
    }
})

vi.mock('../../src/js/datePickerModal.js', () => ({
    createDateRangeModal: vi.fn(() => {
        const modal = document.createElement('div')
        modal.id = 'date-range-modal'
        return modal
    }),
}))

function createDOMContainer() {
    const div = document.createElement('div')
    div.innerHTML = `
        <div class="page">
            <button id="prev-period-btn"></button>
            <h1 id="records-header-title"></h1>
            <button id="next-period-btn"></button>
            <input type="text" id="records-search-input">
            <button id="records-clear-search-btn" class="hidden"></button>
            <div id="records-period-filter">
                <button class="period-btn" data-period="week">週</button>
                <button class="period-btn" data-period="month">月</button>
                <button class="period-btn" data-period="year">年</button>
                <button class="period-btn" data-period="custom">自訂</button>
            </div>
            <div id="records-type-filter">
                <button class="type-btn" data-type="all"></button>
                <button class="type-btn" data-type="expense"></button>
                <button class="type-btn" data-type="income"></button>
            </div>
            <button id="records-category-filter-btn"></button>
            <button id="records-account-filter-btn" class="hidden"></button>
            <div id="record-count">0</div>
            <div id="total-income">$0</div>
            <div id="total-expense">$0</div>
            <div id="records-list-container"></div>
            <div id="records-modals-container"></div>
        </div>
    `
    return div.querySelector('.page')
}

function createMockDataService() {
    const settings = {}
    return {
        activeLedgerId: 1,
        getSetting: vi.fn(async key =>
            settings[key] ? { key, value: settings[key] } : null
        ),
        saveSetting: vi.fn(async ({ key, value }) => {
            settings[key] = value
            return true
        }),
        getAccounts: vi.fn().mockResolvedValue([]),
        getRecords: vi.fn().mockResolvedValue([]),
        getDebt: vi.fn().mockResolvedValue(null),
        getDebts: vi.fn().mockResolvedValue([]),
        getContacts: vi.fn().mockResolvedValue([]),
    }
}

describe('RecordsListManager - 明細預設時間範圍', () => {
    let container, dataService, categoryManager, manager

    beforeEach(() => {
        sessionStorage.clear()
        container = createDOMContainer()
        dataService = createMockDataService()
        categoryManager = { getCategories: vi.fn().mockReturnValue([]) }
        manager = new RecordsListManager(
            dataService,
            categoryManager,
            container
        )
    })

    afterEach(() => {
        manager.destroy()
    })

    it('預設無任何設定與 Session 快取時，預設為本月', async () => {
        await manager.init()
        expect(manager.filters.period).toBe('month')
        expect(manager.filters.customStartDate).toBe('2026-06-01')
        expect(manager.filters.customEndDate).toBe('2026-06-30')
        expect(
            container
                .querySelector('.period-btn[data-period="month"]')
                .classList.contains('wabi-pill-active')
        ).toBe(true)
    })

    it('設定預設時間為「本週」時，載入本週時間區間並高亮週按鈕', async () => {
        await dataService.saveSetting({
            key: 'defaultRecordsPeriod',
            value: 'week',
        })
        await manager.init()
        expect(manager.filters.period).toBe('week')
        expect(manager.filters.customStartDate).toBe('2026-06-28')
        expect(
            container
                .querySelector('.period-btn[data-period="week"]')
                .classList.contains('wabi-pill-active')
        ).toBe(true)
    })

    it('設定預設時間為「今天」時，載入今天時間並高亮自訂按鈕', async () => {
        await dataService.saveSetting({
            key: 'defaultRecordsPeriod',
            value: 'today',
        })
        await manager.init()
        expect(manager.filters.period).toBe('today')
        expect(manager.filters.customStartDate).toBe('2026-06-30')
        expect(
            container
                .querySelector('.period-btn[data-period="custom"]')
                .classList.contains('wabi-pill-active')
        ).toBe(true)
    })

    it('設定預設時間為「近 7 天」時，載入近 7 天時間並高亮自訂按鈕', async () => {
        await dataService.saveSetting({
            key: 'defaultRecordsPeriod',
            value: 'last7days',
        })
        await manager.init()
        expect(manager.filters.period).toBe('last7days')
        expect(
            container
                .querySelector('.period-btn[data-period="custom"]')
                .classList.contains('wabi-pill-active')
        ).toBe(true)
    })

    it('設定預設時間為「上次時間範圍」時，載入上次時間範圍紀錄', async () => {
        await dataService.saveSetting({
            key: 'defaultRecordsPeriod',
            value: 'last',
        })
        await dataService.saveSetting({
            key: 'lastRecordsPeriodState',
            value: {
                period: 'custom',
                customStartDate: '2026-06-10',
                customEndDate: '2026-06-20',
            },
        })
        await manager.init()
        expect(manager.filters.period).toBe('custom')
        expect(manager.filters.customStartDate).toBe('2026-06-10')
        expect(
            container
                .querySelector('.period-btn[data-period="custom"]')
                .classList.contains('wabi-pill-active')
        ).toBe(true)
    })

    it('全新載入/按下 F5 重新整理時，忽略 Session 暫存並自動還原預設過濾條件', async () => {
        sessionStorage.setItem(
            'jijun_records_filters',
            JSON.stringify({
                period: 'week',
                type: 'expense',
                categories: [],
                accounts: [],
                customStartDate: '2026-06-28',
                customEndDate: '2026-07-04',
                searchQuery: '測試',
            })
        )
        await dataService.saveSetting({
            key: 'defaultRecordsPeriod',
            value: 'month',
        })
        resetAppFirstLoaded(true)
        await manager.init()
        expect(manager.filters.period).toBe('month')
        expect(manager.filters.searchQuery).toBe('')
        expect(sessionStorage.getItem('jijun_records_filters')).toBeNull()
    })

    it('同 App 內切換路由時，優先讀取 Session 暫存的過濾條件', async () => {
        sessionStorage.setItem(
            'jijun_records_filters',
            JSON.stringify({
                period: 'week',
                type: 'expense',
                categories: [],
                accounts: [],
                customStartDate: '2026-06-28',
                customEndDate: '2026-07-04',
                searchQuery: '測試',
            })
        )
        await dataService.saveSetting({
            key: 'defaultRecordsPeriod',
            value: 'month',
        })
        resetAppFirstLoaded(false)
        await manager.init()
        expect(manager.filters.period).toBe('week')
        expect(manager.filters.searchQuery).toBe('測試')
        const clearBtn = container.querySelector('#records-clear-search-btn')
        expect(clearBtn.classList.contains('hidden')).toBe(false)
    })

    test('輸入搜尋文字時顯示清除按鈕，點擊清除按鈕時清空搜尋欄位', async () => {
        await manager.init()
        const searchInput = container.querySelector('#records-search-input')
        const clearBtn = container.querySelector('#records-clear-search-btn')

        expect(clearBtn.classList.contains('hidden')).toBe(true)

        // 輸入文字
        searchInput.value = '午餐'
        searchInput.dispatchEvent(new Event('input'))

        expect(manager.filters.searchQuery).toBe('午餐')
        expect(clearBtn.classList.contains('hidden')).toBe(false)

        // 點擊清除按鈕
        clearBtn.click()

        expect(searchInput.value).toBe('')
        expect(manager.filters.searchQuery).toBe('')
        expect(clearBtn.classList.contains('hidden')).toBe(true)
    })
})

describe('RecordsListManager - 轉帳抵消與摘要計算', () => {
    let container, dataService, categoryManager, manager

    beforeEach(() => {
        sessionStorage.clear()
        container = createDOMContainer()
        dataService = createMockDataService()
        categoryManager = {
            getCategoryById: vi
                .fn()
                .mockReturnValue({
                    name: '伙食',
                    icon: 'fa-solid fa-utensils',
                    color: '#f97316',
                }),
        }
        manager = new RecordsListManager(
            dataService,
            categoryManager,
            container
        )
    })

    afterEach(() => {
        manager.destroy()
    })

    it('轉帳配對成功時從摘要中排除', async () => {
        const transfers = [
            {
                id: 1,
                type: 'expense',
                category: 'transfer',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: null,
                amortizationId: null,
            },
            {
                id: 2,
                type: 'income',
                category: 'transfer',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: null,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(transfers)
        await manager.init()
        expect(container.querySelector('#total-expense').textContent).toBe('$0')
        expect(container.querySelector('#total-income').textContent).toBe('$0')
    })

    it('轉帳配對失敗時保留在摘要中', async () => {
        const transfers = [
            {
                id: 1,
                type: 'expense',
                category: 'transfer',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: null,
                amortizationId: null,
            },
            {
                id: 2,
                type: 'income',
                category: 'transfer',
                amount: 300,
                date: '2026-06-15',
                description: '',
                debtId: null,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(transfers)
        await manager.init()
        expect(container.querySelector('#total-expense').textContent).toBe(
            '$500'
        )
        expect(container.querySelector('#total-income').textContent).toBe(
            '$300'
        )
    })

    it('普通紀錄正常計算摘要', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 200,
                date: '2026-06-15',
                description: '午餐',
                debtId: null,
                amortizationId: null,
            },
            {
                id: 2,
                type: 'income',
                category: 'salary',
                amount: 5000,
                date: '2026-06-01',
                description: '薪水',
                debtId: null,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        await manager.init()
        expect(container.querySelector('#total-expense').textContent).toBe(
            '$200'
        )
        expect(container.querySelector('#total-income').textContent).toBe(
            '$5,000'
        )
    })
})

describe('RecordsListManager - 搜尋與類型過濾', () => {
    let container, dataService, categoryManager, manager

    beforeEach(() => {
        sessionStorage.clear()
        container = createDOMContainer()
        dataService = createMockDataService()
        categoryManager = {
            getCategoryById: vi
                .fn()
                .mockReturnValue({
                    name: '伙食',
                    icon: 'fa-solid fa-utensils',
                    color: '#f97316',
                }),
        }
        manager = new RecordsListManager(
            dataService,
            categoryManager,
            container
        )
    })

    afterEach(() => {
        manager.destroy()
    })

    it('搜尋描述關鍵字會過濾紀錄', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 200,
                date: '2026-06-15',
                description: '午餐便當',
                debtId: null,
                amortizationId: null,
            },
            {
                id: 2,
                type: 'expense',
                category: 'food',
                amount: 300,
                date: '2026-06-16',
                description: '晚餐燒烤',
                debtId: null,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        await manager.init()
        manager.filters.searchQuery = '午餐'
        manager.applyFiltersAndRender()
        expect(container.querySelector('#record-count').textContent).toBe('1')
    })

    it('類型過濾為 expense 時只顯示支出', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 200,
                date: '2026-06-15',
                description: '',
                debtId: null,
                amortizationId: null,
            },
            {
                id: 2,
                type: 'income',
                category: 'salary',
                amount: 5000,
                date: '2026-06-01',
                description: '',
                debtId: null,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        await manager.init()
        manager.filters.type = 'expense'
        manager.applyFiltersAndRender()
        expect(container.querySelector('#record-count').textContent).toBe('1')
    })
})

describe('RecordsListManager - 日期區間推移', () => {
    let container, dataService, categoryManager, manager

    beforeEach(() => {
        sessionStorage.clear()
        container = createDOMContainer()
        dataService = createMockDataService()
        categoryManager = { getCategories: vi.fn().mockReturnValue([]) }
        manager = new RecordsListManager(
            dataService,
            categoryManager,
            container
        )
    })

    afterEach(() => {
        manager.destroy()
    })

    it('按下上一個月按鈕，日期往後退一個月', async () => {
        await manager.init()
        manager.filters.customStartDate = '2026-06-01'
        manager.filters.customEndDate = '2026-06-30'
        manager.shiftDateRange(-1)
        expect(manager.filters.customStartDate).toBe('2026-05-01')
        expect(manager.filters.period).toBe('custom')
    })

    it('按下下一個月按鈕，日期往前推一個月', async () => {
        await manager.init()
        manager.filters.customStartDate = '2026-06-01'
        manager.filters.customEndDate = '2026-06-30'
        manager.shiftDateRange(1)
        expect(manager.filters.customStartDate).toBe('2026-07-01')
    })

    it('年期間推移時以年為單位', async () => {
        await manager.init()
        manager.filters.period = 'year'
        manager.filters.customStartDate = '2026-01-01'
        manager.shiftDateRange(-1)
        expect(manager.filters.customStartDate).toBe('2025-01-01')
    })
})

describe('RecordsListManager - 標題顯示邏輯', () => {
    let container, dataService, categoryManager, manager

    beforeEach(() => {
        sessionStorage.clear()
        container = createDOMContainer()
        dataService = createMockDataService()
        categoryManager = { getCategories: vi.fn().mockReturnValue([]) }
        manager = new RecordsListManager(
            dataService,
            categoryManager,
            container
        )
    })

    afterEach(() => {
        manager.destroy()
    })

    it('顯示某月初到月底時格式為「YYYY年MM月」', () => {
        manager.filters.customStartDate = '2026-06-01'
        manager.filters.customEndDate = '2026-06-30'
        manager.updateHeaderTitle()
        expect(
            container.querySelector('#records-header-title').textContent
        ).toBe('2026年6月')
    })

    it('同月非整月時顯示日期範圍', () => {
        manager.filters.customStartDate = '2026-06-10'
        manager.filters.customEndDate = '2026-06-20'
        manager.updateHeaderTitle()
        expect(
            container.querySelector('#records-header-title').textContent
        ).toBe('2026年6月10號 ~ 20號')
    })

    it('跨月時顯示完整月份範圍', () => {
        manager.filters.customStartDate = '2026-06-25'
        manager.filters.customEndDate = '2026-07-05'
        manager.updateHeaderTitle()
        expect(
            container.querySelector('#records-header-title').textContent
        ).toBe('2026年6月25號 ~ 7月5號')
    })

    it('跨年時顯示年份資訊', () => {
        manager.filters.customStartDate = '2025-12-25'
        manager.filters.customEndDate = '2026-01-05'
        manager.updateHeaderTitle()
        expect(
            container.querySelector('#records-header-title').textContent
        ).toBe('2025年12月25號 ~ 2026年1月5號')
    })
})

describe('RecordsListManager - Session 過濾器管理', () => {
    let container, dataService, categoryManager, manager

    beforeEach(() => {
        sessionStorage.clear()
        container = createDOMContainer()
        dataService = createMockDataService()
        categoryManager = { getCategories: vi.fn().mockReturnValue([]) }
        manager = new RecordsListManager(
            dataService,
            categoryManager,
            container
        )
    })

    afterEach(() => {
        manager.destroy()
    })

    it('_saveSessionFilters 正確儲存至 sessionStorage', () => {
        manager.filters.type = 'expense'
        manager.filters.categories.add('food')
        manager._saveSessionFilters()
        const raw = sessionStorage.getItem('jijun_records_filters')
        const data = JSON.parse(raw)
        expect(data.type).toBe('expense')
        expect(data.categories).toEqual(['food'])
    })

    it('_loadSessionFilters 回傳 Set 物件', () => {
        sessionStorage.setItem(
            'jijun_records_filters',
            JSON.stringify({
                period: 'week',
                type: 'all',
                categories: ['food'],
                accounts: [],
                customStartDate: null,
                customEndDate: null,
                searchQuery: '',
            })
        )
        const loaded = manager._loadSessionFilters()
        expect(loaded.categories instanceof Set).toBe(true)
        expect(loaded.categories.has('food')).toBe(true)
    })

    it('_loadSessionFilters 無資料時回傳 null', () => {
        expect(manager._loadSessionFilters()).toBeNull()
    })

    it('hashchange 觸發 _saveSessionFilters', async () => {
        await manager.init()
        // Verify the hashchange handler is registered by checking the saved state
        manager.filters.type = 'expense'
        // Simulate hashchange
        window.dispatchEvent(new HashChangeEvent('hashchange'))
        const savedAfter = sessionStorage.getItem('jijun_records_filters')
        // The handler should have saved the session filters
        expect(savedAfter).not.toBeNull()
        const data = JSON.parse(savedAfter)
        expect(data.type).toBe('expense')
    })
})

describe('RecordsListManager - 欠款顯示邏輯', () => {
    let container, dataService, categoryManager, manager

    beforeEach(() => {
        sessionStorage.clear()
        container = createDOMContainer()
        dataService = createMockDataService()
        categoryManager = {
            getCategoryById: vi
                .fn()
                .mockReturnValue({
                    name: '伙食',
                    icon: 'fa-solid fa-utensils',
                    color: '#f97316',
                }),
        }
        manager = new RecordsListManager(
            dataService,
            categoryManager,
            container
        )
    })

    afterEach(() => {
        manager.destroy()
    })

    it('未結清應收欠款（別人欠我）顯示待收款狀態並使用天藍色箭頭', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            {
                id: 1,
                type: 'receivable',
                settled: false,
                originalAmount: 200,
            },
        ])
        await manager.init()
        const badge = container.querySelector('.debt-link-btn')
        expect(badge).not.toBeNull()
        expect(badge.textContent).toContain('待收款')
        expect(badge.className).toContain('sky')
        expect(badge.querySelector('i')?.className).toContain('fa-arrow-down')
    })

    it('未結清應付欠款（我欠別人）顯示待還款狀態並使用玫瑰紅向上還箭頭', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: 2,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            {
                id: 2,
                type: 'payable',
                settled: false,
                contactId: 9,
                originalAmount: 200,
            },
        ])
        dataService.getContacts.mockResolvedValueOnce([
            { id: 9, name: '小明' },
        ])
        await manager.init()
        const badge = container.querySelector('.debt-link-btn')
        expect(badge).not.toBeNull()
        expect(badge.textContent).toContain('待還-小明')
        expect(badge.className).toContain('rose')
        expect(badge.querySelector('i')?.className).toContain('fa-arrow-up')
    })

    it('未結清與部分還款依方向顯示聯絡人對象（待收-小明 / 待收-小明·部分 / 待還-小華·部分）', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 500,
                date: '2026-06-15',
                description: '代墊聚餐',
                debtId: 1,
            },
            {
                id: 2,
                type: 'expense',
                category: 'food',
                amount: 400,
                date: '2026-06-15',
                description: '對方代墊',
                debtId: 2,
            },
            {
                id: 3,
                type: 'expense',
                category: 'food',
                amount: 300,
                date: '2026-06-15',
                description: '借款部分還',
                debtId: 3,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'receivable', contactId: 10, settled: false, originalAmount: 500, remainingAmount: 500 },
            { id: 2, type: 'receivable', contactId: 10, settled: false, originalAmount: 400, remainingAmount: 150 },
            { id: 3, type: 'payable', contactId: 11, settled: false, originalAmount: 300, remainingAmount: 100 },
        ])
        dataService.getContacts.mockResolvedValueOnce([
            { id: 10, name: '小明' },
            { id: 11, name: '小華' },
        ])
        await manager.init()
        const badges = Array.from(container.querySelectorAll('.debt-link-btn'))
        expect(badges.map(b => b.textContent.trim())).toEqual([
            '待收-小明',
            '待收-小明·部分',
            '待還-小華·部分',
        ])
        expect(badges[1].className).toContain('border-dashed')
        expect(badges[1].className).toContain('sky')
        expect(badges[2].className).toContain('border-dashed')
        expect(badges[2].className).toContain('rose')
    })

    it('已結清欠款依方向顯示已收回／已還清狀態', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
            {
                id: 2,
                type: 'income',
                category: 'bonus',
                amount: 300,
                date: '2026-06-15',
                description: '',
                debtId: 2,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            {
                id: 1,
                type: 'receivable',
                settled: true,
                contactId: 10,
                originalAmount: 200,
            },
            {
                id: 2,
                type: 'payable',
                settled: true,
                originalAmount: 300,
            },
        ])
        dataService.getContacts.mockResolvedValueOnce([
            { id: 10, name: '小明' },
        ])
        await manager.init()
        const badges = Array.from(container.querySelectorAll('.debt-link-btn'))
        expect(badges[0].textContent).toContain('已收-小明')
        expect(badges[0].querySelector('i')?.className).toContain('fa-circle-check')
        expect(badges[1].textContent).toContain('已還清')
    })

    it('反向以 debt.recordId 匹配的紀錄帶入正確 data-debt-id，無 debt 的已結清群組紀錄顯示已結清與 data-group-id', async () => {
        const records = [
            {
                id: 88,
                type: 'expense',
                category: 'food',
                amount: 200,
                date: '2026-06-15',
                description: '反向匹配',
                debtId: null,
            },
            {
                id: 89,
                type: 'expense',
                category: 'food',
                amount: 300,
                date: '2026-06-15',
                description: '群組已結清',
                groupId: 'g-1',
                groupStatus: 'settled',
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 501, recordId: 88, type: 'receivable', contactId: 10, settled: false, originalAmount: 200 },
        ])
        dataService.getContacts.mockResolvedValueOnce([
            { id: 10, name: '王大明同學測試超長名字' },
        ])
        await manager.init()
        const reverseBadge = container.querySelector(
            'a[href="#add?id=88"] .debt-link-btn'
        )
        const groupBadge = container.querySelector(
            'a[href="#add?id=89"] .debt-link-btn'
        )
        expect(reverseBadge).not.toBeNull()
        expect(reverseBadge.dataset.debtId).toBe('501')
        expect(reverseBadge.className).toContain('max-w-[10.5rem]')
        expect(reverseBadge.querySelector('span')?.className).toContain(
            'truncate'
        )
        reverseBadge.click()
        expect(window.location.hash).toBe('#debts?debtId=501')

        expect(groupBadge).not.toBeNull()
        expect(groupBadge.dataset.debtId).toBeUndefined()
        expect(groupBadge.dataset.groupId).toBe('g-1')
        expect(groupBadge.textContent).toContain('已結清')
        groupBadge.click()
        expect(window.location.hash).toBe('#groups')
    })

    it('buildDebtBadgeInfo 覆蓋所有方向與有無聯絡人分支', () => {
        const contactsMap = { 1: { name: 'Alice' } }
        expect(
            buildDebtBadgeInfo({
                debt: { id: 1, type: 'receivable', contactId: 1 },
                record: { id: 10 },
                contactsMap,
            }).label
        ).toBe('待收-Alice')
        expect(
            buildDebtBadgeInfo({
                debt: { id: 1, type: 'receivable' },
                record: { id: 10 },
            }).label
        ).toBe('待收款')
        expect(
            buildDebtBadgeInfo({
                debt: { id: 1, type: 'receivable', contactId: 1 },
                record: { id: 10 },
                contactsMap,
                isDebtSettled: true,
            }).label
        ).toBe('已收-Alice')
        expect(
            buildDebtBadgeInfo({
                debt: { id: 1, type: 'receivable' },
                record: { id: 10 },
                isDebtSettled: true,
            }).label
        ).toBe('已收回')
        expect(
            buildDebtBadgeInfo({
                debt: { id: 2, type: 'payable', contactId: 1 },
                record: { id: 11 },
                contactsMap,
                isDebtSettled: true,
            }).label
        ).toBe('已還-Alice')
        expect(
            buildDebtBadgeInfo({
                debt: { id: 2, type: 'payable' },
                record: { id: 11 },
                isPartialRepaid: true,
            }).label
        ).toBe('待還·部分')
        expect(
            buildDebtBadgeInfo({
                debt: null,
                record: { id: 12, category: 'debt_collection' },
                isDebtSettled: true,
            }).label
        ).toBe('已收回')
        expect(
            buildDebtBadgeInfo({
                debt: null,
                record: { id: 13, category: 'debt_repayment' },
                isDebtSettled: true,
            }).label
        ).toBe('已還清')
    })

    it('欠款回收和償還類別不計入摘要', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'debt_repayment',
                amount: 1000,
                date: '2026-06-15',
                description: '',
                debtId: null,
                amortizationId: null,
            },
            {
                id: 2,
                type: 'income',
                category: 'debt_collection',
                amount: 2000,
                date: '2026-06-16',
                description: '',
                debtId: null,
                amortizationId: null,
            },
            {
                id: 3,
                type: 'expense',
                category: 'food',
                amount: 200,
                date: '2026-06-15',
                description: '',
                debtId: null,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        await manager.init()
        expect(container.querySelector('#total-expense').textContent).toBe(
            '$200'
        )
        expect(container.querySelector('#total-income').textContent).toBe('$0')
    })

    it('balance_adjustment 不計入摘要', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'balance_adjustment',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: null,
                amortizationId: null,
            },
            {
                id: 2,
                type: 'expense',
                category: 'food',
                amount: 100,
                date: '2026-06-15',
                description: '',
                debtId: null,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        await manager.init()
        expect(container.querySelector('#total-expense').textContent).toBe(
            '$100'
        )
    })

    // 欠款摘要 4 分支：未結清 vs 已結清
    it('支出 + 別人欠我 (代墊) 未結清 → 計全額支出', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'receivable', settled: false, originalAmount: 200 },
        ])
        await manager.init()
        // 未結清代墊，計全額 $500
        expect(container.querySelector('#total-expense').textContent).toBe(
            '$500'
        )
    })

    it('支出 + 別人欠我 (代墊) 已結清 → 只計自己的份', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'receivable', settled: true, originalAmount: 200 },
        ])
        await manager.init()
        // 已結清代墊，計自己的份 $500 - $200 = $300
        expect(container.querySelector('#total-expense').textContent).toBe(
            '$300'
        )
    })

    it('支出 + 別人欠我 (代墊) 部分還款 → 計自己的份加上剩餘未還金額', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 500,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'receivable', settled: false, originalAmount: 200, remainingAmount: 50 },
        ])
        await manager.init()
        // 部分還款：自己份 $300 + 剩餘未還 $50 = $350
        expect(container.querySelector('#total-expense').textContent).toBe(
            '$350'
        )
    })

    it('類別篩選彈窗中，已結清代墊金額正確歸零，彈窗金額與明細頁頂部支出一致', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'transport',
                amount: 1460,
                date: '2026-06-15',
                description: '高鐵',
                debtId: 1,
            },
            {
                id: 2,
                type: 'expense',
                category: 'transport',
                amount: 15,
                date: '2026-06-16',
                description: '公車',
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'receivable', settled: true, originalAmount: 1460, remainingAmount: 0 },
        ])
        categoryManager.getCategoryById.mockImplementation((type, id) => {
            if (id === 'transport') return { id: 'transport', name: '交通' }
            return null
        })
        await manager.init()

        // 頂部卡片只計實質支出 $15 (1460 代墊已還清歸零)
        expect(container.querySelector('#total-expense').textContent).toBe('$15')

        // 開啟類別篩選彈窗
        manager.showCategoryFilterModal()
        const modal = container.querySelector('#category-filter-modal')
        expect(modal).not.toBeNull()
        // 彈窗中交通類別應顯示 -$15，而非包含代墊的 -$1,475
        expect(modal.textContent).toContain('$15')
        expect(modal.textContent).not.toContain('$1,475')
    })

    it('收入 + 別人欠我 (收到款) 未結清 → 不計收入', async () => {
        const records = [
            {
                id: 1,
                type: 'income',
                category: 'salary',
                amount: 1000,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'receivable', settled: false, originalAmount: 1000 },
        ])
        await manager.init()
        // 未結清，收到款不計收入
        expect(container.querySelector('#total-income').textContent).toBe(
            '$0'
        )
    })

    it('收入 + 別人欠我 (收到款) 已結清 → 計全額收入', async () => {
        const records = [
            {
                id: 1,
                type: 'income',
                category: 'salary',
                amount: 1000,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'receivable', settled: true, originalAmount: 1000 },
        ])
        await manager.init()
        // 已結清，計全額收入
        expect(container.querySelector('#total-income').textContent).toBe(
            '$1,000'
        )
    })

    it('支出 + 我欠別人 (還款) 未結清 → 不計支出', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 800,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'payable', settled: false, originalAmount: 800 },
        ])
        await manager.init()
        // 未結清，還款不計支出
        expect(container.querySelector('#total-expense').textContent).toBe(
            '$0'
        )
    })

    it('支出 + 我欠別人 (還款) 已結清 → 計全額支出', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 800,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'payable', settled: true, originalAmount: 800 },
        ])
        await manager.init()
        // 已結清，計全額支出
        expect(container.querySelector('#total-expense').textContent).toBe(
            '$800'
        )
    })

    it('收入 + 我欠別人 (先收) 未結清 → 計全額收入', async () => {
        const records = [
            {
                id: 1,
                type: 'income',
                category: 'bonus',
                amount: 3000,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'payable', settled: false, originalAmount: 3000 },
        ])
        await manager.init()
        // 未結清，先收計收入
        expect(container.querySelector('#total-income').textContent).toBe(
            '$3,000'
        )
    })

    it('收入 + 我欠別人 (先收) 已結清 → 不計收入', async () => {
        const records = [
            {
                id: 1,
                type: 'income',
                category: 'bonus',
                amount: 3000,
                date: '2026-06-15',
                description: '',
                debtId: 1,
                amortizationId: null,
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        dataService.getDebts.mockResolvedValueOnce([
            { id: 1, type: 'payable', settled: true, originalAmount: 3000 },
        ])
        await manager.init()
        // 已結清（還回去了），不計收入
        expect(container.querySelector('#total-income').textContent).toBe(
            '$0'
        )
    })
})

describe('RecordsListManager - 群組標頭排版與折疊展開', () => {
    let container, dataService, categoryManager, manager

    beforeEach(() => {
        sessionStorage.clear()
        container = createDOMContainer()
        dataService = createMockDataService()
        dataService.getAllGroupMeta = vi.fn().mockResolvedValue([
            { id: 'g-trip', name: '花蓮三天兩夜', settled: false },
        ])
        categoryManager = {
            getCategories: vi.fn().mockReturnValue([]),
            getCategoryById: vi.fn().mockReturnValue({ name: '測試類別', icon: 'fa-utensils' }),
        }
        manager = new RecordsListManager(
            dataService,
            categoryManager,
            container
        )
    })

    afterEach(() => {
        manager.destroy()
    })

    it('群組紀錄正確渲染為群組區塊，包含標頭、筆數與折疊箭頭', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'transport',
                amount: 1200,
                date: '2026-06-15',
                groupId: 'g-trip',
                description: '火車票',
            },
            {
                id: 2,
                type: 'expense',
                category: 'food',
                amount: 800,
                date: '2026-06-15',
                groupId: 'g-trip',
                description: '晚餐',
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        await manager.init()

        const groupBlock = container.querySelector('.group-block[data-group-id="g-trip"]')
        expect(groupBlock).not.toBeNull()

        const header = groupBlock.querySelector('.group-header')
        expect(header).not.toBeNull()
        expect(header.textContent).toContain('花蓮三天兩夜')
        expect(header.textContent).toContain('(2筆)')
        expect(header.textContent).toContain('支出 $2,000')

        // 驗證群組內兩組 chevron（手機版與桌面版）
        const chevrons = header.querySelectorAll('.group-chevron')
        expect(chevrons.length).toBe(2)
    })

    it('點擊群組標頭可正常收合與展開，並同步更新所有箭頭旋轉樣式', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'food',
                amount: 500,
                date: '2026-06-15',
                groupId: 'g-trip',
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        await manager.init()

        const groupBlock = container.querySelector('.group-block[data-group-id="g-trip"]')
        const header = groupBlock.querySelector('.group-header')
        const body = groupBlock.querySelector('.group-body')
        const chevrons = header.querySelectorAll('.group-chevron')

        // 初始狀態：未折疊
        expect(body.classList.contains('hidden')).toBe(false)
        chevrons.forEach(c => expect(c.style.transform).toBe('rotate(180deg)'))

        // 點擊第一次：折疊收起
        header.click()
        expect(body.classList.contains('hidden')).toBe(true)
        chevrons.forEach(c => expect(c.style.transform).toBe(''))

        // 點擊第二次：重新展開
        header.click()
        expect(body.classList.contains('hidden')).toBe(false)
        chevrons.forEach(c => expect(c.style.transform).toBe('rotate(180deg)'))
    })
})

describe('RecordsListManager - 類別與帳戶篩選彈窗滑入動畫', () => {
    let container, dataService, categoryManager, manager

    beforeEach(async () => {
        sessionStorage.clear()
        container = createDOMContainer()
        dataService = createMockDataService()
        categoryManager = {
            getCategories: vi.fn().mockReturnValue([]),
            getCategoryById: vi.fn((type, id) => ({ id, name: `分類_${id}` })),
        }
        manager = new RecordsListManager(
            dataService,
            categoryManager,
            container
        )
        dataService.getAccounts.mockResolvedValue([
            { id: 1, name: '現金' },
            { id: 2, name: '銀行卡' },
        ])
        dataService.getRecords.mockResolvedValue([
            { id: 101, type: 'expense', category: 'food', amount: 100, date: '2026-06-15' },
        ])
        await manager.init()
    })

    afterEach(() => {
        manager.destroy()
    })

    it('點擊類別篩選按鈕時，彈窗與內容應具備 animate-fade-in 與 animate-slide-up 動畫', () => {
        container.querySelector('#records-category-filter-btn').click()
        const modal = container.querySelector('#category-filter-modal')
        expect(modal).not.toBeNull()
        expect(modal.classList.contains('animate-fade-in')).toBe(true)

        const card = modal.querySelector('.animate-slide-up')
        expect(card).not.toBeNull()

        // 點擊關閉按鈕，彈窗應被清除
        modal.querySelector('#close-cat-modal').click()
        expect(container.querySelector('#category-filter-modal')).toBeNull()
    })

    it('點擊帳戶篩選按鈕時，彈窗與內容應具備 animate-fade-in 與 animate-slide-up 動畫', () => {
        manager.showAccountFilterModal()
        const modal = container.querySelector('#account-filter-modal')
        expect(modal).not.toBeNull()
        expect(modal.classList.contains('animate-fade-in')).toBe(true)

        const card = modal.querySelector('.animate-slide-up')
        expect(card).not.toBeNull()

        // 點擊關閉按鈕，彈窗應被清除
        modal.querySelector('#close-acc-modal').click()
        expect(container.querySelector('#account-filter-modal')).toBeNull()
    })

    it('類別篩選彈窗：在「全部」檢視下分開呈現支出類別與收入類別，其他收入與其他支出金額不互抵', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'another',
                amount: 10350,
                date: '2026-05-10',
                description: '農會',
            },
            {
                id: 2,
                type: 'income',
                category: 'another',
                amount: 5000,
                date: '2026-05-15',
                description: '二手拍賣',
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        categoryManager.getCategoryById.mockImplementation((type, id) => {
            if (id === 'another') return { id: 'another', name: '其他' }
            return null
        })
        await manager.init()

        // 點擊開啟類別篩選彈窗
        manager.showCategoryFilterModal()
        const modal = container.querySelector('#category-filter-modal')
        expect(modal).not.toBeNull()

        // 應有支出類別與收入類別分組標籤
        expect(modal.textContent).toContain('支出類別')
        expect(modal.textContent).toContain('收入類別')

        // 金額應獨立呈現：支出 -$10,350，收入 +$5,000，不可互抵為 -$5,350
        expect(modal.textContent).toContain('$10,350')
        expect(modal.textContent).toContain('$5,000')
        expect(modal.textContent).not.toContain('$5,350')

        // 檢查兩個 checkbox 的 catKey
        const expenseCheckbox = modal.querySelector('input[data-cat-key="expense:another"]')
        const incomeCheckbox = modal.querySelector('input[data-cat-key="income:another"]')
        expect(expenseCheckbox).not.toBeNull()
        expect(incomeCheckbox).not.toBeNull()
    })

    it('類別篩選彈窗：單獨勾選「其他 (支出)」僅保留支出記錄，排除「其他收入」', async () => {
        const records = [
            {
                id: 1,
                type: 'expense',
                category: 'another',
                amount: 10350,
                date: '2026-05-10',
                description: '農會',
            },
            {
                id: 2,
                type: 'income',
                category: 'another',
                amount: 5000,
                date: '2026-05-15',
                description: '二手拍賣',
            },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        categoryManager.getCategoryById.mockImplementation((type, id) => {
            if (id === 'another') return { id: 'another', name: '其他' }
            return null
        })
        await manager.init()

        manager.showCategoryFilterModal()
        const modal = container.querySelector('#category-filter-modal')
        const expenseCheckbox = modal.querySelector('input[data-cat-key="expense:another"]')
        const incomeCheckbox = modal.querySelector('input[data-cat-key="income:another"]')

        // 僅勾選支出
        expenseCheckbox.checked = true
        incomeCheckbox.checked = false

        modal.querySelector('#apply-cat-filter').click()

        // 驗證 filters.categories 包含 expense:another
        expect(manager.filters.categories.has('expense:another')).toBe(true)
        expect(manager.filters.categories.has('income:another')).toBe(false)

        // 驗證頂部卡片：支出 $10,350，收入 $0
        expect(container.querySelector('#total-expense').textContent).toBe('$10,350')
        expect(container.querySelector('#total-income').textContent).toBe('$0')
        expect(container.querySelector('#record-count').textContent).toBe('1')
    })

    it('類別篩選彈窗：全選/取消全選按鈕可批次切換所有 checkbox', async () => {
        const records = [
            { id: 1, type: 'expense', category: 'food', amount: 100, date: '2026-05-01' },
            { id: 2, type: 'income', category: 'salary', amount: 50000, date: '2026-05-01' },
        ]
        dataService.getRecords.mockResolvedValueOnce(records)
        categoryManager.getCategoryById.mockImplementation((type, id) => {
            if (id === 'food') return { id: 'food', name: '飲食' }
            if (id === 'salary') return { id: 'salary', name: '薪水' }
            return null
        })
        await manager.init()

        manager.showCategoryFilterModal()
        const modal = container.querySelector('#category-filter-modal')
        const toggleBtn = modal.querySelector('#toggle-all-cat-btn')
        expect(toggleBtn).not.toBeNull()

        // 初始狀態無核取，點擊全選
        toggleBtn.click()
        const checkboxes = modal.querySelectorAll('input[type="checkbox"]')
        checkboxes.forEach(cb => expect(cb.checked).toBe(true))

        // 再次點擊取消全選
        toggleBtn.click()
        checkboxes.forEach(cb => expect(cb.checked).toBe(false))
    })
})

