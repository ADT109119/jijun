import { describe, it, expect, vi, beforeEach } from 'vitest'
import { HomePage } from '../../src/js/pages/homePage.js'

describe('HomePage - loadGroupBalance Widget', () => {
    let app, homePage, container, groupBalanceContainer

    beforeEach(() => {
        container = document.createElement('div')
        document.body.innerHTML = ''
        document.body.appendChild(container)

        groupBalanceContainer = document.createElement('div')
        groupBalanceContainer.id = 'group-balance-container'
        container.appendChild(groupBalanceContainer)

        app = {
            appContainer: container,
            dataService: {
                getSetting: vi.fn(),
                getGroups: vi.fn(),
            },
            ledgerManager: {
                getActiveLedger: vi.fn().mockReturnValue({ id: 1, name: '預設' }),
                getAllLedgers: vi.fn().mockReturnValue([{ id: 1 }]),
            },
        }

        homePage = new HomePage(app)
    })

    it('功能開關皆關閉時，清空容器不顯示任何群組', async () => {
        app.dataService.getSetting.mockImplementation(async key => {
            if (key === 'debtManagementEnabled') return { value: false }
            if (key === 'groupManagementEnabled') return { value: false }
            return null
        })

        await homePage.loadGroupBalance()
        expect(groupBalanceContainer.innerHTML).toBe('')
    })

    it('無任何未結清群組時，清空容器', async () => {
        app.dataService.getSetting.mockResolvedValue({ value: true })
        app.dataService.getGroups.mockResolvedValue([
            { id: 'g1', name: '已結清群組', settled: true, netAmount: 0 },
        ])

        await homePage.loadGroupBalance()
        expect(groupBalanceContainer.innerHTML).toBe('')
    })

    it('只有 1 個未結清群組時，正常顯示總覽橫幅與該群組明細卡片', async () => {
        app.dataService.getSetting.mockResolvedValue({ value: true })
        app.dataService.getGroups.mockResolvedValue([
            {
                id: 'g-one',
                name: '出差專案',
                settled: false,
                netAmount: -2500,
                recordCount: 3,
                dateFrom: '2026-08-10',
                dateTo: '2026-08-12',
            },
        ])

        await homePage.loadGroupBalance()
        expect(groupBalanceContainer.innerHTML).not.toBe('')
        expect(groupBalanceContainer.textContent).toContain('出差專案')
        expect(groupBalanceContainer.textContent).toContain('3筆')
        expect(groupBalanceContainer.textContent).toContain('2026-08-10 ~ 2026-08-12')
        expect(groupBalanceContainer.textContent).toContain('$2,500')
        expect(groupBalanceContainer.textContent).toContain('1 筆 · 點擊管理')
    })

    it('超過 5 個未結清群組時，最多切片展示前 5 筆', async () => {
        app.dataService.getSetting.mockResolvedValue({ value: true })
        const mockGroups = Array.from({ length: 8 }, (_, i) => ({
            id: `g-${i + 1}`,
            name: `測試群組 ${i + 1}`,
            settled: false,
            netAmount: (i + 1) * 100,
            recordCount: 2,
            dateFrom: '2026-08-01',
            dateTo: '2026-08-05',
        }))
        app.dataService.getGroups.mockResolvedValue(mockGroups)

        await homePage.loadGroupBalance()
        expect(groupBalanceContainer.textContent).toContain('8 筆 · 點擊管理')
        // 前 5 筆有出現
        expect(groupBalanceContainer.textContent).toContain('測試群組 1')
        expect(groupBalanceContainer.textContent).toContain('測試群組 5')
        // 第 6 筆被 slice(0, 5) 排除
        expect(groupBalanceContainer.textContent).not.toContain('測試群組 6')
    })

    it('對含有特殊字元的群組名稱進行 XSS escapeHTML 防護', async () => {
        app.dataService.getSetting.mockResolvedValue({ value: true })
        app.dataService.getGroups.mockResolvedValue([
            {
                id: 'g-xss',
                name: '<img src=x onerror=alert(1)>惡意群組',
                settled: false,
                netAmount: 500,
                recordCount: 1,
            },
        ])

        await homePage.loadGroupBalance()
        expect(groupBalanceContainer.innerHTML).toContain('&lt;img src=x onerror=alert(1)&gt;惡意群組')
        expect(groupBalanceContainer.innerHTML).not.toContain('<img src=x')
    })
})

describe('HomePage - loadBudgetWidget 與首頁月份切換連動', () => {
    let app, homePage, container, budgetContainer, monthDisplay

    beforeEach(() => {
        container = document.createElement('div')
        document.body.innerHTML = ''
        document.body.appendChild(container)

        budgetContainer = document.createElement('div')
        budgetContainer.id = 'budget-widget-container'
        container.appendChild(budgetContainer)

        monthDisplay = document.createElement('span')
        monthDisplay.id = 'home-month-display'
        monthDisplay.textContent = '2026 / 11'
        container.appendChild(monthDisplay)

        const balanceEl = document.createElement('div')
        balanceEl.id = 'home-balance'
        container.appendChild(balanceEl)

        const incomeEl = document.createElement('div')
        incomeEl.id = 'home-income'
        container.appendChild(incomeEl)

        const expenseEl = document.createElement('div')
        expenseEl.id = 'home-expense'
        container.appendChild(expenseEl)

        const recentContainer = document.createElement('div')
        recentContainer.id = 'recent-records-container'
        container.appendChild(recentContainer)

        app = {
            appContainer: container,
            dataService: {
                getSetting: vi.fn().mockResolvedValue({ value: true }),
                getGroups: vi.fn().mockResolvedValue([]),
                getStatistics: vi.fn().mockResolvedValue({
                    totalIncome: 10000,
                    totalExpense: 4000,
                    expenseByCategory: {},
                }),
                getRecords: vi.fn().mockResolvedValue([]),
            },
            ledgerManager: {
                getActiveLedger: vi.fn().mockReturnValue({ id: 1, name: '預設' }),
                getAllLedgers: vi.fn().mockReturnValue([{ id: 1 }]),
            },
            budgetManager: {
                renderBudgetWidget: vi.fn().mockResolvedValue('<div id="rendered-budget">預算內容</div>'),
                showBudgetModal: vi.fn(),
            },
        }

        homePage = new HomePage(app)
    })

    it('loadBudgetWidget 預設自 home-month-display 取得月份並傳給 renderBudgetWidget', async () => {
        monthDisplay.textContent = '2026 / 10'
        await homePage.loadBudgetWidget()

        expect(app.budgetManager.renderBudgetWidget).toHaveBeenCalledWith('2026-10')
        expect(budgetContainer.innerHTML).toContain('預算內容')
    })

    it('loadBudgetWidget 可明確傳入 targetMonth', async () => {
        await homePage.loadBudgetWidget('2026-12')

        expect(app.budgetManager.renderBudgetWidget).toHaveBeenCalledWith('2026-12')
    })

    it('loadHomePageData 切換月份時，連動傳遞月份至 loadBudgetWidget', async () => {
        const spy = vi.spyOn(homePage, 'loadBudgetWidget')
        await homePage.loadHomePageData('2026-05')

        expect(spy).toHaveBeenCalledWith('2026-05')
    })

    it('destroy 應關閉預算彈窗與首頁掛載於 body 的彈窗', () => {
        app.budgetManager.closeBudgetModal = vi.fn()
        app.budgetManager.closeBudgetMonthPickerModal = vi.fn()

        const monthPicker = document.createElement('div')
        monthPicker.id = 'month-year-picker-modal'
        document.body.appendChild(monthPicker)

        const widgetModal = document.createElement('div')
        widgetModal.id = 'widget-order-modal'
        document.body.appendChild(widgetModal)

        homePage.destroy()

        expect(app.budgetManager.closeBudgetModal).toHaveBeenCalledTimes(1)
        expect(app.budgetManager.closeBudgetMonthPickerModal).toHaveBeenCalledTimes(1)
        expect(document.getElementById('month-year-picker-modal')).toBeNull()
        expect(document.getElementById('widget-order-modal')).toBeNull()
    })
})
