import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AddPage } from '../../src/js/pages/addPage.js'

describe('AddPage - 面板獨立開啟與互斥空值安全防護', () => {
    let app, addPage, container

    beforeEach(() => {
        container = document.createElement('div')
        container.id = 'app-container'
        document.body.innerHTML = ''
        document.body.appendChild(container)

        app = {
            appContainer: container,
            aiService: {},
            updateNavAddIcon: vi.fn(),
            dataService: {
                getSetting: vi.fn(),
                getContacts: vi.fn().mockResolvedValue([
                    { id: 1, name: '小明' },
                    { id: 2, name: '小美' },
                ]),
                getAccounts: vi.fn().mockResolvedValue([
                    { id: 1, name: '現金', type: 'cash', color: '#10b981' },
                ]),
                getCategories: vi.fn().mockResolvedValue([]),
                getRecords: vi.fn().mockResolvedValue([]),
                getDebt: vi.fn().mockResolvedValue(null),
                getAmortization: vi.fn().mockResolvedValue(null),
                getAllGroupMeta: vi.fn().mockResolvedValue([]),
                getGroups: vi.fn().mockResolvedValue([]),
                addContact: vi.fn().mockResolvedValue(3),
            },
            categoryManager: {
                getCategories: vi.fn().mockReturnValue([
                    { id: 'food', name: '餐飲', icon: 'fa-utensils', type: 'expense', color: '#10b981' },
                ]),
                getCustomCategories: vi.fn().mockReturnValue([]),
                getAllCategories: vi.fn().mockReturnValue([
                    { id: 'food', name: '餐飲', icon: 'fa-utensils', type: 'expense', color: '#10b981' },
                ]),
                getCategoryById: vi.fn().mockReturnValue({
                    id: 'food',
                    name: '餐飲',
                    icon: 'fa-utensils',
                    type: 'expense',
                    color: '#10b981',
                }),
            },
            ledgerManager: {
                getActiveLedger: vi.fn().mockReturnValue({ id: 1, name: '預設帳本' }),
                getAllLedgers: vi.fn().mockReturnValue([{ id: 1 }]),
            },
            groupManager: {
                createGroup: vi.fn().mockResolvedValue('g-new'),
            },
            debtManager: {},
            quickSelectManager: {
                render: vi.fn(),
            },
        }

        addPage = new AddPage(app)
    })

    it('只開啟欠款功能時（分期與群組關閉），點擊欠款按鈕能正常開啟欠款面板且不拋出 TypeError', async () => {
        app.dataService.getSetting.mockImplementation(async key => {
            if (key === 'debtManagementEnabled') return { value: true }
            if (key === 'groupManagementEnabled') return { value: false }
            if (key === 'amortizationEnabled') return { value: false }
            if (key === 'calculatorModeEnabled') return { value: true }
            return null
        })

        const params = new URLSearchParams()
        await addPage.render(params)

        const toggleDebtBtn = container.querySelector('#toggle-debt-btn')
        const debtPanel = container.querySelector('#debt-panel')
        const toggleInstallmentBtn = container.querySelector('#toggle-installment-btn')
        const toggleGroupBtn = container.querySelector('#toggle-group-btn')

        // 驗證只有欠款按鈕被渲染
        expect(toggleDebtBtn).not.toBeNull()
        expect(toggleInstallmentBtn).toBeNull()
        expect(toggleGroupBtn).toBeNull()

        // 預設面板應為隱藏
        expect(debtPanel.classList.contains('hidden')).toBe(true)

        // 點擊欠款按鈕：應成功展開欠款面板，不因分期/群組按鈕為 null 而崩潰
        expect(() => {
            toggleDebtBtn.click()
        }).not.toThrow()

        expect(debtPanel.classList.contains('hidden')).toBe(false)
        expect(app.dataService.getContacts).toHaveBeenCalled()
    })

    it('只開啟分期功能時（欠款與群組關閉），點擊分期按鈕能正常開啟分期面板且不拋錯', async () => {
        app.dataService.getSetting.mockImplementation(async key => {
            if (key === 'debtManagementEnabled') return { value: false }
            if (key === 'groupManagementEnabled') return { value: false }
            if (key === 'amortizationEnabled') return { value: true }
            if (key === 'calculatorModeEnabled') return { value: true }
            return null
        })

        const params = new URLSearchParams()
        await addPage.render(params)

        const toggleDebtBtn = container.querySelector('#toggle-debt-btn')
        const toggleInstallmentBtn = container.querySelector('#toggle-installment-btn')
        const installmentPanel = container.querySelector('#installment-panel')

        expect(toggleDebtBtn).toBeNull()
        expect(toggleInstallmentBtn).not.toBeNull()
        expect(installmentPanel.classList.contains('hidden')).toBe(true)

        expect(() => {
            toggleInstallmentBtn.click()
        }).not.toThrow()

        expect(installmentPanel.classList.contains('hidden')).toBe(false)
    })

    it('只開啟群組功能時（欠款與分期關閉），點擊群組按鈕能正常開啟群組面板且不拋錯', async () => {
        app.dataService.getSetting.mockImplementation(async key => {
            if (key === 'debtManagementEnabled') return { value: false }
            if (key === 'groupManagementEnabled') return { value: true }
            if (key === 'amortizationEnabled') return { value: false }
            if (key === 'calculatorModeEnabled') return { value: true }
            return null
        })

        const params = new URLSearchParams()
        await addPage.render(params)

        const toggleGroupBtn = container.querySelector('#toggle-group-btn')
        const groupPanel = container.querySelector('#group-panel')

        expect(toggleGroupBtn).not.toBeNull()
        expect(groupPanel.classList.contains('hidden')).toBe(true)

        expect(() => {
            toggleGroupBtn.click()
        }).not.toThrow()

        expect(groupPanel.classList.contains('hidden')).toBe(false)
    })

    it('欠款與分期同時開啟時，點擊欠款按鈕能正確互斥收合分期面板', async () => {
        app.dataService.getSetting.mockImplementation(async key => {
            if (key === 'debtManagementEnabled') return { value: true }
            if (key === 'groupManagementEnabled') return { value: false }
            if (key === 'amortizationEnabled') return { value: true }
            if (key === 'calculatorModeEnabled') return { value: true }
            return null
        })

        const params = new URLSearchParams()
        await addPage.render(params)

        const toggleDebtBtn = container.querySelector('#toggle-debt-btn')
        const toggleInstallmentBtn = container.querySelector('#toggle-installment-btn')
        const debtPanel = container.querySelector('#debt-panel')
        const installmentPanel = container.querySelector('#installment-panel')

        // 先開啟分期面板
        toggleInstallmentBtn.click()
        expect(installmentPanel.classList.contains('hidden')).toBe(false)

        // 點擊欠款按鈕：分期面板應自動關閉，欠款面板應開啟
        toggleDebtBtn.click()
        expect(installmentPanel.classList.contains('hidden')).toBe(true)
        expect(debtPanel.classList.contains('hidden')).toBe(false)

        // 再點擊分期按鈕：欠款面板應自動關閉，分期面板應開啟
        toggleInstallmentBtn.click()
        expect(debtPanel.classList.contains('hidden')).toBe(true)
        expect(installmentPanel.classList.contains('hidden')).toBe(false)
    })

    it('進入編輯模式後離開再二次進入（及未呼叫 destroy 直接重渲染）皆不應拋錯', async () => {
        app.dataService.getRecords.mockResolvedValue([
            {
                id: 101,
                type: 'expense',
                category: 'food',
                amount: 250,
                date: '2026-12-04',
                description: '測試午餐',
            },
        ])
        app.dataService.getSetting.mockImplementation(async key => {
            if (key === 'calculatorModeEnabled') return { value: true }
            return null
        })

        // 第一次進入明細編輯頁
        await addPage.render(new URLSearchParams('id=101'))
        expect(container.querySelector('#add-amount-display').textContent).toBe(
            '$250'
        )
        expect(container.querySelector('#keypad-grid').style.display).toBe(
            'grid'
        )

        // 模擬返回明細頁時 Router 呼叫 destroy()
        expect(() => addPage.destroy()).not.toThrow()

        // 第二次點擊明細項目進入編輯頁
        await addPage.render(new URLSearchParams('id=101'))
        expect(container.querySelector('#add-amount-display').textContent).toBe(
            '$250'
        )
        expect(container.querySelector('#keypad-grid').style.display).toBe(
            'grid'
        )
        expect(
            container.querySelectorAll('#add-category-grid .category-button')
                .length
        ).toBeGreaterThan(0)

        // 不經 destroy 直接再次 render（例如部分還款後重整頁面）也不應拋錯
        await expect(
            addPage.render(new URLSearchParams('id=101'))
        ).resolves.toBeUndefined()
    })

    it('欠款改為 Modal：選取聯絡人並關閉後，按鈕保留 active 狀態與摘要標籤，並支援一鍵取消', async () => {
        app.dataService.getSetting.mockImplementation(async key => {
            if (key === 'debtManagementEnabled') return { value: true }
            if (key === 'groupManagementEnabled') return { value: true }
            if (key === 'amortizationEnabled') return { value: false }
            if (key === 'calculatorModeEnabled') return { value: true }
            return null
        })

        await addPage.render(new URLSearchParams())

        const toggleDebtBtn = container.querySelector('#toggle-debt-btn')
        const debtPanel = container.querySelector('#debt-panel')
        expect(debtPanel.classList.contains('fixed')).toBe(true)

        // 開啟欠款 Modal
        toggleDebtBtn.click()
        await new Promise(r => setTimeout(r, 0))
        expect(debtPanel.classList.contains('hidden')).toBe(false)

        // 點選聯絡人「小明」並切換為「我欠別人」
        const payableBtn = container.querySelector('#debt-type-payable-add')
        payableBtn.click()
        const contactPill = container.querySelector('.debt-contact-pill[data-contact-id="1"]')
        expect(contactPill).not.toBeNull()
        contactPill.click()

        // 點擊「完成」關閉 Modal：應保留 active 狀態與頂部摘要標籤
        container.querySelector('#confirm-debt-modal-btn').click()
        expect(debtPanel.classList.contains('hidden')).toBe(true)
        expect(toggleDebtBtn.getAttribute('aria-pressed')).toBe('true')
        expect(toggleDebtBtn.classList.contains('bg-orange-500/15')).toBe(true)
        expect(container.querySelector('#debt-btn-dot').classList.contains('hidden')).toBe(false)

        const tagsBar = container.querySelector('#add-active-tags-bar')
        expect(tagsBar.classList.contains('hidden')).toBe(false)
        expect(tagsBar.textContent).toContain('我欠別人')
        expect(tagsBar.textContent).toContain('小明')

        // 點擊摘要標籤可重新打開欠款 Modal
        container.querySelector('#edit-active-debt-chip').click()
        await new Promise(r => setTimeout(r, 0))
        expect(debtPanel.classList.contains('hidden')).toBe(false)
        container.querySelector('#close-debt-panel').click()
        expect(debtPanel.classList.contains('hidden')).toBe(true)

        // 點擊摘要標籤上的「×」可直接取消欠款標記並移除 active 狀態
        container.querySelector('#quick-clear-debt-chip').click()
        expect(toggleDebtBtn.getAttribute('aria-pressed')).toBe('false')
        expect(toggleDebtBtn.classList.contains('bg-orange-500/15')).toBe(false)
        expect(tagsBar.classList.contains('hidden')).toBe(true)
    })

    it('群組改為 Modal：選取群組自動套用關閉，保留 active 狀態與摘要標籤，且可直觀取消關聯', async () => {
        app.dataService.getGroups.mockResolvedValue([
            { id: 'g1', name: '日本旅遊', settled: false, netAmount: -1200, recordCount: 2, dateTo: '2026-12-20' },
            { id: 'g2', name: '舊聚餐', settled: true, netAmount: 0, recordCount: 3, dateTo: '2026-10-01' },
        ])
        app.dataService.getSetting.mockImplementation(async key => {
            if (key === 'debtManagementEnabled') return { value: false }
            if (key === 'groupManagementEnabled') return { value: true }
            if (key === 'amortizationEnabled') return { value: false }
            if (key === 'calculatorModeEnabled') return { value: true }
            return null
        })

        await addPage.render(new URLSearchParams())

        const toggleGroupBtn = container.querySelector('#toggle-group-btn')
        const groupPanel = container.querySelector('#group-panel')
        expect(groupPanel.classList.contains('fixed')).toBe(true)

        // 開啟群組 Modal
        toggleGroupBtn.click()
        await new Promise(r => setTimeout(r, 0))
        expect(groupPanel.classList.contains('hidden')).toBe(false)

        // 點選「日本旅遊」→ 自動套用並關閉 Modal
        const groupOption = container.querySelector('.group-option-item[data-group-id="g1"]')
        expect(groupOption).not.toBeNull()
        groupOption.click()

        expect(groupPanel.classList.contains('hidden')).toBe(true)
        expect(toggleGroupBtn.getAttribute('aria-pressed')).toBe('true')
        expect(toggleGroupBtn.classList.contains('bg-emerald-500/15')).toBe(true)
        expect(container.querySelector('#group-btn-dot').classList.contains('hidden')).toBe(false)

        const tagsBar = container.querySelector('#add-active-tags-bar')
        expect(tagsBar.classList.contains('hidden')).toBe(false)
        expect(tagsBar.textContent).toContain('日本旅遊')

        // 透過 Modal 內部的「取消關聯」按鈕清除
        container.querySelector('#edit-active-group-chip').click()
        await new Promise(r => setTimeout(r, 0))
        expect(groupPanel.classList.contains('hidden')).toBe(false)
        container.querySelector('#clear-group-modal-btn').click()

        expect(groupPanel.classList.contains('hidden')).toBe(true)
        expect(toggleGroupBtn.getAttribute('aria-pressed')).toBe('false')
        expect(tagsBar.classList.contains('hidden')).toBe(true)
    })

    it('欠款與群組 Modal 掛載於 #add-page-wrapper 之外（不被 z-40 底部工具列遮擋），開啟時套用漸變與滑動動畫', async () => {
        app.dataService.getGroups.mockResolvedValue([
            { id: 'g1', name: '日本旅遊', settled: false, netAmount: -1200, recordCount: 2, dateTo: '2026-12-20' },
        ])
        app.dataService.getSetting.mockImplementation(async key => {
            if (key === 'debtManagementEnabled') return { value: true }
            if (key === 'groupManagementEnabled') return { value: true }
            if (key === 'amortizationEnabled') return { value: false }
            if (key === 'calculatorModeEnabled') return { value: true }
            return null
        })

        await addPage.render(new URLSearchParams())

        const wrapper = container.querySelector('#add-page-wrapper')
        const debtPanel = container.querySelector('#debt-panel')
        const groupPanel = container.querySelector('#group-panel')

        // 不應被包在 #add-page-wrapper (z-20) 裡，避免被 #bottom-nav (z-40) 遮住底部按鈕
        expect(wrapper.contains(debtPanel)).toBe(false)
        expect(wrapper.contains(groupPanel)).toBe(false)
        expect(debtPanel.classList.contains('z-50')).toBe(true)
        expect(groupPanel.classList.contains('z-50')).toBe(true)
        expect(debtPanel.querySelector('.modal-safe-bottom')).not.toBeNull()
        expect(groupPanel.querySelector('.modal-safe-bottom')).not.toBeNull()

        // 開啟欠款 Modal：應套用 animate-fade-in 與 animate-slide-up
        container.querySelector('#toggle-debt-btn').click()
        await new Promise(r => setTimeout(r, 0))
        expect(debtPanel.classList.contains('animate-fade-in')).toBe(true)
        expect(
            debtPanel
                .querySelector('.add-modal-sheet')
                .classList.contains('animate-slide-up')
        ).toBe(true)
        container.querySelector('#close-debt-panel').click()
        expect(debtPanel.classList.contains('hidden')).toBe(true)

        // 開啟群組 Modal：應套用 animate-fade-in 與 animate-slide-up
        container.querySelector('#toggle-group-btn').click()
        await new Promise(r => setTimeout(r, 0))
        expect(groupPanel.classList.contains('animate-fade-in')).toBe(true)
        expect(
            groupPanel
                .querySelector('.add-modal-sheet')
                .classList.contains('animate-slide-up')
        ).toBe(true)
    })
})
