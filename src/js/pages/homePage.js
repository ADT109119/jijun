import {
    formatCurrency,
    formatDate,
    formatDateToString,
    getMonthRange,
    escapeHTML,
    getSafeIconClass,
    getSafeBgColorStyle,
    getSafeHexColor,
} from '../utils.js'
import Sortable from 'sortablejs'

export class HomePage {
    constructor(app) {
        this.app = app
        this._loadToken = 0
        this._budgetToken = 0
        this._widgetSortable = null
    }

    async render() {
        const activeLedger = this.app.ledgerManager.getActiveLedger()
        const ledgerCount = this.app.ledgerManager.getAllLedgers().length

        this.app.appContainer.innerHTML = `
            <div class="page active p-4 pb-24 md:pb-8 max-w-3xl mx-auto">
                <!-- Header -->
                <div class="flex items-center justify-between gap-2 mb-4">
                    <button id="home-month-selector-btn" class="text-xl font-bold text-wabi-primary bg-transparent border-0 focus:ring-0 inline-flex items-center gap-2 px-1 py-1 rounded-xl hover:bg-wabi-primary/5 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 tabular-nums">
                        <span id="home-month-display"></span>
                        <i class="fa-solid fa-chevron-down text-xs text-wabi-text-secondary"></i>
                    </button>
                    <div class="flex items-center gap-2">
                        ${
                            ledgerCount > 1
                                ? `
                        <button id="home-ledger-btn" class="flex items-center gap-2 pl-1.5 pr-3 py-1 bg-wabi-surface rounded-full border border-wabi-border/80 shadow-sm hover:bg-wabi-primary/5 active:scale-95 transition-all md:hidden" title="切換帳本">
                            <div class="flex items-center justify-center rounded-full text-white shrink-0 size-6 text-xs" style="background-color: ${getSafeHexColor(activeLedger?.color)}">
                                <i class="${getSafeIconClass(activeLedger?.icon, 'fa-solid fa-book')} text-[10px]"></i>
                            </div>
                            <span class="text-xs font-medium text-wabi-text-primary max-w-[68px] truncate">${escapeHTML(activeLedger?.name || '預設帳本')}</span>
                        </button>`
                                : ''
                        }
                        <a href="#settings" class="size-10 flex items-center justify-center rounded-full text-wabi-text-secondary hover:text-wabi-primary hover:bg-wabi-primary/5 active:scale-95 transition-all shrink-0" aria-label="設定">
                            <i class="fa-solid fa-gear text-xl"></i>
                        </a>
                    </div>
                </div>

                <!-- Balance Card -->
                <div class="wabi-card p-5 sm:p-6 mb-5">
                    <p id="home-balance-title" class="text-center text-wabi-text-secondary text-xs font-medium tracking-wide">本月結餘</p>
                    <p id="home-balance" class="text-center text-wabi-primary text-4xl font-bold tracking-tight mt-1 tabular-nums whitespace-nowrap truncate">$0</p>
                    <div class="grid grid-cols-2 gap-3 mt-5">
                        <div class="wabi-tint-income px-3.5 py-3 min-w-0">
                            <div class="flex items-center gap-1.5">
                                <span class="size-5 rounded-md bg-wabi-income/20 text-wabi-income flex items-center justify-center text-[10px] shrink-0"><i class="fa-solid fa-arrow-trend-up"></i></span>
                                <p class="text-xs font-medium text-wabi-text-secondary whitespace-nowrap">總收入</p>
                            </div>
                            <p id="home-income" class="text-lg font-bold text-wabi-text-primary tabular-nums whitespace-nowrap truncate mt-1.5">$0</p>
                        </div>
                        <div class="wabi-tint-expense px-3.5 py-3 min-w-0">
                            <div class="flex items-center gap-1.5">
                                <span class="size-5 rounded-md bg-wabi-expense/20 text-wabi-expense flex items-center justify-center text-[10px] shrink-0"><i class="fa-solid fa-arrow-trend-down"></i></span>
                                <p class="text-xs font-medium text-wabi-text-secondary whitespace-nowrap">總支出</p>
                            </div>
                            <p id="home-expense" class="text-lg font-bold text-wabi-text-primary tabular-nums whitespace-nowrap truncate mt-1.5">$0</p>
                        </div>
                    </div>
                </div>

                <!-- Budget Widget -->
                <div id="budget-widget-container"></div>

                <!-- Debt Summary Widget -->
                <div id="debt-summary-container"></div>

                <!-- Group Balance Widget -->
                <div id="group-balance-container"></div>

                <!-- Plugin Widgets -->
                <div id="plugin-widgets-section" class="mb-5">
                    <div class="flex items-center justify-between mb-3 px-0.5">
                         <h3 class="text-base font-bold text-wabi-primary">小工具</h3>
                         <button id="manage-widgets-btn" class="text-xs font-medium text-wabi-primary hover:bg-wabi-primary/15 bg-wabi-primary/10 px-3 py-1 rounded-full whitespace-nowrap shrink-0 transition-colors">
                            <i class="fa-solid fa-sort mr-1"></i>調整順序
                         </button>
                    </div>
                    <div id="plugin-home-widgets"></div>
                </div>

                <!-- Recent Transactions -->
                <div class="mb-10">
                    <div class="flex justify-between items-center mb-3 px-0.5">
                        <h3 class="text-base font-bold text-wabi-primary">最近紀錄</h3>
                        <a href="#records" class="text-xs font-medium text-wabi-primary bg-wabi-primary/10 hover:bg-wabi-primary/15 px-3 py-1 rounded-full whitespace-nowrap shrink-0 transition-colors">查看全部</a>
                    </div>
                    <div id="recent-records-container"></div>
                </div>

                <!-- Footer (Privacy Policy Link for Google OAuth review) -->
                <div class="pt-8 border-t border-wabi-border/50 text-center text-xs text-wabi-text-secondary opacity-60">
                    <div class="flex justify-center gap-3 mb-1.5">
                        <a href="#privacy" class="hover:underline">隱私權政策</a>
                        <span>•</span>
                        <a href="#license" class="hover:underline">授權條款</a>
                    </div>
                    <p>&copy; 2025 The walking fish 步行魚. All rights reserved.</p>
                </div>
            </div>
        `
        this.setupEventListeners()
        await this.populateHomeMonthFilter()
        const pluginWidgetsEl = document.getElementById('plugin-home-widgets')
        this.app.pluginManager.renderHomeWidgets(pluginWidgetsEl)
        const pluginSection = document.getElementById('plugin-widgets-section')
        const registeredWidgetCount = this.app.pluginManager?.homeWidgets?.size ?? 0
        if (pluginSection && registeredWidgetCount === 0) {
            pluginSection.classList.add('hidden')
        }

        // Manage Widgets Handler
        const manageWidgetsBtn = document.getElementById('manage-widgets-btn')
        if (manageWidgetsBtn) {
            manageWidgetsBtn.addEventListener('click', () =>
                this.showWidgetOrderModal()
            )
        }

        await this.loadHomePageData()
    }

    setupEventListeners() {
        const monthSelectorBtn = document.getElementById(
            'home-month-selector-btn'
        )
        if (monthSelectorBtn) {
            monthSelectorBtn.addEventListener('click', () => {
                const currentMonthDisplay =
                    document.getElementById('home-month-display').textContent
                const [year, month] = currentMonthDisplay
                    .split(' / ')
                    .map(Number)
                this.showMonthYearPickerModal(
                    year,
                    month - 1,
                    newMonthString => {
                        this.loadHomePageData(newMonthString)
                    }
                )
            })
        }
        const homeLedgerBtn = document.getElementById('home-ledger-btn')
        if (homeLedgerBtn) {
            homeLedgerBtn.addEventListener('click', () =>
                this.app.showLedgerSwitcherPopup()
            )
        }
    }

    async populateHomeMonthFilter() {
        const allRecords = await this.app.dataService.getRecords()
        const months = [...new Set(allRecords.map(r => r.date.slice(0, 7)))]
            .sort()
            .reverse()

        const currentMonth = formatDateToString(new Date()).slice(0, 7)
        if (!months.includes(currentMonth)) {
            months.unshift(currentMonth)
        }

        // Update the display for the new button
        const monthDisplay = document.getElementById('home-month-display')
        if (monthDisplay) {
            monthDisplay.textContent = currentMonth.replace('-', ' / ')
        }
    }

    async loadHomePageData(selectedMonthString = null) {
        const token = ++this._loadToken
        const selectedMonth =
            selectedMonthString ||
            document
                .getElementById('home-month-display')
                .textContent.replace(' / ', '-')

        const year = parseInt(selectedMonth.split('-')[0], 10)
        const month = parseInt(selectedMonth.split('-')[1], 10) - 1
        const { startDate, endDate } = getMonthRange(year, month)

        const [stats, allRecords] = await Promise.all([
            this.app.dataService.getStatistics(startDate, endDate, null, true), // Exclude transfers from totals
            this.app.dataService.getRecords(),
        ])
        if (token !== this._loadToken) return
        const recentRecords = allRecords.slice(0, 5)

        const balanceCardTitle = document.getElementById('home-balance-title')
        if (balanceCardTitle) {
            balanceCardTitle.textContent = `${selectedMonth.replace('-', ' / ')} 結餘`
        }

        const balanceEl = document.getElementById('home-balance')
        if (!balanceEl) return

        balanceEl.textContent = formatCurrency(
            stats.totalIncome - stats.totalExpense
        )
        document.getElementById('home-income').textContent = formatCurrency(
            stats.totalIncome
        )
        document.getElementById('home-expense').textContent = formatCurrency(
            stats.totalExpense
        )

        const container = document.getElementById('recent-records-container')
        if (!container) return

        if (recentRecords.length === 0) {
            container.innerHTML = `
                <div class="wabi-card p-6 text-center">
                    <div class="size-11 rounded-2xl bg-wabi-primary/[0.08] text-wabi-text-secondary flex items-center justify-center mx-auto mb-2.5">
                        <i class="fa-solid fa-receipt text-base"></i>
                    </div>
                    <p class="text-sm text-wabi-text-secondary">還沒有任何紀錄喔！</p>
                </div>
            `
        } else {
            container.innerHTML = `<div class="wabi-card overflow-hidden divide-y divide-wabi-border/60">` + recentRecords
                .map(record => {
                    const isIncome = record.type === 'income'
                    let icon, name, color

                    if (record.category === 'transfer') {
                        icon = 'fa-solid fa-money-bill-transfer'
                        name = '帳戶間轉帳'
                        color = 'bg-gray-400'
                    } else if (record.category === 'balance_adjustment') {
                        icon = 'fa-solid fa-scale-balanced'
                        name = '帳務差額'
                        color = 'bg-purple-500'
                    } else {
                        const category =
                            this.app.categoryManager.getCategoryById(
                                record.type,
                                record.category
                            )
                        icon = getSafeIconClass(category?.icon, 'fa-solid fa-question')
                        name = category?.name || '未分類'
                        color = category?.color || 'bg-gray-400'
                    }

                    // #SEC05：歷史髒 color 走全站白名單（hex 或 bg-* class，髒值雙空→不輸出屬性）
                    const safeBg = getSafeBgColorStyle(color)
                    const colorStyle = safeBg.style
                        ? `style="${safeBg.style}"`
                        : ''
                    const colorClass = safeBg.className

                    const isTransfer =
                        record.category === 'transfer' ||
                        record.type === 'transfer'
                    const amountColor = isTransfer
                        ? 'text-wabi-text-secondary'
                        : isIncome
                          ? 'text-wabi-income'
                          : 'text-wabi-expense'
                    const amountPrefix = isTransfer ? '' : isIncome ? '+' : '-'

                    return `
                    <div class="flex items-center gap-3.5 px-4 py-3.5 hover:bg-wabi-primary/[0.02] transition-colors">
                        <div class="flex items-center justify-center rounded-xl ${colorClass} text-white shrink-0 size-10 shadow-sm" ${colorStyle}>
                            <i class="${icon} text-base"></i>
                        </div>
                        <div class="flex-1 min-w-0">
                            <p class="text-sm font-semibold text-wabi-text-primary truncate">${escapeHTML(name)}</p>
                            <p class="text-xs text-wabi-text-secondary truncate mt-0.5">${escapeHTML(record.description || '無備註')}</p>
                        </div>
                        <div class="text-right shrink-0 ml-2">
                            <p class="text-sm font-bold ${amountColor} tabular-nums whitespace-nowrap">${amountPrefix}${formatCurrency(record.amount)}</p>
                            <p class="text-[11px] text-wabi-text-secondary tabular-nums whitespace-nowrap mt-0.5">${formatDate(record.date, 'short')}</p>
                        </div>
                    </div>
                `
                })
                .join('') + `</div>`
        }

        await Promise.all([
            this.loadBudgetWidget(selectedMonth).catch(e =>
                console.warn('Failed to load budget widget:', e)
            ),
            this.loadDebtSummary().catch(e =>
                console.warn('Failed to load debt summary:', e)
            ),
            this.loadGroupBalance().catch(e =>
                console.warn('Failed to load group balance:', e)
            ),
        ])
    }

    async loadGroupBalance() {
        const container = document.getElementById('group-balance-container')
        if (!container) return

        // 檢查功能開關（支援 debtManagementEnabled 或 groupManagementEnabled）
        const debtEnabledSetting = await this.app.dataService.getSetting(
            'debtManagementEnabled'
        )
        const groupEnabledSetting = await this.app.dataService.getSetting(
            'groupManagementEnabled'
        )
        const isEnabled =
            (groupEnabledSetting?.value ?? true) ||
            (debtEnabledSetting?.value ?? true)
        if (!isEnabled) {
            container.innerHTML = ''
            return
        }

        try {
            const groups = await this.app.dataService.getGroups()
            const unsettled = groups.filter(g => !g.settled && g.netAmount !== 0)
            if (unsettled.length === 0) {
                container.innerHTML = ''
                return
            }

            const grandTotal = unsettled.reduce((s, g) => s + g.netAmount, 0)
            const sign = grandTotal >= 0 ? '+' : '-'
            const absTotal = Math.abs(grandTotal)

            let html = `
                <a href="#debts" class="wabi-card p-4 mb-5 flex items-center justify-between hover:bg-wabi-primary/[0.02] active:scale-[0.99] transition-all block">
                    <div class="flex items-center gap-3 min-w-0">
                        <div class="flex items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0 size-10">
                            <i class="fa-solid fa-layer-group text-lg"></i>
                        </div>
                        <div class="min-w-0">
                            <p class="text-sm font-medium text-wabi-text-secondary truncate">未結清群組</p>
                            <p class="text-xs text-wabi-text-secondary whitespace-nowrap">${unsettled.length} 筆 · 點擊管理</p>
                        </div>
                    </div>
                    <div class="flex items-center gap-4 text-right shrink-0 ml-2">
                        <div>
                            <p class="text-xs text-wabi-text-secondary whitespace-nowrap">群組淨額總計</p>
                            <p class="text-sm font-bold tabular-nums whitespace-nowrap ${grandTotal >= 0 ? 'text-wabi-income' : 'text-wabi-expense'}">${sign}${formatCurrency(absTotal)}</p>
                        </div>
                    </div>
                </a>
            `

            // 顯示最多前 5 筆未結清群組列表
            const displayGroups = unsettled.slice(0, 5)
            if (displayGroups.length > 0) {
                html += `
                    <div class="wabi-card p-4 mb-5">
                        <div class="space-y-2">
                            ${displayGroups.map(g => {
                                const netSign = g.netAmount >= 0 ? '+' : '-'
                                const netClass = g.netAmount >= 0 ? 'text-wabi-income' : 'text-wabi-expense'
                                const dateInfo = g.dateFrom && g.dateTo ? `${g.dateFrom} ~ ${g.dateTo}` : (g.dateFrom || '尚無紀錄')
                                return `
                                    <a href="#records?groupId=${encodeURIComponent(String(g.id))}" class="flex items-center justify-between py-2 border-b border-wabi-border last:border-0 hover:bg-wabi-bg rounded px-2 transition-colors">
                                        <div class="flex-1 min-w-0">
                                            <p class="text-sm font-medium text-wabi-text-primary truncate">${escapeHTML(g.name)}</p>
                                            <p class="text-xs text-wabi-text-secondary">${g.recordCount}筆 · ${dateInfo}</p>
                                        </div>
                                        <div class="text-right shrink-0 ml-3">
                                            <p class="text-sm font-bold ${netClass}">${netSign}${formatCurrency(Math.abs(g.netAmount))}</p>
                                        </div>
                                    </a>
                                `
                            }).join('')}
                        </div>
                    </div>
                `
            }

            container.innerHTML = html
        } catch (e) {
            console.warn('Failed to load group balance:', e)
            container.innerHTML = ''
        }
    }

    async loadDebtSummary() {
        const container = document.getElementById('debt-summary-container')
        if (!container) return

        // Only show if debt feature is enabled
        const debtEnabledSetting = await this.app.dataService.getSetting(
            'debtManagementEnabled'
        )
        const debtEnabled = !!debtEnabledSetting?.value
        if (!debtEnabled) {
            container.innerHTML = ''
            return
        }

        try {
            const summary = await this.app.dataService.getDebtSummary()
            const { totalReceivable, totalPayable } = summary

            // Hide if no debts exist
            if (totalReceivable === 0 && totalPayable === 0) {
                container.innerHTML = ''
                return
            }

            container.innerHTML = `
                <a href="#debts" class="wabi-card p-4 mb-5 flex items-center justify-between hover:bg-wabi-primary/[0.02] active:scale-[0.99] transition-all block">
                    <div class="flex items-center gap-3">
                        <div class="flex items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0 size-10">
                            <i class="fa-solid fa-hand-holding-dollar text-lg"></i>
                        </div>
                        <div>
                            <p class="text-sm font-medium text-wabi-text-secondary">欠款總覽</p>
                            <p class="text-xs text-wabi-text-secondary">點擊管理</p>
                        </div>
                    </div>
                    <div class="flex items-center gap-4 text-right">
                        <div>
                            <p class="text-xs text-wabi-text-secondary">他人欠我</p>
                            <p class="text-sm font-bold text-wabi-income">${formatCurrency(totalReceivable)}</p>
                        </div>
                        <div class="w-px h-8 bg-wabi-border"></div>
                        <div>
                            <p class="text-xs text-wabi-text-secondary">我欠他人</p>
                            <p class="text-sm font-bold text-wabi-expense">${formatCurrency(totalPayable)}</p>
                        </div>
                    </div>
                </a>
            `
        } catch (e) {
            console.warn('Failed to load debt summary:', e)
            container.innerHTML = ''
        }
    }

    async loadBudgetWidget(targetMonth = null) {
        const token = ++this._budgetToken
        const container = document.getElementById('budget-widget-container')
        if (!container) return
        const selectedMonth =
            targetMonth ||
            document
                .getElementById('home-month-display')
                ?.textContent?.replace(/\s+/g, '')
                ?.replace('/', '-')
                ?.trim() ||
            null
        const html =
            await this.app.budgetManager.renderBudgetWidget(selectedMonth)
        if (token !== this._budgetToken || !container.isConnected) return
        container.innerHTML = html
        // Re-bind events for the new widget content
        const editBudgetBtn = document.getElementById('edit-budget-btn')
        if (editBudgetBtn) {
            editBudgetBtn.addEventListener('click', () =>
                this.app.budgetManager.showBudgetModal()
            )
        }
        const setBudgetBtn = document.getElementById('set-budget-btn')
        if (setBudgetBtn) {
            setBudgetBtn.addEventListener('click', () =>
                this.app.budgetManager.showBudgetModal()
            )
        }
    }

    showMonthYearPickerModal(initialYear, initialMonthIndex, onApply) {
        document.getElementById('month-year-picker-modal')?.remove()

        const modal = document.createElement('div')
        modal.id = 'month-year-picker-modal'
        modal.className =
            'fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4'

        let selectedYear = initialYear
        let selectedMonth = initialMonthIndex + 1 // 1-indexed month

        const renderModalContent = () => {
            modal.innerHTML = `
                <div class="wabi-card max-w-xs w-full p-6">
                    <h3 class="text-lg font-semibold mb-4 text-wabi-primary text-center">選擇月份</h3>
                    <!-- Year Navigation -->
                    <div class="flex items-center justify-between mb-6">
                        <button id="prev-year" class="p-2 rounded-full hover:bg-wabi-bg/50 text-wabi-primary">
                            <i class="fa-solid fa-chevron-left"></i>
                        </button>
                        <span id="current-year" class="text-xl font-bold text-wabi-primary">${selectedYear}年</span>
                        <button id="next-year" class="p-2 rounded-full hover:bg-wabi-bg/50 text-wabi-primary">
                            <i class="fa-solid fa-chevron-right"></i>
                        </button>
                    </div>
                    <!-- Month Grid -->
                    <div id="month-grid" class="grid grid-cols-3 gap-3 mb-6">
                        ${Array.from({ length: 12 }, (_, i) => {
                            const monthNum = i + 1
                            const isActive =
                                monthNum === selectedMonth
                                    ? 'bg-wabi-accent text-wabi-primary'
                                    : 'bg-wabi-surface text-wabi-text-primary'
                            return `<button data-month="${monthNum}" class="month-btn p-3 rounded-lg font-medium ${isActive}">${monthNum}月</button>`
                        }).join('')}
                    </div>
                    <div class="flex justify-end">
                        <button id="cancel-month-year" class="px-6 bg-wabi-border hover:bg-wabi-border text-wabi-text-primary py-3 rounded-lg transition-colors">取消</button>
                    </div>
                </div>
            `

            // Attach event listeners after rendering content
            modal.querySelector('#prev-year').addEventListener('click', () => {
                selectedYear--
                renderModalContent()
            })
            modal.querySelector('#next-year').addEventListener('click', () => {
                selectedYear++
                renderModalContent()
            })
            modal.querySelectorAll('.month-btn').forEach(button => {
                button.addEventListener('click', e => {
                    selectedMonth = parseInt(e.target.dataset.month)
                    const newMonthString = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`

                    // Update the display and call the callback
                    document.getElementById('home-month-display').textContent =
                        newMonthString.replace('-', ' / ')
                    if (onApply) {
                        onApply(newMonthString)
                    }
                    modal.remove()
                })
            })
            modal
                .querySelector('#cancel-month-year')
                .addEventListener('click', () => {
                    modal.remove()
                })
        }

        renderModalContent() // Initial render
        document.body.appendChild(modal)

        modal.addEventListener('click', e => {
            if (e.target === modal) {
                modal.remove()
            }
        })
    }

    showWidgetOrderModal() {
        if (this._widgetSortable) {
            this._widgetSortable.destroy()
            this._widgetSortable = null
        }
        document.getElementById('widget-order-modal')?.remove()

        const modal = document.createElement('div')
        modal.id = 'widget-order-modal'
        modal.className =
            'fixed inset-0 bg-black bg-opacity-50 z-[60] flex items-center justify-center p-4 animation-fade-in'

        const renderList = () => {
            const order = this.app.pluginManager.widgetOrder
            const activeWidgets = order.filter(id =>
                this.app.pluginManager.homeWidgets.has(id)
            )
            const hiddenWidgets = this.app.pluginManager.hiddenWidgets

            if (activeWidgets.length === 0)
                return '<p class="text-center text-wabi-text-secondary py-4">無可用的小工具</p>'

            return activeWidgets
                .map((id, _index) => {
                    const name =
                        this.app.pluginManager.getPluginName(id) || '未知小工具'
                    const isHidden = hiddenWidgets.includes(id)
                    const eyeIcon = isHidden ? 'fa-eye-slash' : 'fa-eye'
                    const eyeColor = isHidden
                        ? 'text-wabi-text-secondary'
                        : 'text-wabi-primary'
                    const opacityClass = isHidden ? 'opacity-50' : ''

                    const safeId = escapeHTML(String(id))
                    const safeName = escapeHTML(String(name))

                    return `
                   <div class="sortable-item flex items-center justify-between p-3 bg-wabi-bg rounded-lg border border-wabi-border mb-2 transition-all ${opacityClass}" data-id="${safeId}">
                       <div class="flex items-center gap-2">
                           <div class="drag-handle cursor-grab text-wabi-text-secondary px-1 touch-none shrink-0">
                                <i class="fa-solid fa-grip-vertical"></i>
                           </div>
                           <span class="font-medium text-wabi-text-primary">${safeName}</span>
                       </div>
                       <button class="toggle-hide-btn p-2 hover:bg-wabi-surface rounded-md transition-colors ${eyeColor}" data-id="${safeId}">
                           <i class="fa-solid ${eyeIcon}"></i>
                       </button>
                   </div>
                `
                })
                .join('')
        }

        modal.innerHTML = `
            <div class="bg-wabi-surface rounded-xl max-w-sm w-full p-6 shadow-xl transform transition-all scale-100 flex flex-col max-h-[80vh]">
                <div class="flex items-center justify-between mb-4">
                    <h3 class="text-xl font-bold text-wabi-text-primary">調整顯示與順序</h3>
                    <button id="close-widget-modal" class="text-wabi-text-secondary hover:text-wabi-text-primary">
                        <i class="fa-solid fa-times text-xl"></i>
                    </button>
                </div>
                <div id="widget-order-list" class="overflow-y-auto flex-1 mb-4 space-y-2">
                    ${renderList()}
                </div>
                <div class="mt-auto pt-2 border-t border-wabi-border">
                     <p class="text-xs text-center text-wabi-text-secondary">拖曳調整順序，點擊眼睛圖示切換顯示</p>
                </div>
            </div>
        `
        document.body.appendChild(modal)

        const listEl = modal.querySelector('#widget-order-list')

        this._widgetSortable = new Sortable(listEl, {
            animation: 150,
            handle: '.drag-handle',
            ghostClass: 'opacity-50',
            onEnd: async () => {
                const items = listEl.querySelectorAll('.sortable-item')
                const newOrder = Array.from(items).map(item => item.dataset.id)
                this.app.pluginManager.widgetOrder = newOrder
                await this.app.pluginManager.saveWidgetOrder()
            },
        })

        const bindEvents = () => {
            modal.querySelectorAll('.toggle-hide-btn').forEach(btn => {
                btn.addEventListener('click', async _e => {
                    const id = btn.dataset.id
                    const hiddenWidgets = this.app.pluginManager.hiddenWidgets

                    if (hiddenWidgets.includes(id)) {
                        this.app.pluginManager.hiddenWidgets =
                            hiddenWidgets.filter(wId => wId !== id)
                    } else {
                        this.app.pluginManager.hiddenWidgets.push(id)
                    }

                    await this.app.pluginManager.saveHiddenWidgets()

                    // Update UI for the specific item without re-rendering the whole list (to avoid interrupting sortable)
                    const itemEl = btn.closest('.sortable-item')
                    const icon = btn.querySelector('i')

                    if (this.app.pluginManager.hiddenWidgets.includes(id)) {
                        icon.classList.remove('fa-eye')
                        icon.classList.add('fa-eye-slash')
                        btn.classList.remove('text-wabi-primary')
                        btn.classList.add('text-wabi-text-secondary')
                        itemEl.classList.add('opacity-50')
                    } else {
                        icon.classList.remove('fa-eye-slash')
                        icon.classList.add('fa-eye')
                        btn.classList.remove('text-wabi-text-secondary')
                        btn.classList.add('text-wabi-primary')
                        itemEl.classList.remove('opacity-50')
                    }
                })
            })
        }
        bindEvents()

        const close = () => {
            if (this._widgetSortable) {
                this._widgetSortable.destroy()
                this._widgetSortable = null
            }
            modal.remove()
            // Re-render home widgets to reflect changes immediately
            this.app.pluginManager.renderHomeWidgets(
                document.getElementById('plugin-home-widgets')
            )
        }

        modal
            .querySelector('#close-widget-modal')
            .addEventListener('click', close)
    }

    destroy() {
        this._loadToken++
        this._budgetToken++
        if (this.app?.budgetManager) {
            if (typeof this.app.budgetManager.closeBudgetModal === 'function') {
                this.app.budgetManager.closeBudgetModal()
            }
            if (
                typeof this.app.budgetManager.closeBudgetMonthPickerModal ===
                'function'
            ) {
                this.app.budgetManager.closeBudgetMonthPickerModal()
            }
        }
        if (this._widgetSortable) {
            this._widgetSortable.destroy()
            this._widgetSortable = null
        }
        document.getElementById('month-year-picker-modal')?.remove()
        document.getElementById('widget-order-modal')?.remove()
    }
}
