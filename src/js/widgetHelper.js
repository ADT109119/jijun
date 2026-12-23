import {
    formatDateToString,
    formatCurrency,
    calculateEffectiveRecordAmount,
    buildDebtLookupMaps,
    findDebtForRecord,
    isDebtSettlementRecord,
} from './utils.js'

const MAX_CALENDAR_MONTHS = 24
const MAX_WIDGET_AMOUNT = 999_999_999.99

// 單飛鎖：避免啟動與 appStateChange 併發呼叫 syncPendingWidgetRecords 撞上 uuid 唯一索引
let _pendingSyncInFlight = null

const FALLBACK_CATEGORY_NAMES = {
    food: '飲食',
    life: '日常',
    traffic: '交通',
    fun: '娛樂',
    medi: '醫療',
    edu: '教育',
    debt_repayment: '還款',
    another: '其他',
    salary: '薪水',
    bonus: '獎金',
    pocket: '零用',
    parttime: '兼職',
    invest: '投資',
    interest: '利息',
    debt_collection: '收款',
}

function roundTwoDecimals(v) {
    return Math.round(v * 100) / 100
}

/**
 * 將 CSS 變數的 "r g b" 或 "#RRGGBB" 轉為標準 #RRGGBB
 */
function cssVarToHex(raw, fallback) {
    if (!raw || typeof raw !== 'string') return fallback
    const trimmed = raw.trim()
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
        return trimmed.toUpperCase()
    }
    const rgbMatch = trimmed.match(
        /^(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})$/
    )
    if (rgbMatch) {
        const r = Math.min(255, Math.max(0, parseInt(rgbMatch[1], 10)))
        const g = Math.min(255, Math.max(0, parseInt(rgbMatch[2], 10)))
        const b = Math.min(255, Math.max(0, parseInt(rgbMatch[3], 10)))
        return (
            '#' +
            [r, g, b]
                .map(v => v.toString(16).padStart(2, '0'))
                .join('')
                .toUpperCase()
        )
    }
    return fallback
}

/**
 * 解析類別名稱（優先讀取 categoryManager，支援自訂類別）
 */
function resolveCategoryName(type, categoryId) {
    if (!categoryId) return '其他'
    try {
        const cm = window.app?.categoryManager
        if (cm && typeof cm.getCategoryById === 'function') {
            const cat = cm.getCategoryById(type, categoryId)
            if (cat?.name) return cat.name
        }
    } catch (_) {
        /* 忽略 */
    }
    return FALLBACK_CATEGORY_NAMES[categoryId] || '其他'
}

const TAILWIND_BG_HEX = {
    'bg-red-500': '#EF4444',
    'bg-red-600': '#DC2626',
    'bg-orange-500': '#F97316',
    'bg-amber-500': '#F59E0B',
    'bg-yellow-500': '#EAB308',
    'bg-lime-500': '#84CC16',
    'bg-green-500': '#22C55E',
    'bg-green-600': '#16A34A',
    'bg-emerald-500': '#10B981',
    'bg-teal-500': '#14B8A6',
    'bg-cyan-500': '#06B6D4',
    'bg-sky-500': '#0EA5E9',
    'bg-blue-400': '#60A5FA',
    'bg-blue-500': '#3B82F6',
    'bg-indigo-500': '#6366F1',
    'bg-violet-500': '#8B5CF6',
    'bg-purple-500': '#A855F7',
    'bg-fuchsia-500': '#D946EF',
    'bg-pink-400': '#F472B6',
    'bg-pink-500': '#EC4899',
    'bg-rose-500': '#F43F5E',
    'bg-gray-500': '#6B7280',
    'bg-slate-500': '#64748B',
}

function rgbFuncToHex(raw, fallback) {
    if (!raw || typeof raw !== 'string') return fallback
    const m = raw.match(
        /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([\d.]+))?\s*\)/i
    )
    if (!m) return fallback
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return fallback
    const r = Math.min(255, Math.max(0, parseInt(m[1], 10)))
    const g = Math.min(255, Math.max(0, parseInt(m[2], 10)))
    const b = Math.min(255, Math.max(0, parseInt(m[3], 10)))
    return (
        '#' +
        [r, g, b]
            .map(v => v.toString(16).padStart(2, '0'))
            .join('')
            .toUpperCase()
    )
}

function resolveCategoryColorHex(color, fallback = '#64748B') {
    if (!color || typeof color !== 'string') return fallback
    const trimmed = color.trim()
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase()
    if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
        return (
            '#' +
            trimmed[1] +
            trimmed[1] +
            trimmed[2] +
            trimmed[2] +
            trimmed[3] +
            trimmed[3]
        ).toUpperCase()
    }
    if (TAILWIND_BG_HEX[trimmed]) return TAILWIND_BG_HEX[trimmed]
    return fallback
}

function inferFontStyle(iconClass, fontFamily, fontWeight) {
    const fam = (fontFamily || '').toLowerCase()
    if (fam.includes('brands')) return 'brands'
    const ic = (iconClass || '').toLowerCase()
    if (/\b(fa-brands|fab)\b/.test(ic)) return 'brands'
    if (fam.includes('free') || fam.includes('awesome')) {
        const w = parseInt(fontWeight, 10)
        if (!Number.isNaN(w) && w > 0 && w < 600) return 'regular'
        return 'solid'
    }
    if (/\b(fa-regular|far)\b/.test(ic) && !/\b(fa-solid|fas)\b/.test(ic)) {
        return 'regular'
    }
    return 'solid'
}

function parsePseudoContent(raw) {
    if (!raw || typeof raw !== 'string') return ''
    const trimmed = raw.trim()
    if (
        !trimmed ||
        trimmed === 'none' ||
        trimmed === 'normal' ||
        trimmed === '""' ||
        trimmed === "''"
    ) {
        return ''
    }
    if (
        (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
        return trimmed.slice(1, -1)
    }
    return ''
}

/**
 * 透過 DOM getComputedStyle 一次解析所有分類的 FontAwesome 實際字形碼位、字型樣式與 Tailwind 背景色
 */
function enrichCategoriesWithGlyphs(items) {
    if (
        !Array.isArray(items) ||
        items.length === 0 ||
        typeof document === 'undefined' ||
        !document.body ||
        typeof getComputedStyle !== 'function'
    ) {
        return items
    }

    const host = document.createElement('div')
    host.style.cssText =
        'position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;'
    const probes = []

    for (const item of items) {
        const iconEl = document.createElement('i')
        if (item.ic) iconEl.className = item.ic
        host.appendChild(iconEl)

        let colorEl = null
        if (
            item._rawColor &&
            !/^#[0-9a-fA-F]{3,6}$/.test(item._rawColor) &&
            !TAILWIND_BG_HEX[item._rawColor]
        ) {
            colorEl = document.createElement('span')
            colorEl.className = item._rawColor
            host.appendChild(colorEl)
        }
        probes.push({ item, iconEl, colorEl })
    }

    document.body.appendChild(host)
    try {
        for (const { item, iconEl, colorEl } of probes) {
            if (item.ic) {
                const cs = getComputedStyle(iconEl, '::before')
                const glyph = parsePseudoContent(cs?.content)
                if (glyph) {
                    item.g = glyph
                    item.s = inferFontStyle(
                        item.ic,
                        cs?.fontFamily,
                        cs?.fontWeight
                    )
                }
            }
            if (colorEl) {
                const bg = getComputedStyle(colorEl)?.backgroundColor
                item.c = rgbFuncToHex(bg, item.c)
            }
            delete item._rawColor
        }
    } finally {
        host.remove()
    }
    return items
}

/**
 * 讀取使用者目前的支出/收入類別清單（含圖示字形碼位、字型樣式與顏色，供鍵盤小工具左側捲動縮圖列顯示）
 */
function readWidgetCategories() {
    const defaultExpense = [
        { id: 'food', n: '飲食', ic: 'fas fa-utensils', c: '#EF4444', g: '\uf2e7', s: 'solid' },
        { id: 'life', n: '日常', ic: 'fas fa-home', c: '#3B82F6', g: '\uf015', s: 'solid' },
        { id: 'traffic', n: '交通', ic: 'fas fa-car', c: '#22C55E', g: '\uf1b9', s: 'solid' },
        { id: 'fun', n: '娛樂', ic: 'fas fa-gamepad', c: '#A855F7', g: '\uf11b', s: 'solid' },
        { id: 'medi', n: '醫療', ic: 'fas fa-hospital', c: '#EC4899', g: '\uf0f8', s: 'solid' },
        { id: 'edu', n: '教育', ic: 'fas fa-book', c: '#6366F1', g: '\uf02d', s: 'solid' },
        { id: 'another', n: '其他', ic: 'fas fa-box', c: '#6B7280', g: '\uf466', s: 'solid' },
    ]
    const defaultIncome = [
        { id: 'salary', n: '薪水', ic: 'fas fa-money-bill-wave', c: '#16A34A', g: '\uf53a', s: 'solid' },
        { id: 'bonus', n: '獎金', ic: 'fas fa-gift', c: '#EAB308', g: '\uf06b', s: 'solid' },
        { id: 'pocket', n: '零用錢', ic: 'fas fa-wallet', c: '#F472B6', g: '\uf555', s: 'solid' },
        { id: 'parttime', n: '兼職', ic: 'fas fa-clock', c: '#60A5FA', g: '\uf017', s: 'solid' },
        { id: 'invest', n: '投資', ic: 'fas fa-chart-line', c: '#10B981', g: '\uf201', s: 'solid' },
        { id: 'interest', n: '利息', ic: 'fas fa-university', c: '#06B6D4', g: '\uf19c', s: 'solid' },
        { id: 'another', n: '其他', ic: 'fas fa-box', c: '#6B7280', g: '\uf466', s: 'solid' },
    ]

    try {
        const cm = window.app?.categoryManager
        if (cm && typeof cm.getAllCategories === 'function') {
            const expList = (cm.getAllCategories('expense') || [])
                .filter(c => c && c.id && c.id !== 'debt_repayment')
                .map(c => ({
                    id: c.id,
                    n: c.name || c.id,
                    ic: c.icon || '',
                    c: resolveCategoryColorHex(c.color, '#64748B'),
                    _rawColor: typeof c.color === 'string' ? c.color.trim() : '',
                }))
            const incList = (cm.getAllCategories('income') || [])
                .filter(c => c && c.id && c.id !== 'debt_collection')
                .map(c => ({
                    id: c.id,
                    n: c.name || c.id,
                    ic: c.icon || '',
                    c: resolveCategoryColorHex(c.color, '#10B981'),
                    _rawColor: typeof c.color === 'string' ? c.color.trim() : '',
                }))
            enrichCategoriesWithGlyphs([...expList, ...incList])
            return {
                expense: expList.length > 0 ? expList : defaultExpense,
                income: incList.length > 0 ? incList : defaultIncome,
            }
        }
    } catch (_) {
        /* 忽略 */
    }
    return { expense: defaultExpense, income: defaultIncome }
}

/**
 * 讀取當前 App 主題模式與實際套用的色票，供 Android 桌面小工具同步外觀
 */
function readCurrentWidgetTheme() {
    const mode = window.app?.themeManager?.themeMode || 'system'
    const isDark =
        typeof document !== 'undefined' &&
        document.documentElement.classList.contains('dark')

    const defaults = isDark
        ? {
              bg: '#0F172A',
              surface: '#1E293B',
              primary: '#F8FAFC',
              accent: '#D9A76A',
              textPrimary: '#F8FAFC',
              textSecondary: '#CBD5E1',
              expense: '#F87171',
              income: '#34D399',
              border: '#334155',
          }
        : {
              bg: '#F5F5F3',
              surface: '#FFFFFF',
              primary: '#334A52',
              accent: '#D9A76A',
              textPrimary: '#2D3748',
              textSecondary: '#718096',
              expense: '#C57B57',
              income: '#5B8C5A',
              border: '#E2E8F0',
          }

    if (
        typeof document === 'undefined' ||
        typeof getComputedStyle !== 'function'
    ) {
        return { mode, isDark, ...defaults }
    }

    const cs = getComputedStyle(document.documentElement)
    return {
        mode,
        isDark,
        bg: cssVarToHex(cs.getPropertyValue('--theme-bg'), defaults.bg),
        surface: cssVarToHex(
            cs.getPropertyValue('--theme-surface'),
            defaults.surface
        ),
        primary: cssVarToHex(
            cs.getPropertyValue('--theme-primary'),
            defaults.primary
        ),
        accent: cssVarToHex(
            cs.getPropertyValue('--theme-accent'),
            defaults.accent
        ),
        textPrimary: cssVarToHex(
            cs.getPropertyValue('--theme-text-primary'),
            defaults.textPrimary
        ),
        textSecondary: cssVarToHex(
            cs.getPropertyValue('--theme-text-secondary'),
            defaults.textSecondary
        ),
        expense: cssVarToHex(
            cs.getPropertyValue('--theme-expense'),
            defaults.expense
        ),
        income: cssVarToHex(
            cs.getPropertyValue('--theme-income'),
            defaults.income
        ),
        border: cssVarToHex(
            cs.getPropertyValue('--theme-border'),
            defaults.border
        ),
    }
}

/**
 * 將紀錄彙整為多月份每日收支與類別摘要（供月曆小工具切換月份、顯示每日類別與依類別篩選）
 */
function buildCalendarMonthlySummary(
    records,
    debtMaps,
    isNonLivingExpense,
    currentYm = ''
) {
    const months = {}

    for (const r of records) {
        if (!r || !r.date || typeof r.date !== 'string') continue
        if (isNonLivingExpense(r)) continue
        if (r.type !== 'income' && r.type !== 'expense') continue

        const parts = r.date.split('-')
        if (parts.length < 3) continue
        const ym = `${parts[0]}-${parts[1]}`
        const dayNum = String(parseInt(parts[2], 10))
        if (!dayNum || dayNum === 'NaN') continue

        const debt = findDebtForRecord(r, debtMaps)
        const isGroupSettled = r.groupStatus === 'settled'
        const amount = calculateEffectiveRecordAmount(r, debt, {
            isGroupSettled,
        })
        if (!Number.isFinite(amount) || amount <= 0) continue

        const catId = r.category || 'another'
        const catName = resolveCategoryName(r.type, catId)

        if (!months[ym]) {
            months[ym] = { inc: 0, exp: 0, days: {}, cats: {} }
        }
        if (!months[ym].days[dayNum]) {
            months[ym].days[dayNum] = { i: 0, e: 0, byCat: {} }
        }
        if (!months[ym].days[dayNum].byCat[catId]) {
            months[ym].days[dayNum].byCat[catId] = { n: catName, i: 0, e: 0 }
        }
        if (!months[ym].cats[catId]) {
            months[ym].cats[catId] = { id: catId, n: catName, total: 0 }
        }
        months[ym].cats[catId].total += amount

        if (r.type === 'income') {
            months[ym].inc += amount
            months[ym].days[dayNum].i += amount
            months[ym].days[dayNum].byCat[catId].i += amount
        } else {
            months[ym].exp += amount
            months[ym].days[dayNum].e += amount
            months[ym].days[dayNum].byCat[catId].e += amount
        }
    }

    let sortedKeys = Object.keys(months).sort()
    if (sortedKeys.length > MAX_CALENDAR_MONTHS) {
        const sliced = sortedKeys.slice(-MAX_CALENDAR_MONTHS)
        // 若存在大量未來預約紀錄導致當月被擠出 24 個月視窗，強制保留當月
        if (currentYm && months[currentYm] && !sliced.includes(currentYm)) {
            sliced[0] = currentYm
            sliced.sort()
        }
        sortedKeys = sliced
    }
    const compact = {}

    for (const ym of sortedKeys) {
        const m = months[ym]
        let incDays = 0
        let expDays = 0
        const compactDays = {}
        for (const [d, vals] of Object.entries(m.days)) {
            const ri = roundTwoDecimals(vals.i)
            const re = roundTwoDecimals(vals.e)
            if (ri > 0) incDays++
            if (re > 0) expDays++
            if (ri > 0 || re > 0) {
                // 找出當日金額最大的代表類別，同時保留該日各類別明細供篩選
                let topCatName = ''
                let topCatAmt = -1
                const kMap = {}
                for (const [cid, cval] of Object.entries(vals.byCat)) {
                    const ci = roundTwoDecimals(cval.i)
                    const ce = roundTwoDecimals(cval.e)
                    if (ci > 0 || ce > 0) {
                        kMap[cid] = { n: cval.n, i: ci, e: ce }
                        const sum = ci + ce
                        if (sum > topCatAmt) {
                            topCatAmt = sum
                            topCatName = cval.n
                        }
                    }
                }
                compactDays[d] = { i: ri, e: re, c: topCatName, k: kMap }
            }
        }
        const bal = roundTwoDecimals(m.inc - m.exp)
        const balSign = bal >= 0 ? '+' : '-'
        const catList = Object.values(m.cats)
            .sort((a, b) => b.total - a.total)
            .map(c => ({ id: c.id, n: c.n }))
        compact[ym] = {
            b: `${balSign}${formatCurrency(Math.abs(bal))}`,
            i: roundTwoDecimals(m.inc),
            e: roundTwoDecimals(m.exp),
            id: incDays,
            ed: expDays,
            cats: catList,
            d: compactDays,
        }
    }

    return compact
}

/**
 * 解析當前啟用帳本的 UUID（用於將計算機小工具紀錄歸屬回原帳本）
 */
async function resolveActiveLedgerUuid(dataService) {
    try {
        const fromMgr = window.app?.ledgerManager?.getActiveLedger?.()
        if (fromMgr?.uuid) return fromMgr.uuid
        if (
            dataService &&
            typeof dataService.getLedger === 'function' &&
            dataService.activeLedgerId != null
        ) {
            const ledger = await dataService.getLedger(
                dataService.activeLedgerId
            )
            if (ledger?.uuid) return ledger.uuid
        }
    } catch (_) {
        /* 忽略 */
    }
    return ''
}

/**
 * 同步 Android 直接輸入鍵盤小工具在未開啟 App 時暫存的記帳紀錄
 * - 內建 single-flight 鎖避免啟動與前景切換併發重複匯入
 * - 多帳戶模式啟用時自動帶入對應帳本預設帳戶，避免帳戶餘額與總資產脫鉤
 * - 透過 ledgerUuid 還原歸屬帳本，避免切換帳本後紀錄誤入其他帳本
 */
export async function syncPendingWidgetRecords(dataService) {
    if (
        typeof window === 'undefined' ||
        !window.Capacitor ||
        !window.Capacitor.isNativePlatform()
    ) {
        return 0
    }
    if (!dataService || !dataService.db) return 0

    if (_pendingSyncInFlight) {
        await _pendingSyncInFlight
        return 0
    }

    const task = (async () => {
        try {
            const { registerPlugin } = await import('@capacitor/core')
            const WidgetStorage = registerPlugin('WidgetStorage')
            if (typeof WidgetStorage.getPendingRecords !== 'function') return 0

            const result = await WidgetStorage.getPendingRecords()
            const rawJson = result?.recordsJson || '[]'
            let pending = []
            try {
                pending = JSON.parse(rawJson)
            } catch (_) {
                pending = []
            }
            if (!Array.isArray(pending) || pending.length === 0) return 0

            const existingUuids = new Set()
            try {
                const existing = await dataService.getRecords({
                    allLedgers: true,
                })
                for (const rec of existing || []) {
                    if (rec?.uuid) existingUuids.add(rec.uuid)
                }
            } catch (_) {
                /* 忽略 */
            }

            // 建立 ledgerUuid -> ledgerId 映射，還原小工具記帳當下的歸屬帳本
            const ledgerUuidToId = new Map()
            try {
                if (typeof dataService.getLedgers === 'function') {
                    const ledgers = (await dataService.getLedgers()) || []
                    for (const l of ledgers) {
                        if (l?.uuid && l?.id != null) {
                            ledgerUuidToId.set(l.uuid, l.id)
                        }
                    }
                }
            } catch (_) {
                /* 忽略 */
            }

            // 多帳戶模式啟用時，為每個帳本解析預設帳戶（優先非信用卡現金/錢包帳戶，其次第一個帳戶）
            let advancedModeEnabled = false
            try {
                if (typeof dataService.getSetting === 'function') {
                    const setting = await dataService.getSetting(
                        'advancedAccountModeEnabled'
                    )
                    advancedModeEnabled = Boolean(setting?.value)
                }
            } catch (_) {
                /* 忽略 */
            }

            const defaultAccountByLedger = new Map()
            const resolveDefaultAccountId = async targetLedgerId => {
                if (!advancedModeEnabled) return null
                const cacheKey = targetLedgerId ?? 'active'
                if (defaultAccountByLedger.has(cacheKey)) {
                    return defaultAccountByLedger.get(cacheKey)
                }
                let accountId = null
                try {
                    if (typeof dataService.getAccounts === 'function') {
                        const accounts =
                            (await dataService.getAccounts(
                                targetLedgerId != null
                                    ? { ledgerId: targetLedgerId }
                                    : {}
                            )) || []
                        const preferred =
                            accounts.find(a => a.type !== 'credit_card') ||
                            accounts[0]
                        accountId = preferred?.id ?? null
                    }
                } catch (_) {
                    /* 忽略 */
                }
                defaultAccountByLedger.set(cacheKey, accountId)
                return accountId
            }

            const processedUuids = []
            let importedCount = 0

            for (const item of pending) {
                if (!item || typeof item !== 'object') continue
                const rawAmount = Number(item.amount)
                const amount = roundTwoDecimals(rawAmount)
                const uuid =
                    typeof item.uuid === 'string' && item.uuid
                        ? item.uuid
                        : null
                if (
                    !Number.isFinite(amount) ||
                    amount <= 0 ||
                    amount > MAX_WIDGET_AMOUNT
                ) {
                    if (uuid) processedUuids.push(uuid)
                    continue
                }
                if (uuid && existingUuids.has(uuid)) {
                    processedUuids.push(uuid)
                    continue
                }

                const type = item.type === 'income' ? 'income' : 'expense'
                const category =
                    typeof item.category === 'string' && item.category
                        ? item.category
                        : type === 'income'
                          ? 'salary'
                          : 'food'
                const date =
                    typeof item.date === 'string' &&
                    /^\d{4}-\d{2}-\d{2}$/.test(item.date)
                        ? item.date
                        : formatDateToString(new Date())

                const targetLedgerId =
                    typeof item.ledgerUuid === 'string' &&
                    ledgerUuidToId.has(item.ledgerUuid)
                        ? ledgerUuidToId.get(item.ledgerUuid)
                        : dataService.activeLedgerId
                const accountId = await resolveDefaultAccountId(targetLedgerId)

                try {
                    await dataService.addRecord({
                        type,
                        category,
                        amount,
                        date,
                        description:
                            typeof item.description === 'string'
                                ? item.description
                                : '',
                        accountId,
                        ...(targetLedgerId != null
                            ? { ledgerId: targetLedgerId }
                            : {}),
                        ...(uuid ? { uuid } : {}),
                    })
                    if (uuid) {
                        existingUuids.add(uuid)
                        processedUuids.push(uuid)
                    }
                    importedCount++
                } catch (itemErr) {
                    console.error(
                        '[Widget] Failed to import single pending record:',
                        uuid,
                        itemErr
                    )
                }
            }

            // 僅在有實際處理的 UUID 時才呼叫原生清除，避免傳入空陣列
            if (
                processedUuids.length > 0 &&
                typeof WidgetStorage.clearPendingRecords === 'function'
            ) {
                await WidgetStorage.clearPendingRecords({
                    uuidsJson: JSON.stringify(processedUuids),
                })
            }

            if (importedCount > 0) {
                console.log(
                    `[Widget] Synced ${importedCount} pending keypad record(s).`
                )
            }
            return importedCount
        } catch (e) {
            console.error('[Widget] Failed to sync pending keypad records:', e)
            return 0
        }
    })()

    _pendingSyncInFlight = task
    try {
        return await task
    } finally {
        if (_pendingSyncInFlight === task) {
            _pendingSyncInFlight = null
        }
    }
}

/**
 * 重新整理並更新 Android Widget 上的統計資料、多月份行事曆資料、類別清單與主題色票
 */
export async function updateAndroidWidget(
    dataService,
    budgetManager,
    calendarData
) {
    if (
        typeof window === 'undefined' ||
        !window.Capacitor ||
        !window.Capacitor.isNativePlatform()
    ) {
        return
    }

    if (!dataService || !dataService.db) {
        console.warn(
            'DataService DB is not initialized yet. Skipping widget update.'
        )
        return
    }

    try {
        let allDebts = []
        if (typeof dataService.getDebts === 'function') {
            allDebts = (await dataService.getDebts({ allLedgers: true })) || []
        }
        const debtMaps = buildDebtLookupMaps(allDebts)

        const today = formatDateToString(new Date())
        const records = await dataService.getRecords()
        const isNonLivingExpense = r =>
            r.category === 'transfer' || isDebtSettlementRecord(r)

        const todayExpense = records
            .filter(
                r =>
                    r.date === today &&
                    r.type === 'expense' &&
                    !isNonLivingExpense(r)
            )
            .reduce((sum, r) => {
                const debt = findDebtForRecord(r, debtMaps)
                const isGroupSettled = r.groupStatus === 'settled'
                return (
                    sum +
                    calculateEffectiveRecordAmount(r, debt, { isGroupSettled })
                )
            }, 0)

        const now = new Date()
        const currentYear = now.getFullYear()
        const currentMonth = now.getMonth()
        const currentYm = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`

        const startOfMonth = `${currentYm}-01`
        const lastDay = new Date(currentYear, currentMonth + 1, 0)
        const endOfMonth = formatDateToString(lastDay)
        const monthRecords = records.filter(
            r => r.date >= startOfMonth && r.date <= endOfMonth
        )

        const income = monthRecords
            .filter(r => r.type === 'income' && !isNonLivingExpense(r))
            .reduce((sum, r) => {
                const debt = findDebtForRecord(r, debtMaps)
                const isGroupSettled = r.groupStatus === 'settled'
                return (
                    sum +
                    calculateEffectiveRecordAmount(r, debt, { isGroupSettled })
                )
            }, 0)
        const expense = monthRecords
            .filter(r => r.type === 'expense' && !isNonLivingExpense(r))
            .reduce((sum, r) => {
                const debt = findDebtForRecord(r, debtMaps)
                const isGroupSettled = r.groupStatus === 'settled'
                return (
                    sum +
                    calculateEffectiveRecordAmount(r, debt, { isGroupSettled })
                )
            }, 0)
        const monthBalance = income - expense

        let progressVal = 0
        let progressText = '無預算限制'
        let catBudgetStatusText = ''

        if (budgetManager) {
            await budgetManager.loadBudget()
            const budgetStatus = await budgetManager.getBudgetStatus()
            if (budgetStatus && budgetStatus.budget > 0) {
                progressVal = Math.min(Math.round(budgetStatus.percentage), 100)
                progressText = `預算已使用: ${progressVal}% (${budgetStatus.spent}/${budgetStatus.budget})`

                if (
                    budgetStatus.categoryStatuses &&
                    budgetStatus.categoryStatuses.length > 0
                ) {
                    const overBudgets = budgetStatus.categoryStatuses.filter(
                        c => c.isOverBudget && !c.isExcluded
                    )
                    if (overBudgets.length > 0) {
                        const topOver = overBudgets.sort(
                            (a, b) =>
                                b.spent - b.budget - (a.spent - a.budget)
                        )[0]
                        catBudgetStatusText = `⚠️ ${topOver.name}已超支 ${formatCurrency(Math.round(topOver.spent - topOver.budget))}`
                    } else {
                        const activeCats =
                            budgetStatus.categoryStatuses.filter(
                                c => c.percentage > 0 && !c.isExcluded
                            )
                        if (activeCats.length > 0) {
                            const topUsage = activeCats.sort(
                                (a, b) => b.percentage - a.percentage
                            )[0]
                            catBudgetStatusText = `📊 ${topUsage.name}已使用 ${Math.round(topUsage.percentage)}%`
                        }
                    }
                }
            }
        }

        const balanceSign = monthBalance >= 0 ? '+' : '-'
        const balanceText = `${balanceSign}${formatCurrency(Math.abs(monthBalance))}`

        const monthlySummary = buildCalendarMonthlySummary(
            records,
            debtMaps,
            isNonLivingExpense,
            currentYm
        )
        const theme = readCurrentWidgetTheme()
        const widgetCategories = readWidgetCategories()
        const activeLedgerUuid = await resolveActiveLedgerUuid(dataService)

        const { registerPlugin } = await import('@capacitor/core')
        const WidgetStorage = registerPlugin('WidgetStorage')

        const carrierCode = localStorage.getItem('invoice_carrier_code') || ''

        const payload = {
            todayExpense: formatCurrency(todayExpense),
            todayExpenseRaw: roundTwoDecimals(todayExpense),
            todayExpenseCents: Math.round(todayExpense * 100),
            todayExpenseDate: today,
            monthBalance: balanceText,
            monthBalanceRaw: roundTwoDecimals(monthBalance),
            monthBalanceCents: Math.round(monthBalance * 100),
            monthBalanceYm: currentYm,
            budgetProgressText: progressText,
            budgetProgressVal: progressVal,
            categoryBudgetStatus: catBudgetStatusText,
            carrierCode,
            activeLedgerUuid,
            calendarMonthlyJson: JSON.stringify(monthlySummary),
            widgetCategoriesJson: JSON.stringify(widgetCategories),
            themeMode: theme.mode,
            themeIsDark: theme.isDark,
            themeBg: theme.bg,
            themeSurface: theme.surface,
            themePrimary: theme.primary,
            themeAccent: theme.accent,
            themeTextPrimary: theme.textPrimary,
            themeTextSecondary: theme.textSecondary,
            themeExpense: theme.expense,
            themeIncome: theme.income,
            themeBorder: theme.border,
        }

        if (calendarData) {
            Object.assign(payload, {
                calendarDays: calendarData.days || '',
                calendarMonthLabel: calendarData.monthLabel || '',
                calendarToday: calendarData.today || '',
                calendarWeekdayStart: calendarData.weekdayStart ?? 0,
            })
        }

        await WidgetStorage.updateWidgetData(payload)
        console.log('[Widget] Data synchronized:', {
            todayExpense,
            monthBalance,
            progressVal,
            themeMode: theme.mode,
            monthsCount: Object.keys(monthlySummary).length,
        })
    } catch (e) {
        console.error('[Widget] Failed to update Android Widget data:', e)
    }
}

export function extractCalendarWidgetData(calendarInstance) {
    if (
        !calendarInstance ||
        !calendarInstance._grouped ||
        !calendarInstance.records
    ) {
        return null
    }

    const grouped = calendarInstance._grouped
    const currentDate = calendarInstance.currentDate
    const year = currentDate.getFullYear()
    const month = currentDate.getMonth() + 1
    const todayDate = new Date()
    const todayDay = todayDate.getDate()

    const monthLabel = `${year} 年 ${month} 月`

    const dayFlags = {}
    for (const [dateKey, dayRecords] of Object.entries(grouped)) {
        const hasIncome = dayRecords.some(r => r.type === 'income')
        const hasExpense = dayRecords.some(r => r.type === 'expense')
        const dayNum = parseInt(dateKey.split('-')[2], 10)
        dayFlags[dayNum] = {
            hasIncome: hasIncome ? 1 : 0,
            hasExpense: hasExpense ? 1 : 0,
        }
    }

    const lastDayOfMonth = new Date(year, month, 0).getDate()
    const daysEntries = []
    for (let d = 1; d <= lastDayOfMonth; d++) {
        const flag = dayFlags[d] || { hasIncome: 0, hasExpense: 0 }
        daysEntries.push(`${d},${flag.hasIncome},${flag.hasExpense}`)
    }
    const daysStr = daysEntries.join('|')
    const firstDayOfWeek = new Date(year, month - 1, 1).getDay()

    return {
        days: daysStr,
        monthLabel,
        today: String(todayDay),
        weekdayStart: firstDayOfWeek,
    }
}
