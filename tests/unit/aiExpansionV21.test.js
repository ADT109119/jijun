/**
 * aiExpansionV21.test.js — Protocol v2.1 AI 擴充完整回歸與單元測試
 *
 * 覆蓋：
 * 1. toolsSchema.parseAssistantResponse（純聊天、chat_reply、多工具、批次新建群組連動驗證）
 * 2. AIService.parseAssistantInput（多筆拆帳、欠款借入借出、還款、建群組＋加群組、轉帳、週期、統計、聊天直接回覆）
 * 3. AIToolExecutor（預覽格式化、單獨執行、部分勾選批次執行、群組鏈式、FIFO 還款、統計查詢）
 * 4. ReceiptScannerService（台灣電子發票雙 QR 解析、感熱紙收據文字解析、合併總額／拆分多筆轉換）
 * 5. AIAssistantModal（待執行動作清單呈現、單獨執行部分項目、全部執行、統計卡片渲染）
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
    parseAssistantResponse,
    TOOLS_SCHEMA,
    resolveEnabledTools,
    pruneEnumsForTools,
    buildSystemPrompt,
} from '../../src/js/toolsSchema.js'
import { AIService, splitMultiUtterance, matchChatIntent } from '../../src/js/aiService.js'
import { AIToolExecutor, resolveStatsPeriod } from '../../src/js/aiToolExecutor.js'
import {
    parseTaiwanEInvoiceQrPair,
    parseReceiptText,
    receiptToToolCalls,
} from '../../src/js/receiptScannerService.js'
import { openAIAssistantModal } from '../../src/js/aiAssistantModal.js'

const MOCK_CATEGORIES = [
    { id: 'food', name: '飲食', type: 'expense' },
    { id: 'transport', name: '交通', type: 'expense' },
    { id: 'daily', name: '日常', type: 'expense' },
    { id: 'entertainment', name: '娛樂', type: 'expense' },
    { id: 'others', name: '其他', type: 'expense' },
    { id: 'salary', name: '薪水', type: 'income' },
]

const MOCK_ACCOUNTS = [
    { id: 1, name: '現金', type: 'cash' },
    { id: 2, name: '信用卡', type: 'credit_card' },
    { id: 3, name: '玉山銀行', type: 'bank' },
]

const MOCK_CONTACTS = [
    { id: 10, name: '小明' },
    { id: 11, name: '小美' },
]

const MOCK_GROUPS = [{ id: 'grp_existing', name: '室友分帳', settled: false }]

const REF_DATE = new Date('2026-12-26T10:00:00')

describe('Protocol v2.1 - parseAssistantResponse', () => {
    it('純自然語言回覆不拋錯，回傳 replyText 與空 calls', () => {
        const res = parseAssistantResponse('你好！請問需要記什麼帳呢？')
        expect(res.format).toBe('text')
        expect(res.replyText).toBe('你好！請問需要記什麼帳呢？')
        expect(res.calls).toEqual([])
    })

    it('chat_reply tool call 自動整合進 replyText 並自動作清單移除', () => {
        const raw =
            '<tool_call>{"name":"chat_reply","args":{"message":"請補充金額喔！","intent":"clarify"}}</tool_call>'
        const res = parseAssistantResponse(raw)
        expect(res.replyText).toBe('請補充金額喔！')
        expect(res.calls).toEqual([])
    })

    it('批次內先 create_group 再 add_to_group 時，自動將新建群組納入驗證池', () => {
        const raw =
            '已幫你準備好群組與消費項目：\n' +
            '<tool_call>{"name":"create_group","args":{"name":"東京旅遊"}}</tool_call>\n' +
            '<tool_call>{"name":"add_to_group","args":{"group":"東京旅遊","amount":350,"category":"飲食","account":"現金","description":"拉麵","type":"expense","date":"2026-12-26"}}</tool_call>'
        const res = parseAssistantResponse(raw, {
            pools: {
                category: ['飲食', '其他'],
                account: ['現金', '信用卡'],
                group: ['室友分帳'],
            },
            tools: TOOLS_SCHEMA.contexts.assistant,
        })
        expect(res.format).toBe('mixed')
        expect(res.replyText).toContain('已幫你準備好群組與消費項目')
        expect(res.calls).toHaveLength(2)
        expect(res.calls[0].name).toBe('create_group')
        expect(res.calls[0].valid).toBe(true)
        expect(res.calls[1].name).toBe('add_to_group')
        expect(res.calls[1].valid).toBe(true)
        expect(res.calls[1].needsConfirmation).toBe(false)
    })
})

describe('AIService - 多筆、多工具與直接聊天回覆', () => {
    let aiService

    beforeEach(() => {
        localStorage.clear()
        aiService = new AIService({})
    })

    it('splitMultiUtterance 保護千分位數字並正確拆分多筆複合語句', () => {
        const parts = splitMultiUtterance('早餐蛋餅 55、午餐拉麵 1,280 刷信用卡，順便借小明 500')
        expect(parts).toHaveLength(3)
        expect(parts[0]).toContain('55')
        expect(parts[1]).toContain('1,280')
        expect(parts[2]).toContain('小明')
    })

    it('matchChatIntent 對問候與教學詢問直接回覆，不誤判為記帳', () => {
        expect(matchChatIntent('你好')).toContain('AI 助理')
        expect(matchChatIntent('你會做什麼？')).toContain('一次記多筆帳')
        expect(matchChatIntent('午餐便當 120')).toBeNull()
    })

    it('一次說多筆消費＋欠款 → 解析為 3 個對應 tool calls', async () => {
        const res = await aiService.parseAssistantInput(
            '早餐蛋餅 55、午餐拉麵 280 刷信用卡，順便借小明 500',
            {
                categories: MOCK_CATEGORIES,
                accounts: MOCK_ACCOUNTS,
                contacts: MOCK_CONTACTS,
                groups: MOCK_GROUPS,
            },
            REF_DATE
        )
        expect(res.calls).toHaveLength(3)
        expect(res.calls[0].name).toBe('add_record')
        expect(res.calls[0].args.amount).toBe(55)
        expect(res.calls[1].name).toBe('add_record')
        expect(res.calls[1].args.amount).toBe(280)
        expect(res.calls[1].args.account).toBe('信用卡')
        expect(res.calls[2].name).toBe('add_debt')
        expect(res.calls[2].args.contact).toBe('小明')
        expect(res.calls[2].args.direction).toBe('lend')
        expect(res.calls[2].args.amount).toBe(500)
    })

    it('建立群組並同句加入消費 → 產出 create_group + add_to_group 鏈式調用', async () => {
        const res = await aiService.parseAssistantInput(
            '建立東京旅遊群組，並加入拉麵 350 現金',
            {
                categories: MOCK_CATEGORIES,
                accounts: MOCK_ACCOUNTS,
                contacts: MOCK_CONTACTS,
                groups: MOCK_GROUPS,
            },
            REF_DATE
        )
        expect(res.calls.map(c => c.name)).toEqual(['create_group', 'add_to_group'])
        expect(res.calls[0].args.name).toBe('東京旅遊')
        expect(res.calls[1].args.group).toBe('東京旅遊')
        expect(res.calls[1].args.amount).toBe(350)
    })

    it('支援借入欠款、還款、轉帳與週期交易辨識', async () => {
        const ctx = {
            categories: MOCK_CATEGORIES,
            accounts: MOCK_ACCOUNTS,
            contacts: MOCK_CONTACTS,
            groups: MOCK_GROUPS,
        }
        const borrowRes = await aiService.parseAssistantInput('跟小美借 1000', ctx, REF_DATE)
        expect(borrowRes.calls[0].name).toBe('add_debt')
        expect(borrowRes.calls[0].args.direction).toBe('borrow')
        expect(borrowRes.calls[0].args.contact).toBe('小美')

        const settleRes = await aiService.parseAssistantInput('小明還我 300', ctx, REF_DATE)
        expect(settleRes.calls[0].name).toBe('settle_debt')
        expect(settleRes.calls[0].args.contact).toBe('小明')
        expect(settleRes.calls[0].args.amount).toBe(300)

        const transferRes = await aiService.parseAssistantInput('從玉山銀行轉帳 3000 到現金', ctx, REF_DATE)
        expect(transferRes.calls[0].name).toBe('transfer')
        expect(transferRes.calls[0].args.from_account).toBe('玉山銀行')
        expect(transferRes.calls[0].args.to_account).toBe('現金')
        expect(transferRes.calls[0].args.amount).toBe(3000)

        const recurRes = await aiService.parseAssistantInput('每月 5 號房租 12000 現金', ctx, REF_DATE)
        expect(recurRes.calls[0].name).toBe('add_recurring')
        expect(recurRes.calls[0].args.schedule).toBe('monthly')
        expect(recurRes.calls[0].args.schedule_value).toBe(5)
        expect(recurRes.calls[0].args.amount).toBe(12000)
    })

    it('支援統計查詢（總額、指定分類、前五大支出）與無金額親切引導回覆', async () => {
        const ctx = {
            categories: MOCK_CATEGORIES,
            accounts: MOCK_ACCOUNTS,
            contacts: MOCK_CONTACTS,
            groups: MOCK_GROUPS,
        }
        const totalQ = await aiService.parseAssistantInput('這個月花了多少？', ctx, REF_DATE)
        expect(totalQ.calls[0].name).toBe('query_stats')
        expect(totalQ.calls[0].args).toMatchObject({ metric: 'total', period: 'this_month' })

        const catQ = await aiService.parseAssistantInput('上個月飲食花了多少', ctx, REF_DATE)
        expect(catQ.calls[0].name).toBe('query_stats')
        expect(catQ.calls[0].args).toMatchObject({
            metric: 'by_category',
            value: '飲食',
            period: 'last_month',
        })

        const topQ = await aiService.parseAssistantInput('今年前五大支出', ctx, REF_DATE)
        expect(topQ.calls[0].name).toBe('query_stats')
        expect(topQ.calls[0].args).toMatchObject({ metric: 'top_expenses', period: 'this_year' })

        const noAmt = await aiService.parseAssistantInput('剛去買東西忘了多少錢', ctx, REF_DATE)
        expect(noAmt.calls).toEqual([])
        expect(noAmt.replyText).toContain('還沒抓到明確的金額')
    })
})

describe('AIToolExecutor - 預覽與批次／單獨執行', () => {
    function createMockDeps() {
        const records = []
        const debts = [
            { id: 101, contactId: 10, remainingAmount: 200, settled: false, createdAt: 1000 },
            { id: 102, contactId: 10, remainingAmount: 500, settled: false, createdAt: 2000 },
        ]
        const groups = [...MOCK_GROUPS]
        const contacts = [...MOCK_CONTACTS]

        const dataService = {
            activeLedgerId: 1,
            getAccounts: vi.fn(async () => MOCK_ACCOUNTS),
            getContacts: vi.fn(async () => contacts),
            getGroups: vi.fn(async () => groups),
            getDebts: vi.fn(async ({ contactId, settled }) =>
                debts.filter(d => d.contactId === contactId && d.settled === settled)
            ),
            addRecord: vi.fn(async rec => {
                const id = records.length + 1
                records.push({ id, ...rec })
                return id
            }),
            addContact: vi.fn(async c => {
                const id = 20 + contacts.length
                contacts.push({ id, ...c })
                return id
            }),
            addDebt: vi.fn(async d => {
                const id = 200 + debts.length
                debts.push({ id, ...d, remainingAmount: d.amount, settled: false })
                return id
            }),
            settleDebt: vi.fn(async (id, amt) => {
                const target = debts.find(d => d.id === id)
                if (target) {
                    target.remainingAmount -= amt
                    if (target.remainingAmount <= 0) target.settled = true
                }
                return target
            }),
            resolveDefaultSettleAccountId: vi.fn(async () => 1),
            addRecurringTransaction: vi.fn(async () => 501),
            getStatistics: vi.fn(async () => ({
                totalIncome: 50000,
                totalExpense: 18500,
                expenseByCategory: { food: 6200, transport: 2300 },
                incomeByCategory: { salary: 50000 },
                records: [
                    { type: 'expense', category: 'food', description: '大餐', amount: 3200, date: '2026-12-20' },
                    { type: 'expense', category: 'transport', description: '高鐵', amount: 1490, date: '2026-12-18' },
                ],
            })),
        }

        const categoryManager = {
            getAllCategories: vi.fn(type => MOCK_CATEGORIES.filter(c => c.type === type)),
        }
        const groupManager = {
            createGroup: vi.fn(async name => {
                const id = `grp_new_${groups.length + 1}`
                groups.push({ id, name, settled: false })
                return id
            }),
        }

        return { dataService, categoryManager, groupManager, records, debts, groups }
    }

    it('resolveStatsPeriod 正確計算 6 種統計期間', () => {
        expect(resolveStatsPeriod('this_month', REF_DATE)).toMatchObject({
            startDate: '2026-12-01',
            endDate: '2026-12-31',
        })
        expect(resolveStatsPeriod('last_month', REF_DATE)).toMatchObject({
            startDate: '2026-11-01',
            endDate: '2026-11-30',
        })
        expect(resolveStatsPeriod('this_year', REF_DATE)).toMatchObject({
            startDate: '2026-01-01',
            endDate: '2026-12-31',
        })
        expect(resolveStatsPeriod('last_year', REF_DATE)).toMatchObject({
            startDate: '2025-01-01',
            endDate: '2025-12-31',
        })
    })

    it('executeBatch 支援只執行部分勾選項目並保留同批次新建群組連動', async () => {
        const deps = createMockDeps()
        const executor = new AIToolExecutor(deps)
        const calls = [
            { name: 'create_group', args: { name: '東京旅遊' }, valid: true, issues: [] },
            {
                name: 'add_record',
                args: { amount: 99, category: '飲食', account: '現金', description: '略過這筆', type: 'expense', date: '2026-12-26' },
                valid: true,
                issues: [],
            },
            {
                name: 'add_to_group',
                args: { group: '東京旅遊', amount: 350, category: '飲食', account: '現金', description: '拉麵', type: 'expense', date: '2026-12-26' },
                valid: true,
                issues: [],
            },
        ]

        const { results, summary } = await executor.executeBatch(calls, [0, 2], REF_DATE)
        expect(summary).toEqual({ total: 3, executed: 2, failed: 0, skipped: 1 })
        expect(results[1].status).toBe('skipped')
        expect(deps.groupManager.createGroup).toHaveBeenCalledWith('東京旅遊')
        expect(deps.records).toHaveLength(1)
        expect(deps.records[0].groupId).toBe('grp_new_2')
        expect(deps.records[0].amount).toBe(350)
    })

    it('settle_debt 依 FIFO 橫跨多筆欠款依序沖銷', async () => {
        const deps = createMockDeps()
        const executor = new AIToolExecutor(deps)
        const res = await executor.executeCall(
            { name: 'settle_debt', args: { contact: '小明', amount: 350, date: '2026-12-26' }, valid: true, issues: [] },
            {},
            REF_DATE
        )
        expect(res.ok).toBe(true)
        expect(res.data.appliedTotal).toBe(350)
        expect(res.data.settledCount).toBe(2)
        expect(deps.dataService.settleDebt).toHaveBeenNthCalledWith(1, 101, 200, { accountId: 1, createDetail: true })
        expect(deps.dataService.settleDebt).toHaveBeenNthCalledWith(2, 102, 150, { accountId: 1, createDetail: true })
    })

    it('transfer 建立雙筆 category=transfer 紀錄，query_stats 產出正確統計摘要', async () => {
        const deps = createMockDeps()
        const executor = new AIToolExecutor(deps)

        const tr = await executor.executeCall(
            {
                name: 'transfer',
                args: { from_account: '玉山銀行', to_account: '現金', amount: 2000, description: '提款', date: '2026-12-26' },
                valid: true,
                issues: [],
            },
            {},
            REF_DATE
        )
        expect(tr.ok).toBe(true)
        expect(deps.records).toHaveLength(2)
        expect(deps.records[0]).toMatchObject({ type: 'expense', category: 'transfer', accountId: 3, amount: 2000 })
        expect(deps.records[1]).toMatchObject({ type: 'income', category: 'transfer', accountId: 1, amount: 2000 })

        const statsRes = await executor.executeCall(
            { name: 'query_stats', args: { metric: 'by_category', value: '飲食', period: 'this_month' }, valid: true, issues: [] },
            {},
            REF_DATE
        )
        expect(statsRes.ok).toBe(true)
        expect(statsRes.data.amount).toBe(6200)
        expect(statsRes.message).toContain('6,200')
    })
})

describe('ReceiptScannerService - 電子發票雙 QR 與收據文字解析', () => {
    it('parseTaiwanEInvoiceQrPair 解析左右雙 QR（民國日期、十六進位總額、統編與多筆品項）', () => {
        // 含稅總額 0x0000009B = 155 元
        const leftQr =
            'AB12345678' +
            '1151226' +
            '9999' +
            '00000094' +
            '0000009B' +
            '00000000' +
            '22555003' +
            'ABCDEFGHIJKLMNOPQRSTUVWX' +
            ':**********:1:2:1:美式咖啡:1:65'
        const rightQr = '**:雞腿便當:1:90'

        const parsed = parseTaiwanEInvoiceQrPair([leftQr, rightQr])
        expect(parsed).not.toBeNull()
        expect(parsed.invoiceNumber).toBe('AB-12345678')
        expect(parsed.date).toBe('2026-12-26')
        expect(parsed.totalAmount).toBe(155)
        expect(parsed.sellerBan).toBe('22555003')
        expect(parsed.items).toHaveLength(2)
        expect(parsed.items[0]).toMatchObject({ name: '美式咖啡', qty: 1, subtotal: 65 })
        expect(parsed.items[1]).toMatchObject({ name: '雞腿便當', qty: 1, subtotal: 90 })
    })

    it('parseReceiptText 與 receiptToToolCalls 支援合併總額與拆分多筆明細', () => {
        const raw = `電子發票證明聯
全聯福利中心
115/12/26 18:20:11
賣方 16740494
鮮奶 89TX
吐司 x2 90TX
小計 179
總計 NT$179
信用卡 刷卡`

        const parsed = parseReceiptText(raw)
        expect(parsed.merchant).toBe('全聯福利中心')
        expect(parsed.date).toBe('2026-12-26')
        expect(parsed.sellerBan).toBe('16740494')
        expect(parsed.paymentHint).toBe('信用卡')
        expect(parsed.totalAmount).toBe(179)
        expect(parsed.items).toHaveLength(2)

        const summaryCalls = receiptToToolCalls(
            parsed,
            { categories: MOCK_CATEGORIES, accounts: MOCK_ACCOUNTS },
            'summary'
        )
        expect(summaryCalls).toHaveLength(1)
        expect(summaryCalls[0].args.amount).toBe(179)
        expect(summaryCalls[0].args.account).toBe('信用卡')

        const itemizedCalls = receiptToToolCalls(
            parsed,
            { categories: MOCK_CATEGORIES, accounts: MOCK_ACCOUNTS },
            'itemized'
        )
        expect(itemizedCalls).toHaveLength(2)
        expect(itemizedCalls[0].args.amount).toBe(89)
        expect(itemizedCalls[1].args.amount).toBe(90)
    })
})

describe('AIAssistantModal - 待執行清單與單獨／批次執行互動', () => {
    beforeEach(() => {
        document.body.innerHTML = ''
        localStorage.clear()
    })

    it('輸入多筆語句後呈現全部待執行卡片，可只單獨執行其中 1 筆或全部執行', async () => {
        const addRecord = vi.fn(async () => 1)
        const mockApp = {
            aiService: new AIService({}),
            dataService: {
                activeLedgerId: 1,
                getAccounts: vi.fn(async () => MOCK_ACCOUNTS),
                getContacts: vi.fn(async () => MOCK_CONTACTS),
                getGroups: vi.fn(async () => MOCK_GROUPS),
                addRecord,
            },
            categoryManager: {
                getAllCategories: vi.fn(type => MOCK_CATEGORIES.filter(c => c.type === type)),
            },
            groupManager: {
                createGroup: vi.fn(async () => 'grp_1'),
            },
        }

        const modal = openAIAssistantModal({ app: mockApp, autoStartMic: false })
        const input = modal.querySelector('#gemini-live-transcript')
        const sendBtn = modal.querySelector('#gemini-parse-btn')

        input.value = '早餐蛋餅 55、午餐拉麵 280 刷信用卡'
        sendBtn.click()

        await vi.waitFor(() => {
            expect(modal.querySelectorAll('[data-item-idx]').length).toBe(2)
        })

        // 只點擊第一筆的「單獨執行」
        const runFirstBtn = modal.querySelector('button[data-action="run-one"][data-idx="0"]')
        runFirstBtn.click()

        await vi.waitFor(() => {
            expect(addRecord).toHaveBeenCalledTimes(1)
        })
        expect(addRecord.mock.calls[0][0].amount).toBe(55)
        expect(modal.textContent).toContain('已完成 1')

        // 再點底部按鈕執行剩下的項目
        const runRemainingBtn = modal.querySelector('button[data-action="run-selected"]')
        runRemainingBtn.click()

        await vi.waitFor(() => {
            expect(addRecord).toHaveBeenCalledTimes(2)
        })
        expect(addRecord.mock.calls[1][0].amount).toBe(280)
    })

    it('未開啟欠款與群組設定時，Modal 隱藏對應範例按鈕且將欠款口語降級為一般記帳', async () => {
        const mockApp = {
            aiService: new AIService({}),
            dataService: {
                activeLedgerId: 1,
                getSetting: vi.fn(async () => ({ value: false })),
                getAccounts: vi.fn(async () => MOCK_ACCOUNTS),
                getContacts: vi.fn(async () => MOCK_CONTACTS),
                getGroups: vi.fn(async () => MOCK_GROUPS),
                addRecord: vi.fn(async () => 1),
            },
            categoryManager: {
                getAllCategories: vi.fn(type => MOCK_CATEGORIES.filter(c => c.type === type)),
            },
            groupManager: {
                createGroup: vi.fn(async () => 'grp_1'),
            },
        }

        const modal = openAIAssistantModal({ app: mockApp, autoStartMic: false })
        await vi.waitFor(() => {
            const chipLabels = Array.from(modal.querySelectorAll('.ai-quick-chip')).map(
                b => b.textContent
            )
            expect(chipLabels).not.toContain('記錄欠款')
            expect(chipLabels).not.toContain('建群組分帳')
        })

        const input = modal.querySelector('#gemini-live-transcript')
        const sendBtn = modal.querySelector('#gemini-parse-btn')
        input.value = '借小明 500 買晚餐'
        sendBtn.click()

        await vi.waitFor(() => {
            expect(modal.querySelectorAll('[data-item-idx]').length).toBe(1)
        })
        expect(modal.textContent).toContain('新增支出')
        expect(modal.textContent).not.toContain('新增欠款')
        expect(modal.textContent).toContain('小明')
    })
})

describe('Feature-Gated Prompt 與關閉功能優雅降級', () => {
    it('resolveEnabledTools 與 pruneEnumsForTools 只輸出已開啟功能與對應 enum', () => {
        const minimalTools = resolveEnabledTools({
            advancedAccountModeEnabled: false,
            debtManagementEnabled: false,
            groupManagementEnabled: false,
        })
        expect(minimalTools).toEqual(['add_record', 'add_recurring', 'query_stats', 'chat_reply'])

        const pruned = pruneEnumsForTools(minimalTools, {
            category: ['飲食', '其他'],
            account: ['現金'],
            contact: ['小明'],
            group: ['東京旅遊'],
        })
        expect(pruned.contact).toBeUndefined()
        expect(pruned.group).toBeUndefined()

        const prompt = buildSystemPrompt(minimalTools, REF_DATE, pruned)
        expect(prompt).not.toContain('add_debt')
        expect(prompt).not.toContain('create_group')
        expect(prompt).not.toContain('transfer')
        expect(prompt).not.toContain('小明')
        expect(prompt).not.toContain('東京旅遊')
    })

    it('strictTools=true 會攔截模型越權呼叫未開啟的功能工具', () => {
        const raw =
            '<tool_call>{"name":"add_debt","args":{"contact":"小明","amount":500,"direction":"lend","date":"2026-12-26"}}</tool_call>'
        const res = parseAssistantResponse(raw, {
            tools: ['add_record', 'query_stats', 'chat_reply'],
            strictTools: true,
        })
        expect(res.calls).toHaveLength(1)
        expect(res.calls[0].valid).toBe(false)
        expect(res.calls[0].issues[0]).toContain('功能未開啟')
    })

    it('未開欠款時，說「借小明 500 買晚餐」與「小明還我 300」應降級為 add_record 並保留對象在備註', async () => {
        const aiService = new AIService({})
        const ctx = {
            featureFlags: {
                advancedAccountModeEnabled: false,
                debtManagementEnabled: false,
                groupManagementEnabled: false,
            },
            categories: MOCK_CATEGORIES,
            accounts: MOCK_ACCOUNTS,
            contacts: MOCK_CONTACTS,
            groups: MOCK_GROUPS,
        }

        const lendRes = await aiService.parseAssistantInput('借小明 500 買晚餐', ctx, REF_DATE)
        expect(lendRes.calls).toHaveLength(1)
        expect(lendRes.calls[0].name).toBe('add_record')
        expect(lendRes.calls[0].args.type).toBe('expense')
        expect(lendRes.calls[0].args.amount).toBe(500)
        expect(lendRes.calls[0].args.category).toBe('飲食')
        expect(lendRes.calls[0].args.description).toContain('小明')

        const settleRes = await aiService.parseAssistantInput('小明還我 300', ctx, REF_DATE)
        expect(settleRes.calls).toHaveLength(1)
        expect(settleRes.calls[0].name).toBe('add_record')
        expect(settleRes.calls[0].args.type).toBe('income')
        expect(settleRes.calls[0].args.amount).toBe(300)
        expect(settleRes.calls[0].args.description).toContain('小明')
    })

    it('未開群組與多帳戶時，群組消費降級為 add_record 寫備註，轉帳回傳開啟提示', async () => {
        const aiService = new AIService({})
        const ctx = {
            featureFlags: {
                advancedAccountModeEnabled: false,
                debtManagementEnabled: false,
                groupManagementEnabled: false,
            },
            categories: MOCK_CATEGORIES,
            accounts: MOCK_ACCOUNTS,
            contacts: MOCK_CONTACTS,
            groups: MOCK_GROUPS,
        }

        const grpRes = await aiService.parseAssistantInput(
            '建立東京旅遊群組，並加入拉麵 350 現金',
            ctx,
            REF_DATE
        )
        expect(grpRes.calls).toHaveLength(1)
        expect(grpRes.calls[0].name).toBe('add_record')
        expect(grpRes.calls[0].args.amount).toBe(350)
        expect(grpRes.calls[0].args.description).toContain('東京旅遊')
        expect(grpRes.calls[0].args.description).toContain('拉麵')

        const trRes = await aiService.parseAssistantInput(
            '從玉山銀行轉帳 3000 到現金',
            ctx,
            REF_DATE
        )
        expect(trRes.calls).toEqual([])
        expect(trRes.replyText).toContain('尚未開啟多帳戶模式')
    })
})
