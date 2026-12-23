// ==================== Widget Deep Link & Safe Refresh 單元測試 ====================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../src/js/dataService.js', () => ({ default: vi.fn() }))
vi.mock('../../src/js/budgetManager.js', () => ({ BudgetManager: vi.fn() }))
vi.mock('../../src/js/categoryManager.js', () => ({ CategoryManager: vi.fn() }))
vi.mock('../../src/js/changelog.js', () => ({ ChangelogManager: vi.fn() }))
vi.mock('../../src/js/quickSelectManager.js', () => ({ QuickSelectManager: vi.fn() }))
vi.mock('../../src/js/debtManager.js', () => ({ DebtManager: vi.fn() }))
vi.mock('../../src/js/groupManager.js', () => ({ GroupManager: vi.fn() }))
vi.mock('../../src/js/ledgerManager.js', () => ({ LedgerManager: vi.fn() }))
vi.mock('../../src/js/pluginManager.js', () => ({ PluginManager: vi.fn() }))
vi.mock('../../src/js/syncService.js', () => ({ SyncService: vi.fn() }))
vi.mock('../../src/js/rewardService.js', () => ({ RewardService: vi.fn() }))
vi.mock('../../src/js/notificationService.js', () => ({ NotificationService: vi.fn() }))
vi.mock('../../src/js/themeManager.js', () => ({ ThemeManager: vi.fn() }))
vi.mock('../../src/js/aiService.js', () => ({ AIService: vi.fn() }))
vi.mock('../../src/js/router.js', () => ({ Router: vi.fn() }))
vi.mock('../../src/js/tourManager.js', () => ({ GuideManager: vi.fn() }))
vi.mock('../../src/js/accessGate.js', () => ({ ensureAccess: vi.fn() }))
vi.mock('../../src/js/widgetHelper.js', () => ({
    updateAndroidWidget: vi.fn(),
    syncPendingWidgetRecords: vi.fn(async () => 0),
}))

import { EasyAccountingApp } from '../../src/js/main.js'

describe('EasyAccountingApp - Widget Integration Fixes', () => {
    beforeEach(() => {
        document.body.innerHTML = ''
        window.location.hash = '#home'
    })

    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    describe('_refreshCurrentPageIfSafe', () => {
        it('在安全檢視頁（如 #home / #records）時重置 currentHash 並重新呼叫 router.handleRouteChange', async () => {
            const router = {
                currentHash: '#home',
                handleRouteChange: vi.fn(async () => {}),
            }
            window.location.hash = '#home'
            await EasyAccountingApp.prototype._refreshCurrentPageIfSafe.call({ router })
            expect(router.currentHash).toBeNull()
            expect(router.handleRouteChange).toHaveBeenCalledTimes(1)
        })

        it('在 #add 記帳表單頁不強制重繪，避免遺失使用者未儲存輸入', async () => {
            const router = {
                currentHash: '#add',
                handleRouteChange: vi.fn(async () => {}),
            }
            window.location.hash = '#add'
            await EasyAccountingApp.prototype._refreshCurrentPageIfSafe.call({ router })
            expect(router.currentHash).toBe('#add')
            expect(router.handleRouteChange).not.toHaveBeenCalled()
        })

        it('存在開啟中的彈窗（如帳本切換彈窗）時略過強制重繪', async () => {
            const popup = document.createElement('div')
            popup.id = 'ledger-switcher-popup'
            document.body.appendChild(popup)

            const router = {
                currentHash: '#home',
                handleRouteChange: vi.fn(async () => {}),
            }
            window.location.hash = '#home'
            await EasyAccountingApp.prototype._refreshCurrentPageIfSafe.call({ router })
            expect(router.handleRouteChange).not.toHaveBeenCalled()
        })
    })

    describe('autoSelectCategoryOnAddPage & consumePendingWidgetCategory', () => {
        it('若 #add 目前停在收入頁籤，點擊桌面支出捷徑會自動切回支出頁籤並選中對應分類', () => {
            let currentTab = 'income'
            let clickedCategory = null

            const expenseBtn = document.createElement('button')
            expenseBtn.id = 'add-type-expense'
            document.body.appendChild(expenseBtn)

            const grid = document.createElement('div')
            document.body.appendChild(grid)

            const renderButtons = () => {
                grid.innerHTML = ''
                const cats =
                    currentTab === 'expense'
                        ? [
                              { id: 'food', name: '飲食' },
                              { id: 'another', name: '其他' },
                          ]
                        : [
                              { id: 'salary', name: '薪水' },
                              { id: 'another', name: '其他' },
                          ]
                for (const c of cats) {
                    const b = document.createElement('button')
                    b.className = 'category-button'
                    b.dataset.categoryId = c.id
                    b.textContent = c.name
                    b.addEventListener('click', () => {
                        clickedCategory = `${currentTab}:${c.id}`
                    })
                    grid.appendChild(b)
                }
            }

            expenseBtn.addEventListener('click', () => {
                currentTab = 'expense'
                expenseBtn.classList.add('bg-wabi-expense')
                renderButtons()
            })

            renderButtons()

            const ctx = {
                pendingWidgetCategory: 'another',
                autoSelectCategoryOnAddPage:
                    EasyAccountingApp.prototype.autoSelectCategoryOnAddPage,
                consumePendingWidgetCategory:
                    EasyAccountingApp.prototype.consumePendingWidgetCategory,
            }

            ctx.consumePendingWidgetCategory()
            expect(currentTab).toBe('expense')
            expect(clickedCategory).toBe('expense:another')
            expect(ctx.pendingWidgetCategory).toBeNull()
        })

        it('舊版別名 transport 應自動對應至 traffic 分類', () => {
            let clicked = false
            const btn = document.createElement('button')
            btn.className = 'category-button'
            btn.dataset.categoryId = 'traffic'
            btn.textContent = '交通'
            btn.addEventListener('click', () => {
                clicked = true
            })
            document.body.appendChild(btn)

            const ok = EasyAccountingApp.prototype.autoSelectCategoryOnAddPage.call(
                {},
                'transport'
            )
            expect(ok).toBe(true)
            expect(clicked).toBe(true)
        })

        it('重複呼叫 consumePendingWidgetCategory 會取消前一個重試計時器，不累積並行輪詢', () => {
            vi.useFakeTimers()
            const ctx = {
                pendingWidgetCategory: 'nonexistent',
                autoSelectCategoryOnAddPage: vi.fn(() => false),
                consumePendingWidgetCategory:
                    EasyAccountingApp.prototype.consumePendingWidgetCategory,
            }
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

            ctx.consumePendingWidgetCategory()
            ctx.consumePendingWidgetCategory()
            vi.advanceTimersByTime(2000)

            // 第一次初始呼叫(1) + 第二次重設初始呼叫(1) + 15 次重試 = 17 次，而非 32 次
            expect(ctx.autoSelectCategoryOnAddPage).toHaveBeenCalledTimes(17)
            expect(ctx.pendingWidgetCategory).toBeNull()
            warnSpy.mockRestore()
        })
    })
})
