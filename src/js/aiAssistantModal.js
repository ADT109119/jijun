/**
 * AIAssistantModal — Protocol v2.1 全功能 AI 對話與待執行動作清單介面
 *
 * 特色：
 * 1. 對話直接回覆（閒聊、教學、統計查詢即時視覺化卡片）
 * 2. 一次說多筆帳／多工具（消費、欠款、還款、建立群組、群組消費、轉帳、週期交易）
 * 3. 待執行工具調用清單（Action Plan Queue）：全部呈現、可逐項勾選、單獨執行、填入表單微調或一鍵全部執行
 * 4. 收據／電子發票拍照與選圖辨識（支援合併總額／拆分多筆明細切換）
 */

import { AIToolExecutor } from './aiToolExecutor.js'
import {
    recognizeReceiptImage,
    parseReceiptText,
    receiptToToolCalls,
} from './receiptScannerService.js'
import { escapeHTML, showToast, formatCurrency } from './utils.js'

const TONE_BADGE_CLASSES = {
    expense: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
    income: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    transfer: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
    debt: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    group: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
    recurring: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
    query: 'bg-teal-500/15 text-teal-600 dark:text-teal-300',
    neutral: 'bg-wabi-bg text-wabi-text-secondary',
}

const QUICK_PROMPTS = [
    { label: '多筆記帳', text: '早餐蛋餅 55、午餐拉麵 280', requiresFlag: null },
    { label: '記錄欠款', text: '借小明 500 買票', requiresFlag: 'debtManagementEnabled' },
    { label: '建群組分帳', text: '建立東京旅遊群組，並加入拉麵 350 現金', requiresFlag: 'groupManagementEnabled' },
    { label: '查本月統計', text: '這個月花了多少？', requiresFlag: null },
]

/**
 * 智慧融合兩段語音轉錄文字，自動消除尾部與首部重疊
 * @param {string} str1
 * @param {string} str2
 * @returns {string}
 */
function mergeOverlappingText(str1, str2) {
    if (!str1) return str2 || ''
    if (!str2) return str1 || ''
    const s1 = str1.trim()
    const s2 = str2.trim()
    if (!s1) return s2
    if (!s2) return s1
    if (s2.startsWith(s1)) return s2
    if (s1.endsWith(s2)) return s1

    const maxOverlap = Math.min(s1.length, s2.length)
    for (let len = maxOverlap; len > 0; len--) {
        if (s1.slice(-len) === s2.slice(0, len)) {
            return s1 + s2.slice(len)
        }
    }
    const isS1Cjk = /[\u4e00-\u9fa5]$/.test(s1)
    const isS2Cjk = /^[\u4e00-\u9fa5]/.test(s2)
    return `${s1}${isS1Cjk && isS2Cjk ? '' : ' '}${s2}`
}

/**
 * 將簡易純文字回覆轉為安全 HTML（僅允許 **粗體** 與換行）
 * @param {string} text
 * @returns {string}
 */
function formatSafeReplyHtml(text) {
    const escaped = escapeHTML(String(text || ''))
    return escaped
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong class="font-semibold text-wabi-text-primary">$1</strong>')
        .replace(/\n/g, '<br>')
}

/**
 * 開啟全功能 AI 助理 Modal
 * @param {object} options
 * @param {any} options.app - EasyAccountingApp 實例
 * @param {boolean} [options.autoStartMic=false] - 是否開啟時自動啟動語音辨識
 * @param {function} [options.onFillSingleRecord] - 單筆 add_record 填入 AddPage 表單回呼 (args) => void
 * @param {function} [options.onDataMutated] - 執行寫入動作後的刷新回呼 () => void
 * @param {function} [options.onVoiceStopChange] - 註冊／解除 stopRecognition 供頁面 destroy 清理
 * @returns {HTMLElement}
 */
export function openAIAssistantModal(options = {}) {
    const {
        app,
        autoStartMic = false,
        onFillSingleRecord = null,
        onDataMutated = null,
        onVoiceStopChange = null,
    } = options

    const existing = document.getElementById('gemini-voice-modal')
    if (existing) {
        if (typeof existing._routeCleanup === 'function') {
            try {
                existing._routeCleanup()
            } catch (_) {
                /* ignore */
            }
        }
        existing.remove()
    }

    const aiService = app.aiService
    const executor = new AIToolExecutor({
        dataService: app.dataService,
        categoryManager: app.categoryManager,
        groupManager: app.groupManager,
    })

    const modal = document.createElement('div')
    modal.id = 'gemini-voice-modal'
    modal.setAttribute('data-route-modal', 'true')
    modal.className =
        'fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-end sm:items-center justify-center sm:p-4 animate-fade-in'

    modal.innerHTML = `
        <div class="gemini-rainbow-glow-container w-full sm:max-w-lg max-h-[92vh] sm:max-h-[88vh] flex flex-col shadow-2xl rounded-t-3xl sm:rounded-3xl overflow-hidden">
            <div class="gemini-rainbow-modal-body flex flex-col max-h-[92vh] sm:max-h-[88vh] border border-white/60 dark:border-slate-700/60 rounded-t-3xl sm:rounded-3xl text-wabi-text-primary overflow-hidden">
                <!-- Header -->
                <div class="px-5 py-3.5 border-b border-wabi-border/60 flex items-center justify-between shrink-0">
                    <div class="flex items-center gap-3 min-w-0">
                        <div id="gemini-mic-pulse" class="w-10 h-10 rounded-full bg-wabi-primary text-wabi-surface flex items-center justify-center text-lg shadow-md shrink-0">
                            <i class="fa-solid fa-wand-magic-sparkles"></i>
                        </div>
                        <div class="min-w-0">
                            <div class="flex items-center gap-2">
                                <h3 class="text-base font-bold text-wabi-text-primary truncate">AI 智慧記帳助理</h3>
                                <span id="ai-mode-pill" class="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-wabi-primary/10 text-wabi-primary shrink-0">Protocol v2.1</span>
                            </div>
                            <p id="gemini-status-hint" class="text-xs text-wabi-text-secondary truncate">支援多筆記帳、欠款、群組、統計查詢與掃描收據</p>
                        </div>
                    </div>
                    <button id="close-gemini-modal" type="button" class="text-wabi-text-secondary hover:text-wabi-text-primary p-1.5 text-lg shrink-0" aria-label="關閉">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>

                <!-- Model update banner -->
                <div id="ai-modal-update-banner" class="${aiService && aiService.hasModelUpdate() ? '' : 'hidden'} mx-4 mt-3 p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-xs text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2 shrink-0">
                    <span class="flex items-center gap-1.5"><i class="fa-solid fa-cloud-arrow-down text-amber-500 shrink-0"></i><span>發現新版本 AI 模型，可前往設定更新</span></span>
                    <button id="go-to-ai-settings-btn" type="button" class="px-2.5 py-1 text-[11px] font-bold bg-amber-500 text-white rounded-lg shrink-0 hover:bg-amber-600 transition-colors">前往更新</button>
                </div>

                <!-- Scrollable Conversation + Action Queue Feed -->
                <div id="ai-assistant-feed" class="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-[220px]">
                    <div class="p-3.5 rounded-2xl bg-wabi-bg/70 border border-wabi-border/50 text-xs text-wabi-text-secondary space-y-2.5">
                        <p class="leading-relaxed text-wabi-text-primary font-medium">一次說完所有花費、欠款、群組或統計問題，我會先列出全部待執行動作，讓你自由決定「全部執行」或「單獨執行部分」。</p>
                        <div class="flex flex-wrap gap-1.5" id="ai-quick-prompt-chips">
                            ${QUICK_PROMPTS.map(
                                p => `<button type="button" data-prompt="${escapeHTML(p.text)}" class="ai-quick-chip px-2.5 py-1 rounded-full bg-wabi-surface border border-wabi-border/70 text-[11px] text-wabi-text-primary hover:border-wabi-primary hover:text-wabi-primary transition-colors">${escapeHTML(p.label)}</button>`
                            ).join('')}
                        </div>
                    </div>
                </div>

                <!-- Streaming Preview Box -->
                <div id="gemini-ai-stream-box" class="hidden mx-4 mb-2 p-2.5 rounded-xl bg-wabi-bg/70 border border-wabi-border/40 text-xs font-mono space-y-1 overflow-hidden shrink-0">
                    <div class="flex items-center justify-between text-[11px] text-wabi-text-secondary/70">
                        <span class="flex items-center gap-1.5"><i class="fa-solid fa-wand-magic-sparkles text-amber-500/80 text-[10px] animate-pulse"></i> AI 分析中...</span>
                    </div>
                    <div id="gemini-ai-stream-text" class="max-h-16 overflow-y-auto leading-relaxed text-[11px] text-wabi-text-secondary font-mono"></div>
                </div>

                <!-- Input Composer -->
                <div class="px-4 pt-2 pb-4 border-t border-wabi-border/60 bg-wabi-surface/90 space-y-2.5 shrink-0">
                    <div class="p-2.5 rounded-2xl bg-wabi-bg/80 border border-wabi-border/70 focus-within:border-wabi-primary transition-colors">
                        <textarea id="gemini-live-transcript" rows="2" placeholder="口述、輸入多筆記帳／詢問統計，或貼上收據文字..." class="w-full bg-transparent resize-none outline-none text-wabi-text-primary placeholder:text-wabi-text-secondary/70 text-sm font-medium leading-relaxed"></textarea>
                    </div>
                    <input id="ai-receipt-file-input" type="file" accept="image/*" capture="environment" class="hidden" />
                    <div class="flex items-center gap-2">
                        <button id="gemini-toggle-mic-btn" type="button" class="size-11 rounded-2xl bg-wabi-primary/10 text-wabi-primary flex items-center justify-center text-base hover:bg-wabi-primary/20 transition-colors shrink-0" title="語音輸入">
                            <i class="fa-solid fa-microphone"></i>
                        </button>
                        <button id="ai-receipt-scan-btn" type="button" class="size-11 rounded-2xl bg-wabi-primary/10 text-wabi-primary flex items-center justify-center text-base hover:bg-wabi-primary/20 transition-colors shrink-0" title="掃描收據／電子發票">
                            <i class="fa-solid fa-camera"></i>
                        </button>
                        <button id="gemini-parse-btn" type="button" class="flex-1 h-11 bg-wabi-primary text-wabi-surface rounded-2xl font-bold hover:opacity-90 transition-opacity flex items-center justify-center gap-2 text-sm shadow-md">
                            <i class="fa-solid fa-wand-magic-sparkles"></i>
                            <span id="gemini-parse-btn-text">送出分析</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `
    document.body.appendChild(modal)

    const feedEl = modal.querySelector('#ai-assistant-feed')
    const closeBtn = modal.querySelector('#close-gemini-modal')
    const transcriptInput = modal.querySelector('#gemini-live-transcript')
    const statusHint = modal.querySelector('#gemini-status-hint')
    const micPulse = modal.querySelector('#gemini-mic-pulse')
    const toggleMicBtn = modal.querySelector('#gemini-toggle-mic-btn')
    const receiptScanBtn = modal.querySelector('#ai-receipt-scan-btn')
    const receiptFileInput = modal.querySelector('#ai-receipt-file-input')
    const parseBtn = modal.querySelector('#gemini-parse-btn')
    const parseBtnText = modal.querySelector('#gemini-parse-btn-text')
    const streamBox = modal.querySelector('#gemini-ai-stream-box')
    const streamText = modal.querySelector('#gemini-ai-stream-text')
    const updateBanner = modal.querySelector('#ai-modal-update-banner')
    const goToSettingsBtn = modal.querySelector('#go-to-ai-settings-btn')

    let recognition = null
    let isRecording = false
    let baseText = ''
    let planSeq = 0

    const scrollFeedToBottom = () => {
        if (feedEl) {
            feedEl.scrollTop = feedEl.scrollHeight
        }
    }

    const stopRecognition = () => {
        if (recognition) {
            try {
                recognition.stop()
            } catch (_) {
                /* ignore */
            }
            isRecording = false
        }
        if (typeof onVoiceStopChange === 'function') {
            onVoiceStopChange(null)
        }
    }

    if (typeof onVoiceStopChange === 'function') {
        onVoiceStopChange(stopRecognition)
    }
    modal._routeCleanup = stopRecognition

    const closeModal = () => {
        stopRecognition()
        modal.remove()
    }

    closeBtn.addEventListener('click', closeModal)
    modal.addEventListener('click', e => {
        if (e.target === modal) closeModal()
    })

    if (goToSettingsBtn) {
        goToSettingsBtn.addEventListener('click', () => {
            closeModal()
            window.location.hash = '#settings'
        })
    }

    if (aiService && typeof aiService.checkForModelUpdate === 'function') {
        aiService
            .checkForModelUpdate()
            .then(res => {
                if (res && res.hasUpdate && updateBanner) {
                    updateBanner.classList.remove('hidden')
                }
            })
            .catch(() => {})
    }

    /** 讀取目前啟用的功能開關（與設定頁同步，未設定預設 false） */
    const loadFeatureFlags = async () => {
        const readFlag = async key => {
            try {
                const setting = await app.dataService.getSetting?.(key)
                return !!setting?.value
            } catch (_) {
                return false
            }
        }
        const [advancedAccountModeEnabled, debtManagementEnabled, groupManagementEnabled] =
            await Promise.all([
                readFlag('advancedAccountModeEnabled'),
                readFlag('debtManagementEnabled'),
                readFlag('groupManagementEnabled'),
            ])
        return {
            advancedAccountModeEnabled,
            debtManagementEnabled,
            groupManagementEnabled,
            recurringEnabled: true,
            statsEnabled: true,
            chatEnabled: true,
        }
    }

    // 依實際開啟的功能動態刷新快捷範例按鈕，避免顯示未開啟功能的範例
    loadFeatureFlags()
        .then(flags => {
            const chipBox = modal.querySelector('#ai-quick-prompt-chips')
            if (!chipBox) return
            const visible = QUICK_PROMPTS.filter(
                p => !p.requiresFlag || Boolean(flags[p.requiresFlag])
            )
            chipBox.innerHTML = visible
                .map(
                    p =>
                        `<button type="button" data-prompt="${escapeHTML(p.text)}" class="ai-quick-chip px-2.5 py-1 rounded-full bg-wabi-surface border border-wabi-border/70 text-[11px] text-wabi-text-primary hover:border-wabi-primary hover:text-wabi-primary transition-colors">${escapeHTML(p.label)}</button>`
                )
                .join('')
        })
        .catch(() => {})

    /** 載入最新動態上下文資料（僅載入已開啟功能的 enum 池） */
    const loadContextData = async () => {
        const featureFlags = await loadFeatureFlags()
        const [accounts, contacts, groups] = await Promise.all([
            featureFlags.advancedAccountModeEnabled ? app.dataService.getAccounts?.() || [] : [],
            featureFlags.debtManagementEnabled ? app.dataService.getContacts?.() || [] : [],
            featureFlags.groupManagementEnabled ? app.dataService.getGroups?.() || [] : [],
        ])
        const expenseCats = app.categoryManager?.getAllCategories?.('expense') || []
        const incomeCats = app.categoryManager?.getAllCategories?.('income') || []
        const seen = new Set()
        const categories = []
        for (const c of [...expenseCats, ...incomeCats]) {
            if (c?.name && !seen.has(c.name)) {
                seen.add(c.name)
                categories.push(c)
            }
        }
        return {
            featureFlags,
            categories,
            accounts: accounts || [],
            contacts: contacts || [],
            groups: (groups || []).filter(g => !g.settled),
        }
    }

    const appendUserBubble = text => {
        const el = document.createElement('div')
        el.className = 'flex justify-end'
        el.innerHTML = `<div class="max-w-[85%] px-3.5 py-2.5 rounded-2xl rounded-tr-sm bg-wabi-primary text-wabi-surface text-sm leading-relaxed shadow-sm">${escapeHTML(text).replace(/\n/g, '<br>')}</div>`
        feedEl.appendChild(el)
        scrollFeedToBottom()
    }

    const appendAssistantReplyBubble = (text, badge = '') => {
        const el = document.createElement('div')
        el.className = 'flex justify-start'
        el.innerHTML = `
            <div class="max-w-[92%] px-3.5 py-2.5 rounded-2xl rounded-tl-sm bg-wabi-bg border border-wabi-border/60 text-sm text-wabi-text-primary leading-relaxed space-y-1">
                ${badge ? `<div class="text-[10px] font-semibold text-wabi-primary">${escapeHTML(badge)}</div>` : ''}
                <div>${formatSafeReplyHtml(text)}</div>
            </div>
        `
        feedEl.appendChild(el)
        scrollFeedToBottom()
    }

    const appendStatsCard = (execResult) => {
        const d = execResult?.data
        if (!d) {
            appendAssistantReplyBubble(execResult?.message || '統計查詢完成', '統計查詢')
            return
        }
        const card = document.createElement('div')
        card.className = 'p-3.5 rounded-2xl bg-wabi-surface border border-wabi-border/80 shadow-xs space-y-2.5'
        let bodyHtml
        if (d.metric === 'top_expenses' && Array.isArray(d.topItems)) {
            const maxAmt = Math.max(1, ...d.topItems.map(i => i.amount || 0))
            bodyHtml =
                d.topItems.length === 0
                    ? `<p class="text-xs text-wabi-text-secondary">此期間沒有支出紀錄。</p>`
                    : `<div class="space-y-2">${d.topItems
                          .map((item, idx) => {
                              const pct = Math.max(8, Math.round((item.amount / maxAmt) * 100))
                              return `
                                <div class="space-y-0.5">
                                    <div class="flex items-center justify-between text-xs">
                                        <span class="font-medium text-wabi-text-primary truncate">${idx + 1}. ${escapeHTML(item.description)} <span class="text-wabi-text-secondary">(${escapeHTML(item.category)})</span></span>
                                        <span class="font-bold text-rose-600 dark:text-rose-400 shrink-0 ml-2">$${formatCurrency(item.amount)}</span>
                                    </div>
                                    <div class="h-1.5 rounded-full bg-wabi-bg overflow-hidden">
                                        <div class="h-full rounded-full bg-wabi-primary/70" style="width:${pct}%"></div>
                                    </div>
                                </div>`
                          })
                          .join('')}</div>`
        } else if (d.metric === 'by_category') {
            bodyHtml = `
                <div class="flex items-baseline justify-between">
                    <span class="text-xs text-wabi-text-secondary">${escapeHTML(d.categoryName)}（${escapeHTML(d.kindLabel)}）</span>
                    <span class="text-xl font-extrabold text-wabi-primary">$${formatCurrency(d.amount)}</span>
                </div>
            `
        } else {
            bodyHtml = `
                <div class="grid grid-cols-3 gap-2 text-center">
                    <div class="p-2 rounded-xl bg-wabi-bg/70">
                        <div class="text-[10px] text-wabi-text-secondary">總支出</div>
                        <div class="text-xs font-bold text-rose-600 dark:text-rose-400 mt-0.5">$${formatCurrency(d.totalExpense)}</div>
                    </div>
                    <div class="p-2 rounded-xl bg-wabi-bg/70">
                        <div class="text-[10px] text-wabi-text-secondary">總收入</div>
                        <div class="text-xs font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">$${formatCurrency(d.totalIncome)}</div>
                    </div>
                    <div class="p-2 rounded-xl bg-wabi-bg/70">
                        <div class="text-[10px] text-wabi-text-secondary">結餘</div>
                        <div class="text-xs font-bold text-wabi-text-primary mt-0.5">${d.netBalance >= 0 ? '+' : '-'}$${formatCurrency(Math.abs(d.netBalance))}</div>
                    </div>
                </div>
            `
        }

        card.innerHTML = `
            <div class="flex items-center justify-between text-xs">
                <span class="inline-flex items-center gap-1.5 font-bold text-teal-600 dark:text-teal-400">
                    <i class="fa-solid fa-chart-pie"></i>
                    ${escapeHTML(d.periodLabel)}${d.accountLabel ? ` · ${escapeHTML(d.accountLabel)}` : ''} 統計
                </span>
                <span class="text-[10px] text-wabi-text-secondary">${escapeHTML(d.startDate)} ~ ${escapeHTML(d.endDate)}</span>
            </div>
            ${bodyHtml}
        `
        feedEl.appendChild(card)
        scrollFeedToBottom()
    }

    /**
     * 渲染待執行工具調用清單（Action Plan Queue）
     * 讓使用者檢視所有工具調用並自由決定「全部執行」、「執行已勾選」或「單獨執行／略過」
     */
    const appendActionPlanGroup = (calls, meta = {}) => {
        if (!Array.isArray(calls) || calls.length === 0) return

        const groupId = `ai-plan-${++planSeq}`
        const sharedBatchState = {
            createdGroups: new Map(),
            createdContacts: new Map(),
        }
        const itemStates = calls.map(c => {
            const desc = executor.describeToolCall(c)
            return {
                call: c,
                desc,
                checked: desc.canExecute,
                status: 'pending', // 'pending' | 'executed' | 'failed' | 'dismissed'
                resultMsg: '',
            }
        })

        const container = document.createElement('div')
        container.id = groupId
        container.className = 'p-3.5 rounded-2xl bg-wabi-bg/70 border border-wabi-border/80 space-y-2.5'

        const renderGroup = () => {
            const pendingCount = itemStates.filter(s => s.status === 'pending' && s.desc.canExecute).length
            const checkedPendingCount = itemStates.filter(
                s => s.status === 'pending' && s.desc.canExecute && s.checked
            ).length
            const executedCount = itemStates.filter(s => s.status === 'executed').length

            container.innerHTML = `
                <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2 min-w-0">
                        <span class="text-xs font-bold text-wabi-text-primary">
                            <i class="fa-solid fa-list-check text-wabi-primary mr-1"></i>
                            ${escapeHTML(meta.heading || `待執行動作清單（${calls.length} 項）`)}
                        </span>
                        ${executedCount > 0 ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold">已完成 ${executedCount}</span>` : ''}
                    </div>
                    ${pendingCount > 1 ? `<button type="button" data-action="toggle-all" class="text-[11px] font-medium text-wabi-primary hover:underline shrink-0">${checkedPendingCount === pendingCount ? '取消全選' : '全選'}</button>` : ''}
                </div>

                <div class="space-y-2">
                    ${itemStates
                        .map((item, idx) => {
                            const { desc, status, checked, resultMsg } = item
                            const toneCls = TONE_BADGE_CLASSES[desc.badgeTone] || TONE_BADGE_CLASSES.neutral
                            const isPending = status === 'pending'
                            const isDone = status === 'executed'
                            const isDismissed = status === 'dismissed'
                            const isFailed = status === 'failed'
                            const cardOpacity = isDismissed ? 'opacity-45' : isDone ? 'opacity-80' : ''
                            const showFillBtn =
                                isPending &&
                                desc.canExecute &&
                                item.call.name === 'add_record' &&
                                typeof onFillSingleRecord === 'function'

                            return `
                                <div data-item-idx="${idx}" class="p-3 rounded-xl bg-wabi-surface border ${isDone ? 'border-emerald-500/40' : isFailed ? 'border-rose-500/40' : 'border-wabi-border/70'} ${cardOpacity} transition-all space-y-2">
                                    <div class="flex items-start gap-2.5">
                                        <input type="checkbox" data-action="check" data-idx="${idx}" class="mt-1 rounded border-wabi-border text-wabi-primary focus:ring-wabi-primary" ${checked && isPending ? 'checked' : ''} ${!isPending || !desc.canExecute ? 'disabled' : ''} />
                                        <div class="flex-1 min-w-0">
                                            <div class="flex items-center justify-between gap-2">
                                                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${toneCls}">
                                                    <i class="${escapeHTML(desc.icon)}"></i>
                                                    ${escapeHTML(desc.badge)}
                                                </span>
                                                ${desc.amountText ? `<span class="text-sm font-extrabold text-wabi-text-primary shrink-0">${escapeHTML(desc.amountText)}</span>` : ''}
                                            </div>
                                            <div class="text-sm font-bold text-wabi-text-primary mt-1 truncate">${escapeHTML(desc.title)}</div>
                                            <div class="text-[11px] text-wabi-text-secondary mt-0.5 leading-snug">${escapeHTML(desc.subtitle)}</div>
                                            ${desc.warningText && isPending ? `<div class="text-[11px] text-amber-600 dark:text-amber-400 mt-1"><i class="fa-solid fa-triangle-exclamation mr-1"></i>${escapeHTML(desc.warningText)}</div>` : ''}
                                            ${isDone ? `<div class="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1 font-medium"><i class="fa-solid fa-circle-check mr-1"></i>${escapeHTML(resultMsg)}</div>` : ''}
                                            ${isFailed ? `<div class="text-[11px] text-rose-600 dark:text-rose-400 mt-1 font-medium"><i class="fa-solid fa-circle-xmark mr-1"></i>${escapeHTML(resultMsg)}</div>` : ''}
                                            ${isDismissed ? `<div class="text-[11px] text-wabi-text-secondary mt-1">已略過</div>` : ''}
                                        </div>
                                    </div>
                                    ${
                                        isPending
                                            ? `
                                        <div class="flex items-center justify-end gap-1.5 pt-1 border-t border-wabi-border/40">
                                            <button type="button" data-action="dismiss" data-idx="${idx}" class="px-2.5 py-1 rounded-lg text-[11px] text-wabi-text-secondary hover:bg-wabi-bg transition-colors">略過</button>
                                            ${showFillBtn ? `<button type="button" data-action="fill" data-idx="${idx}" class="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-wabi-bg text-wabi-text-primary hover:bg-wabi-border/60 transition-colors">填入表單</button>` : ''}
                                            ${desc.canExecute ? `<button type="button" data-action="run-one" data-idx="${idx}" class="px-3 py-1 rounded-lg text-[11px] font-bold bg-wabi-primary/15 text-wabi-primary hover:bg-wabi-primary/25 transition-colors">單獨執行</button>` : ''}
                                        </div>`
                                            : ''
                                    }
                                </div>
                            `
                        })
                        .join('')}
                </div>

                ${
                    pendingCount > 0
                        ? `
                    <div class="flex items-center gap-2 pt-1">
                        <button type="button" data-action="run-selected" ${checkedPendingCount === 0 ? 'disabled' : ''} class="flex-1 py-2.5 px-3 rounded-xl bg-wabi-primary text-wabi-surface text-xs font-bold hover:opacity-90 disabled:opacity-40 transition-opacity shadow-xs">
                            <i class="fa-solid fa-check-double mr-1"></i>
                            ${checkedPendingCount === pendingCount ? `全部執行（${pendingCount} 項）` : `執行已勾選（${checkedPendingCount} / ${pendingCount} 項）`}
                        </button>
                    </div>`
                        : ''
                }
            `
        }

        const runOneItem = async idx => {
            const item = itemStates[idx]
            if (!item || item.status !== 'pending' || !item.desc.canExecute) return false
            try {
                const res = await executor.executeCall(item.call, sharedBatchState, new Date())
                item.status = 'executed'
                item.resultMsg = res.message
                if (typeof onDataMutated === 'function') {
                    await onDataMutated()
                }
                return true
            } catch (err) {
                item.status = 'failed'
                item.resultMsg = err?.message || '執行失敗'
                return false
            }
        }

        container.addEventListener('change', e => {
            const target = e.target
            if (target?.dataset?.action === 'check') {
                const idx = Number(target.dataset.idx)
                if (itemStates[idx]) {
                    itemStates[idx].checked = Boolean(target.checked)
                    renderGroup()
                }
            }
        })

        container.addEventListener('click', async e => {
            const btn = e.target.closest('button[data-action]')
            if (!btn) return
            const action = btn.dataset.action
            const idx = Number(btn.dataset.idx)

            if (action === 'toggle-all') {
                const pendingItems = itemStates.filter(s => s.status === 'pending' && s.desc.canExecute)
                const allChecked = pendingItems.every(s => s.checked)
                for (const s of pendingItems) s.checked = !allChecked
                renderGroup()
                return
            }

            if (action === 'dismiss' && itemStates[idx]) {
                itemStates[idx].status = 'dismissed'
                itemStates[idx].checked = false
                renderGroup()
                return
            }

            if (action === 'fill' && itemStates[idx] && typeof onFillSingleRecord === 'function') {
                onFillSingleRecord(itemStates[idx].call.args)
                closeModal()
                return
            }

            if (action === 'run-one' && itemStates[idx]) {
                btn.disabled = true
                const ok = await runOneItem(idx)
                renderGroup()
                if (ok) {
                    showToast(itemStates[idx].resultMsg, 'success')
                } else {
                    showToast(itemStates[idx].resultMsg, 'error')
                }
                return
            }

            if (action === 'run-selected') {
                btn.disabled = true
                let okCount = 0
                let failCount = 0
                for (let i = 0; i < itemStates.length; i++) {
                    if (itemStates[i].status === 'pending' && itemStates[i].checked && itemStates[i].desc.canExecute) {
                        const ok = await runOneItem(i)
                        if (ok) okCount++
                        else failCount++
                    }
                }
                renderGroup()
                if (okCount > 0 && failCount === 0) {
                    showToast(`已完成執行 ${okCount} 項動作！`, 'success')
                } else if (okCount > 0) {
                    showToast(`已完成 ${okCount} 項，另有 ${failCount} 項失敗`, 'warning')
                } else if (failCount > 0) {
                    showToast(`${failCount} 項執行失敗，請查看卡片提示`, 'error')
                }
            }
        })

        renderGroup()
        feedEl.appendChild(container)
        scrollFeedToBottom()
    }

    /** 處理使用者文字／語音送出 */
    const handleUserSubmit = async rawText => {
        const text = String(rawText || '').trim()
        if (!text) {
            showToast('請先口述或輸入內容！', 'warning')
            return
        }

        stopRecognition()
        appendUserBubble(text)
        transcriptInput.value = ''
        baseText = ''

        parseBtn.disabled = true
        parseBtnText.textContent = '分析中...'
        statusHint.textContent = '正在理解您的語意並規劃工具調用...'

        if (streamBox && streamText) {
            streamText.innerHTML = ''
        }

        const onTokenCallback = piece => {
            if (streamBox && streamText) {
                streamBox.classList.remove('hidden')
                const span = document.createElement('span')
                span.className = 'animate-token-appear inline'
                span.textContent = piece
                streamText.appendChild(span)
                streamText.scrollTop = streamText.scrollHeight
            }
        }

        try {
            const contextData = await loadContextData()
            const parsed = await aiService.parseAssistantInput(
                text,
                contextData,
                new Date(),
                onTokenCallback
            )

            if (streamBox) streamBox.classList.add('hidden')

            if (parsed.replyText) {
                appendAssistantReplyBubble(
                    parsed.replyText,
                    parsed.mode === 'llm' ? '本地 AI 模型' : '智慧助理'
                )
            }

            const queryCalls = []
            const actionCalls = []
            for (const c of parsed.calls || []) {
                if (c.name === 'query_stats' && c.valid) {
                    queryCalls.push(c)
                } else {
                    actionCalls.push(c)
                }
            }

            // 唯讀統計查詢直接執行並呈現在對話流中
            for (const qc of queryCalls) {
                try {
                    const statsRes = await executor.executeCall(qc, {}, new Date())
                    appendStatsCard(statsRes)
                } catch (err) {
                    appendAssistantReplyBubble(`統計查詢失敗：${err.message}`, '統計查詢')
                }
            }

            // 所有寫入型動作以待執行清單（Action Plan Queue）呈現，由使用者決定全執或單執
            if (actionCalls.length > 0) {
                appendActionPlanGroup(actionCalls, {
                    heading:
                        actionCalls.length > 1
                            ? `辨識到 ${actionCalls.length} 項待執行動作`
                            : '待執行動作預覽',
                })
            }

            statusHint.textContent =
                actionCalls.length > 0
                    ? `已列出 ${actionCalls.length} 項動作，請確認後選擇執行`
                    : '支援多筆記帳、欠款、群組、統計查詢與掃描收據'
        } catch (err) {
            console.error('[AIAssistant] 解析失敗:', err)
            if (streamBox) streamBox.classList.add('hidden')
            appendAssistantReplyBubble(`解析發生錯誤：${err.message || '請稍後再試'}`, '系統提示')
            showToast('AI 解析發生錯誤：' + err.message, 'error')
        } finally {
            parseBtn.disabled = false
            parseBtnText.textContent = '送出分析'
        }
    }

    /** 處理收據拍照／選圖辨識 */
    const handleReceiptFile = async file => {
        if (!file) return
        stopRecognition()
        statusHint.textContent = '正在辨識收據與電子發票 QR Code...'
        receiptScanBtn.disabled = true

        try {
            const [scanResult, contextData] = await Promise.all([
                recognizeReceiptImage(file, { ocrService: app.ocrService }),
                loadContextData(),
            ])

            // 呈現收據縮圖與辨識來源卡片
            const receiptCard = document.createElement('div')
            receiptCard.className = 'p-3.5 rounded-2xl bg-wabi-surface border border-wabi-border/80 space-y-2.5'

            if (scanResult.parsedReceipt) {
                const pr = scanResult.parsedReceipt
                const hasItems = Array.isArray(pr.items) && pr.items.length > 0
                const isQr = scanResult.source === 'einvoice_qr'
                const confPct =
                    !isQr && typeof scanResult.ocrMeta?.confidence === 'number' && scanResult.ocrMeta.confidence > 0
                        ? ` (${Math.round(scanResult.ocrMeta.confidence * 100)}%)`
                        : ''
                const sourceLabel = isQr ? '電子發票 QR 秒解' : `收據 OCR 辨識${confPct}`
                const sourceIcon = isQr ? 'fa-qrcode' : 'fa-eye'

                receiptCard.innerHTML = `
                    <div class="flex items-start gap-3">
                        <img src="${escapeHTML(scanResult.previewDataUrl)}" alt="收據預覽" class="w-16 h-20 object-cover rounded-xl border border-wabi-border shrink-0" />
                        <div class="flex-1 min-w-0 space-y-1">
                            <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                <i class="fa-solid ${sourceIcon}"></i> ${escapeHTML(sourceLabel)}
                            </span>
                            <div class="text-sm font-bold text-wabi-text-primary truncate">${escapeHTML(pr.merchant || '收據消費')}</div>
                            <div class="text-xs text-wabi-text-secondary">日期：${escapeHTML(pr.date)} · 總金額：$${formatCurrency(pr.totalAmount || 0)}</div>
                            ${hasItems ? `<div class="text-[11px] text-wabi-text-secondary">辨識到 ${pr.items.length} 筆商品明細</div>` : ''}
                        </div>
                    </div>
                    ${
                        hasItems
                            ? `
                        <div class="flex items-center gap-2 pt-1">
                            <button type="button" data-receipt-mode="summary" class="flex-1 py-1.5 rounded-lg text-[11px] font-bold bg-wabi-primary/15 text-wabi-primary hover:bg-wabi-primary/25 transition-colors">合併為 1 筆總額</button>
                            <button type="button" data-receipt-mode="itemized" class="flex-1 py-1.5 rounded-lg text-[11px] font-bold bg-wabi-bg text-wabi-text-primary border border-wabi-border hover:border-wabi-primary transition-colors">拆分為 ${pr.items.length} 筆明細</button>
                        </div>`
                            : ''
                    }
                `
                feedEl.appendChild(receiptCard)

                const calls = receiptToToolCalls(pr, contextData, 'summary')
                if (calls.length > 0) {
                    appendActionPlanGroup(calls, { heading: '收據辨識結果（合併總額）' })
                }

                receiptCard.addEventListener('click', e => {
                    const modeBtn = e.target.closest('button[data-receipt-mode]')
                    if (!modeBtn) return
                    const mode = modeBtn.dataset.receiptMode
                    const modeCalls = receiptToToolCalls(pr, contextData, mode)
                    if (modeCalls.length > 0) {
                        appendActionPlanGroup(modeCalls, {
                            heading:
                                mode === 'itemized'
                                    ? `收據明細拆帳（${modeCalls.length} 筆）`
                                    : '收據辨識結果（合併總額）',
                        })
                    }
                })
                statusHint.textContent = '收據辨識完成！請確認下方待執行動作'
            } else {
                // 未偵測到電子發票 QR 且此環境尚未安裝離線 OCR 引擎 → 提供預覽＋快速貼上收據文字解析
                receiptCard.innerHTML = `
                    <div class="flex items-start gap-3">
                        <img src="${escapeHTML(scanResult.previewDataUrl)}" alt="收據預覽" class="w-16 h-20 object-cover rounded-xl border border-wabi-border shrink-0" />
                        <div class="flex-1 min-w-0 space-y-1">
                            <div class="text-xs font-bold text-amber-600 dark:text-amber-400">未偵測到電子發票 QR Code</div>
                            <p class="text-[11px] text-wabi-text-secondary leading-relaxed">若為一般紙本收據，可直接用系統「原況文字／Google 智慧鏡頭」複製文字貼到下方，或口述金額由 AI 一次記帳：</p>
                        </div>
                    </div>
                    <textarea data-receipt-manual-text rows="3" placeholder="貼上收據文字（例如：全聯福利中心\n牛奶 89\n吐司 45\n總計 134）" class="w-full p-2.5 rounded-xl bg-wabi-bg border border-wabi-border text-xs text-wabi-text-primary outline-none"></textarea>
                    <div class="flex items-center gap-2">
                        <button type="button" data-parse-receipt-text="summary" class="flex-1 py-1.5 rounded-lg text-[11px] font-bold bg-wabi-primary text-wabi-surface">解析為 1 筆總額</button>
                        <button type="button" data-parse-receipt-text="itemized" class="flex-1 py-1.5 rounded-lg text-[11px] font-bold bg-wabi-bg border border-wabi-border text-wabi-text-primary">拆分多筆明細</button>
                    </div>
                `
                feedEl.appendChild(receiptCard)
                receiptCard.addEventListener('click', e => {
                    const btn = e.target.closest('button[data-parse-receipt-text]')
                    if (!btn) return
                    const manualInput = receiptCard.querySelector('[data-receipt-manual-text]')
                    const raw = manualInput?.value?.trim() || ''
                    if (!raw) {
                        showToast('請先貼上收據文字內容', 'warning')
                        return
                    }
                    const parsedReceipt = parseReceiptText(raw)
                    const mode = btn.dataset.parseReceiptText
                    const calls = receiptToToolCalls(parsedReceipt, contextData, mode)
                    if (calls.length === 0) {
                        showToast('無法從文字中擷取有效金額，請確認內容', 'warning')
                        return
                    }
                    appendActionPlanGroup(calls, {
                        heading:
                            mode === 'itemized'
                                ? `收據明細拆帳（${calls.length} 筆）`
                                : '收據文字解析結果',
                    })
                })
                statusHint.textContent = '請貼上收據文字或直接口述記帳'
            }
            scrollFeedToBottom()
        } catch (err) {
            console.error('[ReceiptScanner] 處理收據圖片失敗:', err)
            showToast('讀取收據失敗：' + (err?.message || '未知錯誤'), 'error')
            statusHint.textContent = '支援多筆記帳、欠款、群組、統計查詢與掃描收據'
        } finally {
            receiptScanBtn.disabled = false
            receiptFileInput.value = ''
        }
    }

    // 快速範例 Chip 點擊
    feedEl.addEventListener('click', e => {
        const chip = e.target.closest('button.ai-quick-chip')
        if (!chip) return
        const sample = chip.dataset.prompt || ''
        if (sample) {
            transcriptInput.value = sample
            baseText = sample
            handleUserSubmit(sample)
        }
    })

    // 收據按鈕與檔案選擇
    receiptScanBtn.addEventListener('click', () => {
        receiptFileInput.click()
    })
    receiptFileInput.addEventListener('change', () => {
        const file = receiptFileInput.files?.[0]
        if (file) handleReceiptFile(file)
    })

    // 文字輸入同步與 Enter 送出
    transcriptInput.addEventListener('input', () => {
        baseText = transcriptInput.value.trim()
    })
    transcriptInput.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault()
            handleUserSubmit(transcriptInput.value)
        }
    })

    parseBtn.addEventListener('click', () => {
        handleUserSubmit(transcriptInput.value)
    })

    // Web Speech 語音輸入整合
    if ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window) {
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition
        recognition = new SpeechRec()
        recognition.continuous = true
        recognition.interimResults = true
        recognition.lang = 'zh-TW'

        recognition.onstart = () => {
            isRecording = true
            baseText = transcriptInput.value.trim()
            micPulse.className =
                'w-10 h-10 rounded-full bg-red-500 text-white flex items-center justify-center animate-pulse text-lg shadow-md shrink-0'
            micPulse.innerHTML = '<i class="fa-solid fa-microphone"></i>'
            toggleMicBtn.className =
                'size-11 rounded-2xl bg-red-500 text-white flex items-center justify-center text-base hover:opacity-90 transition-opacity shrink-0'
            toggleMicBtn.innerHTML = '<i class="fa-solid fa-stop"></i>'
            statusHint.textContent = '正在聆聽您的口述內容...'
        }

        recognition.onend = () => {
            isRecording = false
            baseText = transcriptInput.value.trim()
            micPulse.className =
                'w-10 h-10 rounded-full bg-wabi-primary text-wabi-surface flex items-center justify-center text-lg shadow-md shrink-0'
            micPulse.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i>'
            toggleMicBtn.className =
                'size-11 rounded-2xl bg-wabi-primary/10 text-wabi-primary flex items-center justify-center text-base hover:bg-wabi-primary/20 transition-colors shrink-0'
            toggleMicBtn.innerHTML = '<i class="fa-solid fa-microphone"></i>'
            statusHint.textContent = transcriptInput.value.trim()
                ? '可繼續編輯或點擊「送出分析」'
                : '支援多筆記帳、欠款、群組、統計查詢與掃描收據'
        }

        recognition.onresult = event => {
            let speechText = ''
            for (let i = 0; i < event.results.length; i++) {
                const t = event.results[i][0]?.transcript || ''
                if (!t) continue
                speechText = mergeOverlappingText(speechText, t)
            }
            speechText = speechText.replace(/(.{2,15}?)(?:\s*|,|，|\+)\1+/g, '$1')
            const fullDisplay = mergeOverlappingText(baseText, speechText)
            if (fullDisplay) {
                transcriptInput.value = fullDisplay
                transcriptInput.scrollTop = transcriptInput.scrollHeight
            }
        }

        recognition.onerror = event => {
            isRecording = false
            micPulse.className =
                'w-10 h-10 rounded-full bg-wabi-primary text-wabi-surface flex items-center justify-center text-lg shadow-md shrink-0'
            micPulse.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i>'
            toggleMicBtn.className =
                'size-11 rounded-2xl bg-wabi-primary/10 text-wabi-primary flex items-center justify-center text-base hover:bg-wabi-primary/20 transition-colors shrink-0'
            toggleMicBtn.innerHTML = '<i class="fa-solid fa-microphone"></i>'
            if (event.error === 'not-allowed') {
                statusHint.textContent = '未取得麥克風權限，您仍可手動輸入或掃描收據'
            } else if (event.error === 'no-speech') {
                statusHint.textContent = '未偵測到語音，可再點麥克風或直接輸入'
            } else {
                statusHint.textContent = `語音暫時不可用 (${event.error})，可直接輸入文字`
            }
        }

        if (autoStartMic) {
            try {
                recognition.start()
            } catch (_) {
                /* ignore */
            }
        }
    }

    toggleMicBtn.addEventListener('click', () => {
        if (!recognition) {
            showToast('此瀏覽器不支援語音輸入，請直接輸入文字或掃描收據', 'info')
            return
        }
        if (isRecording) {
            recognition.stop()
        } else {
            try {
                recognition.start()
            } catch (_) {
                /* ignore */
            }
        }
    })

    return modal
}
