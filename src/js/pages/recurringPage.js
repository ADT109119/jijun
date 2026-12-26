import {
    formatCurrency,
    showToast,
    formatDateToString,
    escapeHTML,
    customConfirm,
} from '../utils.js'
import Sortable from 'sortablejs'

export class RecurringPage {
    constructor(app) {
        this.app = app
    }

    async render() {
        this.app.appContainer.innerHTML = `
            <div class="page active p-4 pb-24 md:pb-8 max-w-3xl mx-auto">
                <!-- Header -->
                <div class="flex items-center justify-between mb-6">
                    <a href="#settings" class="text-wabi-text-secondary hover:text-wabi-primary">
                        <i class="fa-solid fa-chevron-left text-xl"></i>
                    </a>
                    <h1 class="text-xl font-bold text-wabi-primary">週期性交易</h1>
                    <div class="w-6"></div> <!-- Placeholder for alignment -->
                </div>

                <!-- Recurring Transaction List -->
                <div class="flex justify-between items-center mb-4">
                    <h3 class="text-lg font-bold text-wabi-primary">已設定項目</h3>
                    <button id="add-recurring-btn" class="bg-wabi-primary text-wabi-surface rounded-full w-8 h-8 flex items-center justify-center">
                        <i class="fa-solid fa-plus"></i>
                    </button>
                </div>
                <div id="recurring-list-container" class="space-y-2"></div>
            </div>
        `
        await this.setupRecurringPageListeners()
    }

    /**
     * 依自訂拖曳順序排列週期性交易
     * 未存過自訂順序或順序不含該筆 id 時，退回 nextDueDate 升序（穩定排序，同日期依 id）
     * @param {Array} txs - 週期性交易陣列
     * @param {Array<number>} savedOrder - 自訂順序（transaction id 陣列）
     * @returns {Array} 排序後的週期性交易陣列
     */
    static sortOrder(txs, savedOrder) {
        const ids = Array.isArray(savedOrder)
            ? savedOrder.filter(id => Number.isFinite(id))
            : []
        const pos = new Map(ids.map((id, i) => [id, i]))
        return [...txs].sort((a, b) => {
            const pa = pos.has(a.id) ? pos.get(a.id) : Number.MAX_SAFE_INTEGER
            const pb = pos.has(b.id) ? pos.get(b.id) : Number.MAX_SAFE_INTEGER
            if (pa !== pb) return pa - pb
            const da = a.nextDueDate || ''
            const db = b.nextDueDate || ''
            if (da !== db) return da.localeCompare(db)
            return a.id - b.id
        })
    }

    /**
     * 載取自訂排序（per-ledger，無自訂順序時回傳 null）
     */
    async _getSavedOrder() {
        try {
            let suffix = ''
            if (this.app.dataService.activeLedgerId) {
                suffix = `_${this.app.dataService.activeLedgerId}`
            }
            const setting = await this.app.dataService.getSetting(
                `recurringOrder${suffix}`
            )
            if (setting && Array.isArray(setting.value)) return setting.value
            return null
        } catch (e) {
            console.error('Failed to load recurring order:', e)
            return null
        }
    }

    /**
     * 儲存自訂排序（per-ledger）
     */
    async _saveOrder(order) {
        let suffix = ''
        if (this.app.dataService.activeLedgerId) {
            suffix = `_${this.app.dataService.activeLedgerId}`
        }
        await this.app.dataService.saveSetting({
            key: `recurringOrder${suffix}`,
            value: order,
        })
    }

    async setupRecurringPageListeners() {
        const pageElement = this.app.appContainer.querySelector('.page.active')
        if (!pageElement) return

        const recurringTxs =
            await this.app.dataService.getRecurringTransactions()
        const savedOrder = await this._getSavedOrder()
        const orderedTxs = RecurringPage.sortOrder(recurringTxs, savedOrder)
        const container = pageElement.querySelector('#recurring-list-container')
        // 先 destroy 舊 Sortable 實例，避免殘留對舊 DOM 的引用（列表清空的 re-render 也涵蓋）
        this._recurringSortable?.destroy()
        this._recurringSortable = null
        container.innerHTML = ''

        if (recurringTxs.length === 0) {
            container.innerHTML = `<p class="text-center text-wabi-text-secondary py-8">尚未建立任何週期性交易</p>`
            // Still need to set up the add button listener
        } else {
            for (const tx of orderedTxs) {
                const txEl = document.createElement('div')
                txEl.className =
                    'flex items-center justify-between bg-wabi-surface p-4 rounded-lg border border-wabi-border'
                txEl.setAttribute('data-id', tx.id)
                txEl.innerHTML = `
                    <div class="flex items-center gap-3">
                        <span class="drag-handle cursor-move text-wabi-text-secondary" title="拖曳調整順序"><i class="fa-solid fa-grip-vertical"></i></span>
                        <div>
                            <p class="font-medium text-wabi-text-primary">${escapeHTML(tx.description)}</p>
                            <p class="text-sm text-wabi-text-secondary">金額: ${formatCurrency(tx.amount)} | 下次日期: ${tx.nextDueDate}</p>
                        </div>
                    </div>
                    <div class="flex gap-2">
                        <button class="edit-recurring-btn" data-id="${tx.id}"><i class="fa-solid fa-pen text-wabi-text-secondary"></i></button>
                        <button class="delete-recurring-btn" data-id="${tx.id}"><i class="fa-solid fa-trash-can text-wabi-expense"></i></button>
                    </div>
                `
                container.appendChild(txEl)
            }

            // 拖曳排序（SortableJS，與預算分類排序一致的 onEnd 回寫模式）
            this._recurringSortable = new Sortable(container, {
                animation: 150,
                handle: '.drag-handle',
                ghostClass: 'opacity-50',
                onEnd: async () => {
                    // 只取容器直接子項（tx 卡片），避免抓到內部按鈕的 data-id
                    const newOrder = Array.from(container.children).map(
                        item => parseInt(item.dataset.id, 10)
                    )
                    await this._saveOrder(newOrder)
                },
            })
        }

        const addBtn = pageElement.querySelector('#add-recurring-btn')
        if (addBtn) {
            addBtn.addEventListener('click', async () => {
                await this.showRecurringTransactionModal()
            })
        }

        pageElement.querySelectorAll('.edit-recurring-btn').forEach(btn => {
            btn.addEventListener('click', async e => {
                const txId = parseInt(e.currentTarget.dataset.id, 10)
                const tx = recurringTxs.find(t => t.id === txId)
                await this.showRecurringTransactionModal(tx)
            })
        })

        pageElement.querySelectorAll('.delete-recurring-btn').forEach(btn => {
            btn.addEventListener('click', async e => {
                const txId = parseInt(e.currentTarget.dataset.id, 10)
                if (await customConfirm('確定要刪除此週期性交易嗎？')) {
                    await this.app.dataService.deleteRecurringTransaction(txId)
                    showToast('已刪除週期性交易')
                    this.render()
                }
            })
        })
    }

    async showRecurringTransactionModal(txToEdit = null) {
        const isEdit = !!txToEdit
        const modal = document.createElement('div')
        modal.id = 'recurring-tx-modal'
        modal.className =
            'fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4'

        // Ensure accounts are loaded
        const advancedModeSetting = await this.app.dataService.getSetting(
            'advancedAccountModeEnabled'
        )
        const advancedModeEnabled = !!advancedModeSetting?.value
        const accounts = advancedModeEnabled
            ? await this.app.dataService.getAccounts()
            : []

        // Prepare category and account options
        const expenseCategories = this.app.categoryManager
            .getAllCategories('expense')
            .map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`)
            .join('')
        const incomeCategories = this.app.categoryManager
            .getAllCategories('income')
            .map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`)
            .join('')
        const accountOptions = advancedModeEnabled
            ? accounts
                  .map(
                      acc =>
                          `<option value="${escapeHTML(acc.id)}">${escapeHTML(acc.name)}</option>`
                  )
                  .join('')
            : ''

        modal.innerHTML = `
            <div class="bg-wabi-bg rounded-lg max-w-sm w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
                <h3 class="text-lg font-bold text-wabi-primary">${isEdit ? '編輯' : '新增'}週期性交易</h3>

                <div>
                    <label class="text-sm">描述</label>
                    <input type="text" id="recurring-desc" value="${txToEdit ? escapeHTML(txToEdit.description) : ''}" class="w-full mt-1 p-2 rounded-lg border-wabi-border bg-wabi-surface">
                </div>

                <div>
                    <label class="text-sm">金額</label>
                    <input type="number" id="recurring-amount" value="${escapeHTML(txToEdit?.amount ?? '')}" class="w-full mt-1 p-2 rounded-lg border-wabi-border bg-wabi-surface">
                </div>

                <div>
                    <label class="text-sm">類型</label>
                    <div class="flex h-10 w-full items-center justify-center rounded-lg bg-gray-200/50 p-1 mt-1">
                        <button data-type="expense" class="recurring-type-btn flex-1 h-full rounded-md text-sm font-medium">支出</button>
                        <button data-type="income" class="recurring-type-btn flex-1 h-full rounded-md text-sm font-medium">收入</button>
                    </div>
                </div>

                <div>
                    <label class="text-sm">分類</label>
                    <select id="recurring-category" class="w-full mt-1 p-2 rounded-lg border-wabi-border bg-wabi-surface"></select>
                </div>

                ${
                    advancedModeEnabled
                        ? `
                <div>
                    <label class="text-sm">帳戶</label>
                    <select id="recurring-account" class="w-full mt-1 p-2 rounded-lg border-wabi-border bg-wabi-surface">${accountOptions}</select>
                </div>
                `
                        : ''
                }

                <div class="grid grid-cols-2 gap-4">
                    <div>
                        <label class="text-sm">頻率</label>
                        <select id="recurring-frequency" class="w-full mt-1 p-2 rounded-lg border-wabi-border bg-wabi-surface">
                            <option value="daily">每日</option>
                            <option value="weekly">每週</option>
                            <option value="monthly">每月</option>
                            <option value="yearly">每年</option>
                        </select>
                    </div>
                    <div>
                        <label class="text-sm">間隔</label>
                        <input type="number" id="recurring-interval" value="${escapeHTML(txToEdit?.interval || 1)}" min="1" class="w-full mt-1 p-2 rounded-lg border-wabi-border bg-wabi-surface">
                    </div>
                </div>

                <div>
                    <label class="text-sm">開始日期</label>
                    <input type="date" id="recurring-start-date" value="${escapeHTML(txToEdit?.startDate || formatDateToString(new Date()))}" class="w-full mt-1 p-2 rounded-lg border-wabi-border bg-wabi-surface">
                </div>

                <!-- Skip Rules -->
                <div id="skip-rules-container" class="space-y-2 pt-2 hidden">
                    <label class="text-sm font-medium text-wabi-text-primary">略過規則 (可選)</label>
                    <!-- Weekly Skip -->
                    <div id="skip-weekly-controls" class="hidden">
                        <div class="grid grid-cols-4 gap-2 text-center">
                            ${['日', '一', '二', '三', '四', '五', '六']
                                .map(
                                    (day, i) => `
                                <label class="p-2 rounded-lg border border-wabi-border has-[:checked]:bg-wabi-accent has-[:checked]:border-wabi-primary">
                                    <input type="checkbox" name="skipDayOfWeek" value="${i}" class="sr-only">
                                    <span>${day}</span>
                                </label>
                            `
                                )
                                .join('')}
                        </div>
                    </div>
                    <!-- Monthly Skip -->
                    <div id="skip-monthly-controls" class="hidden">
                        <label class="text-sm font-medium text-wabi-text-primary" for="skip-day-of-month-input">略過每月幾號:</label>
                        <input type="text" id="skip-day-of-month-input" placeholder="例如: 15, 31 (用逗號分隔)" class="w-full p-2 rounded-lg border-wabi-border bg-wabi-surface">
                    </div>
                    <!-- Yearly Skip -->
                    <div id="skip-yearly-controls" class="hidden">
                        <label class="text-sm font-medium text-wabi-text-primary" for="skip-month-of-year-input">略過每年幾月:</label>
                         <input type="text" id="skip-month-of-year-input" placeholder="例如: 7, 8 (用逗號分隔)" class="w-full p-2 rounded-lg border-wabi-border bg-wabi-surface">
                    </div>
                </div>

                <div class="flex gap-2 mt-6">
                    <button id="save-recurring-btn" class="flex-1 py-3 bg-wabi-accent text-wabi-primary font-bold rounded-lg">儲存</button>
                    <button id="cancel-recurring-btn" class="flex-1 py-3 bg-wabi-surface border border-wabi-border text-wabi-text-primary rounded-lg">取消</button>
                </div>
            </div>
        `
        modal.setAttribute('data-route-modal', 'true')
        document.body.appendChild(modal)

        const typeExpenseBtn = modal.querySelector(
            '.recurring-type-btn[data-type="expense"]'
        )
        const typeIncomeBtn = modal.querySelector(
            '.recurring-type-btn[data-type="income"]'
        )
        const categorySelect = modal.querySelector('#recurring-category')
        const frequencySelect = modal.querySelector('#recurring-frequency')
        let currentType = txToEdit?.type || 'expense'

        const skipRulesContainer = modal.querySelector('#skip-rules-container')
        const skipWeeklyControls = modal.querySelector('#skip-weekly-controls')
        const skipMonthlyControls = modal.querySelector(
            '#skip-monthly-controls'
        )
        const skipYearlyControls = modal.querySelector('#skip-yearly-controls')

        // Make all skip rule controls visible
        skipRulesContainer.classList.remove('hidden')
        skipWeeklyControls.classList.remove('hidden')
        skipMonthlyControls.classList.remove('hidden')
        skipYearlyControls.classList.remove('hidden')

        const updateCategoryOptions = () => {
            if (currentType === 'expense') {
                categorySelect.innerHTML = expenseCategories
                typeExpenseBtn.classList.add(
                    'bg-wabi-expense',
                    'text-wabi-surface'
                )
                typeIncomeBtn.classList.remove(
                    'bg-wabi-income',
                    'text-wabi-surface'
                )
            } else {
                categorySelect.innerHTML = incomeCategories
                typeIncomeBtn.classList.add(
                    'bg-wabi-income',
                    'text-wabi-surface'
                )
                typeExpenseBtn.classList.remove(
                    'bg-wabi-expense',
                    'text-wabi-surface'
                )
            }
        }

        updateCategoryOptions()

        if (txToEdit) {
            categorySelect.value = txToEdit.category
            if (advancedModeEnabled)
                modal.querySelector('#recurring-account').value =
                    txToEdit.accountId
            frequencySelect.value = txToEdit.frequency

            // Populate skip rules
            if (txToEdit.skipRules && Array.isArray(txToEdit.skipRules)) {
                txToEdit.skipRules.forEach(rule => {
                    const { type, values } = rule
                    if (type === 'dayOfWeek') {
                        values.forEach(day => {
                            const checkbox = modal.querySelector(
                                `input[name="skipDayOfWeek"][value="${day}"]`
                            )
                            if (checkbox) checkbox.checked = true
                        })
                    } else if (type === 'dayOfMonth') {
                        modal.querySelector('#skip-day-of-month-input').value =
                            values.join(', ')
                    } else if (type === 'monthOfYear') {
                        // Convert 0-indexed month back to 1-indexed for display
                        modal.querySelector('#skip-month-of-year-input').value =
                            values.map(m => m + 1).join(', ')
                    }
                })
            }
        }

        typeExpenseBtn.addEventListener('click', () => {
            currentType = 'expense'
            updateCategoryOptions()
        })
        typeIncomeBtn.addEventListener('click', () => {
            currentType = 'income'
            updateCategoryOptions()
        })

        const closeModal = () => modal.remove()
        modal
            .querySelector('#cancel-recurring-btn')
            .addEventListener('click', closeModal)
        modal.addEventListener('click', e => {
            if (e.target === modal) closeModal()
        })

        modal
            .querySelector('#save-recurring-btn')
            .addEventListener('click', async () => {
                const newStartDate = modal.querySelector(
                    '#recurring-start-date'
                ).value
                const preservedNextDueDate =
                    isEdit &&
                    txToEdit &&
                    newStartDate === txToEdit.startDate &&
                    txToEdit.nextDueDate
                        ? txToEdit.nextDueDate
                        : newStartDate
                const rawAccVal = modal.querySelector('#recurring-account')?.value
                const parsedAccId =
                    rawAccVal !== undefined && rawAccVal !== ''
                        ? parseInt(rawAccVal, 10)
                        : NaN
                const data = {
                    description: modal.querySelector('#recurring-desc').value,
                    amount: parseFloat(
                        modal.querySelector('#recurring-amount').value
                    ),
                    type: currentType,
                    category: categorySelect.value,
                    accountId:
                        advancedModeEnabled && Number.isFinite(parsedAccId)
                            ? parsedAccId
                            : null,
                    frequency: frequencySelect.value,
                    interval: Number(
                        modal.querySelector('#recurring-interval').value
                    ),
                    startDate: newStartDate,
                    nextDueDate: preservedNextDueDate,
                    skipRules: [],
                }

                // Parse all skip rules
                const weeklyValues = [
                    ...modal.querySelectorAll(
                        'input[name="skipDayOfWeek"]:checked'
                    ),
                ].map(cb => parseInt(cb.value, 10))
                if (weeklyValues.length > 0) {
                    data.skipRules.push({
                        type: 'dayOfWeek',
                        values: weeklyValues,
                    })
                }

                const monthlyInput = modal.querySelector(
                    '#skip-day-of-month-input'
                ).value
                const monthlyValues = monthlyInput
                    .split(',')
                    .map(s => parseInt(s.trim(), 10))
                    .filter(n => !isNaN(n) && n >= 1 && n <= 31)
                if (monthlyValues.length > 0) {
                    data.skipRules.push({
                        type: 'dayOfMonth',
                        values: monthlyValues,
                    })
                }

                const yearlyInput = modal.querySelector(
                    '#skip-month-of-year-input'
                ).value
                const yearlyValues = yearlyInput
                    .split(',')
                    .map(s => parseInt(s.trim(), 10))
                    .filter(n => !isNaN(n) && n >= 1 && n <= 12)
                if (yearlyValues.length > 0) {
                    // Convert to 0-indexed month for storage
                    data.skipRules.push({
                        type: 'monthOfYear',
                        values: yearlyValues.map(m => m - 1),
                    })
                }

                if (data.skipRules.length === 0) {
                    data.skipRules = null
                }

                if (
                    !data.description ||
                    !data.amount ||
                    data.amount <= 0 ||
                    !data.startDate
                ) {
                    showToast('請填寫所有必要欄位', 'error')
                    return
                }
                if (!Number.isInteger(data.interval) || data.interval < 1) {
                    showToast('重複間隔必須為大於 0 的整數', 'error')
                    return
                }

                const saveBtn = modal.querySelector('#save-recurring-btn')
                if (saveBtn?.disabled) return
                if (saveBtn) saveBtn.disabled = true
                try {
                    if (isEdit) {
                        await this.app.dataService.updateRecurringTransaction(
                            txToEdit.id,
                            {
                                ...txToEdit,
                                ...data,
                            }
                        )
                        showToast('週期性交易已更新')
                    } else {
                        await this.app.dataService.addRecurringTransaction(data)
                        showToast('週期性交易已新增')
                    }
                    this.render()
                    closeModal()
                } catch (err) {
                    console.error('儲存週期性交易失敗:', err)
                    showToast('儲存失敗，請稍後再試', 'error')
                    if (saveBtn) saveBtn.disabled = false
                }
            })
    }

    destroy() {
        if (this._recurringSortable) {
            this._recurringSortable.destroy()
            this._recurringSortable = null
        }
        document.getElementById('recurring-tx-modal')?.remove()
    }
}
