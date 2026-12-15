import {
    formatCurrency,
    formatDate,
    formatDateToString,
    getDateRange,
    escapeHTML,
    getSafeIconClass,
    getSafeBgColorStyle,
    closeModalWithAnimation,
    calculateEffectiveRecordAmount,
    buildDebtLookupMaps,
    findDebtForRecord,
    isDebtSettlementRecord,
} from './utils.js'
import { createDateRangeModal } from './datePickerModal.js'

function parseLocalDate(dateStr) {
    if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        const [y, m, d] = dateStr.split('-').map(Number)
        return new Date(y, m - 1, d)
    }
    return new Date(dateStr)
}

let isAppFirstLoaded = true

export function resetAppFirstLoaded(val = true) {
    isAppFirstLoaded = val
}

/** 明細頁可顯示/隱藏的欄位 id 清單（分類與金額為核心欄位，永遠顯示、不在此列） */
export const RECORD_FIELD_IDS = ['description', 'debtStatus', 'account', 'date']

/** 欄位管理器 UI 定義（標籤 + 提示文字） */
export const RECORD_FIELD_DEFS = [
    { id: 'description', label: '備註', hint: '顯示紀錄的備註文字' },
    { id: 'debtStatus', label: '欠款狀態', hint: '顯示欠款紀錄的待收/待還/已結清方向與對象' },
    { id: 'account', label: '帳戶', hint: '僅多帳戶模式下可用' },
    { id: 'date', label: '日期', hint: '多帳戶模式下顯示帳戶，此欄位自動停用' },
]

/**
 * 建置明細列欠款狀態標籤的文案、方向樣式與連結目標（純函數）
 * 依欠款方向區分：
 * - receivable（別人欠我／應收）：待收-{對方} / 待收-{對方}·部分 / 已收-{對方}
 * - payable（我欠別人／應付）：待還-{對方} / 待還-{對方}·部分 / 已還-{對方}
 * @param {Object} params
 * @param {Object|null} params.debt - 關聯欠款物件
 * @param {Object} params.record - 記帳紀錄
 * @param {Object} [params.contactsMap] - 聯絡人快取表
 * @param {boolean} [params.isDebtSettled=false] - 是否已結清
 * @param {boolean} [params.isPartialRepaid=false] - 是否部分還款中
 * @returns {{ label: string, badgeClass: string, iconClass: string, title: string, direction: 'receivable'|'payable'|null, resolvedDebtId: string|number|null }}
 */
export function buildDebtBadgeInfo({
    debt,
    record,
    contactsMap = {},
    isDebtSettled = false,
    isPartialRepaid = false,
}) {
    let direction = null
    if (debt?.type === 'receivable') {
        direction = 'receivable'
    } else if (debt?.type === 'payable') {
        direction = 'payable'
    } else if (record?.category === 'debt_collection') {
        direction = 'receivable'
    } else if (record?.category === 'debt_repayment') {
        direction = 'payable'
    }

    const contactId = debt?.contactId ?? record?.contactId
    const contactName =
        (contactId !== undefined &&
            contactId !== null &&
            contactsMap?.[contactId]?.name) ||
        debt?.contactName ||
        ''

    const resolvedDebtId = debt?.id ?? record?.debtId ?? null

    let label
    if (direction === 'receivable') {
        if (isDebtSettled) {
            label = contactName ? `已收-${contactName}` : '已收回'
        } else if (isPartialRepaid) {
            label = contactName ? `待收-${contactName}·部分` : '待收·部分'
        } else {
            label = contactName ? `待收-${contactName}` : '待收款'
        }
    } else if (direction === 'payable') {
        if (isDebtSettled) {
            label = contactName ? `已還-${contactName}` : '已還清'
        } else if (isPartialRepaid) {
            label = contactName ? `待還-${contactName}·部分` : '待還·部分'
        } else {
            label = contactName ? `待還-${contactName}` : '待還款'
        }
    } else if (isDebtSettled) {
        label = contactName ? `已結清-${contactName}` : '已結清'
    } else if (isPartialRepaid) {
        label = contactName ? `部分還款-${contactName}` : '部分還款'
    } else {
        label = contactName ? `待結清-${contactName}` : '待結清'
    }

    let badgeClass
    let iconClass
    let title
    if (isDebtSettled) {
        badgeClass =
            'bg-wabi-income/20 text-wabi-income border border-wabi-income/20'
        iconClass = 'fa-solid fa-circle-check'
        title =
            direction === 'receivable'
                ? '應收款項已收回 — 點擊查看關聯欠款'
                : direction === 'payable'
                  ? '應付款項已還清 — 點擊查看關聯欠款'
                  : '已結清'
    } else if (direction === 'receivable') {
        badgeClass = isPartialRepaid
            ? 'bg-sky-500/10 text-sky-700 border border-dashed border-sky-500/40 dark:bg-sky-500/20 dark:text-sky-300'
            : 'bg-sky-500/10 text-sky-700 border border-sky-500/20 dark:bg-sky-500/20 dark:text-sky-300'
        iconClass = 'fa-solid fa-arrow-down'
        title = isPartialRepaid
            ? '別人欠我（應收・部分已收回）— 點擊查看關聯欠款'
            : '別人欠我（應收款項）— 點擊查看關聯欠款'
    } else if (direction === 'payable') {
        badgeClass = isPartialRepaid
            ? 'bg-rose-500/10 text-rose-600 border border-dashed border-rose-500/40 dark:bg-rose-500/20 dark:text-rose-300'
            : 'bg-rose-500/10 text-rose-600 border border-rose-500/20 dark:bg-rose-500/20 dark:text-rose-300'
        iconClass = 'fa-solid fa-arrow-up'
        title = isPartialRepaid
            ? '我欠別人（應付・部分已償還）— 點擊查看關聯欠款'
            : '我欠別人（應付款項）— 點擊查看關聯欠款'
    } else {
        badgeClass =
            'bg-orange-100 text-orange-600 border border-orange-200 dark:bg-orange-900/30 dark:text-orange-300 dark:border-orange-700/40'
        iconClass = 'fa-solid fa-handshake'
        title = '查看關聯欠款'
    }

    return {
        label,
        badgeClass,
        iconClass,
        title,
        direction,
        resolvedDebtId,
    }
}

/**
 * 計算實際可見的明細欄位（純函數，可獨立測試）
 * @param {Array<string>} savedFields 使用者保存的欄位陣列（null/非陣列時回預設全顯示）
 * @param {boolean} advancedModeEnabled 多帳戶模式開關（true 時停用 date、false 時停用 account）
 * @returns {Array<string>} 過濾後的可見欄位 id 陣列
 */
export function getEffectiveVisibleFields(
    savedFields,
    advancedModeEnabled = false
) {
    let base
    if (Array.isArray(savedFields)) {
        base = savedFields.filter(id =>
            RECORD_FIELD_IDS.includes(id)
        )
    } else {
        base = [...RECORD_FIELD_IDS]
    }
    return base.filter(id => {
        if (id === 'date' && advancedModeEnabled) return false
        if (id === 'account' && !advancedModeEnabled) return false
        return true
    })
}

export class RecordsListManager {
    constructor(dataService, categoryManager, container) {
        this.dataService = dataService
        this.categoryManager = categoryManager
        this.container = container
        this.records = []
        this.accounts = [] // Store accounts for display
        this.debtsMap = {} // Store debts for display
        this.debtMaps = buildDebtLookupMaps([])
        this.advancedModeEnabled = false
        this.filters = {
            period: 'month',
            type: 'all',
            categories: new Set(),
            accounts: new Set(), // Add accounts filter
            customStartDate: null,
            customEndDate: null,
            searchQuery: '',
        }

        this.highlightGroupId = null

        // 明細欄位管理器：目前可見欄位（init 時從 per-ledger setting 載入）
        this.visibleFields = [...RECORD_FIELD_IDS]

        // Bind save method to call on page leave
        this._saveSessionFilters = this._saveSessionFilters.bind(this)
        window.addEventListener('beforeunload', this._saveSessionFilters)
    }

    async init() {
        // Restore session filters before setting up defaults ONLY if navigating within same app session (not fresh F5 reload)
        let sessionFilters = null
        if (isAppFirstLoaded) {
            sessionStorage.removeItem('jijun_records_filters')
            isAppFirstLoaded = false
        } else {
            sessionFilters = this._loadSessionFilters()
        }

        if (sessionFilters) {
            this.filters = sessionFilters
        } else {
            // Apply default records period setting
            try {
                const defaultPeriodSetting = await this.dataService.getSetting(
                    'defaultRecordsPeriod'
                )
                const defaultPeriod = defaultPeriodSetting?.value || 'month'

                if (defaultPeriod === 'last') {
                    const lastStateSetting = await this.dataService.getSetting(
                        'lastRecordsPeriodState'
                    )
                    if (lastStateSetting?.value) {
                        this.filters.period =
                            lastStateSetting.value.period || 'month'
                        this.filters.customStartDate =
                            lastStateSetting.value.customStartDate || null
                        this.filters.customEndDate =
                            lastStateSetting.value.customEndDate || null
                    }
                } else {
                    this.filters.period = defaultPeriod
                    const range = getDateRange(defaultPeriod)
                    this.filters.customStartDate = range.startDate
                    this.filters.customEndDate = range.endDate
                }
            } catch (err) {
                console.error(
                    'Failed to load default records period setting:',
                    err
                )
            }
        }

        const advancedMode = await this.dataService.getSetting(
            'advancedAccountModeEnabled'
        )
        this.advancedModeEnabled = !!advancedMode?.value

        // 載入明細欄位顯示設定（per-ledger）
        try {
            const fieldsSetting = await this.dataService.getSetting(
                this._recordFieldsSettingKey()
            )
            if (
                fieldsSetting &&
                Array.isArray(fieldsSetting.value)
            ) {
                this.visibleFields = fieldsSetting.value
            }
        } catch (err) {
            console.error(
                'Failed to load record display fields setting:',
                err
            )
        }

        if (this.advancedModeEnabled) {
            this.accounts = await this.dataService.getAccounts()
            this.container
                .querySelector('#records-account-filter-btn')
                .classList.remove('hidden')
        }

        this.modalsContainer = this.container.querySelector(
            '#records-modals-container'
        )
        this.setupEventListeners()
        this._restoreFilterUI()
        await this.loadAndRenderRecords()

        // Save initial state so "last" option works on next visit
        await this._saveLastPeriodState()
    }

    /** Save current filters to sessionStorage (persists across navigation within same tab) */
    _saveSessionFilters() {
        try {
            sessionStorage.setItem(
                'jijun_records_filters',
                JSON.stringify({
                    period: this.filters.period,
                    type: this.filters.type,
                    categories: Array.from(this.filters.categories),
                    accounts: Array.from(this.filters.accounts),
                    customStartDate: this.filters.customStartDate,
                    customEndDate: this.filters.customEndDate,
                    searchQuery: this.filters.searchQuery,
                })
            )
        } catch (error) {
            console.error('Failed to save session filters:', error)
        }
    }

    /** Restore filters from sessionStorage, or null if none */
    _loadSessionFilters() {
        try {
            const raw = sessionStorage.getItem('jijun_records_filters')
            if (!raw) return null
            const data = JSON.parse(raw)
            return {
                period: data.period || 'month',
                type: data.type || 'all',
                categories: new Set(data.categories || []),
                accounts: new Set(data.accounts || []),
                customStartDate: data.customStartDate || null,
                customEndDate: data.customEndDate || null,
                searchQuery: data.searchQuery || '',
            }
        } catch (error) {
            console.error('Failed to load session filters:', error)
            return null
        }
    }

    /** Restore UI state from current filters */
    _restoreFilterUI() {
        this.updatePeriodButtons()
        this.updateTypeButtons()
        this.updateHeaderTitle()
        // Restore search input
        const searchInput = this.container.querySelector(
            '#records-search-input'
        )
        const clearBtn = this.container.querySelector(
            '#records-clear-search-btn'
        )
        if (searchInput) {
            if (this.filters.searchQuery) {
                searchInput.value = this.filters.searchQuery
            }
            if (clearBtn) {
                clearBtn.classList.toggle('hidden', !searchInput.value.trim())
            }
        }
    }

    async _saveLastPeriodState() {
        try {
            await this.dataService.saveSetting({
                key: 'lastRecordsPeriodState',
                value: {
                    period: this.filters.period,
                    customStartDate: this.filters.customStartDate,
                    customEndDate: this.filters.customEndDate,
                },
            })
        } catch (error) {
            console.error('Failed to save last records period state:', error)
        }
    }

    /**
     * 明細欄位顯示設定的 per-ledger setting key
     * （suffix 規則與 pinnedAccounts / recurringOrder 相同）
     * @returns {string}
     */
    _recordFieldsSettingKey() {
        const suffix = this.dataService.activeLedgerId
            ? `_${this.dataService.activeLedgerId}`
            : ''
        return `recordDisplayFields${suffix}`
    }

    /** 目前實際可見的明細欄位（savedFields ∩ 依多帳戶模式可用性） */
    _getEffectiveVisibleFields() {
        return getEffectiveVisibleFields(
            this.visibleFields,
            this.advancedModeEnabled
        )
    }

    /**
     * 判斷欄位在目前模式下是否「可用」（可被使用者顯示/隱藏）
     * account 僅多帳戶模式可用、date 僅非多帳戶模式可用，其餘恆可用
     * @param {string} fieldId RECORD_FIELD_IDS 之一的欄位 id
     * @returns {boolean}
     */
    _isFieldAvailable(fieldId) {
        if (fieldId === 'account') return this.advancedModeEnabled
        if (fieldId === 'date') return !this.advancedModeEnabled
        return true
    }

    setupEventListeners() {
        // Listen for hash changes to save filters when navigating away
        this._hashChangeHandler = () => this._saveSessionFilters()
        window.addEventListener('hashchange', this._hashChangeHandler)

        this.container
            .querySelector('#records-period-filter')
            .addEventListener('click', e => {
                if (e.target.tagName === 'BUTTON') {
                    const period = e.target.dataset.period
                    if (period === 'custom') {
                        this.showDateRangeModal()
                    } else {
                        this.filters.period = period
                        const newRange = getDateRange(period)
                        this.filters.customStartDate = newRange.startDate
                        this.filters.customEndDate = newRange.endDate
                        this._saveLastPeriodState()
                        this.updatePeriodButtons()
                        this._saveSessionFilters()
                        this.loadAndRenderRecords()
                    }
                }
            })

        const prevBtn = this.container.querySelector('#prev-period-btn')
        const nextBtn = this.container.querySelector('#next-period-btn')
        const headerTitle = this.container.querySelector(
            '#records-header-title'
        )

        if (prevBtn)
            prevBtn.addEventListener('click', () => this.shiftDateRange(-1))
        if (nextBtn)
            nextBtn.addEventListener('click', () => this.shiftDateRange(1))
        if (headerTitle)
            headerTitle.addEventListener('click', () =>
                this.showDateRangeModal()
            )

        this.container
            .querySelector('#records-type-filter')
            .addEventListener('click', e => {
                if (e.target.tagName === 'BUTTON') {
                    this.filters.type = e.target.dataset.type
                    this.updateTypeButtons()
                    this._saveSessionFilters()
                    this.applyFiltersAndRender() // Re-apply filters on existing data
                }
            })

        this.container
            .querySelector('#records-category-filter-btn')
            .addEventListener('click', () => {
                this.showCategoryFilterModal()
            })

        if (this.advancedModeEnabled) {
            this.container
                .querySelector('#records-account-filter-btn')
                .addEventListener('click', () => {
                    this.showAccountFilterModal()
                })
        }

        const fieldsBtn = this.container.querySelector('#records-fields-btn')
        if (fieldsBtn)
            fieldsBtn.addEventListener('click', () =>
                this.showFieldsModal()
            )

        const searchInput = this.container.querySelector(
            '#records-search-input'
        )
        const clearBtn = this.container.querySelector(
            '#records-clear-search-btn'
        )

        const updateClearBtn = () => {
            if (clearBtn && searchInput) {
                clearBtn.classList.toggle('hidden', !searchInput.value.trim())
            }
        }

        if (searchInput) {
            searchInput.addEventListener('input', e => {
                this.filters.searchQuery = e.target.value.trim().toLowerCase()
                updateClearBtn()
                this._saveSessionFilters()
                this.applyFiltersAndRender()
            })
        }

        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                if (searchInput) {
                    searchInput.value = ''
                    searchInput.focus()
                }
                this.filters.searchQuery = ''
                updateClearBtn()
                this._saveSessionFilters()
                this.applyFiltersAndRender()
            })
        }
    }

    updatePeriodButtons() {
        this.container.querySelectorAll('.period-btn').forEach(btn => {
            const isMatch =
                btn.dataset.period === this.filters.period ||
                (btn.dataset.period === 'custom' &&
                    !['week', 'month', 'year'].includes(this.filters.period))
            if (isMatch) {
                btn.classList.add(
                    'bg-wabi-surface',
                    'text-wabi-primary',
                    'shadow-sm'
                )
                btn.classList.remove('text-wabi-text-secondary')
            } else {
                btn.classList.remove(
                    'bg-wabi-surface',
                    'text-wabi-primary',
                    'shadow-sm'
                )
                btn.classList.add('text-wabi-text-secondary')
            }
        })
    }

    updateTypeButtons() {
        this.container.querySelectorAll('.type-btn').forEach(btn => {
            if (btn.dataset.type === this.filters.type) {
                btn.classList.add(
                    'bg-wabi-surface',
                    'text-wabi-primary',
                    'shadow-sm'
                )
                btn.classList.remove('text-wabi-text-secondary')
            } else {
                btn.classList.remove(
                    'bg-wabi-surface',
                    'text-wabi-primary',
                    'shadow-sm'
                )
                btn.classList.add('text-wabi-text-secondary')
            }
        })
    }

    shiftDateRange(direction) {
        // Shift month by direction (-1 or 1)
        if (!this.filters.customStartDate) {
            const range = getDateRange('month')
            this.filters.customStartDate = range.startDate
            this.filters.customEndDate = range.endDate
        }

        const currentStart = parseLocalDate(this.filters.customStartDate)

        let newStart, newEnd
        if (this.filters.period === 'year') {
            newStart = new Date(currentStart.getFullYear() + direction, 0, 1)
            newEnd = new Date(currentStart.getFullYear() + direction, 11, 31)
        } else if (this.filters.period === 'week') {
            newStart = new Date(currentStart)
            newStart.setDate(newStart.getDate() + direction * 7)
            newEnd = new Date(newStart)
            newEnd.setDate(newStart.getDate() + 6)
        } else {
            // Default to month shifting for 'month' or 'custom'
            newStart = new Date(
                currentStart.getFullYear(),
                currentStart.getMonth() + direction,
                1
            )
            newEnd = new Date(
                currentStart.getFullYear(),
                currentStart.getMonth() + direction + 1,
                0
            )
        }

        this.filters.customStartDate = formatDateToString(newStart)
        this.filters.customEndDate = formatDateToString(newEnd)

        // When using arrows, if we are in custom mode, we stay in custom mode.
        // If we were in month/year/week, we stay in that mode but the dates are shifted.
        // However, standard getDateRange() is absolute (current month/week).
        // So shifting implies we switch to "custom" conceptually, but visually we can keep the current period highlighted
        // or switch to custom. Let's switch to custom to be accurate.
        this.filters.period = 'custom'
        this._saveLastPeriodState()
        this.updatePeriodButtons()

        this.loadAndRenderRecords()
    }

    updateHeaderTitle() {
        const titleEl = this.container.querySelector('#records-header-title')
        if (!titleEl) return

        const startStr = this.filters.customStartDate
        const endStr = this.filters.customEndDate
        if (!startStr || !endStr) {
            titleEl.textContent = '記帳紀錄'
            return
        }

        const start = parseLocalDate(startStr)
        const end = parseLocalDate(endStr)
        const today = new Date()
        const startY = start.getFullYear()
        const startM = start.getMonth() + 1
        const startD = start.getDate()
        const endY = end.getFullYear()
        const endM = end.getMonth() + 1
        const endD = end.getDate()

        // 判斷是否為「某個月的月初到月底」或是「某個月的月初到該月今日(如果是當月的話)」
        const isFirstDay = startD === 1
        const isLastDay = endD === new Date(endY, endM, 0).getDate()
        const isToday =
            endY === today.getFullYear() &&
            endM === today.getMonth() + 1 &&
            endD === today.getDate()

        if (
            startY === endY &&
            startM === endM &&
            isFirstDay &&
            (isLastDay || isToday)
        ) {
            // 顯示該月份
            titleEl.textContent = `${startY}年${startM}月`
        } else {
            // 顯示完整範圍
            if (startY === endY && startM === endM) {
                titleEl.textContent = `${startY}年${startM}月${startD}號 ~ ${endD}號`
            } else if (startY === endY) {
                titleEl.textContent = `${startY}年${startM}月${startD}號 ~ ${endM}月${endD}號`
            } else {
                titleEl.textContent = `${startY}年${startM}月${startD}號 ~ ${endY}年${endM}月${endD}號`
            }
        }
    }

    async loadAndRenderRecords() {
        const listContainer = this.container.querySelector(
            '#records-list-container'
        )
        listContainer.innerHTML =
            '<p class="text-center text-wabi-text-secondary py-8">載入中...</p>'

        const dateRange =
            this.filters.period === 'custom' && this.filters.customStartDate
                ? {
                      startDate: this.filters.customStartDate,
                      endDate: this.filters.customEndDate,
                  }
                : getDateRange(this.filters.period)

        // Ensure custom dates are synced back if period isn't custom
        if (this.filters.period !== 'custom') {
            this.filters.customStartDate = dateRange.startDate
            this.filters.customEndDate = dateRange.endDate
        }

        this.updateHeaderTitle()

        const records = await this.dataService.getRecords({
            startDate: this.filters.customStartDate,
            endDate: this.filters.customEndDate,
        })
        this.records = records // Store all records for the period

        // Batch load all debts unconditionally to populate full lookup maps
        // (handles record.debtId, debt.recordId, UUIDs across all ledgers)
        try {
            const allDebts = (await this.dataService.getDebts({ allLedgers: true })) || []
            this.debtMaps = buildDebtLookupMaps(allDebts)
            this.debtsMap = this.debtMaps.byId
        } catch (e) {
            console.warn('Failed to load debts for records list:', e)
            this.debtMaps = buildDebtLookupMaps([])
            this.debtsMap = {}
        }

        // Load contacts to display the counterparty name on debt labels
        this.contactsMap = {}
        try {
            if (typeof this.dataService.getContacts === 'function') {
                const contacts = await this.dataService.getContacts({
                    allLedgers: true,
                })
                for (const c of contacts) {
                    this.contactsMap[c.id] = c
                }
            }
        } catch (e) {
            console.warn('Failed to load contacts for records list:', e)
        }

        // Load groupMeta cache for grouped records display
        this.groupMetaCache = {}
        try {
            const groupIds = [...new Set(records.filter(r => r.groupId).map(r => r.groupId))]
            if (groupIds.length > 0 && typeof this.dataService.getAllGroupMeta === 'function') {
                const allGroupMeta = await this.dataService.getAllGroupMeta()
                const groupIdSet = new Set(groupIds.map(id => String(id)))
                for (const gm of allGroupMeta) {
                    if (groupIdSet.has(String(gm.id))) {
                        this.groupMetaCache[gm.id] = gm
                        this.groupMetaCache[String(gm.id)] = gm
                    }
                }
            }
        } catch (e) {
            console.warn('Failed to load groupMeta for records list:', e)
        }

        this.applyFiltersAndRender()
    }

    applyFiltersAndRender() {
        // 1. Apply all filters EXCEPT type to the master list for the period
        let baseFilteredRecords = this.records

        if (this.filters.categories.size > 0) {
            baseFilteredRecords = baseFilteredRecords.filter(r => {
                const scopedKey = `${r.type}:${r.category}`
                return (
                    this.filters.categories.has(scopedKey) ||
                    this.filters.categories.has(r.category)
                )
            })
        }

        if (this.advancedModeEnabled && this.filters.accounts.size > 0) {
            baseFilteredRecords = baseFilteredRecords.filter(r =>
                this.filters.accounts.has(String(r.accountId))
            )
        }

        if (this.filters.searchQuery) {
            const query = this.filters.searchQuery
            // Check if any group names match the search query
            const matchedGroupIds = new Set()
            if (this.groupMetaCache) {
                for (const meta of Object.values(this.groupMetaCache)) {
                    if (meta.name && meta.name.toLowerCase().includes(query)) {
                        matchedGroupIds.add(meta.id)
                    }
                }
            }
            baseFilteredRecords = baseFilteredRecords.filter(r => {
                const descriptionMatch =
                    r.description && r.description.toLowerCase().includes(query)
                const amountMatch = r.amount.toString().includes(query)
                // Include records if they belong to a matched group
                const groupMatch = r.groupId && matchedGroupIds.has(r.groupId)
                return descriptionMatch || amountMatch || groupMatch
            })
            // If group names matched, also include ALL records from matched groups
            if (matchedGroupIds.size > 0) {
                const matchedRecords = baseFilteredRecords.filter(
                    r => r.groupId && matchedGroupIds.has(r.groupId)
                )
                const matchedIds = new Set(matchedRecords.map(r => r.id))
                // Add any records from matched groups that weren't already included
                this.records.forEach(r => {
                    if (r.groupId && matchedGroupIds.has(r.groupId) && !matchedIds.has(r.id)) {
                        baseFilteredRecords.push(r)
                    }
                })
            }
        }

        // 2. Perform transfer offsetting on this base list to get records for summary calculation
        // 排除卡費扣繳/自動扣款平帳紀錄（這些屬於平帳性質，不計入轉帳對沖也不計入日常收支）
        const isCardPaymentRecord = r =>
            r.description?.startsWith('[卡費扣繳]') ||
            r.description?.startsWith('[自動扣款]')

        const transferRecords = baseFilteredRecords.filter(
            r => r.category === 'transfer' && !isCardPaymentRecord(r)
        )
        const normalRecords = baseFilteredRecords.filter(
            r => r.category !== 'transfer'
        )
        const excludedTransferIds = new Set()

        if (transferRecords.length > 1) {
            const expenseTransfers = transferRecords.filter(
                r => r.type === 'expense'
            )
            const incomeTransfers = [
                ...transferRecords.filter(r => r.type === 'income'),
            ] // Mutable copy

            expenseTransfers.forEach(expense => {
                const matchingIncomeIndex = incomeTransfers.findIndex(
                    income =>
                        income.amount === expense.amount &&
                        income.date === expense.date
                )
                if (matchingIncomeIndex !== -1) {
                    excludedTransferIds.add(expense.id)
                    excludedTransferIds.add(
                        incomeTransfers[matchingIncomeIndex].id
                    )
                    incomeTransfers.splice(matchingIncomeIndex, 1)
                }
            })
        }

        const recordsForSummary = normalRecords.concat(
            transferRecords.filter(r => !excludedTransferIds.has(r.id))
        )

        // 3. Calculate summary from the offset list and update UI
        // Need to consider debt status for correct calculation
        const summary = recordsForSummary.reduce(
            (acc, r) => {
                // Exclude debt collection, repayment, balance adjustment, and card repayments from summary calculation
                if (
                    r.category === 'debt_collection' ||
                    r.category === 'debt_repayment' ||
                    r.category === 'balance_adjustment' ||
                    isCardPaymentRecord(r)
                ) {
                    return acc
                }

                const debt = findDebtForRecord(r, this.debtMaps)
                const isGroupSettled = r.groupId
                    ? r.groupStatus === 'settled' ||
                      this.groupMetaCache?.[r.groupId]?.settled === true ||
                      this.groupMetaCache?.[String(r.groupId)]?.settled === true
                    : false
                const effectiveAmount = calculateEffectiveRecordAmount(r, debt, { isGroupSettled })

                if (r.type === 'income') acc.income += effectiveAmount
                else acc.expense += effectiveAmount
                return acc
            },
            { income: 0, expense: 0 }
        )

        this.container.querySelector('#total-income').textContent =
            formatCurrency(summary.income)
        this.container.querySelector('#total-expense').textContent =
            formatCurrency(summary.expense)

        // 4. Now, apply the final type filter to the summary list to get the records for DISPLAY
        let displayRecords = recordsForSummary
        if (this.filters.type !== 'all') {
            displayRecords = displayRecords.filter(
                r => r.type === this.filters.type
            )
        }

        // 5. Render the final list of records for display and update the count
        this.renderRecords(displayRecords)
        this.container.querySelector('#record-count').textContent =
            displayRecords.length
    }

    renderRecords(records) {
        const listContainer = this.container.querySelector(
            '#records-list-container'
        )
        if (records.length === 0) {
            listContainer.innerHTML = `
                <div class="flex flex-col items-center justify-center pt-16 text-center">
                    <i class="fa-regular fa-folder-open text-wabi-text-secondary text-5xl"></i>
                    <p class="mt-4 text-base font-medium text-wabi-text-primary">此期間沒有紀錄</p>
                    <p class="mt-1 text-sm text-wabi-text-secondary">試試看選擇其他篩選條件吧！</p>
                </div>
            `
            return
        }

        // Load groupMeta cache for display
        const groupMetaCache = this.groupMetaCache || {}

        // Group records by date, then by groupId within each date
        const groupedByDate = records.reduce((acc, record) => {
            const date = record.date
            if (!acc[date]) acc[date] = []
            acc[date].push(record)
            return acc
        }, {})

        listContainer.innerHTML = Object.keys(groupedByDate)
            .sort((a, b) => parseLocalDate(b) - parseLocalDate(a))
            .map(date => {
                const recordsOnDate = groupedByDate[date]

                // Separate grouped and non-grouped records
                const groupedRecords = recordsOnDate.filter(r => r.groupId)
                const standaloneRecords = recordsOnDate.filter(r => !r.groupId)

                // Group by groupId
                const byGroupId = groupedRecords.reduce((acc, r) => {
                    if (!acc[r.groupId]) acc[r.groupId] = []
                    acc[r.groupId].push(r)
                    return acc
                }, {})

                const dateHeader = `<h3 class="font-semibold text-wabi-text-primary px-2 pt-4 pb-2">${formatDate(date, 'long')}</h3>`

                // Render group blocks
                let groupsHtml = ''
                for (const [groupId, groupRecs] of Object.entries(byGroupId)) {
                    const meta = groupMetaCache[groupId] || {}
                    const groupName = meta.name || `群組 ${groupId.slice(0, 8)}`
                    // 總額（含所有紀錄）
                    const totalExpense = groupRecs.filter(r => r.type === 'expense').reduce((s, r) => s + (r.amount || 0), 0)
                    const totalIncome = groupRecs.filter(r => r.type === 'income').reduce((s, r) => s + (r.amount || 0), 0)
                    const netAmount = totalIncome - totalExpense
                    const isSettled = meta.settled === true

                    const netLabel = netAmount >= 0 ? '+' : ''

                    groupsHtml += `
                    <div class="group-block mb-2" data-group-id="${groupId}">
                        <div class="group-header flex flex-col md:flex-row md:items-center justify-between bg-wabi-primary/5 px-3 py-2 rounded-lg border border-wabi-primary/20 cursor-pointer hover:bg-wabi-primary/10 transition-colors gap-1.5 md:gap-2">
                            <div class="flex items-center justify-between min-w-0 w-full md:w-auto">
                                <div class="flex items-center gap-1.5 min-w-0">
                                    <i class="fa-solid fa-layer-group text-wabi-primary text-sm shrink-0"></i>
                                    <span class="font-medium text-wabi-text-primary text-sm truncate">${escapeHTML(groupName)}</span>
                                    <span class="text-[11px] text-wabi-text-secondary shrink-0">(${groupRecs.length}筆)</span>
                                    ${isSettled ? '<span class="text-[10px] bg-wabi-income/20 text-wabi-income px-1.5 py-0.5 rounded shrink-0 font-medium">已結清</span>' : ''}
                                </div>
                                <i class="fa-solid fa-chevron-down text-wabi-text-secondary text-xs group-chevron transition-transform ml-2 shrink-0 md:hidden" style="transform: rotate(180deg)"></i>
                            </div>
                            <div class="flex items-center justify-between md:justify-end gap-2 text-xs shrink-0 text-wabi-text-secondary pl-5 md:pl-0 w-full md:w-auto">
                                <span>支出 ${formatCurrency(totalExpense)}</span>
                                <span class="text-wabi-border hidden md:inline">·</span>
                                <span class="font-medium ${netAmount >= 0 ? 'text-wabi-income' : 'text-wabi-expense'}">淨額 ${netLabel}${formatCurrency(netAmount)}</span>
                                <i class="fa-solid fa-chevron-down text-wabi-text-secondary text-xs group-chevron transition-transform ml-2 shrink-0 hidden md:block" style="transform: rotate(180deg)"></i>
                            </div>
                        </div>
                        <div class="group-body border-l-2 border-wabi-primary/20 pl-2 ml-1 mt-1 space-y-1">
                    `
                    // Render each record within the group with inGroupContext = true
                    groupsHtml += groupRecs.map(record => this._renderSingleRecord(record, true)).join('')
                    groupsHtml += `</div></div>`
                }

                // Render standalone records
                const standaloneHtml = standaloneRecords
                    .map(record => this._renderSingleRecord(record))
                    .join('')

                return dateHeader + groupsHtml + standaloneHtml
            })
            .join('')

        // Group expand/collapse toggle
        listContainer.querySelectorAll('.group-header').forEach(header => {
            header.addEventListener('click', () => {
                const groupBlock = header.closest('.group-block')
                const body = groupBlock.querySelector('.group-body')
                const chevrons = header.querySelectorAll('.group-chevron')
                body.classList.toggle('hidden')
                const isHidden = body.classList.contains('hidden')
                chevrons.forEach(c => {
                    c.style.transform = isHidden ? '' : 'rotate(180deg)'
                })
            })
        })

        // 分期圖標點擊跳轉
        listContainer.querySelectorAll('.amort-link-icon').forEach(icon => {
            icon.addEventListener('click', e => {
                e.preventDefault()
                e.stopPropagation()
                window.location.hash = '#amortizations'
            })
        })

        // 欠款按鈕點擊跳轉
        listContainer.querySelectorAll('.debt-link-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const debtId = btn.dataset.debtId;
                const groupId = btn.dataset.groupId;
                if (debtId) {
                    window.location.hash = `#debts?debtId=${encodeURIComponent(debtId)}`;
                } else if (groupId) {
                    window.location.hash = '#groups';
                }
            });
        });

        // Auto-expand and scroll to highlighted group
        if (this.highlightGroupId) {
            const groupBlock = listContainer.querySelector(`.group-block[data-group-id="${this.highlightGroupId}"]`)
            if (groupBlock) {
                const body = groupBlock.querySelector('.group-body')
                const chevrons = groupBlock.querySelectorAll('.group-chevron')
                if (body) {
                    body.classList.remove('hidden')
                    chevrons.forEach(c => {
                        c.style.transform = 'rotate(180deg)'
                    })
                }
                setTimeout(() => {
                    groupBlock.scrollIntoView({ behavior: 'smooth', block: 'center' })
                }, 300)
            }
            this.highlightGroupId = null
        }
    }

    _renderSingleRecord(record, inGroupContext = false) {
        const isIncome = record.type === 'income'
        // 欄位管理器：目前可見欄位
        const visibleFields = this._getEffectiveVisibleFields()
        const showDescription = visibleFields.includes('description')
        const showDebtStatus = visibleFields.includes('debtStatus')
        const showAccount = visibleFields.includes('account')
        const showDate = visibleFields.includes('date')
        const category = this.categoryManager.getCategoryById(
            record.type,
            record.category
        )
        const isTransfer = record.category === 'transfer'
        const isBalanceAdjustment =
            record.category === 'balance_adjustment'
        const icon = isBalanceAdjustment
            ? 'fa-solid fa-scale-balanced'
            : getSafeIconClass(category?.icon, 'fa-solid fa-question')
        const name = isTransfer
            ? '帳戶間轉帳'
            : isBalanceAdjustment
              ? '帳務差額'
              : category?.name || '未分類'
        const color = isBalanceAdjustment
            ? 'bg-purple-500'
            : category?.color || 'bg-gray-400'
        const debt = findDebtForRecord(record, this.debtMaps)
        const isGroupSettled = record.groupId
            ? record.groupStatus === 'settled' ||
              this.groupMetaCache?.[record.groupId]?.settled === true ||
              this.groupMetaCache?.[String(record.groupId)]?.settled === true
            : false
        const hasDebt = Boolean(debt || record.debtId || isGroupSettled)
        const hasAmortization = !!record.amortizationId

        // Check debt status and calculate display
        const isDebtSettled = Boolean(
            debt?.settled === true ||
            debt?.status === 'settled' ||
            debt?.isSettled === true ||
            Boolean(debt?.settledAt) ||
            isGroupSettled ||
            (debt?.remainingAmount !== undefined && Number(debt?.remainingAmount) <= 0) ||
            (debt?.amount !== undefined && Number(debt?.amount) <= 0 && (debt?.remainingAmount === undefined || Number(debt?.remainingAmount) <= 0))
        )
        const isReceivable = debt?.type === 'receivable' // 別人欠我
        const isDebtSettlement = isDebtSettlementRecord(record)

        const effectiveAmount = calculateEffectiveRecordAmount(record, debt, { isGroupSettled })

        const paidFromPayments = Array.isArray(debt?.payments)
            ? debt.payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
            : 0
        let originalDebt = Number(
            debt?.originalAmount ??
            (paidFromPayments > 0 ? (Number(debt?.amount || 0) + paidFromPayments) : null) ??
            debt?.amount ??
            0
        )
        if (originalDebt <= 0 && record.amount > 0 && debt) {
            originalDebt = Number(record.amount)
        }
        const remainingDebt = isDebtSettled
            ? 0
            : Number(debt?.remainingAmount ?? Math.max(0, originalDebt - paidFromPayments))
        const isPartialRepaid = Boolean(debt && !isDebtSettled && remainingDebt < originalDebt && remainingDebt >= 0)

        // Calculate display amount based on debt type and status
        let showArrow = false
        let strikethroughAmount = 0
        let arrowAmount = 0
        let arrowColor = 'text-wabi-income'

        if (hasDebt && !isDebtSettlement) {
            if (isGroupSettled && !debt && record.amount > 0) {
                showArrow = true
                strikethroughAmount = record.amount
                arrowAmount = 0
                arrowColor = 'text-wabi-income'
            } else if (!isIncome && isReceivable) {
                // 代墊支出：已還清或部分還款時顯示劃掉原額與箭頭指向實質/剩餘金額
                if (isDebtSettled || isPartialRepaid) {
                    showArrow = true
                    strikethroughAmount = record.amount
                    arrowAmount = effectiveAmount
                    arrowColor = effectiveAmount === 0 ? 'text-wabi-income' : 'text-wabi-expense'
                }
            } else if (isIncome && isReceivable) {
                // 別人欠我而產生的收入紀錄
                if (isDebtSettled || isPartialRepaid) {
                    showArrow = true
                    strikethroughAmount = 0
                    arrowAmount = effectiveAmount
                    arrowColor = 'text-wabi-income'
                }
            } else if (!isIncome && !isReceivable) {
                // 還別人錢
                if (isDebtSettled || isPartialRepaid) {
                    showArrow = true
                    strikethroughAmount = 0
                    arrowAmount = effectiveAmount
                    arrowColor = 'text-wabi-expense'
                }
            } else if (isIncome && !isReceivable) {
                // 先收別人的錢：還款時減少實質收入
                if (isDebtSettled || isPartialRepaid) {
                    showArrow = true
                    strikethroughAmount = record.amount
                    arrowAmount = effectiveAmount
                    arrowColor = 'text-wabi-income'
                }
            }
        }

        // #SEC05：歷史髒 color 走全站白名單（hex 或 bg-* class，髒值雙空→不輸出屬性）
        const safeBg = getSafeBgColorStyle(color)
        const colorStyle = safeBg.style ? `style="${safeBg.style}"` : ''
        const colorClass = safeBg.className

        let accountName = ''
        if (this.advancedModeEnabled) {
            if (record.accountId) {
                const account = this.accounts.find(
                    a => a.id === record.accountId
                )
                accountName = account
                    ? account.name
                    : '未指定帳戶'
            } else {
                accountName = '現金'
            }
        }

        const mainAmount = record.amount
        const debtBadge = hasDebt
            ? buildDebtBadgeInfo({
                  debt,
                  record,
                  contactsMap: this.contactsMap,
                  isDebtSettled,
                  isPartialRepaid,
              })
            : null

        const shouldDim =
            hasDebt && isDebtSettled && effectiveAmount === 0

        // Group badge (若已處於群組展開方框內則隱藏重複標籤)
        let groupBadgeHtml = ''
        if (record.groupId && !inGroupContext) {
            const meta = this.groupMetaCache?.[record.groupId] || {}
            const gName = meta.name || `群組`
            groupBadgeHtml = `<span class="text-[10px] bg-emerald-500/15 text-emerald-600 px-1.5 py-0.5 rounded font-medium"><i class="fa-solid fa-layer-group mr-0.5"></i>${escapeHTML(gName)}</span>`
        }

        const hasDescription = record.description && record.description.trim() !== ''

        const debtLinkAttr =
            debtBadge &&
            debtBadge.resolvedDebtId !== null &&
            debtBadge.resolvedDebtId !== ''
                ? `data-debt-id="${escapeHTML(String(debtBadge.resolvedDebtId))}"`
                : record.groupId
                  ? `data-group-id="${escapeHTML(String(record.groupId))}"`
                  : ''

        return `
            <a ${isTransfer || isBalanceAdjustment ? '' : `href="#add?id=${record.id}"`} class="record-item flex items-center gap-3 bg-wabi-surface px-3 py-2.5 justify-between rounded-lg border border-wabi-border ${isTransfer || isBalanceAdjustment ? '' : 'hover:border-wabi-primary transition-colors'} ${shouldDim ? 'opacity-60' : ''}">
            ${isTransfer || isBalanceAdjustment ? '<span class="compact-record-edit" aria-hidden="true"></span>' : '<span class="compact-record-edit" aria-hidden="true"><i class="fa-solid fa-pen"></i></span>'}
            <div class="flex items-center gap-3 flex-1 min-w-0 compact-record-main">
                <div class="flex items-center justify-center rounded-lg ${isTransfer ? 'bg-gray-400' : colorClass} text-white shrink-0 size-10" ${isTransfer ? '' : colorStyle}>
                    <i class="${isTransfer ? 'fa-solid fa-money-bill-transfer' : icon} text-xl"></i>
                </div>
                <div class="flex flex-col justify-center min-w-0 compact-record-text">
                    <div class="flex items-center gap-1.5 flex-wrap compact-record-category">
                        <p class="text-wabi-text-primary text-sm font-medium line-clamp-1">${escapeHTML(name)}</p>
                        ${hasAmortization ? '<i class="fa-solid fa-credit-card text-blue-500 text-xs cursor-pointer amort-link-icon" title="分期計畫"></i>' : ''}
                        ${hasDebt && showDebtStatus && debtBadge ? `
                            <button class="debt-link-btn inline-flex items-center gap-1 text-[10px] ${debtBadge.badgeClass} px-1.5 py-0.5 rounded hover:opacity-80 transition-all font-medium cursor-pointer max-w-[10.5rem]" ${debtLinkAttr} title="${escapeHTML(debtBadge.title)}">
                                <i class="${debtBadge.iconClass} text-[9px] shrink-0"></i>
                                <span class="truncate">${escapeHTML(debtBadge.label || '欠款')}</span>
                            </button>
                        ` : ''}
                        ${groupBadgeHtml}
                    </div>
                    ${hasDescription && showDescription ? `<p class="text-wabi-text-secondary text-xs font-normal line-clamp-2 break-all mt-0.5 compact-record-note">${escapeHTML(record.description)}</p>` : ''}
                </div>
            </div>
                <div class="shrink-0 text-right compact-record-amount">
                    ${
                        showArrow
                            ? `
                                <p class="text-wabi-text-secondary text-sm font-medium line-through">
                                    ${isIncome ? '+' : '-'} ${formatCurrency(strikethroughAmount)}
                                </p>
                                <p class="text-xs font-medium ${arrowColor}">
                                    → ${isIncome ? '+' : '-'}${formatCurrency(arrowAmount)}
                                </p>
                            `
                            : `
                                <p class="${isIncome ? 'text-wabi-income' : 'text-wabi-expense'} text-sm font-semibold">
                                    ${isIncome ? '+' : '-'} ${formatCurrency(mainAmount)}
                                </p>
                            `
                    }
                    ${this.advancedModeEnabled
                        ? (showAccount ? `<p class="text-[11px] text-wabi-text-secondary mt-0.5">${escapeHTML(accountName)}</p>` : '')
                        : (showDate ? `<p class="text-[11px] text-wabi-text-secondary mt-0.5">${formatDate(record.date, 'short')}</p>` : '')}
                </div>
            </a>
        `
    }

    showCategoryFilterModal() {
        const validRecords = this.records.filter(
            r =>
                r.category !== 'transfer' &&
                !isDebtSettlementRecord(r)
        )

        const expenseCategoryTotals = Object.create(null)
        const incomeCategoryTotals = Object.create(null)

        validRecords.forEach(record => {
            const debt = findDebtForRecord(record, this.debtMaps)
            const isGroupSettled = record.groupId
                ? record.groupStatus === 'settled' ||
                  this.groupMetaCache?.[record.groupId]?.settled === true ||
                  this.groupMetaCache?.[String(record.groupId)]?.settled === true
                : false
            const effectiveAmount = calculateEffectiveRecordAmount(record, debt, { isGroupSettled })
            const cat = record.category

            if (record.type === 'expense') {
                expenseCategoryTotals[cat] = (expenseCategoryTotals[cat] || 0) + effectiveAmount
            } else if (record.type === 'income') {
                incomeCategoryTotals[cat] = (incomeCategoryTotals[cat] || 0) + effectiveAmount
            }
        })

        // 收集支出與收入分類 ID
        const expenseCatIds = new Set(
            validRecords.filter(r => r.type === 'expense').map(r => r.category)
        )
        const incomeCatIds = new Set(
            validRecords.filter(r => r.type === 'income').map(r => r.category)
        )

        for (const key of this.filters.categories) {
            if (key.startsWith('expense:')) {
                expenseCatIds.add(key.slice('expense:'.length))
            } else if (key.startsWith('income:')) {
                incomeCatIds.add(key.slice('income:'.length))
            } else {
                if (this.categoryManager.getCategoryById('expense', key)) {
                    expenseCatIds.add(key)
                }
                if (this.categoryManager.getCategoryById('income', key)) {
                    incomeCatIds.add(key)
                }
            }
        }

        const renderCategoryItem = (type, catId) => {
            const category =
                this.categoryManager.getCategoryById(type, catId) ||
                { id: catId, name: catId }
            const catKey = `${type}:${catId}`
            const isChecked =
                this.filters.categories.has(catKey) ||
                this.filters.categories.has(catId)

            const total = type === 'expense'
                ? (expenseCategoryTotals[catId] || 0)
                : (incomeCategoryTotals[catId] || 0)

            const isZero = total === 0
            const isIncome = type === 'income'
            const amountClass = isZero
                ? 'text-wabi-text-secondary'
                : isIncome
                  ? 'text-wabi-income'
                  : 'text-wabi-expense'
            const sign = isZero ? '' : (isIncome ? '+' : '-')
            const formattedAmount = isZero
                ? formatCurrency(0)
                : `${sign} ${formatCurrency(Math.abs(total))}`

            // 在「全部」檢視下，若分類為 other/another，特別標示區分
            let displayName = category.name
            if (this.filters.type === 'all' && (catId === 'another' || catId === 'other')) {
                displayName = `${category.name} (${isIncome ? '收入' : '支出'})`
            }

            return `
                <label class="flex items-center justify-between p-3 bg-wabi-surface rounded-lg border border-wabi-border hover:border-wabi-primary/40 cursor-pointer transition-colors">
                    <div class="flex items-center min-w-0">
                        <input type="checkbox" data-cat-key="${catKey}" data-cat-id="${catId}" data-cat-type="${type}" class="h-5 w-5 rounded text-wabi-primary focus:ring-wabi-primary/50 shrink-0" ${isChecked ? 'checked' : ''}>
                        <span class="ml-3 text-wabi-text-primary text-sm font-medium truncate">${escapeHTML(displayName)}</span>
                    </div>
                    <span class="text-sm font-semibold shrink-0 ml-2 ${amountClass}">${formattedAmount}</span>
                </label>
            `
        }

        let bodyHtml = ''
        let modalTitle = '篩選類別'

        if (this.filters.type === 'expense') {
            modalTitle = '篩選支出類別'
            const itemsHtml = Array.from(expenseCatIds).map(id => renderCategoryItem('expense', id)).join('')
            bodyHtml = itemsHtml
                ? `<div class="space-y-2">${itemsHtml}</div>`
                : `<div class="py-8 text-center text-sm text-wabi-text-secondary">此期間沒有任何支出紀錄</div>`
        } else if (this.filters.type === 'income') {
            modalTitle = '篩選收入類別'
            const itemsHtml = Array.from(incomeCatIds).map(id => renderCategoryItem('income', id)).join('')
            bodyHtml = itemsHtml
                ? `<div class="space-y-2">${itemsHtml}</div>`
                : `<div class="py-8 text-center text-sm text-wabi-text-secondary">此期間沒有任何收入紀錄</div>`
        } else {
            modalTitle = '篩選類別'
            const expenseItemsHtml = Array.from(expenseCatIds).map(id => renderCategoryItem('expense', id)).join('')
            const incomeItemsHtml = Array.from(incomeCatIds).map(id => renderCategoryItem('income', id)).join('')

            bodyHtml = `
                ${expenseItemsHtml ? `
                    <div class="mb-4">
                        <div class="flex items-center justify-between pb-1.5 mb-2 border-b border-wabi-border text-xs font-semibold text-wabi-text-secondary uppercase tracking-wider">
                            <span><i class="fa-solid fa-arrow-trend-down text-wabi-expense mr-1.5"></i>支出類別</span>
                        </div>
                        <div class="space-y-2">
                            ${expenseItemsHtml}
                        </div>
                    </div>
                ` : ''}

                ${incomeItemsHtml ? `
                    <div class="mb-4">
                        <div class="flex items-center justify-between pb-1.5 mb-2 border-b border-wabi-border text-xs font-semibold text-wabi-text-secondary uppercase tracking-wider">
                            <span><i class="fa-solid fa-arrow-trend-up text-wabi-income mr-1.5"></i>收入類別</span>
                        </div>
                        <div class="space-y-2">
                            ${incomeItemsHtml}
                        </div>
                    </div>
                ` : ''}

                ${!expenseItemsHtml && !incomeItemsHtml ? `
                    <div class="py-8 text-center text-sm text-wabi-text-secondary">此期間沒有任何類別紀錄</div>
                ` : ''}
            `
        }

        const modalHtml = `
            <div id="category-filter-modal" class="fixed inset-0 bg-black/50 z-50 flex justify-center items-end animate-fade-in" role="dialog" aria-modal="true" aria-labelledby="cat-filter-title">
                <div class="bg-wabi-bg w-full max-w-lg rounded-t-2xl p-4 flex flex-col max-h-[80vh] animate-slide-up">
                    <div class="flex items-center justify-between mb-4">
                        <button id="toggle-all-cat-btn" class="text-xs font-medium text-wabi-primary hover:underline">全選 / 取消全選</button>
                        <h3 id="cat-filter-title" class="text-lg font-bold text-wabi-primary text-center">${escapeHTML(modalTitle)}</h3>
                        <div class="w-16"></div>
                    </div>
                    <div class="overflow-y-auto space-y-2 mb-4 pr-1">
                        ${bodyHtml}
                    </div>
                    <div class="flex gap-2 mt-auto pt-2 border-t border-wabi-border">
                        <button id="apply-cat-filter" class="flex-1 py-3 bg-wabi-accent text-wabi-primary font-bold rounded-lg hover:bg-wabi-accent/90 transition-colors">套用</button>
                        <button id="close-cat-modal" class="flex-1 py-3 bg-wabi-border text-wabi-text-primary rounded-lg hover:bg-wabi-border/80 transition-colors">關閉</button>
                    </div>
                </div>
            </div>
        `
        this.modalsContainer.innerHTML = modalHtml

        const catModal = this.modalsContainer.querySelector('#category-filter-modal')
        const closeCatModal = onClosed => {
            if (!catModal) {
                this.modalsContainer.innerHTML = ''
                if (typeof onClosed === 'function') onClosed()
                return
            }
            closeModalWithAnimation(
                catModal,
                catModal.querySelector('.animate-slide-up'),
                () => {
                    this.modalsContainer.innerHTML = ''
                    if (typeof onClosed === 'function') onClosed()
                }
            )
        }

        const toggleBtn = this.modalsContainer.querySelector('#toggle-all-cat-btn')
        if (toggleBtn) {
            toggleBtn.addEventListener('click', () => {
                const checkboxes = this.modalsContainer.querySelectorAll('input[type="checkbox"]')
                const anyUnchecked = Array.from(checkboxes).some(cb => !cb.checked)
                checkboxes.forEach(cb => {
                    cb.checked = anyUnchecked
                })
            })
        }

        this.modalsContainer
            .querySelector('#apply-cat-filter')
            .addEventListener('click', () => {
                const selected = new Set()
                this.modalsContainer
                    .querySelectorAll('input[type="checkbox"]:checked')
                    .forEach(el => {
                        const key = el.dataset.catKey || el.dataset.catId
                        if (key) selected.add(key)
                    })
                this.filters.categories = selected
                this._saveSessionFilters()
                this.applyFiltersAndRender()
                closeCatModal()
            })
        this.modalsContainer
            .querySelector('#close-cat-modal')
            .addEventListener('click', () => closeCatModal())

        // Close modal when clicking the overlay background
        if (catModal) {
            catModal.addEventListener('click', e => {
                if (e.target.id === 'category-filter-modal') {
                    closeCatModal()
                }
            })
        }
    }

    showAccountFilterModal() {
        const modalHtml = `
            <div id="account-filter-modal" class="fixed inset-0 bg-black/50 z-50 flex justify-center items-end animate-fade-in" role="dialog" aria-modal="true" aria-labelledby="acc-filter-title">
                <div class="bg-wabi-bg w-full max-w-lg rounded-t-2xl p-4 flex flex-col max-h-[80vh] animate-slide-up">
                    <h3 id="acc-filter-title" class="text-lg font-bold text-wabi-primary text-center mb-4">篩選帳戶</h3>
                    <div class="overflow-y-auto space-y-2 mb-4">
                        ${this.accounts
                            .map(account => {
                                const isChecked = this.filters.accounts.has(
                                    String(account.id)
                                )
                                return `
                                <label class="flex items-center justify-between p-3 bg-wabi-surface rounded-lg border border-wabi-border">
                                    <div class="flex items-center">
                                        <input type="checkbox" data-acc-id="${account.id}" class="h-5 w-5 rounded text-wabi-primary focus:ring-wabi-primary/50" ${isChecked ? 'checked' : ''}>
                                        <span class="ml-3 text-wabi-text-primary">${escapeHTML(account.name)}</span>
                                    </div>
                                </label>
                            `
                            })
                            .join('')}
                    </div>
                    <div class="flex gap-2 mt-auto pt-2 border-t border-wabi-border">
                        <button id="apply-acc-filter" class="flex-1 py-3 bg-wabi-accent text-wabi-primary font-bold rounded-lg">套用</button>
                        <button id="close-acc-modal" class="flex-1 py-3 bg-wabi-border text-wabi-text-primary rounded-lg">關閉</button>
                    </div>
                </div>
            </div>
        `
        this.modalsContainer.innerHTML = modalHtml

        const accModal = this.modalsContainer.querySelector('#account-filter-modal')
        const closeAccModal = onClosed => {
            if (!accModal) {
                this.modalsContainer.innerHTML = ''
                if (typeof onClosed === 'function') onClosed()
                return
            }
            closeModalWithAnimation(
                accModal,
                accModal.querySelector('.animate-slide-up'),
                () => {
                    this.modalsContainer.innerHTML = ''
                    if (typeof onClosed === 'function') onClosed()
                }
            )
        }

        this.modalsContainer
            .querySelector('#apply-acc-filter')
            .addEventListener('click', () => {
                const selected = new Set()
                this.modalsContainer
                    .querySelectorAll('input[type="checkbox"]:checked')
                    .forEach(el => selected.add(el.dataset.accId))
                this.filters.accounts = selected
                this._saveSessionFilters()
                this.applyFiltersAndRender()
                closeAccModal()
            })
        this.modalsContainer
            .querySelector('#close-acc-modal')
            .addEventListener('click', () => closeAccModal())

        // Close modal when clicking the overlay background
        if (accModal) {
            accModal.addEventListener('click', e => {
                if (e.target.id === 'account-filter-modal') {
                    closeAccModal()
                }
            })
        }
    }

    /**
     * 明細欄位管理器彈窗（顯示/隱藏各欄位）
     * 參考 Actual Budget v26.9.0 交易表格欄位管理器
     */
    showFieldsModal() {
        const rowsHtml = RECORD_FIELD_DEFS.map(def => {
            // 勾選狀態以「已保存」為準：available 欄位等同顯示狀態；
            // unavailable 欄位（disabled）保留原設定，避免「套用」時
            // 把使用者看不見的欄位偏好清掉（切回該模式時才生效）
            const checked = this.visibleFields.includes(def.id)
            // 可用性：advanced 模式下 date 停用、非 advanced 模式下 account 停用
            const fieldAvailable = this._isFieldAvailable(def.id)
            const disabled = !fieldAvailable
            const hint = disabled
                ? def.id === 'account'
                    ? '需開啟多帳戶模式'
                    : '多帳戶模式下顯示帳戶'
                : def.hint
            return `
            <label class="flex items-start justify-between gap-3 p-3 bg-wabi-surface rounded-lg border border-wabi-border ${disabled ? 'opacity-50' : ''}">
                <div class="flex items-start gap-3">
                    <input type="checkbox" data-field-id="${def.id}" class="h-5 w-5 mt-0.5 rounded text-wabi-primary focus:ring-wabi-primary/50" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
                    <div>
                        <span class="text-wabi-text-primary text-sm font-medium">${escapeHTML(def.label)}</span>
                        <p class="text-xs text-wabi-text-secondary mt-0.5">${escapeHTML(hint)}</p>
                    </div>
                </div>
            </label>
        `
        }).join('')

        const modalHtml = `
            <div id="fields-modal" class="fixed inset-0 bg-black/50 z-50 flex justify-center items-end" role="dialog" aria-modal="true" aria-labelledby="fields-modal-title">
                <div class="bg-wabi-bg w-full max-w-lg rounded-t-2xl p-4 flex flex-col max-h-[80vh]">
                    <h3 id="fields-modal-title" class="text-lg font-bold text-wabi-primary text-center">顯示欄位</h3>
                    <p class="text-xs text-wabi-text-secondary text-center mb-4">選擇明細頁每筆紀錄要顯示的資訊（分類與金額永遠顯示）</p>
                    <div class="overflow-y-auto space-y-2 mb-4">
                        ${rowsHtml}
                    </div>
                    <div class="flex gap-2 mt-auto pt-2 border-t border-wabi-border">
                        <button id="apply-fields-btn" class="flex-1 py-3 bg-wabi-accent text-wabi-primary font-bold rounded-lg">套用</button>
                        <button id="close-fields-modal" class="flex-1 py-3 bg-wabi-border text-wabi-text-primary rounded-lg">關閉</button>
                    </div>
                </div>
            </div>
        `
        this.modalsContainer.innerHTML = modalHtml

        this.modalsContainer
            .querySelector('#apply-fields-btn')
            .addEventListener('click', async () => {
                // 只改動「可用」（非 disabled）欄位：available 欄位依勾選狀態，
                // unavailable 欄位保留原設定——disabled checkbox 無法被使用者
                // 切換，若跟著寫入會把預設值（visibleFields 含全 id）清掉，
                // 造成切回該模式時欄位意外消失
                const availableIds = RECORD_FIELD_IDS.filter(id =>
                    this._isFieldAvailable(id)
                )
                const checkedAvailable = new Set()
                this.modalsContainer
                    .querySelectorAll('input[data-field-id]:checked')
                    .forEach(el => {
                        if (availableIds.includes(el.dataset.fieldId))
                            checkedAvailable.add(el.dataset.fieldId)
                    })
                // available 欄位：以勾選狀態為準（可重新加回已隱藏的欄位）；
                // unavailable 欄位：保留原設定（disabled checkbox 無法被切換）。
                // 注意：不能用 this.visibleFields.filter(...) —— 已隱藏的欄位
                // 不在 visibleFields 中，filter 永遠無法把它們加回，造成不可逆
                const next = RECORD_FIELD_IDS.filter(id => {
                    if (!availableIds.includes(id))
                        return this.visibleFields.includes(id)
                    return checkedAvailable.has(id)
                })
                try {
                    await this.dataService.saveSetting({
                        key: this._recordFieldsSettingKey(),
                        value: next,
                    })
                    this.visibleFields = next
                    this.applyFiltersAndRender()
                } catch (error) {
                    console.error('Failed to save record display fields:', error)
                } finally {
                    this.modalsContainer.innerHTML = ''
                }
            })
        this.modalsContainer
            .querySelector('#close-fields-modal')
            .addEventListener(
                'click',
                () => (this.modalsContainer.innerHTML = '')
            )

        // Close modal when clicking the overlay background
        this.modalsContainer
            .querySelector('#fields-modal')
            .addEventListener('click', e => {
                if (e.target.id === 'fields-modal') {
                    this.modalsContainer.innerHTML = ''
                }
            })
    }

    showDateRangeModal() {
        const modal = createDateRangeModal({
            initialStartDate: this.filters.customStartDate,
            initialEndDate: this.filters.customEndDate,
            onApply: (start, end) => {
                this.filters.period = 'custom'
                this.filters.customStartDate = start
                this.filters.customEndDate = end
                this._saveLastPeriodState()
                this._saveSessionFilters()
                this.updatePeriodButtons()
                this.loadAndRenderRecords()
            },
        })
        this.modalsContainer.appendChild(modal)
    }

    /** Clean up event listeners to prevent memory leaks when navigating away */
    destroy() {
        window.removeEventListener('beforeunload', this._saveSessionFilters)
        if (this._hashChangeHandler) {
            window.removeEventListener('hashchange', this._hashChangeHandler)
        }
    }
}
