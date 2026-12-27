/**
 * AIToolExecutor — Protocol v2.1 統一工具預覽與執行引擎
 *
 * 負責將 parseAssistantResponse() 產出的 1..N 個工具調用轉換為：
 * 1. 人類可讀的動作卡片預覽（describeToolCall）
 * 2. 真實資料庫操作或統計查詢（executeCall / executeBatch）
 *
 * 支援工具：
 * - add_record（支援選填 group）
 * - transfer（雙筆 category='transfer' 轉出／轉入，對齊 accountsPage）
 * - add_debt（自動匹配或建立聯絡人，lend→receivable / borrow→payable）
 * - settle_debt（依 FIFO 結清／部分償還指定聯絡人欠款）
 * - create_group（建立群組並於同批次共享 name→groupId）
 * - add_to_group（新增紀錄並關聯指定群組，若群組未存在則自動建立）
 * - add_recurring（建立週期性交易）
 * - query_stats（即時統計查詢與口語摘要生成，不修改資料庫）
 * - chat_reply（純回覆，不修改資料庫）
 */

import { formatDateToString, formatCurrency, roundMoney } from './utils.js'
import { fuzzyMatchAccount, fuzzyMatchCategory } from './aiService.js'
import { TOOLS_BY_NAME } from './toolsSchema.js'

const WEEKDAY_LABELS = ['', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日']

const PERIOD_LABELS = {
    this_week: '本週',
    last_week: '上週',
    this_month: '本月',
    last_month: '上個月',
    this_year: '今年',
    last_year: '去年',
}

/**
 * 將 query_stats.period enum 解析為精確 YYYY-MM-DD 區間（週一為一週起點）
 * @param {string} period
 * @param {Date} [refDate]
 * @returns {{ startDate: string, endDate: string, label: string }}
 */
export function resolveStatsPeriod(period, refDate = new Date()) {
    const base = refDate instanceof Date ? new Date(refDate.getTime()) : new Date(refDate)
    const y = base.getFullYear()
    const m = base.getMonth()
    const d = base.getDate()

    const toStr = dt => formatDateToString(dt)
    const label = PERIOD_LABELS[period] || '本月'

    if (period === 'this_week' || period === 'last_week') {
        const dayOfWeek = base.getDay() // 0=Sun..6=Sat
        const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
        const monday = new Date(y, m, d + diffToMonday + (period === 'last_week' ? -7 : 0))
        const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6)
        return { startDate: toStr(monday), endDate: toStr(sunday), label }
    }
    if (period === 'last_month') {
        const start = new Date(y, m - 1, 1)
        const end = new Date(y, m, 0)
        return { startDate: toStr(start), endDate: toStr(end), label }
    }
    if (period === 'this_year') {
        return { startDate: `${y}-01-01`, endDate: `${y}-12-31`, label }
    }
    if (period === 'last_year') {
        return { startDate: `${y - 1}-01-01`, endDate: `${y - 1}-12-31`, label }
    }
    // 預設 this_month
    const start = new Date(y, m, 1)
    const end = new Date(y, m + 1, 0)
    return { startDate: toStr(start), endDate: toStr(end), label }
}

/**
 * 計算週期交易首次執行日（對齊 schedule_value）
 * @param {'monthly'|'weekly'} schedule
 * @param {number} scheduleValue
 * @param {string} [dateStr]
 * @param {Date} [refDate]
 * @returns {string} YYYY-MM-DD
 */
function resolveRecurringStartDate(schedule, scheduleValue, dateStr, refDate = new Date()) {
    if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        return dateStr
    }
    const base = new Date(refDate.getTime())
    const y = base.getFullYear()
    const m = base.getMonth()
    const d = base.getDate()

    if (schedule === 'monthly') {
        const targetDay = Math.max(1, Math.min(28, Number(scheduleValue) || 1))
        const target = new Date(y, m, targetDay)
        if (targetDay < d) {
            target.setMonth(target.getMonth() + 1)
        }
        return formatDateToString(target)
    }
    if (schedule === 'weekly') {
        // scheduleValue: 1=週一..7=週日 -> JS getDay(): 1..6, 0
        const targetJsDay = Number(scheduleValue) === 7 ? 0 : Math.max(0, Math.min(6, Number(scheduleValue) || 1))
        const diff = (targetJsDay - base.getDay() + 7) % 7
        const target = new Date(y, m, d + diff)
        return formatDateToString(target)
    }
    return formatDateToString(base)
}

export class AIToolExecutor {
    /**
     * @param {{ dataService: any, categoryManager?: any, groupManager?: any }} deps
     */
    constructor(deps = {}) {
        this.dataService = deps.dataService
        this.categoryManager = deps.categoryManager || null
        this.groupManager = deps.groupManager || null
    }

    /**
     * 將單一 tool call 格式化為 UI 卡片預覽資訊
     * @param {object} call - parseAssistantResponse 產出的 call 物件
     * @returns {{
     *   name: string,
     *   icon: string,
     *   badge: string,
     *   badgeTone: 'expense'|'income'|'transfer'|'debt'|'group'|'recurring'|'query'|'neutral',
     *   title: string,
     *   subtitle: string,
     *   amountText: string,
     *   details: string[],
     *   canExecute: boolean,
     *   isQuery: boolean,
     *   warningText: string
     * }}
     */
    describeToolCall(call) {
        const name = call?.name || 'unknown'
        const args = call?.args || {}
        const toolMeta = TOOLS_BY_NAME[name]
        const isQuery = toolMeta?.kind === 'query' || toolMeta?.kind === 'reply'
        const canExecute = Boolean(call?.valid && toolMeta && call?.args)
        const warningText = !call?.valid
            ? `格式有誤：${(call?.issues || []).join('、') || '無法執行'}`
            : call?.needsConfirmation
              ? `請確認項目：${(call?.issues || []).join('、')}`
              : ''

        const fmtAmt = n => (Number.isFinite(Number(n)) ? `$${formatCurrency(Number(n))}` : '')
        const datePart = args.date || '今天'

        switch (name) {
            case 'add_record': {
                const isIncome = args.type === 'income'
                const details = [
                    args.category ? `分類：${args.category}` : null,
                    args.account ? `帳戶：${args.account}` : null,
                    `日期：${datePart}`,
                    args.group ? `群組：${args.group}` : null,
                ].filter(Boolean)
                return {
                    name,
                    icon: isIncome ? 'fa-solid fa-arrow-trend-up' : 'fa-solid fa-receipt',
                    badge: isIncome ? '新增收入' : '新增支出',
                    badgeTone: isIncome ? 'income' : 'expense',
                    title: args.description || args.category || (isIncome ? '收入紀錄' : '消費紀錄'),
                    subtitle: details.join(' · '),
                    amountText: `${isIncome ? '+' : '-'}${fmtAmt(args.amount)}`,
                    details,
                    canExecute,
                    isQuery: false,
                    warningText,
                }
            }
            case 'transfer': {
                const details = [
                    `${args.from_account || '?'} → ${args.to_account || '?'}`,
                    `日期：${datePart}`,
                ]
                return {
                    name,
                    icon: 'fa-solid fa-right-left',
                    badge: '帳戶轉帳',
                    badgeTone: 'transfer',
                    title: args.description || `${args.from_account || '?'} 轉至 ${args.to_account || '?'}`,
                    subtitle: details.join(' · '),
                    amountText: fmtAmt(args.amount),
                    details,
                    canExecute,
                    isQuery: false,
                    warningText,
                }
            }
            case 'add_debt': {
                const isBorrow = args.direction === 'borrow'
                const dirLabel = isBorrow ? '借入（我欠對方）' : '借出（對方欠我）'
                const details = [
                    `對象：${args.contact || '?'}`,
                    dirLabel,
                    `日期：${datePart}`,
                ]
                return {
                    name,
                    icon: 'fa-solid fa-handshake',
                    badge: isBorrow ? '新增欠款(借入)' : '新增欠款(借出)',
                    badgeTone: 'debt',
                    title: args.description || `${isBorrow ? '向' : '借給'} ${args.contact || '?'}`,
                    subtitle: details.join(' · '),
                    amountText: fmtAmt(args.amount),
                    details,
                    canExecute,
                    isQuery: false,
                    warningText,
                }
            }
            case 'settle_debt': {
                const details = [
                    `對象：${args.contact || '?'}`,
                    `日期：${datePart}`,
                ]
                return {
                    name,
                    icon: 'fa-solid fa-hand-holding-dollar',
                    badge: '欠款還款',
                    badgeTone: 'debt',
                    title: args.description || `${args.contact || '?'} 還款／收款`,
                    subtitle: details.join(' · '),
                    amountText: fmtAmt(args.amount),
                    details,
                    canExecute,
                    isQuery: false,
                    warningText,
                }
            }
            case 'create_group': {
                const details = [`群組名稱：${args.name || '?'}`]
                return {
                    name,
                    icon: 'fa-solid fa-folder-plus',
                    badge: '建立群組',
                    badgeTone: 'group',
                    title: `建立群組「${args.name || '?'}」`,
                    subtitle: '建立新的分帳／專案群組',
                    amountText: '',
                    details,
                    canExecute,
                    isQuery: false,
                    warningText,
                }
            }
            case 'add_to_group': {
                const isIncome = args.type === 'income'
                const details = [
                    `群組：${args.group || '?'}`,
                    args.category ? `分類：${args.category}` : null,
                    args.account ? `帳戶：${args.account}` : null,
                    `日期：${datePart}`,
                ].filter(Boolean)
                return {
                    name,
                    icon: 'fa-solid fa-users',
                    badge: '加入群組記帳',
                    badgeTone: 'group',
                    title: args.description || `${args.group || '群組'} 項目`,
                    subtitle: details.join(' · '),
                    amountText: `${isIncome ? '+' : '-'}${fmtAmt(args.amount)}`,
                    details,
                    canExecute,
                    isQuery: false,
                    warningText,
                }
            }
            case 'add_recurring': {
                const schedText =
                    args.schedule === 'weekly'
                        ? `每週${WEEKDAY_LABELS[args.schedule_value] || ''}`
                        : `每月 ${args.schedule_value || 1} 號`
                const details = [
                    schedText,
                    args.category ? `分類：${args.category}` : null,
                    args.account ? `帳戶：${args.account}` : null,
                ].filter(Boolean)
                return {
                    name,
                    icon: 'fa-solid fa-repeat',
                    badge: '週期交易',
                    badgeTone: 'recurring',
                    title: args.description || args.category || '固定週期紀錄',
                    subtitle: details.join(' · '),
                    amountText: fmtAmt(args.amount),
                    details,
                    canExecute,
                    isQuery: false,
                    warningText,
                }
            }
            case 'query_stats': {
                const periodLabel = PERIOD_LABELS[args.period] || args.period || '本月'
                const metricMap = {
                    total: '收支總覽',
                    by_category: `${args.value || ''}分類支出`,
                    top_expenses: '前 5 大支出排行',
                }
                const details = [
                    `期間：${periodLabel}`,
                    args.account ? `帳戶：${args.account}` : null,
                ].filter(Boolean)
                return {
                    name,
                    icon: 'fa-solid fa-chart-pie',
                    badge: '統計查詢',
                    badgeTone: 'query',
                    title: `查詢${periodLabel}${metricMap[args.metric] || '統計'}`,
                    subtitle: details.join(' · '),
                    amountText: '',
                    details,
                    canExecute,
                    isQuery: true,
                    warningText,
                }
            }
            default:
                return {
                    name,
                    icon: 'fa-solid fa-circle-question',
                    badge: '未知動作',
                    badgeTone: 'neutral',
                    title: name,
                    subtitle: warningText || '無法識別的工具調用',
                    amountText: '',
                    details: [],
                    canExecute: false,
                    isQuery,
                    warningText: warningText || '未知工具',
                }
        }
    }

    /** @private */
    async _resolveAccountId(accountName, accountsCache = null) {
        const accounts = accountsCache || (await this.dataService.getAccounts()) || []
        if (accounts.length === 0) return { accountId: null, account: null }
        if (accountName) {
            const matched = fuzzyMatchAccount(accountName, accounts)
            if (matched) return { accountId: matched.id, account: matched }
        }
        const cashAcc = accounts.find(a => a.type === 'cash' || /現金/.test(a.name || ''))
        const fallback = cashAcc || accounts.find(a => a.type !== 'credit_card') || accounts[0]
        return { accountId: fallback?.id ?? null, account: fallback || null }
    }

    /** @private */
    _resolveCategoryId(categoryName, type = 'expense') {
        const cats = this.categoryManager?.getAllCategories
            ? this.categoryManager.getAllCategories(type) || []
            : []
        if (cats.length === 0) {
            return { categoryId: categoryName || 'others', categoryName: categoryName || '其他' }
        }
        if (categoryName) {
            const matched = fuzzyMatchCategory(categoryName, cats)
            if (matched) return { categoryId: matched.id, categoryName: matched.name }
        }
        const others = cats.find(c => c.id === 'others' || c.name === '其他')
        const fallback = others || cats[0]
        return { categoryId: fallback.id, categoryName: fallback.name }
    }

    /** @private */
    async _resolveOrCreateGroup(groupName, batchState, autoCreate = true) {
        const cleanName = String(groupName || '').trim()
        if (!cleanName) throw new Error('缺少群組名稱')

        if (!batchState.createdGroups) batchState.createdGroups = new Map()
        const norm = s => String(s || '').trim().toLowerCase()

        // 1. 檢查同批次剛建立的群組
        for (const [k, v] of batchState.createdGroups.entries()) {
            if (norm(k) === norm(cleanName)) {
                return v
            }
        }

        // 2. 檢查既有未結清群組
        const existing = (await this.dataService.getGroups?.()) || []
        const activeMatch =
            existing.find(g => !g.settled && norm(g.name) === norm(cleanName)) ||
            existing.find(g => !g.settled && norm(g.name).includes(norm(cleanName)))
        if (activeMatch) {
            return { id: activeMatch.id, name: activeMatch.name, created: false }
        }

        if (!autoCreate) {
            throw new Error(`找不到進行中的群組「${cleanName}」`)
        }

        // 3. 自動建立新群組
        const created = await this._createGroupInternal(cleanName, batchState)
        return created
    }

    /** @private */
    async _createGroupInternal(name, batchState) {
        const cleanName = String(name || '').trim()
        if (!cleanName) throw new Error('群組名稱不得為空')
        if (!batchState.createdGroups) batchState.createdGroups = new Map()

        let groupId
        if (this.groupManager?.createGroup) {
            groupId = await this.groupManager.createGroup(cleanName)
        } else {
            groupId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
            await this.dataService.saveGroupMeta({
                id: groupId,
                name: cleanName,
                createdAt: Date.now(),
                settled: false,
                settledAt: null,
                ledgerId: this.dataService.activeLedgerId || 1,
            })
        }
        const entry = { id: groupId, name: cleanName, created: true }
        batchState.createdGroups.set(cleanName, entry)
        return entry
    }

    /** @private */
    async _resolveContact(contactName, batchState, autoCreate = false) {
        const cleanName = String(contactName || '').trim()
        if (!cleanName) throw new Error('缺少聯絡人名稱')
        if (!batchState.createdContacts) batchState.createdContacts = new Map()

        const norm = s => String(s || '').trim().toLowerCase()
        for (const [k, v] of batchState.createdContacts.entries()) {
            if (norm(k) === norm(cleanName)) return v
        }

        const contacts = (await this.dataService.getContacts?.()) || []
        const matched =
            contacts.find(c => norm(c.name) === norm(cleanName)) ||
            contacts.find(c => norm(c.name).includes(norm(cleanName)) || norm(cleanName).includes(norm(c.name)))
        if (matched) {
            return { id: matched.id, name: matched.name, created: false }
        }

        if (!autoCreate) return null

        const id = await this.dataService.addContact({ name: cleanName })
        const entry = { id, name: cleanName, created: true }
        batchState.createdContacts.set(cleanName, entry)
        return entry
    }

    /**
     * 執行單一工具調用
     * @param {object} call
     * @param {object} [batchState]
     * @param {Date} [refDate]
     * @returns {Promise<{ ok: boolean, name: string, message: string, data?: any }>}
     */
    async executeCall(call, batchState = {}, refDate = new Date()) {
        if (!call || !call.valid || !call.name || !call.args) {
            throw new Error(call?.issues?.join('；') || '工具調用驗證未通過，無法執行')
        }
        const { name, args } = call
        const todayStr = formatDateToString(refDate)
        const dateStr = args.date || todayStr

        switch (name) {
            case 'add_record': {
                const type = args.type === 'income' ? 'income' : 'expense'
                const amount = roundMoney(Number(args.amount))
                if (!(amount > 0)) throw new Error('金額必須大於 0')
                const { categoryId, categoryName } = this._resolveCategoryId(args.category, type)
                const { accountId } = await this._resolveAccountId(args.account)

                let groupId = null
                let groupStatus = null
                if (args.group) {
                    const grp = await this._resolveOrCreateGroup(args.group, batchState, true)
                    groupId = grp.id
                    groupStatus = 'project'
                }

                const recordId = await this.dataService.addRecord({
                    type,
                    category: categoryId,
                    amount,
                    description: String(args.description || categoryName || '').trim(),
                    date: dateStr,
                    accountId,
                    groupId,
                    groupStatus,
                })
                return {
                    ok: true,
                    name,
                    message: `已新增${type === 'income' ? '收入' : '支出'} $${formatCurrency(amount)}（${categoryName}${args.group ? ` · 群組：${args.group}` : ''}）`,
                    data: { recordId, groupId },
                }
            }

            case 'transfer': {
                const amount = roundMoney(Number(args.amount))
                if (!(amount > 0)) throw new Error('轉帳金額必須大於 0')
                const accounts = (await this.dataService.getAccounts()) || []
                const fromAcc = fuzzyMatchAccount(args.from_account, accounts)
                const toAcc = fuzzyMatchAccount(args.to_account, accounts)
                if (!fromAcc) throw new Error(`找不到轉出帳戶「${args.from_account}」`)
                if (!toAcc) throw new Error(`找不到轉入帳戶「${args.to_account}」`)
                if (fromAcc.id === toAcc.id) throw new Error('轉出與轉入帳戶不可相同')

                const note = String(args.description || '').trim()
                const outId = await this.dataService.addRecord({
                    type: 'expense',
                    category: 'transfer',
                    amount,
                    date: dateStr,
                    description: `${note} (轉出至 ${toAcc.name})`.trim(),
                    accountId: fromAcc.id,
                })
                const inId = await this.dataService.addRecord({
                    type: 'income',
                    category: 'transfer',
                    amount,
                    date: dateStr,
                    description: `${note} (從 ${fromAcc.name} 轉入)`.trim(),
                    accountId: toAcc.id,
                })
                return {
                    ok: true,
                    name,
                    message: `已完成轉帳 $${formatCurrency(amount)}（${fromAcc.name} → ${toAcc.name}）`,
                    data: { outId, inId },
                }
            }

            case 'add_debt': {
                const amount = roundMoney(Number(args.amount))
                if (!(amount > 0)) throw new Error('欠款金額必須大於 0')
                const contact = await this._resolveContact(args.contact, batchState, true)
                const debtType = args.direction === 'borrow' ? 'payable' : 'receivable'
                const debtId = await this.dataService.addDebt({
                    type: debtType,
                    contactId: contact.id,
                    amount,
                    date: dateStr,
                    description: String(args.description || '').trim(),
                })
                return {
                    ok: true,
                    name,
                    message: `已記錄${debtType === 'payable' ? '借入' : '借出'} $${formatCurrency(amount)}（對象：${contact.name}${contact.created ? '，已新建聯絡人' : ''}）`,
                    data: { debtId, contactId: contact.id },
                }
            }

            case 'settle_debt': {
                const amount = roundMoney(Number(args.amount))
                if (!(amount > 0)) throw new Error('還款金額必須大於 0')
                const contact = await this._resolveContact(args.contact, batchState, false)
                if (!contact) throw new Error(`找不到聯絡人「${args.contact}」`)

                const unsettledDebts = (
                    (await this.dataService.getDebts({ contactId: contact.id, settled: false })) || []
                ).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
                if (unsettledDebts.length === 0) {
                    throw new Error(`「${contact.name}」目前沒有未結清的欠款`)
                }

                const defaultAccId = this.dataService.resolveDefaultSettleAccountId
                    ? await this.dataService.resolveDefaultSettleAccountId()
                    : null

                let remainingToPay = amount
                let appliedTotal = 0
                let settledCount = 0

                for (const debt of unsettledDebts) {
                    if (remainingToPay <= 0) break
                    const debtRem = roundMoney(Number(debt.remainingAmount ?? debt.originalAmount ?? 0))
                    if (debtRem <= 0) continue
                    const payHere = roundMoney(Math.min(remainingToPay, debtRem))
                    await this.dataService.settleDebt(debt.id, payHere, {
                        accountId: defaultAccId,
                        createDetail: true,
                    })
                    remainingToPay = roundMoney(remainingToPay - payHere)
                    appliedTotal = roundMoney(appliedTotal + payHere)
                    settledCount++
                }

                return {
                    ok: true,
                    name,
                    message: `已為「${contact.name}」登錄還款 $${formatCurrency(appliedTotal)}（沖銷 ${settledCount} 筆欠款）`,
                    data: { contactId: contact.id, appliedTotal, settledCount, unapplied: remainingToPay },
                }
            }

            case 'create_group': {
                const grp = await this._createGroupInternal(args.name, batchState)
                return {
                    ok: true,
                    name,
                    message: `已建立群組「${grp.name}」`,
                    data: { groupId: grp.id, name: grp.name },
                }
            }

            case 'add_to_group': {
                const type = args.type === 'income' ? 'income' : 'expense'
                const amount = roundMoney(Number(args.amount))
                if (!(amount > 0)) throw new Error('金額必須大於 0')
                const grp = await this._resolveOrCreateGroup(args.group, batchState, true)
                const { categoryId, categoryName } = this._resolveCategoryId(args.category, type)
                const { accountId } = await this._resolveAccountId(args.account)

                const recordId = await this.dataService.addRecord({
                    type,
                    category: categoryId,
                    amount,
                    description: String(args.description || categoryName || '').trim(),
                    date: dateStr,
                    accountId,
                    groupId: grp.id,
                    groupStatus: 'project',
                })
                return {
                    ok: true,
                    name,
                    message: `已新增 $${formatCurrency(amount)} 並加入群組「${grp.name}」`,
                    data: { recordId, groupId: grp.id },
                }
            }

            case 'add_recurring': {
                const type = args.type === 'income' ? 'income' : 'expense'
                const amount = roundMoney(Number(args.amount))
                if (!(amount > 0)) throw new Error('金額必須大於 0')
                const { categoryId, categoryName } = this._resolveCategoryId(args.category, type)
                const { accountId } = await this._resolveAccountId(args.account)
                const startDate = resolveRecurringStartDate(
                    args.schedule,
                    args.schedule_value,
                    args.date,
                    refDate
                )

                const id = await this.dataService.addRecurringTransaction({
                    description: String(args.description || categoryName || '週期交易').trim(),
                    amount,
                    type,
                    category: categoryId,
                    accountId,
                    frequency: args.schedule === 'weekly' ? 'weekly' : 'monthly',
                    interval: 1,
                    startDate,
                    nextDueDate: startDate,
                    skipRules: null,
                })
                return {
                    ok: true,
                    name,
                    message: `已建立週期交易「${args.description || categoryName}」$${formatCurrency(amount)}（起始日 ${startDate}）`,
                    data: { id, startDate },
                }
            }

            case 'query_stats': {
                const { startDate, endDate, label } = resolveStatsPeriod(args.period, refDate)
                let accountId = null
                let accountLabel = ''
                if (args.account) {
                    const accounts = (await this.dataService.getAccounts()) || []
                    const matched = fuzzyMatchAccount(args.account, accounts)
                    if (matched) {
                        accountId = matched.id
                        accountLabel = matched.name
                    }
                }
                const offsetTransfers = accountId === null
                const stats = await this.dataService.getStatistics(
                    startDate,
                    endDate,
                    accountId,
                    offsetTransfers
                )
                const totalExpense = roundMoney(stats?.totalExpense || 0)
                const totalIncome = roundMoney(stats?.totalIncome || 0)
                const netBalance = roundMoney(totalIncome - totalExpense)
                const accSuffix = accountLabel ? `（${accountLabel}）` : ''

                if (args.metric === 'by_category') {
                    const expCats = this.categoryManager?.getAllCategories?.('expense') || []
                    const incCats = this.categoryManager?.getAllCategories?.('income') || []
                    const matchedExp = fuzzyMatchCategory(args.value, expCats)
                    const matchedInc = fuzzyMatchCategory(args.value, incCats)
                    const expAmount = matchedExp
                        ? roundMoney(stats?.expenseByCategory?.[matchedExp.id] || 0)
                        : roundMoney(stats?.expenseByCategory?.[args.value] || 0)
                    const incAmount = matchedInc
                        ? roundMoney(stats?.incomeByCategory?.[matchedInc.id] || 0)
                        : roundMoney(stats?.incomeByCategory?.[args.value] || 0)
                    const catTitle = matchedExp?.name || matchedInc?.name || args.value
                    const amount = expAmount > 0 ? expAmount : incAmount
                    const kindLabel = expAmount > 0 || !incAmount ? '支出' : '收入'
                    const summaryText = `${label}${accSuffix}「${catTitle}」${kindLabel}共 $${formatCurrency(amount)}（期間 ${startDate} ~ ${endDate}）。`
                    return {
                        ok: true,
                        name,
                        message: summaryText,
                        data: {
                            metric: 'by_category',
                            periodLabel: label,
                            startDate,
                            endDate,
                            accountLabel,
                            categoryName: catTitle,
                            amount,
                            kindLabel,
                            totalExpense,
                            totalIncome,
                            netBalance,
                        },
                    }
                }

                if (args.metric === 'top_expenses') {
                    const allExpCats = this.categoryManager?.getAllCategories?.('expense') || []
                    const catNameById = Object.fromEntries(allExpCats.map(c => [c.id, c.name]))
                    const topItems = (stats?.records || [])
                        .filter(r => r.type === 'expense')
                        .sort((a, b) => Number(b.amount) - Number(a.amount))
                        .slice(0, 5)
                        .map(r => ({
                            description: r.description || catNameById[r.category] || r.category || '支出',
                            category: catNameById[r.category] || r.category || '其他',
                            amount: roundMoney(Number(r.amount) || 0),
                            date: r.date,
                        }))
                    const lines = topItems.map(
                        (item, idx) => `${idx + 1}. ${item.description}（${item.category}）：$${formatCurrency(item.amount)}`
                    )
                    const summaryText =
                        topItems.length > 0
                            ? `${label}${accSuffix}前 ${topItems.length} 大支出：\n${lines.join('\n')}`
                            : `${label}${accSuffix}目前沒有支出紀錄。`
                    return {
                        ok: true,
                        name,
                        message: summaryText,
                        data: {
                            metric: 'top_expenses',
                            periodLabel: label,
                            startDate,
                            endDate,
                            accountLabel,
                            totalExpense,
                            totalIncome,
                            netBalance,
                            topItems,
                        },
                    }
                }

                // metric === 'total'
                const summaryText = `${label}${accSuffix}總支出 $${formatCurrency(totalExpense)}、總收入 $${formatCurrency(totalIncome)}，結餘 ${netBalance >= 0 ? '+' : '-'}$${formatCurrency(Math.abs(netBalance))}（${startDate} ~ ${endDate}）。`
                return {
                    ok: true,
                    name,
                    message: summaryText,
                    data: {
                        metric: 'total',
                        periodLabel: label,
                        startDate,
                        endDate,
                        accountLabel,
                        totalExpense,
                        totalIncome,
                        netBalance,
                    },
                }
            }

            case 'chat_reply': {
                return {
                    ok: true,
                    name,
                    message: String(args.message || '').trim(),
                    data: { intent: args.intent || 'chitchat' },
                }
            }

            default:
                throw new Error(`不支援的工具類型：${name}`)
        }
    }

    /**
     * 批次執行全部或已勾選的工具調用（共享同批次新建群組與聯絡人狀態）
     * @param {Array<object>} calls
     * @param {number[]|Set<number>|null} [selectedIndices] - null 表示全部可執行項
     * @param {Date} [refDate]
     * @returns {Promise<{ results: Array<object>, summary: { total: number, executed: number, failed: number, skipped: number } }>}
     */
    async executeBatch(calls, selectedIndices = null, refDate = new Date()) {
        const selectedSet =
            selectedIndices == null
                ? null
                : selectedIndices instanceof Set
                  ? selectedIndices
                  : new Set(selectedIndices)

        const batchState = {
            createdGroups: new Map(),
            createdContacts: new Map(),
        }
        const results = []
        let executed = 0
        let failed = 0
        let skipped = 0

        for (let i = 0; i < calls.length; i++) {
            if (selectedSet && !selectedSet.has(i)) {
                skipped++
                results.push({ index: i, status: 'skipped', name: calls[i]?.name || null, message: '已略過' })
                continue
            }
            try {
                const res = await this.executeCall(calls[i], batchState, refDate)
                executed++
                results.push({ index: i, status: 'executed', ...res })
            } catch (err) {
                failed++
                results.push({
                    index: i,
                    status: 'failed',
                    name: calls[i]?.name || null,
                    message: err?.message || '執行失敗',
                })
            }
        }

        return {
            results,
            summary: {
                total: calls.length,
                executed,
                failed,
                skipped,
            },
        }
    }
}
