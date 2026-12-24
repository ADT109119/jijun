import { Chart, registerables } from 'chart.js'
import 'chartjs-adapter-date-fns'
import { zhTW } from 'date-fns/locale'
import {
    formatCurrency,
    getDateRange,
    escapeHTML,
    getSafeIconClass,
    isSafeHexColor,
    calculateEffectiveRecordAmount,
    buildDebtLookupMaps,
    findDebtForRecord,
    isDebtSettlementRecord,
} from './utils.js'
import { createDateRangeModal } from './datePickerModal.js'
import { computeNetCashflowBalance } from './dataService.js'

Chart.register(...registerables)

export class StatisticsManager {
    constructor(dataService, categoryManager) {
        this.dataService = dataService
        this.categoryManager = categoryManager
        this.container = null
        this.modalsContainer = null
        this.charts = {}
        this._destroyed = false
        this._renderToken = 0
        this._heatmapToken = 0
        this.accounts = []
        this.advancedModeEnabled = false
        this.contacts = []
        this.debtModeEnabled = false
        this.filters = {
            period: 'month',
            customStartDate: null,
            customEndDate: null,
            selectedAccountId: null, // null means all accounts
            selectedContactId: null, // null means all contacts (#MOZE-TGT)
        }
    }

    async renderStatisticsPage(container) {
        this.container = container
        this._destroyed = false
        const renderToken = ++this._renderToken

        const advancedMode = await this.dataService.getSetting(
            'advancedAccountModeEnabled'
        )
        this.advancedModeEnabled = !!advancedMode?.value

        if (this.advancedModeEnabled) {
            this.accounts = await this.dataService.getAccounts()
        }

        // 對象（聯絡人）篩選（#MOZE-TGT）：依附欠款管理功能開關，
        // 紀錄只透過 debtId → debt.contactId 取得對象歸屬
        const debtMode = await this.dataService.getSetting(
            'debtManagementEnabled'
        )
        this.debtModeEnabled = !!debtMode?.value
        if (this.debtModeEnabled && this.dataService.getContacts) {
            try {
                this.contacts = await this.dataService.getContacts()
            } catch (e) {
                console.warn('Failed to load contacts for stats:', e)
                this.contacts = []
            }
        } else {
            this.contacts = []
        }
        // 既選的聯絡人已不存在（被刪除）時重置篩選，避免幽靈篩選
        if (
            this.filters.selectedContactId !== null &&
            !this.contacts.some(c => c.id === this.filters.selectedContactId)
        ) {
            this.filters.selectedContactId = null
        }

        const accountFilterOptions = this.accounts
            .map(
                acc =>
                    `<option value="${acc.id}">${escapeHTML(acc.name)}</option>`
            )
            .join('')

        const accountFilterHTML = this.advancedModeEnabled
            ? `
                    <div class="min-w-0">
                        <label for="stats-account-filter" class="flex items-center gap-1.5 text-xs font-medium text-wabi-text-secondary mb-1.5">
                            <i class="fa-solid fa-wallet text-wabi-primary/70"></i>
                            <span>帳戶篩選</span>
                        </label>
                        <select id="stats-account-filter" class="w-full px-3 py-2 rounded-xl border border-wabi-border/80 bg-wabi-bg/70 text-sm text-wabi-text-primary focus:ring-2 focus:ring-wabi-primary/25 focus:border-wabi-primary transition-all">
                            <option value="all">所有帳戶</option>
                            ${accountFilterOptions}
                        </select>
                    </div>
                `
            : ''

        const contactFilterOptions = this.contacts
            .map(
                c =>
                    `<option value="${c.id}">${escapeHTML(c.name)}</option>`
            )
            .join('')

        const contactFilterHTML =
            this.debtModeEnabled && this.contacts.length > 0
                ? `
                    <div class="min-w-0">
                        <label for="stats-contact-filter" class="flex items-center gap-1.5 text-xs font-medium text-wabi-text-secondary mb-1.5">
                            <i class="fa-solid fa-user-tag text-wabi-primary/70"></i>
                            <span>對象篩選</span>
                        </label>
                        <select id="stats-contact-filter" class="w-full px-3 py-2 rounded-xl border border-wabi-border/80 bg-wabi-bg/70 text-sm text-wabi-text-primary focus:ring-2 focus:ring-wabi-primary/25 focus:border-wabi-primary transition-all">
                            <option value="all">所有對象</option>
                            ${contactFilterOptions}
                        </select>
                        <p class="text-[11px] text-wabi-text-secondary mt-1">僅統計與該對象欠款相關的紀錄</p>
                    </div>
                `
                : ''

        const hasBothFilters = Boolean(accountFilterHTML && contactFilterHTML)
        const filtersCardHTML =
            accountFilterHTML || contactFilterHTML
                ? `
                    <div class="wabi-card p-3.5 mb-5">
                        <div class="grid ${hasBothFilters ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'} gap-3">
                            ${accountFilterHTML}
                            ${contactFilterHTML}
                        </div>
                    </div>
                `
                : ''

        if (
            this._destroyed ||
            renderToken !== this._renderToken ||
            !this.container
        ) {
            return
        }
        this.container.innerHTML = `
            <!-- Time Range Selector -->
            <div class="wabi-segmented flex h-11 w-full items-center justify-center ${filtersCardHTML ? 'mb-4' : 'mb-5'}">
                <button data-period="week" class="period-btn flex-1 h-full rounded-full px-2 text-sm font-medium text-wabi-text-secondary">週</button>
                <button data-period="month" class="period-btn flex-1 h-full rounded-full px-2 text-sm font-medium wabi-pill-active">月</button>
                <button data-period="year" class="period-btn flex-1 h-full rounded-full px-2 text-sm font-medium text-wabi-text-secondary">年</button>
                <button data-period="custom" class="period-btn flex-1 h-full rounded-full px-2 text-sm font-medium text-wabi-text-secondary">自訂</button>
            </div>

            ${filtersCardHTML}

            <!-- Key Metric Cards -->
            <div class="grid grid-cols-2 gap-3 mb-6">
                <div class="wabi-tint-income flex flex-col gap-1.5 p-4 min-w-0">
                    <div class="flex items-center gap-1.5">
                        <span class="size-5 rounded-md bg-wabi-income/20 text-wabi-income flex items-center justify-center text-[10px] shrink-0"><i class="fa-solid fa-arrow-trend-up"></i></span>
                        <p class="text-xs font-medium text-wabi-text-secondary whitespace-nowrap">總收入</p>
                    </div>
                    <p id="stats-total-income" class="text-xl font-bold tracking-tight text-wabi-text-primary tabular-nums whitespace-nowrap truncate">$0</p>
                </div>
                <div class="wabi-tint-expense flex flex-col gap-1.5 p-4 min-w-0">
                    <div class="flex items-center gap-1.5">
                        <span class="size-5 rounded-md bg-wabi-expense/20 text-wabi-expense flex items-center justify-center text-[10px] shrink-0"><i class="fa-solid fa-arrow-trend-down"></i></span>
                        <p class="text-xs font-medium text-wabi-text-secondary whitespace-nowrap">總支出</p>
                    </div>
                    <p id="stats-total-expense" class="text-xl font-bold tracking-tight text-wabi-text-primary tabular-nums whitespace-nowrap truncate">$0</p>
                </div>
                <div class="col-span-2 wabi-card flex items-center justify-between px-4 py-3.5 gap-3">
                    <p class="text-sm font-medium text-wabi-text-secondary whitespace-nowrap">本期結餘</p>
                    <p id="stats-net-balance" class="text-xl font-bold tracking-tight text-wabi-primary tabular-nums whitespace-nowrap truncate">$0</p>
                </div>
                <div id="stats-account-balance-card" class="col-span-2 wabi-card flex items-center justify-between px-4 py-3.5 gap-3 hidden">
                    <p class="text-sm font-medium text-wabi-text-secondary whitespace-nowrap">帳戶餘額</p>
                    <p id="stats-account-balance" class="text-xl font-bold tracking-tight text-wabi-primary tabular-nums whitespace-nowrap truncate">$0</p>
                </div>
            </div>

            <!-- Donut Chart: Expense Distribution -->
            <div class="wabi-card p-5 sm:p-6 mb-6">
                <h2 class="text-base font-bold mb-4 text-wabi-primary">支出分佈</h2>
                <div id="stats-expense-donut-container" class="flex flex-col items-center gap-6 sm:flex-row">
                    <!-- Chart will be rendered here -->
                </div>
            </div>

            <!-- Donut Chart: Income Distribution -->
            <div class="wabi-card p-5 sm:p-6 mb-6">
                <h2 class="text-base font-bold mb-4 text-wabi-primary">收入分佈</h2>
                <div id="stats-income-donut-container" class="flex flex-col items-center gap-6 sm:flex-row">
                    <!-- Chart will be rendered here -->
                </div>
            </div>

            <!-- Line Chart: Income/Expense Trend -->
            <div class="wabi-card p-5 sm:p-6 mb-6">
                <h2 class="text-base font-bold mb-4 text-wabi-primary">收支趨勢</h2>
                <div class="relative h-48 w-full">
                    <canvas id="stats-trend-chart"></canvas>
                </div>
            </div>

            <!-- Heatmap: Annual Expense Activity -->
            <div class="wabi-card p-5 sm:p-6 mb-6">
                <h2 class="text-base font-bold mb-4 text-wabi-primary flex items-center gap-2">
                    <i class="fa-solid fa-fire text-orange-500"></i> 年度消費熱力圖
                </h2>
                <div class="overflow-x-auto pb-2">
                    <div id="stats-heatmap-container" class="min-w-[600px]">
                        <!-- Grid will be injected here -->
                    </div>
                </div>
                <div class="flex justify-end items-center gap-2 mt-2 text-xs text-wabi-text-secondary">
                    <span>跟錢包過不去</span>
                    <div class="flex gap-1">
                        <div class="size-3 bg-wabi-expense opacity-25 rounded-sm"></div>
                        <div class="size-3 bg-wabi-expense opacity-50 rounded-sm"></div>
                        <div class="size-3 bg-wabi-expense opacity-75 rounded-sm"></div>
                        <div class="size-3 bg-wabi-expense opacity-100 rounded-sm"></div>
                    </div>
                    <span>花錢如流水</span>
                </div>
            </div>

            <!-- Top Expenses List (New) -->
            <div class="rounded-xl bg-wabi-surface p-4 sm:p-6 shadow-sm border border-wabi-border mb-8">
                <h2 class="text-base font-bold mb-4 text-wabi-primary flex items-center gap-2">
                    <i class="fa-solid fa-ranking-star text-yellow-500"></i> 鉅額消費排行 (Top 5)
                </h2>
                <div id="stats-top-expenses-list" class="space-y-3">
                    <!-- List injected here -->
                </div>
            </div>

            <!-- Modals container -->
            <div id="stats-modals-container"></div>
        `
        this.modalsContainer = this.container.querySelector(
            '#stats-modals-container'
        )
        this.setupEventListeners()
        await this.loadStatisticsData()
    }

    setupEventListeners() {
        this.container.querySelectorAll('.period-btn').forEach(btn => {
            btn.addEventListener('click', e => {
                const period = e.target.dataset.period
                if (period === 'custom') {
                    this.showDateRangeModal()
                } else {
                    this.filters.period = period
                    this.updatePeriodButtons()
                    this.loadStatisticsData()
                }
            })
        })

        if (this.advancedModeEnabled) {
            const accountFilter = this.container.querySelector(
                '#stats-account-filter'
            )
            if (accountFilter) {
                accountFilter.addEventListener('change', e => {
                    this.filters.selectedAccountId =
                        e.target.value === 'all'
                            ? null
                            : parseInt(e.target.value, 10)
                    this.loadStatisticsData()
                })
            }
        }

        if (this.debtModeEnabled && this.contacts.length > 0) {
            const contactFilter = this.container.querySelector(
                '#stats-contact-filter'
            )
            if (contactFilter) {
                // 還原已選定的聯絡人（render 後 DOM 重建）
                if (this.filters.selectedContactId !== null) {
                    contactFilter.value = String(this.filters.selectedContactId)
                }
                contactFilter.addEventListener('change', e => {
                    this.filters.selectedContactId =
                        e.target.value === 'all'
                            ? null
                            : parseInt(e.target.value, 10)
                    this.loadStatisticsData()
                })
            }
        }
    }

    updatePeriodButtons() {
        this.container.querySelectorAll('.period-btn').forEach(btn => {
            if (btn.dataset.period === this.filters.period) {
                btn.classList.add('wabi-pill-active')
                btn.classList.remove('text-wabi-text-secondary')
            } else {
                btn.classList.remove('wabi-pill-active')
                btn.classList.add('text-wabi-text-secondary')
            }
        })
    }

    async loadStatisticsData() {
        if (this._destroyed || !this.container) return
        const renderToken = this._renderToken
        const dateRange =
            this.filters.period === 'custom' && this.filters.customStartDate
                ? {
                      startDate: this.filters.customStartDate,
                      endDate: this.filters.customEndDate,
                  }
                : getDateRange(this.filters.period)

        const offsetTransfers = this.filters.selectedAccountId === null
        const stats = await this.dataService.getStatistics(
            dateRange.startDate,
            dateRange.endDate,
            this.filters.selectedAccountId,
            offsetTransfers,
            this.filters.selectedContactId ?? null
        )
        if (
            this._destroyed ||
            renderToken !== this._renderToken ||
            !this.container
        ) {
            return
        }

        // Handle Account Balance display (#BAL-DRY：統一委派全站帳戶餘額單一真相源，與帳戶管理頁語意一致)
        const accountBalanceCard = this.container.querySelector(
            '#stats-account-balance-card'
        )
        if (
            accountBalanceCard &&
            this.advancedModeEnabled &&
            this.filters.selectedAccountId !== null
        ) {
            const account = this.accounts.find(
                a => a.id === this.filters.selectedAccountId
            )
            if (account) {
                let currentBalance
                if (
                    typeof this.dataService.calculateAccountCurrentBalance ===
                    'function'
                ) {
                    currentBalance =
                        await this.dataService.calculateAccountCurrentBalance(
                            account.id
                        )
                } else {
                    const allRecordsForAccount =
                        await this.dataService.getRecords({
                            accountId: this.filters.selectedAccountId,
                        })
                    const debts =
                        typeof this.dataService.getDebts === 'function'
                            ? await this.dataService.getDebts()
                            : []
                    currentBalance = computeNetCashflowBalance(
                        account.balance,
                        allRecordsForAccount,
                        debts
                    )
                }
                if (
                    this._destroyed ||
                    renderToken !== this._renderToken ||
                    !this.container
                ) {
                    return
                }

                const accountBalanceEl = accountBalanceCard.querySelector(
                    '#stats-account-balance'
                )
                if (accountBalanceEl) {
                    accountBalanceEl.textContent =
                        formatCurrency(currentBalance)
                }
                accountBalanceCard.classList.remove('hidden')
            }
        } else if (accountBalanceCard) {
            accountBalanceCard.classList.add('hidden')
        }

        this.updateSummaryCards(stats)
        this.renderTrendChart(stats.dailyTotals, dateRange)
        this.renderExpenseDonutChart(stats.expenseByCategory)
        this.renderIncomeDonutChart(stats.incomeByCategory)
        this.renderAnnualHeatmap(dateRange)
        this.renderTopExpenses(stats.records) // Pass records
    }

    renderTopExpenses(records) {
        const topList = records
            .filter(r => r.type === 'expense')
            .sort((a, b) => b.amount - a.amount)
            .slice(0, 5)

        const container = this.container.querySelector(
            '#stats-top-expenses-list'
        )
        if (!container) return

        if (topList.length === 0) {
            container.innerHTML =
                '<p class="text-sm text-center text-wabi-text-secondary">無消費紀錄</p>'
            return
        }

        container.innerHTML = topList
            .map((r, index) => {
                const category = this.categoryManager.getCategoryById(
                    'expense',
                    r.category
                )
                const categoryName = category
                    ? category.name
                    : r.category === 'others'
                      ? '其他'
                      : r.category
                const icon = getSafeIconClass(category ? category.icon : null, 'fa-solid fa-question')

                return `
                <div class="flex items-center justify-between p-3 rounded-lg bg-wabi-bg border border-wabi-border">
                    <div class="flex items-center gap-3">
                        <div class="flex size-8 items-center justify-center rounded-full bg-wabi-expense/20 text-wabi-expense font-bold text-xs">
                             ${index + 1}
                        </div>
                        <div>
                             <p class="text-sm font-bold text-wabi-text-primary">${escapeHTML(r.description || categoryName)}</p>
                             <div class="flex items-center gap-2 text-xs text-wabi-text-secondary">
                                 <span><i class="${escapeHTML(icon)} mr-1"></i>${escapeHTML(categoryName)}</span>
                                 <span>•</span>
                                 <span>${escapeHTML(r.date)}</span>
                             </div>
                        </div>
                    </div>
                    <span class="font-bold text-wabi-expense">${formatCurrency(r.amount)}</span>
                </div>
            `
            })
            .join('')
    }

    updateSummaryCards(stats) {
        if (!this.container) return
        const netBalance = stats.totalIncome - stats.totalExpense
        const incomeEl = this.container.querySelector('#stats-total-income')
        const expenseEl = this.container.querySelector('#stats-total-expense')
        const netEl = this.container.querySelector('#stats-net-balance')
        if (incomeEl) incomeEl.textContent = formatCurrency(stats.totalIncome)
        if (expenseEl) expenseEl.textContent = formatCurrency(stats.totalExpense)
        if (netEl) {
            netEl.textContent = formatCurrency(netBalance)
            netEl.className = `text-2xl font-bold tracking-tight ${netBalance >= 0 ? 'text-wabi-income' : 'text-wabi-expense'}`
        }
    }

    renderTrendChart(dailyData, dateRange) {
        const canvas = this.container?.querySelector('#stats-trend-chart')
        if (!canvas) return
        const ctx = canvas.getContext('2d')
        if (this.charts.trend) this.charts.trend.destroy()

        const labels = Object.keys(dailyData).sort()
        const incomeValues = labels.map(label => dailyData[label].income)
        const expenseValues = labels.map(label => dailyData[label].expense)

        this.charts.trend = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels,
                datasets: [
                    {
                        label: '收入',
                        data: incomeValues,
                        borderColor: getComputedStyle(document.documentElement).getPropertyValue('--wabi-income').trim() || '#6A9C89',
                        backgroundColor: (getComputedStyle(document.documentElement).getPropertyValue('--wabi-income').trim() || '#6A9C89') + '33',
                        fill: true,
                        tension: 0.3,
                    },
                    {
                        label: '支出',
                        data: expenseValues,
                        borderColor: getComputedStyle(document.documentElement).getPropertyValue('--wabi-expense').trim() || '#B95A5A',
                        backgroundColor: (getComputedStyle(document.documentElement).getPropertyValue('--wabi-expense').trim() || '#B95A5A') + '33',
                        fill: true,
                        tension: 0.3,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: {
                        type: 'time',
                        time: {
                            unit: this.getChartTimeUnit(dateRange),
                            tooltipFormat: 'yyyy-MM-dd',
                            displayFormats: {
                                day: 'MM-dd',
                                week: 'MM-dd',
                                month: 'yyyy-MM',
                            },
                        },
                        adapters: { date: { locale: zhTW } },
                        grid: { display: false },
                        ticks: { color: '#718096' },
                    },
                    y: {
                        grid: { color: '#E2E8F0' },
                        ticks: {
                            color: '#718096',
                            callback: value => formatCurrency(value, 0),
                        },
                    },
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        mode: 'index',
                        intersect: false,
                        callbacks: {
                            label: context =>
                                `${context.dataset.label}: ${formatCurrency(context.parsed.y)}`,
                        },
                    },
                },
            },
        })
    }

    renderExpenseDonutChart(expenseData) {
        const container = this.container?.querySelector(
            '#stats-expense-donut-container'
        )
        if (!container) return
        if (this.charts.expenseDonut) this.charts.expenseDonut.destroy()

        const totalExpense = Object.values(expenseData).reduce(
            (a, b) => a + b,
            0
        )
        if (totalExpense === 0) {
            container.innerHTML = `<p class="text-center text-wabi-text-secondary py-8">此期間無支出紀錄</p>`
            return
        }

        container.innerHTML = `
            <div class="relative flex size-40 items-center justify-center sm:size-48">
                <canvas id="stats-expense-donut-chart"></canvas>
                <div class="absolute text-center">
                    <p class="text-xs text-wabi-text-secondary">總支出</p>
                    <p class="text-lg font-bold text-wabi-primary">${formatCurrency(totalExpense)}</p>
                </div>
            </div>
            <div id="stats-expense-legend" class="w-full flex-1 space-y-3"></div>
        `

        const categoryData = Object.keys(expenseData)
            .map(id => {
                const category = this.categoryManager.getCategoryById(
                    'expense',
                    id
                )
                return {
                    id: id,
                    name: category?.name || '其他',
                    value: expenseData[id],
                    color: category?.color || 'bg-gray-400',
                }
            })
            .sort((a, b) => b.value - a.value)

        const labels = categoryData.map(c => c.name)
        const values = categoryData.map(c => c.value)
        // The color is a tailwind class like `bg-red-500`. We need the hex code for Chart.js.
        // This is a temporary solution. A better solution would be to have a mapping from tailwind classes to hex codes.
        const colors = categoryData.map(c => {
            // #SEC05：歷史髒 color 直接嵌入圖例 style/Chart.js 前過白名單，非法退回灰
            if (isSafeHexColor(c.color)) {
                return c.color // Already a hex code
            }
            const colorClass = c.color
            const match = colorClass.match(/bg-(.*)-(\d+)/)
            if (match) {
                const colorName = match[1]
                // This is a very simplified mapping and will not work for all tailwind colors.
                const colorMap = {
                    slate: '#64748b',
                    stone: '#78716c',
                    red: '#ef4444',
                    orange: '#f97316',
                    amber: '#f59e0b',
                    yellow: '#eab308',
                    lime: '#84cc16',
                    green: '#22c55e',
                    emerald: '#10b981',
                    teal: '#14b8a6',
                    cyan: '#06b6d4',
                    sky: '#0ea5e9',
                    blue: '#3b82f6',
                    indigo: '#6366f1',
                    violet: '#8b5cf6',
                    purple: '#a855f7',
                }
                return colorMap[colorName] || '#9ca3af'
            }
            return '#9ca3af' // default gray
        })

        const ctx = this.container
            .querySelector('#stats-expense-donut-chart')
            .getContext('2d')
        this.charts.expenseDonut = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: labels,
                datasets: [
                    {
                        data: values,
                        backgroundColor: colors,
                        borderWidth: values.length > 1 ? 2 : 0,
                        borderColor: getComputedStyle(document.documentElement).getPropertyValue('--theme-surface').trim()
                            ? `rgb(${getComputedStyle(document.documentElement).getPropertyValue('--theme-surface').trim()})`
                            : '#ffffff',
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '66%',
                plugins: {
                    legend: { display: false },
                    tooltip: { enabled: false },
                },
            },
        })

        // Custom Legend
        const legendContainer = this.container.querySelector(
            '#stats-expense-legend'
        )
        legendContainer.innerHTML = categoryData
            .map(
                (cat, i) => `
            <div class="flex items-center gap-2 text-sm">
                <span class="size-2.5 rounded-full shrink-0" style="background-color: ${colors[i]};"></span>
                <span class="text-wabi-text-primary font-medium truncate max-w-[42%]">${escapeHTML(cat.name)}</span>
                <span class="legend-leader"></span>
                <span class="font-bold text-wabi-text-primary tabular-nums shrink-0 text-xs sm:text-sm">${((cat.value / totalExpense) * 100).toFixed(0)}%</span>
                <span class="text-wabi-text-secondary tabular-nums shrink-0 min-w-[4.5rem] text-right">${formatCurrency(cat.value)}</span>
            </div>
        `
            )
            .join('')
    }

    renderIncomeDonutChart(incomeData) {
        const container = this.container?.querySelector(
            '#stats-income-donut-container'
        )
        if (!container) return
        if (this.charts.incomeDonut) this.charts.incomeDonut.destroy()

        const totalIncome = Object.values(incomeData).reduce((a, b) => a + b, 0)
        if (totalIncome === 0) {
            container.innerHTML = `<p class="text-center text-wabi-text-secondary py-8">此期間無收入紀錄</p>`
            return
        }

        container.innerHTML = `
            <div class="relative flex size-40 items-center justify-center sm:size-48">
                <canvas id="stats-income-donut-chart"></canvas>
                <div class="absolute text-center">
                    <p class="text-xs text-wabi-text-secondary">總收入</p>
                    <p class="text-lg font-bold text-wabi-primary">${formatCurrency(totalIncome)}</p>
                </div>
            </div>
            <div id="stats-income-legend" class="w-full flex-1 space-y-3"></div>
        `

        const categoryData = Object.keys(incomeData)
            .map(id => {
                const category = this.categoryManager.getCategoryById(
                    'income',
                    id
                )
                return {
                    id: id,
                    name: category?.name || '其他',
                    value: incomeData[id],
                    color: category?.color || 'bg-gray-400',
                }
            })
            .sort((a, b) => b.value - a.value)

        const labels = categoryData.map(c => c.name)
        const values = categoryData.map(c => c.value)
        const colors = categoryData.map(c => {
            // #SEC05：歷史髒 color 直接嵌入圖例 style/Chart.js 前過白名單，非法退回灰
            if (isSafeHexColor(c.color)) {
                return c.color // Already a hex code
            }
            const colorClass = c.color
            const match = colorClass.match(/bg-(.*)-(\d+)/)
            if (match) {
                const colorName = match[1]
                const colorMap = {
                    slate: '#64748b',
                    stone: '#78716c',
                    red: '#ef4444',
                    orange: '#f97316',
                    amber: '#f59e0b',
                    yellow: '#eab308',
                    lime: '#84cc16',
                    green: '#22c55e',
                    emerald: '#10b981',
                    teal: '#14b8a6',
                    cyan: '#06b6d4',
                    sky: '#0ea5e9',
                    blue: '#3b82f6',
                    indigo: '#6366f1',
                    violet: '#8b5cf6',
                    purple: '#a855f7',
                }
                return colorMap[colorName] || '#9ca3af'
            }
            return '#9ca3af'
        })

        const ctx = this.container
            .querySelector('#stats-income-donut-chart')
            .getContext('2d')
        this.charts.incomeDonut = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: labels,
                datasets: [
                    {
                        data: values,
                        backgroundColor: colors,
                        borderWidth: values.length > 1 ? 2 : 0,
                        borderColor: getComputedStyle(document.documentElement).getPropertyValue('--theme-surface').trim()
                            ? `rgb(${getComputedStyle(document.documentElement).getPropertyValue('--theme-surface').trim()})`
                            : '#ffffff',
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '66%',
                plugins: {
                    legend: { display: false },
                    tooltip: { enabled: false },
                },
            },
        })

        const legendContainer = this.container.querySelector(
            '#stats-income-legend'
        )
        legendContainer.innerHTML = categoryData
            .map(
                (cat, i) => `
            <div class="flex items-center gap-2 text-sm">
                <span class="size-2.5 rounded-full shrink-0" style="background-color: ${colors[i]};"></span>
                <span class="text-wabi-text-primary font-medium truncate max-w-[42%]">${escapeHTML(cat.name)}</span>
                <span class="legend-leader"></span>
                <span class="font-bold text-wabi-text-primary tabular-nums shrink-0 text-xs sm:text-sm">${((cat.value / totalIncome) * 100).toFixed(0)}%</span>
                <span class="text-wabi-text-secondary tabular-nums shrink-0 min-w-[4.5rem] text-right">${formatCurrency(cat.value)}</span>
            </div>
        `
            )
            .join('')
    }

    getChartTimeUnit(dateRange) {
        const days =
            (new Date(dateRange.endDate) - new Date(dateRange.startDate)) /
            (1000 * 60 * 60 * 24)
        if (days <= 14) return 'day'
        if (days <= 90) return 'week'
        return 'month'
    }

    showDateRangeModal() {
        const modal = createDateRangeModal({
            initialStartDate: this.filters.customStartDate,
            initialEndDate: this.filters.customEndDate,
            onApply: (start, end) => {
                this.filters.period = 'custom'
                this.filters.customStartDate = start
                this.filters.customEndDate = end
                this.updatePeriodButtons()
                this.loadStatisticsData()
            },
        })
        this.modalsContainer.appendChild(modal)
    }

    async renderAnnualHeatmap(dateRange) {
        if (this._destroyed || !this.container) return
        if (!this.container.querySelector('#stats-heatmap-container')) return

        const renderToken = this._renderToken
        const heatmapToken = ++this._heatmapToken

        // Determine target year locally (avoid UTC year-shift from new Date('YYYY-MM-DD'))
        let targetYear
        if (dateRange && typeof dateRange.startDate === 'string') {
            const [parsedYear] = dateRange.startDate.split('-').map(Number)
            targetYear = Number.isFinite(parsedYear)
                ? parsedYear
                : new Date().getFullYear()
        } else {
            targetYear = new Date().getFullYear()
        }

        // Fetch expense records for the target year, applying active account filter
        const queryFilters = {
            startDate: `${targetYear}-01-01`,
            endDate: `${targetYear}-12-31`,
            type: 'expense',
        }
        if (
            this.filters.selectedAccountId !== null &&
            this.filters.selectedAccountId !== undefined
        ) {
            queryFilters.accountId = this.filters.selectedAccountId
        }
        let records = (await this.dataService.getRecords(queryFilters)) || []

        // Exclude transfers, debt settlements (debt_collection, debt_repayment), and balance adjustments
        records = records.filter(
            r => r.category !== 'transfer' && !isDebtSettlementRecord(r)
        )

        // Pre-fetch debts for effective amount calculation & contact filtering (consistent with getStatistics)
        const allDebts =
            typeof this.dataService.getDebts === 'function'
                ? (await this.dataService.getDebts({ allLedgers: true })) || []
                : []
        if (
            this._destroyed ||
            renderToken !== this._renderToken ||
            heatmapToken !== this._heatmapToken ||
            !this.container
        ) {
            return
        }
        const container = this.container.querySelector(
            '#stats-heatmap-container'
        )
        if (!container) return
        // 所有非同步查詢完成並確認非過期呼叫後再清空重繪，避免快速切換篩選造成重複 append 742 格
        container.innerHTML = ''

        const debtMaps = buildDebtLookupMaps(allDebts)

        if (
            this.filters.selectedContactId !== null &&
            this.filters.selectedContactId !== undefined
        ) {
            const targetContactId = String(this.filters.selectedContactId)
            records = records.filter(r => {
                const debt = findDebtForRecord(r, debtMaps)
                const cid = debt ? debt.contactId : r.contactId
                return (
                    cid !== null &&
                    cid !== undefined &&
                    String(cid) === targetContactId
                )
            })
        }

        // Group by date using effective record amount
        const dailyCounts = {}
        let maxAmount = 0
        records.forEach(r => {
            const debt = findDebtForRecord(r, debtMaps)
            const isGroupSettled = r.groupStatus === 'settled'
            const effectiveAmount = calculateEffectiveRecordAmount(r, debt, {
                isGroupSettled,
            })
            if (effectiveAmount === 0) return
            const date = r.date // YYYY-MM-DD
            dailyCounts[date] = (dailyCounts[date] || 0) + effectiveAmount
            if (dailyCounts[date] > maxAmount) maxAmount = dailyCounts[date]
        })

        // Generate grid (53 weeks * 7 days)
        const startDate = new Date(targetYear, 0, 1)

        // CSS Grid
        container.style.display = 'grid'
        container.style.gridTemplateRows = 'repeat(7, 1fr)'
        container.style.gridAutoFlow = 'column'
        container.style.gap = '3px'

        const dayMilliseconds = 24 * 60 * 60 * 1000

        // We only show the target year
        const isLeapYear =
            (targetYear % 4 === 0 && targetYear % 100 !== 0) ||
            targetYear % 400 === 0
        const daysInYear = isLeapYear ? 366 : 365

        for (let i = 0; i < daysInYear + (7 - (daysInYear % 7)); i++) {
            // Fill up the grid columns
            const currentDate = new Date(
                startDate.getTime() + i * dayMilliseconds
            )
            if (currentDate.getFullYear() > targetYear) {
                const cell = document.createElement('div')
                cell.className = 'size-3 rounded-sm bg-transparent'
                container.appendChild(cell)
                continue
            }

                const year = currentDate.getFullYear()
                const month = String(currentDate.getMonth() + 1).padStart(2, '0')
                const day = String(currentDate.getDate()).padStart(2, '0')
                const dateStr = `${year}-${month}-${day}`
                const amount = dailyCounts[dateStr] || 0

            const cell = document.createElement('div')
            // Default color
            cell.className =
                'size-3 rounded-sm bg-wabi-border transition-all hover:ring-2 hover:ring-wabi-expense/50 cursor-pointer relative group'
            // Tooltip using title for now
            cell.title = `${dateStr}: $${amount}`

            if (amount > 0) {
                const intensity = amount / (maxAmount || 1)
                if (intensity > 0.75)
                    cell.className =
                        'size-3 rounded-sm bg-wabi-expense opacity-100 transition-all hover:ring-2 hover:ring-wabi-expense/50 cursor-pointer'
                else if (intensity > 0.5)
                    cell.className =
                        'size-3 rounded-sm bg-wabi-expense opacity-75 transition-all hover:ring-2 hover:ring-wabi-expense/50 cursor-pointer'
                else if (intensity > 0.25)
                    cell.className =
                        'size-3 rounded-sm bg-wabi-expense opacity-50 transition-all hover:ring-2 hover:ring-wabi-expense/50 cursor-pointer'
                else
                    cell.className =
                        'size-3 rounded-sm bg-wabi-expense opacity-25 transition-all hover:ring-2 hover:ring-wabi-expense/50 cursor-pointer'
            }

            container.appendChild(cell)
        }
    }

    destroy() {
        this._destroyed = true
        this._renderToken += 1
        this._heatmapToken += 1
        Object.values(this.charts).forEach(chart => chart?.destroy())
        this.charts = {}
    }
}
