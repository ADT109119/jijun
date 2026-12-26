// 預算管理模組
import {
    formatCurrency,
    getDateRange,
    getMonthRange,
    showToast,
    escapeHTML,
    getSafeIconClass,
    safeJsonParse,
    roundMoney,
} from './utils.js'
import Sortable from 'sortablejs'

const DANGEROUS_BUDGET_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export class BudgetManager {
    constructor(dataService) {
        this.dataService = dataService
        this.currentBudget = 0
        this.categoryBudgets = {}
        this.categoryBudgetOrder = []
        this.excludedBudgetCategories = []
        // #AB4：月預算目前選擇的月份偏移（0 = 本月，1 = 下月，可選未來月份預覽）
        this.budgetMonthOffset = 0
        this._budgetSortable = null
        this._budgetFocusTimer = null
        this._onBudgetModalHashChange = null
        this._onMonthPickerHashChange = null
    }

    async loadBudget() {
        try {
            let ledgerSuffix = ''
            if (this.dataService && this.dataService.activeLedgerId) {
                ledgerSuffix = `_${this.dataService.activeLedgerId}`
            }

            // #BUDGET-KEY-H5：主帳本判定（lazy 快取，多處共用）。
            // 只有「主帳本」或「單帳本 legacy（無後綴）」才准許讀取無帳本後綴的
            // 全域預算來源；尚未設定過預算的非主帳本若撿到全域預算，
            // 使用者一回存檔就會把別的帳本的預算固化成自己的正式預算。
            let primaryLedgerCache = null
            const isPrimaryLedger = async () => {
                if (primaryLedgerCache !== null) return primaryLedgerCache
                let primary = ledgerSuffix === '' || ledgerSuffix === '_1'
                if (
                    !primary &&
                    this.dataService &&
                    typeof this.dataService.getLedgers === 'function'
                ) {
                    try {
                        const ledgers = await this.dataService.getLedgers()
                        if (
                            ledgers &&
                            ledgers.length > 0 &&
                            ledgers[0].id === this.dataService.activeLedgerId
                        ) {
                            primary = true
                        }
                    } catch (_) {
                        // 保守：帳本清單查詢失敗一律視為非主帳本，不做全域 fallback
                        primary = false
                    }
                }
                primaryLedgerCache = primary
                return primary
            }

            if (this.dataService) {
                let budgetSettings = await this.dataService.getSetting(
                    `budget_settings${ledgerSuffix}`
                )

                // Fallback for migration from single-ledger to multi-ledger
                if (!budgetSettings && ledgerSuffix !== '') {
                    if (await isPrimaryLedger()) {
                        budgetSettings =
                            await this.dataService.getSetting('budget_settings')
                    }
                }

                if (budgetSettings && budgetSettings.value) {
                    const {
                        monthlyBudget,
                        categoryBudgets,
                        categoryBudgetOrder,
                        excludedBudgetCategories,
                    } = budgetSettings.value
                    
                    const parsedBudget = parseFloat(monthlyBudget)
                    this.currentBudget = isNaN(parsedBudget) ? 0 : parsedBudget

                    const rawCategoryBudgets =
                        categoryBudgets && typeof categoryBudgets === 'object'
                            ? categoryBudgets
                            : {}
                    this.categoryBudgets = {}
                    for (const [catId, val] of Object.entries(rawCategoryBudgets)) {
                        if (DANGEROUS_BUDGET_KEYS.has(catId)) continue
                        const parsedVal = parseFloat(val)
                        this.categoryBudgets[catId] = isNaN(parsedVal) ? 0 : parsedVal
                    }

                    this.categoryBudgetOrder = Array.isArray(categoryBudgetOrder)
                        ? categoryBudgetOrder.filter(
                              id =>
                                  typeof id === 'string' &&
                                  !DANGEROUS_BUDGET_KEYS.has(id)
                          )
                        : Object.keys(this.categoryBudgets)

                    const rawExcluded = Array.isArray(excludedBudgetCategories)
                        ? excludedBudgetCategories.filter(
                              id =>
                                  typeof id === 'string' &&
                                  !DANGEROUS_BUDGET_KEYS.has(id)
                          )
                        : []
                    this.excludedBudgetCategories = [...new Set(rawExcluded)]

                    try {
                        localStorage.setItem(
                            `monthlyBudget${ledgerSuffix}`,
                            this.currentBudget.toString()
                        )
                        localStorage.setItem(
                            `categoryBudgets${ledgerSuffix}`,
                            JSON.stringify(this.categoryBudgets)
                        )
                        localStorage.setItem(
                            `categoryBudgetOrder${ledgerSuffix}`,
                            JSON.stringify(this.categoryBudgetOrder)
                        )
                        localStorage.setItem(
                            `excludedBudgetCategories${ledgerSuffix}`,
                            JSON.stringify(this.excludedBudgetCategories)
                        )
                    } catch (_) {}

                    return
                }
            }

            // Fallback to local storage (legacy or non-indexedDB)
            // #BUDGET-KEY-H5：非主帳本只准讀自己 `_<id>` 後綴的鍵；
            // 無後綴的全域 legacy 鍵是單帳本時代遺留，直接退回會讓新帳本
            // 繼承別的帳本的預算（存一次就固化成該帳本的正式預算）。
            const allowGlobalFallback = await isPrimaryLedger()
            const readBudgetItem = baseKey => {
                const own = localStorage.getItem(`${baseKey}${ledgerSuffix}`)
                if (own !== null) return own
                return allowGlobalFallback ? localStorage.getItem(baseKey) : null
            }

            const budget = readBudgetItem('monthlyBudget')
            const parsedBudget = budget ? parseFloat(budget) : 0
            this.currentBudget = isNaN(parsedBudget) ? 0 : parsedBudget

            const parseJsonField = (raw, fallback) => {
                if (!raw) return fallback
                try {
                    return safeJsonParse(raw) ?? fallback
                } catch (e) {
                    console.warn('解析本機預算設定欄位失敗，改用預設值:', e)
                    return fallback
                }
            }

            const categoryBudgetsRaw = readBudgetItem('categoryBudgets')
            const parsedCats = parseJsonField(categoryBudgetsRaw, {})
            this.categoryBudgets = {}
            if (parsedCats && typeof parsedCats === 'object' && !Array.isArray(parsedCats)) {
                for (const [catId, val] of Object.entries(parsedCats)) {
                    if (DANGEROUS_BUDGET_KEYS.has(catId)) continue
                    const parsedVal = parseFloat(val)
                    this.categoryBudgets[catId] = isNaN(parsedVal) ? 0 : parsedVal
                }
            }

            const categoryBudgetOrderRaw = readBudgetItem('categoryBudgetOrder')
            const parsedOrder = parseJsonField(categoryBudgetOrderRaw, null)
            this.categoryBudgetOrder = Array.isArray(parsedOrder)
                ? parsedOrder.filter(
                      id =>
                          typeof id === 'string' &&
                          !DANGEROUS_BUDGET_KEYS.has(id)
                  )
                : Object.keys(this.categoryBudgets)

            const excludedBudgetCategoriesRaw = readBudgetItem(
                'excludedBudgetCategories'
            )
            const parsedExcluded = parseJsonField(excludedBudgetCategoriesRaw, [])
            const rawExcluded = Array.isArray(parsedExcluded)
                ? parsedExcluded.filter(
                      id =>
                          typeof id === 'string' &&
                          !DANGEROUS_BUDGET_KEYS.has(id)
                  )
                : []
            this.excludedBudgetCategories = [...new Set(rawExcluded)]

            // Migrate from local storage to IndexedDB
            if (
                this.dataService &&
                (this.currentBudget > 0 ||
                    Object.keys(this.categoryBudgets).length > 0)
            ) {
                await this.saveBudget(
                    this.currentBudget,
                    this.categoryBudgets,
                    this.categoryBudgetOrder,
                    this.excludedBudgetCategories
                )
            }
        } catch (error) {
            console.error('載入預算失敗:', error)
            this.currentBudget = 0
            this.categoryBudgets = {}
            this.categoryBudgetOrder = []
            this.excludedBudgetCategories = []
        }
    }

    async saveBudget(
        amount,
        categoryBudgets = null,
        categoryBudgetOrder = null,
        excludedBudgetCategories = null,
        skipLog = false
    ) {
        try {
            const parsedAmount = parseFloat(amount)
            this.currentBudget = isNaN(parsedAmount) ? 0 : parsedAmount
            if (categoryBudgets !== null && typeof categoryBudgets === 'object') {
                this.categoryBudgets = {}
                for (const [catId, val] of Object.entries(categoryBudgets)) {
                    if (DANGEROUS_BUDGET_KEYS.has(catId)) continue
                    const parsedVal = parseFloat(val)
                    this.categoryBudgets[catId] = isNaN(parsedVal) ? 0 : parsedVal
                }
            }
            if (Array.isArray(categoryBudgetOrder)) {
                this.categoryBudgetOrder = categoryBudgetOrder.filter(
                    id =>
                        typeof id === 'string' && !DANGEROUS_BUDGET_KEYS.has(id)
                )
            }
            if (Array.isArray(excludedBudgetCategories)) {
                this.excludedBudgetCategories = [
                    ...new Set(
                        excludedBudgetCategories.filter(
                            id =>
                                typeof id === 'string' &&
                                !DANGEROUS_BUDGET_KEYS.has(id)
                        )
                    ),
                ]
            }

            let ledgerSuffix = ''
            if (this.dataService && this.dataService.activeLedgerId) {
                ledgerSuffix = `_${this.dataService.activeLedgerId}`
            }

            // Update local storage as a quick backup with try-catch wrapper
            try {
                localStorage.setItem(
                    `monthlyBudget${ledgerSuffix}`,
                    this.currentBudget.toString()
                )
                localStorage.setItem(
                    `categoryBudgets${ledgerSuffix}`,
                    JSON.stringify(this.categoryBudgets)
                )
                localStorage.setItem(
                    `categoryBudgetOrder${ledgerSuffix}`,
                    JSON.stringify(this.categoryBudgetOrder)
                )
                localStorage.setItem(
                    `excludedBudgetCategories${ledgerSuffix}`,
                    JSON.stringify(this.excludedBudgetCategories)
                )
            } catch (e) {
                console.warn('LocalStorage backup failed:', e)
            }

            if (this.dataService) {
                const payload = {
                    monthlyBudget: this.currentBudget,
                    categoryBudgets: this.categoryBudgets,
                    categoryBudgetOrder: this.categoryBudgetOrder,
                    excludedBudgetCategories: this.excludedBudgetCategories,
                }
                await this.dataService.saveSetting({
                    key: `budget_settings${ledgerSuffix}`,
                    value: payload,
                })

                if (!skipLog) {
                    this.dataService.logChange(
                        'update',
                        `budget_settings${ledgerSuffix}`,
                        'all',
                        payload
                    )
                }
            }
            return true
        } catch (error) {
            console.error('儲存預算失敗:', error)
            return false
        }
    }

    async getBudgetStatus(targetMonthOrOffset = 0) {
        let startDate, endDate, isPreview, monthLabel, offsetMonths
        const now = new Date()
        const currentYear = now.getFullYear()
        const currentMonth = now.getMonth() + 1
        const currentMonthStr = `${currentYear}-${String(currentMonth).padStart(2, '0')}`

        if (
            typeof targetMonthOrOffset === 'string' &&
            /^\d{4}-\d{2}$/.test(targetMonthOrOffset)
        ) {
            const [y, m] = targetMonthOrOffset.split('-').map(Number)
            const range = getMonthRange(y, m - 1)
            startDate = range.startDate
            endDate = range.endDate
            isPreview = targetMonthOrOffset > currentMonthStr
            monthLabel =
                targetMonthOrOffset === currentMonthStr ? '本月' : `${y}年${m}月`
            offsetMonths = (y - currentYear) * 12 + (m - currentMonth)
        } else {
            offsetMonths =
                typeof targetMonthOrOffset === 'number' ? targetMonthOrOffset : 0
            const dateRange = getDateRange('monthOffset', offsetMonths)
            startDate = dateRange.startDate
            endDate = dateRange.endDate
            isPreview = offsetMonths > 0
            if (offsetMonths === 0) {
                monthLabel = '本月'
            } else {
                const target = new Date(
                    currentYear,
                    currentMonth - 1 + offsetMonths,
                    1
                )
                monthLabel = `${target.getFullYear()}年${target.getMonth() + 1}月`
            }
        }

        // Budget should not include transfers, so offset them
        const stats = await this.dataService.getStatistics(
            startDate,
            endDate,
            null,
            true
        )

        // Subtract excluded categories from total spent (with de-duplication)
        let excludedAmount = 0
        const uniqueExcluded = new Set(this.excludedBudgetCategories)
        for (const catId of uniqueExcluded) {
            excludedAmount = roundMoney(
                excludedAmount + (stats.expenseByCategory[catId] || 0)
            )
        }
        const spent = roundMoney(
            Math.max(0, roundMoney(stats.totalExpense) - excludedAmount)
        )
        const remaining = roundMoney(Math.max(0, this.currentBudget - spent))
        const percentage =
            this.currentBudget > 0 ? (spent / this.currentBudget) * 100 : 0

        const categoryStatuses = []
        for (const [categoryId, budgetAmount] of Object.entries(
            this.categoryBudgets
        )) {
            if (budgetAmount <= 0) continue
            const catSpent = roundMoney(stats.expenseByCategory[categoryId] || 0)
            const catRemaining = roundMoney(Math.max(0, budgetAmount - catSpent))
            const catPercentage =
                budgetAmount > 0 ? (catSpent / budgetAmount) * 100 : 0
            
            const categoryManager = window.app && window.app.categoryManager
            const catObj = categoryManager
                ? categoryManager.getCategoryById('expense', categoryId)
                : null

            categoryStatuses.push({
                categoryId,
                name: catObj?.name || categoryId,
                // #SEC04：圖示在源頭即過白名單（渲染面另有防呆，雙重防護）
                icon: getSafeIconClass(catObj?.icon, 'fa-solid fa-circle-question'),
                budget: budgetAmount,
                spent: catSpent,
                remaining: catRemaining,
                percentage: Math.min(100, catPercentage),
                isOverBudget: catSpent > budgetAmount,
                isExcluded: this.excludedBudgetCategories.includes(categoryId),
            })
        }

        // Sort category statuses by custom order, otherwise fall back to percentage descending then alphabetical
        if (this.categoryBudgetOrder && this.categoryBudgetOrder.length > 0) {
            categoryStatuses.sort((a, b) => {
                let idxA = this.categoryBudgetOrder.indexOf(a.categoryId)
                let idxB = this.categoryBudgetOrder.indexOf(b.categoryId)
                if (idxA === -1) idxA = 999
                if (idxB === -1) idxB = 999
                if (idxA !== idxB) return idxA - idxB
                if (b.percentage !== a.percentage) return b.percentage - a.percentage
                return a.categoryId.localeCompare(b.categoryId)
            })
        } else {
            categoryStatuses.sort((a, b) => {
                if (b.percentage !== a.percentage) return b.percentage - a.percentage
                return a.categoryId.localeCompare(b.categoryId)
            })
        }

        return {
            budget: this.currentBudget,
            spent: spent,
            remaining: remaining,
            percentage: Math.min(100, percentage),
            isOverBudget: spent > this.currentBudget,
            categoryStatuses: categoryStatuses,
            offsetMonths: offsetMonths,
            isPreview: isPreview,
            monthLabel: monthLabel,
        }
    }

    renderBudgetWidget(targetMonthOrOffset) {
        let monthParam = targetMonthOrOffset
        if (monthParam === undefined || monthParam === null) {
            const homeMonthEl =
                typeof document !== 'undefined'
                    ? document.getElementById('home-month-display')
                    : null
            if (homeMonthEl && homeMonthEl.textContent) {
                const cleaned = homeMonthEl.textContent
                    .replace(/\s+/g, '')
                    .replace('/', '-')
                if (/^\d{4}-\d{2}$/.test(cleaned)) {
                    monthParam = cleaned
                }
            }
        }
        if (monthParam === undefined || monthParam === null) {
            monthParam = this.budgetMonthOffset || 0
        }

        return this.getBudgetStatus(monthParam).then(status => {
            const isOverBudget = status.isOverBudget
            const percentage = Math.min(100, status.percentage)
            let waterLevel = 100 - percentage
            if (percentage >= 100) {
                waterLevel = -15
            } else if (percentage <= 0) {
                waterLevel = 105
            }

            // 未來月份預覽提示（本月與過去月份不顯示）
            const previewHint = status.isPreview
                ? '<div class="text-xs text-wabi-text-secondary mt-1">尚未來臨的月份，實際支出將隨時間累積</div>'
                : ''

            const widgetHtml = `
        <div class="wabi-card p-5 mb-5">
          <div class="flex items-center justify-between mb-3">
            <h3 class="text-base font-bold text-wabi-primary">預算</h3>
            <button id="edit-budget-btn" class="text-xs font-medium text-wabi-primary bg-wabi-primary/10 hover:bg-wabi-primary/15 px-3 py-1 rounded-full transition-colors whitespace-nowrap shrink-0">
              ${status.budget > 0 ? '編輯' : '設定'}
            </button>
          </div>
          
          ${
              status.budget > 0
                  ? `
            <div class="budget-wave-container">
              <div class="budget-wave" style="top: ${waterLevel}%;"></div>
              <div class="budget-info">
                  <div class="text-wabi-text-secondary text-sm">${isOverBudget ? '超出預算' : '剩餘預算'}</div>
                  <div class="font-bold text-3xl ${isOverBudget ? 'text-wabi-expense' : 'text-wabi-primary'}">
                    ${isOverBudget ? '-' : ''}${formatCurrency(isOverBudget ? roundMoney(Math.abs(status.spent - status.budget)) : Math.abs(status.remaining))}
                  </div>
                  <div class="text-xs text-wabi mt-1">${formatCurrency(status.spent)} / ${formatCurrency(status.budget)}</div>
                  ${previewHint}
              </div>
            </div>
            ${
                isOverBudget
                    ? `
              <div class="mt-3 p-2 bg-wabi-expense/10 border border-wabi-expense/20 rounded text-center">
                <span class="text-wabi-expense text-sm">⚠️ 已超出全局預算 ${formatCurrency(status.spent - status.budget)}</span>
              </div>
            `
                    : ''
            }
            
            ${
                status.categoryStatuses && status.categoryStatuses.length > 0
                    ? `
              <div class="mt-4 pt-3 border-t border-wabi-border/50">
                <div class="text-sm font-medium text-wabi-text-secondary mb-2">分類預算</div>
                <div class="space-y-3">
                  ${status.categoryStatuses
                      .map(
                          catStat => `
                    <div class="category-budget-item ${catStat.isExcluded ? 'opacity-50' : ''}">
                      <div class="flex justify-between items-end mb-1">
                        <div class="flex items-center gap-1.5 min-w-0">
                          <i class="${getSafeIconClass(catStat.icon, 'fa-solid fa-circle-question')} text-wabi-text-secondary"></i>
                          <span class="text-sm text-wabi-text-primary truncate">${escapeHTML(catStat.name)}${catStat.isExcluded ? ' <span class="text-[0.65rem] text-wabi-text-secondary">(排除)</span>' : ''}</span>
                        </div>
                        <div class="text-right flex-shrink-0">
                          <div class="text-sm font-medium ${catStat.isOverBudget ? 'text-wabi-expense' : 'text-wabi-text-primary'}">
                            ${formatCurrency(catStat.spent)} <span class="text-[0.65rem] text-wabi-text-secondary font-normal">/ ${formatCurrency(catStat.budget)}</span>
                          </div>
                        </div>
                      </div>
                      <div class="h-1.5 w-full bg-wabi-border/50 rounded-full overflow-hidden flex">
                        <div class="h-full rounded-full transition-all duration-500 ease-out ${catStat.isOverBudget ? 'bg-wabi-expense' : catStat.percentage > 80 ? 'bg-wabi-expense/80' : 'bg-wabi-primary'}" style="width: ${catStat.percentage}%"></div>
                      </div>
                    </div>
                  `
                      )
                      .join('')}
                </div>
              </div>
            `
                    : ''
            }
          `
                  : `
            <div class="text-center py-4">
              <div class="size-11 rounded-2xl bg-wabi-accent/15 text-wabi-accent flex items-center justify-center mx-auto mb-2.5">
                <i class="fa-solid fa-piggy-bank text-lg"></i>
              </div>
              <p class="text-sm text-wabi-text-secondary mb-3.5">設定每月預算來追蹤支出</p>
              <button id="set-budget-btn" class="bg-wabi-accent hover:bg-wabi-accent/90 text-wabi-primary font-bold text-sm px-5 py-2 rounded-full shadow-sm active:scale-[0.98] transition-all">
                設定預算
              </button>
            </div>
          `
          }
        </div>
      `
            return widgetHtml
        })
    }

    // #AB4：月份選擇彈窗（本月 + 未來 11 個月）
    showBudgetMonthPickerModal(onSelect) {
        // 確保每次只存在一個月份選擇彈窗
        this.closeBudgetMonthPickerModal()

        const modal = document.createElement('div')
        modal.id = 'budget-month-picker-modal'
        modal.className =
            'fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4'

        // 選項：本月（offset 0）+ 之後 11 個月（offset 1..11），跨年正確
        const now = new Date()
        const options = []
        for (let offset = 0; offset <= 11; offset++) {
            const target = new Date(
                now.getFullYear(),
                now.getMonth() + offset,
                1
            )
            const label =
                offset === 0
                    ? '本月'
                    : `${target.getFullYear()}年${target.getMonth() + 1}月`
            options.push(
                `<option value="${offset}" ${offset === this.budgetMonthOffset ? 'selected' : ''}>${escapeHTML(label)}</option>`
            )
        }

        modal.innerHTML = `
      <div class="bg-wabi-bg rounded-lg max-w-xs w-full p-6" role="dialog" aria-modal="true" aria-labelledby="budget-month-picker-title">
        <h3 id="budget-month-picker-title" class="text-lg font-semibold mb-4 text-wabi-primary">選擇月份</h3>
        <p class="text-xs text-wabi-text-secondary mb-3">選擇要查看的月份，可預覽未來月份的預算</p>
        <select id="budget-month-select" class="w-full p-3 bg-transparent border border-wabi-border rounded-lg focus:ring-2 focus:ring-wabi-accent focus:border-transparent text-wabi-text-primary mb-5 wabi-scrollbar">
          ${options.join('')}
        </select>
        <div class="flex space-x-3">
          <button id="confirm-budget-month-btn" class="flex-1 bg-wabi-accent hover:bg-wabi-accent/90 text-wabi-primary font-bold py-2.5 rounded-lg transition-colors">
            確定
          </button>
          <button id="cancel-budget-month-btn" class="px-6 bg-wabi-border hover:bg-wabi-border text-wabi-text-primary py-2.5 rounded-lg transition-colors">
            取消
          </button>
        </div>
      </div>
    `

        document.body.appendChild(modal)

        if (typeof window !== 'undefined') {
            this._onMonthPickerHashChange = () => {
                this.closeBudgetMonthPickerModal()
            }
            window.addEventListener('hashchange', this._onMonthPickerHashChange)
        }

        modal
            .querySelector('#confirm-budget-month-btn')
            .addEventListener('click', () => {
                const selectEl = modal.querySelector('#budget-month-select')
                const offset = parseInt(selectEl.value, 10)
                if (!isNaN(offset) && offset >= 0) {
                    this.budgetMonthOffset = offset
                    this.closeBudgetMonthPickerModal()
                    if (typeof onSelect === 'function') {
                        onSelect(this.budgetMonthOffset)
                    }
                }
            })

        modal
            .querySelector('#cancel-budget-month-btn')
            .addEventListener('click', () => {
                this.closeBudgetMonthPickerModal()
            })

        // 點擊背景關閉（不做任何變更）
        modal.addEventListener('click', e => {
            if (e.target === modal) {
                this.closeBudgetMonthPickerModal()
            }
        })
    }

    closeBudgetMonthPickerModal() {
        if (this._onMonthPickerHashChange && typeof window !== 'undefined') {
            window.removeEventListener(
                'hashchange',
                this._onMonthPickerHashChange
            )
            this._onMonthPickerHashChange = null
        }
        const modal = document.getElementById('budget-month-picker-modal')
        if (modal) {
            modal.remove()
        }
    }

    showBudgetModal() {
        // 確保每次只存在一個預算設定彈窗
        this.closeBudgetModal()

        const modal = document.createElement('div')
        modal.id = 'budget-modal'
        modal.className =
            'fixed inset-0 bg-black/50 backdrop-blur-[1px] z-50 flex items-center justify-center p-4'

        const expenseCategories =
            window.app && window.app.categoryManager
                ? window.app.categoryManager.getAllCategories('expense')
                : []

        modal.innerHTML = `
      <div class="bg-wabi-bg rounded-2xl max-w-md w-full max-h-[90vh] flex flex-col shadow-2xl border border-wabi-border overflow-hidden" role="dialog" aria-modal="true" aria-labelledby="budget-modal-title">
        <div class="flex items-center justify-between px-5 pt-5 pb-3 border-b border-wabi-border/60 shrink-0">
          <h3 id="budget-modal-title" class="text-lg font-bold text-wabi-primary">設定每月預算</h3>
          <button type="button" id="close-budget-modal-x" class="size-8 flex items-center justify-center rounded-full text-wabi-text-secondary hover:text-wabi-primary hover:bg-wabi-surface transition-colors" aria-label="關閉">
            <i class="fas fa-times"></i>
          </button>
        </div>

        <div class="p-5 overflow-y-auto wabi-scrollbar space-y-5 flex-1">
          <div>
            <label class="block text-sm font-medium text-wabi-text-primary mb-2">全局預算金額</label>
            <input type="number" inputmode="decimal" id="budget-input" step="100" min="0"
                   value="${this.currentBudget > 0 ? this.currentBudget : ''}"
                   placeholder="輸入每月總預算..."
                   class="w-full p-3 bg-wabi-surface border border-wabi-border rounded-xl focus:ring-2 focus:ring-wabi-accent focus:border-transparent text-wabi-text-primary">
            <p class="text-xs text-wabi-text-secondary mt-1.5">💡 建議設定合理的月支出預算，幫助您控制開銷</p>
            <p id="budget-warning-msg" class="text-xs text-wabi-expense mt-2 hidden">⚠️ 分類預算總和已超過全局預算！</p>
          </div>

          <div class="pt-4 border-t border-wabi-border/70">
            <div class="flex justify-between items-center mb-2">
              <label class="block text-sm font-medium text-wabi-text-primary">分類預算 (選填)</label>
              <span id="category-budget-sum-label" class="text-xs text-wabi-text-secondary tabular-nums"></span>
            </div>

            <div id="category-budgets-list" class="space-y-2 mb-3">
              <!-- 已設定的分類預算列表（可拖曳排序，直接輸入金額） -->
            </div>

            <div id="quick-add-category-wrap" class="pt-1">
              <p class="text-xs text-wabi-text-secondary mb-2">點選分類快速加入並輸入金額：</p>
              <div id="quick-add-category-chips" class="flex flex-wrap gap-1.5">
                <!-- 未設定分類的單鍵快速加入標籤 -->
              </div>
            </div>
          </div>

          <div class="pt-4 border-t border-wabi-border/70">
            <div class="flex justify-between items-center mb-1.5">
              <label class="block text-sm font-medium text-wabi-text-primary">
                <i class="fas fa-eye-slash text-xs mr-1"></i>預算排除類別
              </label>
              <span class="text-[0.65rem] text-wabi-text-secondary">不計入全局預算</span>
            </div>
            <p class="text-xs text-wabi-text-secondary mb-2.5">勾選要從全局預算統計中排除的支出分類</p>
            <div id="exclude-categories-list" class="grid grid-cols-2 gap-2">
              <!-- 排除類別列表會動態生成於此 -->
            </div>
          </div>
        </div>

        <div class="flex space-x-3 px-5 py-4 border-t border-wabi-border/60 bg-wabi-bg shrink-0">
          <button type="button" id="save-budget-btn" class="flex-1 bg-wabi-accent hover:bg-wabi-accent/90 text-wabi-primary font-bold py-3 rounded-xl transition-colors">
            儲存
          </button>
          <button type="button" id="cancel-budget-btn" class="px-6 bg-wabi-surface border border-wabi-border hover:bg-wabi-border/40 text-wabi-text-primary py-3 rounded-xl transition-colors">
            取消
          </button>
        </div>
      </div>
    `

        document.body.appendChild(modal)

        if (typeof window !== 'undefined') {
            this._onBudgetModalHashChange = () => {
                this.closeBudgetModal()
            }
            window.addEventListener('hashchange', this._onBudgetModalHashChange)
        }

        const categoryBudgetsList = modal.querySelector(
            '#category-budgets-list'
        )
        const quickAddWrap = modal.querySelector('#quick-add-category-wrap')
        const quickAddChips = modal.querySelector('#quick-add-category-chips')
        const categorySumLabel = modal.querySelector(
            '#category-budget-sum-label'
        )
        const excludeCategoriesList = modal.querySelector(
            '#exclude-categories-list'
        )
        const workingCategoryBudgets = {}
        for (const [k, v] of Object.entries(this.categoryBudgets)) {
            if (v > 0) workingCategoryBudgets[k] = v
        }
        let workingCategoryBudgetOrder = (
            this.categoryBudgetOrder || Object.keys(workingCategoryBudgets)
        ).filter(id => workingCategoryBudgets[id] !== undefined)
        Object.keys(workingCategoryBudgets).forEach(id => {
            if (!workingCategoryBudgetOrder.includes(id)) {
                workingCategoryBudgetOrder.push(id)
            }
        })
        let workingExcludedCategories = [...this.excludedBudgetCategories]
        if (this._budgetSortable) {
            this._budgetSortable.destroy()
            this._budgetSortable = null
        }

        const updateCategoryBudgetSummary = () => {
            if (!categorySumLabel) return
            const total = Object.values(workingCategoryBudgets).reduce(
                (sum, val) => sum + (Number.isFinite(val) && val > 0 ? val : 0),
                0
            )
            const count = Object.keys(workingCategoryBudgets).length
            categorySumLabel.textContent =
                count > 0
                    ? `已選 ${count} 項 · 合計 ${formatCurrency(total)}`
                    : '尚未設定'
        }

        const checkBudgetWarning = () => {
            const budgetInput = modal.querySelector('#budget-input')
            const warningEl = modal.querySelector('#budget-warning-msg')
            if (!budgetInput || !warningEl) return
            const budget = parseFloat(budgetInput.value) || 0

            const isWarning = this.checkBudgetWarning(
                budget,
                workingCategoryBudgets
            )
            if (isWarning) {
                warningEl.classList.remove('hidden')
            } else {
                warningEl.classList.add('hidden')
            }
            updateCategoryBudgetSummary()
        }

        // Render exclude categories list
        const renderExcludeCategoriesList = () => {
            excludeCategoriesList.innerHTML = ''
            if (window.app && window.app.categoryManager) {
                if (expenseCategories.length === 0) {
                    excludeCategoriesList.innerHTML =
                        '<div class="col-span-2 text-center text-sm text-wabi-text-secondary py-2">無可用支出分類</div>'
                    return
                }
                expenseCategories.forEach(cat => {
                    const isChecked = workingExcludedCategories.includes(cat.id)
                    const item = document.createElement('label')
                    item.className = `flex items-center gap-2 px-2.5 py-2 rounded-xl border cursor-pointer transition-colors ${isChecked ? 'bg-wabi-primary/10 border-wabi-primary/40' : 'bg-wabi-surface border-wabi-border/50 hover:border-wabi-border'}`
                    item.innerHTML = `
            <input type="checkbox" value="${escapeHTML(String(cat.id))}" ${isChecked ? 'checked' : ''} class="exclude-cat-checkbox accent-wabi-accent w-4 h-4 cursor-pointer shrink-0">
            <div class="flex-shrink-0 w-4 text-center"><i class="${getSafeIconClass(cat.icon, 'fa-solid fa-circle-question')} text-xs text-wabi-text-secondary"></i></div>
            <span class="text-xs font-medium text-wabi-text-primary truncate">${escapeHTML(cat.name)}</span>
          `
                    excludeCategoriesList.appendChild(item)
                })

                // Bind change events
                excludeCategoriesList
                    .querySelectorAll('.exclude-cat-checkbox')
                    .forEach(el => {
                        el.addEventListener('change', e => {
                            const catId = e.target.value
                            const labelEl = e.target.closest('label')
                            if (e.target.checked) {
                                if (
                                    !workingExcludedCategories.includes(catId)
                                ) {
                                    workingExcludedCategories.push(catId)
                                }
                                if (labelEl) {
                                    labelEl.classList.add(
                                        'bg-wabi-primary/10',
                                        'border-wabi-primary/40'
                                    )
                                    labelEl.classList.remove(
                                        'bg-wabi-surface',
                                        'border-wabi-border/50'
                                    )
                                }
                            } else {
                                workingExcludedCategories =
                                    workingExcludedCategories.filter(
                                        id => id !== catId
                                    )
                                if (labelEl) {
                                    labelEl.classList.remove(
                                        'bg-wabi-primary/10',
                                        'border-wabi-primary/40'
                                    )
                                    labelEl.classList.add(
                                        'bg-wabi-surface',
                                        'border-wabi-border/50'
                                    )
                                }
                            }
                            checkBudgetWarning()
                        })
                    })
            } else {
                excludeCategoriesList.innerHTML =
                    '<div class="col-span-2 text-center text-sm text-wabi-text-secondary py-2">無法載入分類資料</div>'
            }
        }

        const createCategoryBudgetRow = catId => {
            const amount = workingCategoryBudgets[catId]
            let catName = catId
            let catIcon = 'fa-solid fa-circle-question'
            if (window.app && window.app.categoryManager) {
                const cat = window.app.categoryManager.getCategoryById(
                    'expense',
                    catId
                )
                if (cat) {
                    catName = cat.name
                    catIcon = getSafeIconClass(
                        cat.icon,
                        'fa-solid fa-circle-question'
                    )
                }
            }

            const safeCatId = escapeHTML(String(catId))
            const row = document.createElement('div')
            row.className =
                'flex items-center gap-2 bg-wabi-surface px-2.5 py-2 rounded-xl border border-wabi-border cat-budget-item-row'
            row.dataset.id = catId
            row.innerHTML = `
          <div class="cursor-grab text-wabi-text-secondary/70 w-5 flex items-center justify-center hover:text-wabi-primary sort-handle shrink-0" title="拖曳調整順序">
            <i class="fas fa-grip-vertical text-xs"></i>
          </div>
          <div class="flex-shrink-0 w-5 text-center"><i class="${catIcon} text-wabi-text-secondary text-sm"></i></div>
          <div class="flex-1 text-sm font-medium truncate min-w-0 text-wabi-text-primary">${escapeHTML(catName)}</div>
          <div class="w-28 shrink-0">
            <input type="number" inputmode="decimal" data-id="${safeCatId}" value="${amount > 0 ? amount : ''}" min="0" step="100" placeholder="輸入金額" class="cat-budget-amt w-full bg-wabi-bg/60 border border-wabi-border rounded-lg focus:border-wabi-accent focus:ring-1 focus:ring-wabi-accent outline-none text-right px-2 py-1.5 text-sm text-wabi-text-primary tabular-nums">
          </div>
          <button type="button" class="remove-cat-budget text-wabi-text-secondary/70 hover:text-wabi-expense p-1.5 rounded-lg transition-colors shrink-0" data-id="${safeCatId}" title="移除分類預算" aria-label="移除 ${escapeHTML(catName)} 預算">
            <i class="fas fa-times text-xs"></i>
          </button>
        `
            return row
        }

        const bindRowEvents = scopeEl => {
            scopeEl
                .querySelectorAll('.cat-budget-amt:not([data-bound])')
                .forEach(el => {
                    el.setAttribute('data-bound', '1')
                    const syncAmount = e => {
                        const id = e.target.getAttribute('data-id')
                        const raw = e.target.value.trim()
                        if (raw === '') {
                            workingCategoryBudgets[id] = 0
                            checkBudgetWarning()
                            return
                        }
                        const val = parseFloat(raw)
                        if (!isNaN(val) && val >= 0) {
                            workingCategoryBudgets[id] = val
                            checkBudgetWarning()
                        }
                    }
                    el.addEventListener('input', syncAmount)
                    el.addEventListener('change', syncAmount)
                })

            scopeEl
                .querySelectorAll('.remove-cat-budget:not([data-bound])')
                .forEach(el => {
                    el.setAttribute('data-bound', '1')
                    el.addEventListener('click', e => {
                        const id = e.currentTarget.getAttribute('data-id')
                        delete workingCategoryBudgets[id]
                        workingCategoryBudgetOrder =
                            workingCategoryBudgetOrder.filter(
                                catId => catId !== id
                            )
                        renderCategoryBudgetList(false)
                        renderQuickAddChips()
                        checkBudgetWarning()
                    })
                })
        }

        const renderQuickAddChips = () => {
            if (!quickAddWrap || !quickAddChips) return
            const unconfigured = expenseCategories.filter(
                cat => workingCategoryBudgets[cat.id] === undefined
            )
            if (unconfigured.length === 0) {
                quickAddWrap.classList.add('hidden')
                quickAddChips.innerHTML = ''
                return
            }
            quickAddWrap.classList.remove('hidden')
            quickAddChips.innerHTML = unconfigured
                .map(cat => {
                    const safeId = escapeHTML(String(cat.id))
                    const icon = getSafeIconClass(
                        cat.icon,
                        'fa-solid fa-circle-question'
                    )
                    return `
            <button type="button" data-cat-id="${safeId}" class="quick-add-cat-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium bg-wabi-surface border border-wabi-border text-wabi-text-primary hover:border-wabi-primary hover:bg-wabi-primary/5 active:scale-95 transition-all">
              <i class="fas fa-plus text-[10px] text-wabi-accent"></i>
              <i class="${icon} text-wabi-text-secondary"></i>
              <span>${escapeHTML(cat.name)}</span>
            </button>
          `
                })
                .join('')

            quickAddChips
                .querySelectorAll('.quick-add-cat-chip')
                .forEach(chip => {
                    chip.addEventListener('click', () => {
                        const catId = chip.dataset.catId
                        if (
                            !catId ||
                            workingCategoryBudgets[catId] !== undefined
                        )
                            return
                        const wasEmpty =
                            Object.keys(workingCategoryBudgets).length === 0
                        workingCategoryBudgets[catId] = 0
                        if (!workingCategoryBudgetOrder.includes(catId)) {
                            workingCategoryBudgetOrder.push(catId)
                        }
                        renderCategoryBudgetList(wasEmpty)
                        renderQuickAddChips()
                        checkBudgetWarning()
                        // 自動聚焦新加入分類的金額輸入框，點完分類可直接輸入金額
                        const newRow = Array.from(
                            categoryBudgetsList.querySelectorAll(
                                '.cat-budget-item-row'
                            )
                        ).find(el => el.dataset.id === String(catId))
                        const amtInput = newRow?.querySelector('.cat-budget-amt')
                        if (amtInput) {
                            amtInput.focus()
                            if (typeof amtInput.scrollIntoView === 'function') {
                                amtInput.scrollIntoView({ block: 'nearest' })
                            }
                        }
                    })
                })
        }

        const renderCategoryBudgetList = (fullRebuild = true) => {
            if (Object.keys(workingCategoryBudgets).length === 0) {
                categoryBudgetsList.innerHTML =
                    '<div class="text-center text-xs text-wabi-text-secondary py-2 bg-wabi-surface/50 rounded-xl border border-dashed border-wabi-border">尚未加入任何分類預算</div>'
                if (this._budgetSortable) {
                    this._budgetSortable.destroy()
                    this._budgetSortable = null
                }
                return
            }

            const findBudgetRow = targetId =>
                Array.from(
                    categoryBudgetsList.querySelectorAll('.cat-budget-item-row')
                ).find(el => el.dataset.id === String(targetId))

            // Incremental mode: update only changed items, preserve SortableJS
            if (!fullRebuild && this._budgetSortable) {
                const currentIds = new Set(
                    Array.from(
                        categoryBudgetsList.querySelectorAll(
                            '.cat-budget-item-row'
                        )
                    ).map(el => el.dataset.id)
                )
                const targetIds = new Set(Object.keys(workingCategoryBudgets))

                currentIds.forEach(id => {
                    if (!targetIds.has(id)) {
                        const row = findBudgetRow(id)
                        if (row) row.remove()
                    }
                })

                workingCategoryBudgetOrder.forEach(catId => {
                    if (workingCategoryBudgets[catId] === undefined) return
                    let row = findBudgetRow(catId)
                    if (row) return

                    row = createCategoryBudgetRow(catId)
                    const existing = Array.from(
                        categoryBudgetsList.querySelectorAll(
                            '.cat-budget-item-row'
                        )
                    )
                    let inserted = false
                    for (const existingRow of existing) {
                        const existingId = existingRow.dataset.id
                        const existingIdx =
                            workingCategoryBudgetOrder.indexOf(existingId)
                        if (
                            existingIdx >
                            workingCategoryBudgetOrder.indexOf(catId)
                        ) {
                            categoryBudgetsList.insertBefore(row, existingRow)
                            inserted = true
                            break
                        }
                    }
                    if (!inserted) categoryBudgetsList.appendChild(row)
                })

                bindRowEvents(categoryBudgetsList)
                return
            }

            // Full rebuild path (initial render or transition from empty state)
            categoryBudgetsList.innerHTML = ''

            const itemsToRender = workingCategoryBudgetOrder.filter(
                id => workingCategoryBudgets[id] !== undefined
            )
            Object.keys(workingCategoryBudgets).forEach(id => {
                if (!itemsToRender.includes(id)) itemsToRender.push(id)
            })

            itemsToRender.forEach(catId => {
                categoryBudgetsList.appendChild(createCategoryBudgetRow(catId))
            })

            bindRowEvents(categoryBudgetsList)

            // Initialize SortableJS
            if (this._budgetSortable) {
                this._budgetSortable.destroy()
            }
            this._budgetSortable = new Sortable(categoryBudgetsList, {
                handle: '.sort-handle',
                animation: 150,
                ghostClass: 'opacity-50',
                onEnd: () => {
                    const newOrder = Array.from(categoryBudgetsList.children)
                        .map(row => row.dataset.id)
                        .filter(id => id)
                    workingCategoryBudgetOrder = newOrder
                },
            })
        }

        // Add event listener to the main budget input to also trigger checking the warning
        modal
            .querySelector('#budget-input')
            .addEventListener('input', checkBudgetWarning)

        renderExcludeCategoriesList()
        renderCategoryBudgetList(true)
        renderQuickAddChips()
        checkBudgetWarning()

        // 事件監聽
        modal
            .querySelector('#save-budget-btn')
            .addEventListener('click', async () => {
                const rawGlobal = modal
                    .querySelector('#budget-input')
                    .value.trim()
                const amount = rawGlobal === '' ? 0 : parseFloat(rawGlobal)
                if (!isNaN(amount) && amount >= 0) {
                    // 收集各分類輸入值，自動忽略空白或 0 元的未填列
                    const finalCategoryBudgets = {}
                    let totalCategoryBudget = 0
                    categoryBudgetsList
                        .querySelectorAll('.cat-budget-amt')
                        .forEach(el => {
                            const id = el.getAttribute('data-id')
                            const val = parseFloat(el.value)
                            if (!isNaN(val) && val > 0) {
                                finalCategoryBudgets[id] = val
                                totalCategoryBudget += val
                            }
                        })

                    const finalCategoryOrder =
                        workingCategoryBudgetOrder.filter(
                            id => finalCategoryBudgets[id] !== undefined
                        )

                    // Re-collect excluded categories from checkboxes
                    const finalExcludedCategories = []
                    excludeCategoriesList
                        .querySelectorAll('.exclude-cat-checkbox:checked')
                        .forEach(el => {
                            finalExcludedCategories.push(el.value)
                        })

                    if (totalCategoryBudget > amount && amount > 0) {
                        showToast(
                            '注意：分類預算總和已超過全局預算！',
                            'warning'
                        )
                    } else {
                        showToast('預算設定已儲存', 'success')
                    }

                    await this.saveBudget(
                        amount,
                        finalCategoryBudgets,
                        finalCategoryOrder,
                        finalExcludedCategories
                    )
                    this.closeBudgetModal()
                    if (
                        window.app &&
                        window.app.router &&
                        window.app.router.routes['home']
                    ) {
                        window.app.router.routes['home'].loadBudgetWidget()
                    }
                }
            })

        modal
            .querySelector('#cancel-budget-btn')
            .addEventListener('click', () => {
                this.closeBudgetModal()
            })

        modal
            .querySelector('#close-budget-modal-x')
            .addEventListener('click', () => {
                this.closeBudgetModal()
            })

        // 點擊背景關閉
        modal.addEventListener('click', e => {
            if (e.target === modal) {
                this.closeBudgetModal()
            }
        })

        // 自動聚焦輸入框（若已有全局預算則不強搶焦點，方便直接點分類標籤）
        if (this.currentBudget <= 0) {
            this._budgetFocusTimer = setTimeout(() => {
                this._budgetFocusTimer = null
                if (!modal.isConnected) return
                const inputEl = modal.querySelector('#budget-input')
                if (inputEl) inputEl.focus()
            }, 100)
        }
    }

    checkBudgetWarning(budgetAmount, categoryBudgets) {
        let totalCategoryBudget = 0
        for (const amount of Object.values(categoryBudgets)) {
            totalCategoryBudget += amount
        }
        return totalCategoryBudget > budgetAmount && budgetAmount > 0
    }

    closeBudgetModal() {
        if (this._budgetFocusTimer) {
            clearTimeout(this._budgetFocusTimer)
            this._budgetFocusTimer = null
        }
        if (this._onBudgetModalHashChange && typeof window !== 'undefined') {
            window.removeEventListener(
                'hashchange',
                this._onBudgetModalHashChange
            )
            this._onBudgetModalHashChange = null
        }
        if (this._budgetSortable) {
            this._budgetSortable.destroy()
            this._budgetSortable = null
        }
        const modal = document.getElementById('budget-modal')
        if (modal) {
            modal.remove()
        }
    }
}
