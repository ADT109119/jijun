// ==================== 攤提/折舊/分期管理頁面 ====================
import {
    showToast,
    escapeHTML,
    formatDateToString,
    calculateAmortizationDetails,
    customConfirm,
    roundMoney,
} from '../utils.js'
import { showAmortizationModal } from '../amortizationModal.js'

// ==================== 常數 ====================
const TYPE_LABELS = {
    installment: {
        name: '分期付款',
        icon: 'fa-solid fa-credit-card',
        color: 'bg-blue-500',
    },
    depreciation: {
        name: '折舊',
        icon: 'fa-solid fa-building',
        color: 'bg-amber-500',
    },
    amortization: {
        name: '攤提',
        icon: 'fa-solid fa-chart-gantt',
        color: 'bg-purple-500',
    },
}

const STATUS_LABELS = {
    active: {
        name: '進行中',
        class: 'bg-green-100 text-green-700 border-green-200',
    },
    paused: {
        name: '已暫停',
        class: 'bg-amber-100 text-amber-700 border-amber-200',
    },
    completed: {
        name: '已完成',
        class: 'bg-gray-100 text-gray-500 border-gray-200',
    },
}

export class AmortizationsPage {
    constructor(app) {
        this.app = app
        this.statusFilter = 'active'
    }

    // ==================== 頁面渲染 ====================
    async render() {
        const amortizationEnabled = await this.app.dataService.getSetting(
            'amortizationEnabled'
        )
        if (!amortizationEnabled?.value) {
            window.location.hash = '#settings'
            return
        }

        const items = await this.app.dataService.getAmortizations()

        this.app.appContainer.innerHTML = `
            <div class="page active max-w-3xl mx-auto">
                <div class="flex items-center p-4 pb-2 justify-between bg-wabi-bg sticky top-0 z-10">
                    <a href="#settings" class="text-wabi-text-secondary hover:text-wabi-primary">
                        <i class="fa-solid fa-chevron-left text-xl"></i>
                    </a>
                    <h2 class="text-wabi-primary text-lg font-bold flex-1 text-center">攤提/分期管理</h2>
                    <button id="add-amort-btn" class="text-wabi-primary hover:text-wabi-accent">
                        <i class="fa-solid fa-plus text-xl"></i>
                    </button>
                </div>
                <div class="p-4 space-y-3 pb-24">
                    <p class="text-xs text-wabi-text-secondary mb-2">
                        <i class="fa-solid fa-circle-info mr-1"></i>
                        管理分期付款、資產折舊、費用攤提，系統會依設定自動記帳。
                    </p>
                    <div class="flex gap-2 mb-3 overflow-x-auto">
                        ${['all', 'active', 'paused', 'completed']
                            .map(
                                s => `
                            <button class="status-filter-btn px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap
                                ${this.statusFilter === s ? 'bg-wabi-primary text-wabi-surface' : 'bg-wabi-surface text-wabi-text-secondary border border-wabi-border hover:bg-wabi-bg'}"
                                data-status="${s}">
                                ${s === 'all' ? '全部' : STATUS_LABELS[s].name}
                            </button>
                        `
                            )
                            .join('')}
                    </div>
                    <div id="amort-list" class="space-y-3">
                        ${await this._renderList(items)}
                    </div>
                </div>
            </div>
        `
        this._setupListeners()
    }

    // ==================== 清單渲染 ====================
    async _renderList(items) {
        const filtered =
            this.statusFilter === 'all'
                ? items
                : items.filter(a => a.status === this.statusFilter)
        if (filtered.length === 0) {
            return `<div class="text-center py-12 text-wabi-text-secondary">
                <i class="fa-solid fa-receipt text-4xl mb-3 opacity-30"></i>
                <p class="text-sm">尚無攤提/分期項目</p>
            </div>`
        }

        // 批量預載：一次取回所有記錄與帳戶，避免每項 N+1 查詢
        const allRecords = await this.app.dataService.getRecords({
            allLedgers: true,
        })
        const recordsByAmortId = new Map()
        for (const r of allRecords) {
            if (r.amortizationId !== null && r.amortizationId !== undefined) {
                const list = recordsByAmortId.get(r.amortizationId) || []
                list.push(r)
                recordsByAmortId.set(r.amortizationId, list)
            }
        }
        const allAccounts = await this.app.dataService.getAccounts({
            allLedgers: true,
        })
        const accountById = new Map()
        for (const a of allAccounts) accountById.set(a.id, a)

        const htmls = await Promise.all(
            filtered.map(async item => {
                const type = TYPE_LABELS[item.type] || TYPE_LABELS.installment
                const status =
                    STATUS_LABELS[item.status] || STATUS_LABELS.active
                const progress =
                    item.periods > 0
                        ? Math.round(
                              (item.completedPeriods / item.periods) * 100
                          )
                        : 0
                const remaining = item.periods - item.completedPeriods
                const category = this.app.categoryManager.getCategoryById(
                    item.recordType || 'expense',
                    item.category
                )
                const historyRecords = recordsByAmortId.get(item.id) || []

                // upfront 額度狀態：已還 = 卡端 transfer 收入總和（兩腿不雙重計數）
                // + 起始已還期數基線（#MOZE-START：建立時跳過不補記的前 N 期）
                const startBaseline =
                    (item.startCompletedPeriods || 0) *
                    (item.amountPerPeriod || 0)
                const isUpfront = item.chargeMode === 'upfront'
                let upfrontLine = ''
                let hasDebit
                if (isUpfront && item.accountId) {
                    const card = accountById.get(item.accountId)
                    hasDebit = !!(card && card.autoPayAccountId)
                    const paidSoFar =
                        historyRecords
                            .filter(r => r.type === 'income')
                            .reduce((sum, r) => sum + r.amount, 0) +
                        startBaseline
                    const remainingOnCard = Math.max(
                        0,
                        (item.totalAmount || 0) - paidSoFar
                    )
                    upfrontLine = `
                        <div class="mt-1.5 flex items-center gap-2 text-xs flex-wrap">
                            <span class="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 border border-amber-500/30">
                                <i class="fa-solid fa-credit-card mr-1"></i>信用卡分期
                            </span>
                            <span class="text-wabi-text-secondary">佔用額度 <strong class="text-wabi-text-primary">$${this._formatAmount(remainingOnCard)}</strong> · 已還 <strong class="text-wabi-text-primary">$${this._formatAmount(paidSoFar)}</strong></span>
                            ${hasDebit ? '' : '<span class="text-amber-600 font-medium">未設定扣款帳戶，到期不產生扣款</span>'}
                        </div>`
                }

                // Check overpaid
                let overpaidWarning = ''
                if (item.status !== 'completed') {
                    // upfront 轉帳對含兩腿，只算卡端收入避免雙重計數
                    const paidRecords = isUpfront
                        ? historyRecords.filter(r => r.type === 'income')
                        : historyRecords
                    // + 起始已還期數基線（#MOZE-START）
                    const actualPaidSoFar =
                        paidRecords.reduce((sum, r) => sum + r.amount, 0) +
                        startBaseline
                    const principal = Math.max(
                        0,
                        item.totalAmount - (item.downPayment || 0)
                    )
                    const { exactTotalToPay } = calculateAmortizationDetails(
                        principal,
                        item.periods,
                        item.interestRate || 0,
                        item.frequency || 'monthly',
                        item.decimalStrategy || 'round'
                    )

                    if (actualPaidSoFar > exactTotalToPay) {
                        overpaidWarning = `<span class="text-[10px] px-2 py-0.5 rounded-full border shrink-0 bg-red-100 text-red-600 border-red-200"><i class="fa-solid fa-triangle-exclamation"></i> 已溢繳</span>`
                    }
                }

                return `
                <div class="bg-wabi-surface rounded-xl p-4 border border-wabi-border" data-amort-id="${item.id}">
                    <div class="flex items-start gap-3">
                        <div class="flex items-center justify-center rounded-xl text-white shrink-0 size-11 text-lg ${type.color}">
                            <i class="${type.icon}"></i>
                        </div>
                        <div class="flex-1 min-w-0">
                            <div class="flex items-center gap-2 mb-1 flex-wrap">
                                <p class="font-bold text-wabi-text-primary truncate">${escapeHTML(item.name)}</p>
                                <span class="text-[10px] px-2 py-0.5 rounded-full border shrink-0 ${status.class}">${status.name}</span>
                                ${overpaidWarning}
                            </div>
                            <div class="flex items-center gap-2 text-xs text-wabi-text-secondary mb-2">
                                <span>${type.name}</span><span>·</span>
                                <span>${escapeHTML(category?.name || '未分類')}</span>
                                ${item.interestRate ? `<span>· 利率 ${escapeHTML(item.interestRate)}%</span>` : ''}
                            </div>
                            <div class="w-full bg-wabi-bg rounded-full h-2 mb-1.5">
                                <div class="h-2 rounded-full transition-all ${item.status === 'completed' ? 'bg-green-500' : 'bg-wabi-primary'}" style="width: ${progress}%"></div>
                            </div>
                            <div class="flex justify-between text-[11px] text-wabi-text-secondary">
                                <span>已完成 ${item.completedPeriods}/${item.periods} 期</span>
                                <span>每期 $${this._formatAmount(item.amountPerPeriod)}</span>
                            </div>
                            <div class="mt-2 flex items-center gap-3 text-xs">
                                <span class="text-wabi-text-secondary">總額 <strong class="text-wabi-text-primary">$${this._formatAmount(item.totalAmount)}</strong></span>
                                ${item.downPayment ? `<span class="text-wabi-text-secondary">首付 <strong class="text-wabi-text-primary">$${this._formatAmount(item.downPayment)}</strong></span>` : ''}
                                ${remaining > 0 && item.status === 'active' ? `<span class="text-wabi-text-secondary">下期 <strong class="text-wabi-primary">${escapeHTML(item.nextDueDate)}</strong></span>` : ''}
                            </div>
                            ${upfrontLine}
                        </div>
                        <div class="flex flex-col gap-1 shrink-0">
                            ${
                                item.status !== 'completed'
                                    ? `
                                <button class="toggle-pause-btn p-1.5 text-wabi-text-secondary hover:text-amber-500 hover:bg-amber-500/10 rounded-lg transition-colors" data-id="${item.id}" title="${item.status === 'paused' ? '恢復' : '暫停'}">
                                    <i class="fa-solid ${item.status === 'paused' ? 'fa-play' : 'fa-pause'} text-sm"></i>
                                </button>
                                <button class="early-settle-btn p-1.5 text-wabi-text-secondary hover:text-wabi-accent hover:bg-wabi-accent/10 rounded-lg transition-colors" data-id="${item.id}" title="提前結清">
                                    <i class="fa-solid fa-money-bill-transfer text-sm"></i>
                                </button>`
                                    : ''
                            }
                            <button class="edit-amort-btn p-1.5 text-wabi-text-secondary hover:text-wabi-primary hover:bg-wabi-primary/10 rounded-lg transition-colors" data-id="${item.id}" title="編輯">
                                <i class="fa-solid fa-pen text-sm"></i>
                            </button>
                            <button class="delete-amort-btn p-1.5 text-wabi-text-secondary hover:text-wabi-expense hover:bg-wabi-expense/10 rounded-lg transition-colors" data-id="${item.id}" title="刪除">
                                <i class="fa-solid fa-trash text-sm"></i>
                            </button>
                        </div>
                    </div>
                </div>`
            })
        )
        return htmls.join('')
    }

    // ==================== 事件綁定 ====================
    _setupListeners() {
        document
            .getElementById('add-amort-btn')
            ?.addEventListener('click', () => {
                showAmortizationModal(this.app, null, {}, () => this.render())
            })
        document.querySelectorAll('.status-filter-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                this.statusFilter = btn.dataset.status
                await this.render()
            })
        })
        document.querySelectorAll('.edit-amort-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const item = await this.app.dataService.getAmortization(
                    parseInt(btn.dataset.id)
                )
                if (!item) return
                // 信用卡分期（upfront）：金額/期數已入账落帳，不支援編輯
                if (item.chargeMode === 'upfront') {
                    showToast('信用卡分期不支援編輯，請刪除後重建', 'warning')
                    return
                }
                showAmortizationModal(this.app, item, {}, () =>
                    this.render()
                )
            })
        })
        document.querySelectorAll('.toggle-pause-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const item = await this.app.dataService.getAmortization(
                    parseInt(btn.dataset.id)
                )
                if (!item) return
                const newStatus = item.status === 'paused' ? 'active' : 'paused'
                await this.app.dataService.updateAmortization(
                    parseInt(btn.dataset.id),
                    { status: newStatus }
                )
                showToast(
                    newStatus === 'paused' ? '已暫停' : '已恢復',
                    'success'
                )
                await this.render()
            })
        })
        document.querySelectorAll('.early-settle-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const item = await this.app.dataService.getAmortization(
                    parseInt(btn.dataset.id)
                )
                if (!item) return
                // 防重複點擊：DB 已是最新狀態，非進行中項目直接重繪
                if (item.status === 'completed') {
                    await this.render()
                    return
                }
                const done = await this._earlySettle(item)
                if (done) {
                    showToast('已提前結清', 'success')
                    await this.render()
                }
            })
        })
        document.querySelectorAll('.delete-amort-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const item = await this.app.dataService.getAmortization(
                    parseInt(btn.dataset.id)
                )
                if (!item) return
                if (
                    !(await customConfirm(
                        `確定要刪除「${item.name}」嗎？\n\n⚠️ 已產生的記帳紀錄不會被刪除。`
                    ))
                )
                    return
                await this.app.dataService.deleteAmortization(
                    parseInt(btn.dataset.id)
                )
                showToast('已刪除', 'success')
                await this.render()
            })
        })
    }

    // ==================== 提前結清 ====================
    /**
     * 提前結清：把剩餘期數金額一次入帳並結案（借鏡 MOZE「提前償還本金」）。
     * 剩餘金額 = 含息總額(exactTotalToPay) - 已入帳金額，四捨五入取整、下限 0。
     * upfront（信用卡分期）採與 processAmortizations 相同的「扣款帳戶支出 + 卡收入」
     * 轉帳對入帳，卡收入抵銷欠款釋放額度；periodic 採單筆原類型入帳。
     * @param {object} item 攤提/分期項目
     * @returns {Promise<boolean>} true = 已結清；false = 使用者取消或條件不足
     */
    async _earlySettle(item) {
        const principal = Math.max(
            0,
            (item.totalAmount || 0) - (item.downPayment || 0)
        )
        const { exactTotalToPay } = calculateAmortizationDetails(
            principal,
            item.periods,
            item.interestRate || 0,
            item.frequency || 'monthly',
            item.decimalStrategy || 'round'
        )
        // 已入帳金額：與 overpaidWarning 邏輯一致。
        // upfront 轉帳對含兩腿，只算卡端收入避免雙重計數。
        // + 起始已還期數基線（#MOZE-START：建立時跳過不補記的前 N 期）
        const historyRecords = await this.app.dataService.getRecords({
            amortizationId: item.id,
            allLedgers: true,
        })
        const paidSoFar =
            (historyRecords || [])
                .filter(r =>
                    item.chargeMode === 'upfront' ? r.type === 'income' : true
                )
                .reduce((sum, r) => sum + (r.amount || 0), 0) +
            (item.startCompletedPeriods || 0) * (item.amountPerPeriod || 0)
        const remaining =
            item.decimalStrategy === 'keep'
                ? Math.max(0, roundMoney(exactTotalToPay - paidSoFar))
                : Math.max(0, Math.round(exactTotalToPay - paidSoFar))

        // 信用卡分期：必須先有自動扣繳帳戶，否則扣款腿無歸屬
        let card = null
        if (item.chargeMode === 'upfront') {
            card = item.accountId
                ? await this.app.dataService.getAccount(item.accountId)
                : null
            if (!card || !card.autoPayAccountId) {
                showToast('信用卡分期需先設定自動扣繳帳戶', 'warning')
                return false
            }
        }

        const confirmed = await customConfirm(
            `提前結清「${item.name}」將一次入帳 $${this._formatAmount(remaining)}，並停止後續自動記帳。確定？`
        )
        if (!confirmed) return false

        if (remaining > 0) {
            const today = formatDateToString(new Date())
            if (item.chargeMode === 'upfront') {
                // 成對轉帳：扣款帳戶支出 + 卡收入（欄位對齊 main.js processAmortizations）
                const debitRecord = {
                    type: 'expense',
                    category: 'transfer',
                    amount: remaining,
                    description: `${item.name} 提前結清`,
                    date: today,
                    accountId: card.autoPayAccountId,
                    ledgerId: item.ledgerId,
                    amortizationId: item.id,
                }
                const incomeRecord = {
                    type: 'income',
                    category: 'transfer',
                    amount: remaining,
                    description: `${item.name} 提前結清入卡`,
                    date: today,
                    accountId: item.accountId,
                    ledgerId: item.ledgerId,
                    amortizationId: item.id,
                }
                await this.app.dataService.addRecord(debitRecord)
                await this.app.dataService.addRecord(incomeRecord)
            } else {
                const record = {
                    type: item.recordType || 'expense',
                    amount: remaining,
                    category: item.category,
                    description: `${item.name} 提前結清`,
                    date: today,
                    accountId: item.accountId || undefined,
                    ledgerId: item.ledgerId,
                    amortizationId: item.id,
                }
                await this.app.dataService.addRecord(record)
            }
        }

        // 結案：剩餘期數視為已完成，清空下期到期日（processAmortizations 不再觸發）
        await this.app.dataService.updateAmortization(item.id, {
            completedPeriods: item.periods,
            nextDueDate: null,
            status: 'completed',
        })
        return true
    }

    _formatAmount(num) {
        if (num === undefined || num === null || isNaN(num)) return '0'
        return num.toLocaleString('zh-TW', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 2,
        })
    }
}
