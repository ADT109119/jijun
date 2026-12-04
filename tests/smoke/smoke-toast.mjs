// Toast 白框與底色同步 + 明細頁 Plan B 欠款標籤 — Playwright 真實 Chromium 冒煙測試
// 直接透過設定頁「檢查更新」觸發生產版打包後的 Toast（info <-> success 即時切換），並驗證明細頁欠款標籤
// 用法: npm run build && npx vite preview --port 4173 &  然後  node tests/smoke/smoke-toast.mjs
import { chromium } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const APP_VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version

function resolveLaunchOpts() {
    const candidates = [
        join(homedir(), '.cache/ms-playwright/chromium-1223/chrome-linux/chrome'),
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium-browser',
        '/usr/bin/chromium',
    ]
    for (const p of candidates) {
        if (existsSync(p)) return { executablePath: p }
    }
    return {}
}

const BASE = process.env.SMOKE_BASE || 'http://localhost:4173'
let pass = 0
let fail = 0

function check(name, ok, extra = '') {
    if (ok) pass++
    else fail++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`)
}

const browser = await chromium.launch(resolveLaunchOpts())
const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
})
const page = await context.newPage()
const pageErrors = []
page.on('pageerror', e => pageErrors.push(String(e)))

await page.addInitScript(ver => {
    localStorage.setItem('guide_completed_version', JSON.stringify(ver))
    localStorage.setItem('app-current-version', ver)
    localStorage.setItem('app-last-seen-version', ver)
    // 模擬 SW 檢查更新：先顯示「正在檢查更新...」(info)，180ms 後轉為「已是最新版本！」(success)
    Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
            getRegistration: async () => ({
                waiting: null,
                update: () => new Promise(resolve => setTimeout(resolve, 180)),
            }),
        },
    })
}, APP_VERSION)

await page.goto(BASE, { waitUntil: 'domcontentloaded' })
await page.waitForFunction(
    () => window.app && window.app.dataService && window.app.dataService.db,
    null,
    { timeout: 30000 }
)

// 1. 導向設定頁並點擊「檢查更新」，驗證真實點擊流程下的 Toast 樣式
await page.evaluate(() => {
    window.location.hash = '#settings'
})
await page.waitForSelector('#check-update-btn', { timeout: 10000 })

const inspectToast = () =>
    page.evaluate(() => {
        const toast = document.getElementById('toast')
        const msg = document.getElementById('toast-message')
        const ts = getComputedStyle(toast)
        const ms = getComputedStyle(msg)
        return {
            text: msg?.textContent || '',
            className: toast.className,
            toastBg: ts.backgroundColor,
            toastBorderWidth: ts.borderTopWidth,
            toastTransitionDuration: ts.transitionDuration,
            msgBg: ms.backgroundColor,
            msgBorderWidth: ms.borderTopWidth,
            msgBorderStyle: ms.borderTopStyle,
        }
    })

// 第一次點擊：「正在檢查更新...」 (info)
await page.click('#check-update-btn')
await page.waitForFunction(
    () =>
        document
            .getElementById('toast-message')
            ?.textContent?.includes('正在檢查更新')
)
const firstInfo = await inspectToast()
check(
    '初現「正在檢查更新...」外框底色即時為深藍灰且無 transition 延遲',
    firstInfo.toastBg === 'rgb(30, 41, 59)' &&
        firstInfo.toastTransitionDuration === '0s',
    JSON.stringify(firstInfo)
)
check(
    '初現「正在檢查更新...」內文無白框與獨立底色',
    firstInfo.msgBg === 'rgba(0, 0, 0, 0)' &&
        firstInfo.msgBorderWidth === '0px' &&
        firstInfo.msgBorderStyle === 'none',
    JSON.stringify(firstInfo)
)

// 等待轉為「已是最新版本！」 (success)
await page.waitForFunction(
    () =>
        document
            .getElementById('toast-message')
            ?.textContent?.includes('已是最新版本')
)
const settledSuccess = await inspectToast()
check(
    '切換「已是最新版本！」外框底色即時為翠綠且無外框白邊',
    settledSuccess.toastBg === 'rgb(5, 150, 105)' &&
        settledSuccess.toastBorderWidth === '0px',
    JSON.stringify(settledSuccess)
)
check(
    '「已是最新版本！」內文無白框與獨立底色',
    settledSuccess.msgBg === 'rgba(0, 0, 0, 0)' &&
        settledSuccess.msgBorderWidth === '0px' &&
        settledSuccess.msgBorderStyle === 'none',
    JSON.stringify(settledSuccess)
)

// 在綠色 toast 顯示中再次點擊「檢查更新」，驗證綠 -> 深藍灰無殘留底色差
await page.click('#check-update-btn')
await page.waitForFunction(
    () =>
        document
            .getElementById('toast-message')
            ?.textContent?.includes('正在檢查更新')
)
const secondInfoImmediate = await inspectToast()
check(
    '從 success 立即切回 info 時外框直接切換為 rgb(30, 41, 59)（無綠底灰字雙色框）',
    secondInfoImmediate.toastBg === 'rgb(30, 41, 59)' &&
        secondInfoImmediate.msgBg === 'rgba(0, 0, 0, 0)' &&
        secondInfoImmediate.msgBorderWidth === '0px',
    JSON.stringify(secondInfoImmediate)
)

// 2. 驗證明細頁方案 B 欠款方向標籤實際渲染
await page.evaluate(async () => {
    const ds = window.app.dataService
    const today = new Date().toISOString().slice(0, 10)
    const c1 = await ds.addContact({ name: '小明' })
    const c2 = await ds.addContact({ name: '小華' })
    const c3 = await ds.addContact({ name: '小美' })

    const r1 = await ds.addRecord({
        type: 'expense',
        category: 'food',
        amount: 500,
        date: today,
        description: '聚餐代墊',
    })
    const d1 = await ds.addDebt({
        type: 'receivable',
        contactId: c1,
        amount: 250,
        originalAmount: 250,
        date: today,
        recordId: r1,
    })
    await ds.updateRecord(r1, { debtId: d1 })

    const r2 = await ds.addRecord({
        type: 'expense',
        category: 'food',
        amount: 300,
        date: today,
        description: '對方幫忙墊',
    })
    const d2 = await ds.addDebt({
        type: 'payable',
        contactId: c2,
        amount: 300,
        originalAmount: 300,
        date: today,
        recordId: r2,
    })
    await ds.updateRecord(r2, { debtId: d2 })
    await ds.addPartialPayment(d2, 200)

    const r3 = await ds.addRecord({
        type: 'expense',
        category: 'food',
        amount: 180,
        date: today,
        description: '已結清代墊',
    })
    const d3 = await ds.addDebt({
        type: 'receivable',
        contactId: c3,
        amount: 180,
        originalAmount: 180,
        date: today,
        recordId: r3,
    })
    await ds.updateRecord(r3, { debtId: d3 })
    await ds.settleDebt(d3)
})

await page.evaluate(() => {
    window.location.hash = '#records'
})
await page.waitForSelector('.debt-link-btn', { timeout: 10000 })
await page.waitForTimeout(200)

const badges = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.debt-link-btn')).map(b => ({
        text: b.textContent.trim(),
        cls: b.className,
    }))
)

check(
    '明細頁渲染待收-小明',
    badges.some(b => b.text === '待收-小明' && b.cls.includes('sky')),
    JSON.stringify(badges)
)
check(
    '明細頁渲染待還-小華·部分',
    badges.some(b => b.text === '待還-小華·部分' && b.cls.includes('rose')),
    JSON.stringify(badges)
)
check(
    '明細頁渲染已收-小美',
    badges.some(b => b.text === '已收-小美' && b.cls.includes('wabi-income')),
    JSON.stringify(badges)
)

// 3. 驗證明細點擊項目 -> 返回 -> 再點擊項目（二次進入 AddPage 編輯模式）不發生載入錯誤
// 點擊金額區（避開列內的 .debt-link-btn）以進入編輯模式 #add?id=...
await page.locator('.record-item .shrink-0.text-right').first().click()
await page.waitForFunction(() => window.location.hash.startsWith('#add?id='))
await page.waitForSelector('#add-page-close-btn', { timeout: 10000 })
await page.waitForSelector('#add-category-grid .category-button', {
    timeout: 10000,
})
await page.click('#add-page-close-btn')
await page.waitForFunction(() => window.location.hash === '#records')
await page.waitForSelector('.record-item', { timeout: 10000 })

await page.locator('.record-item .shrink-0.text-right').first().click()
await page.waitForFunction(() => window.location.hash.startsWith('#add?id='))
await page.waitForSelector('#add-page-close-btn', { timeout: 10000 })
await page.waitForSelector('#add-category-grid .category-button', {
    timeout: 10000,
})
const secondVisitState = await page.evaluate(() => ({
    toastText: document.getElementById('toast-message')?.textContent || '',
    keypadDisplay: getComputedStyle(
        document.getElementById('keypad-grid')
    ).display,
    categoryCount: document.querySelectorAll(
        '#add-category-grid .category-button'
    ).length,
    amountText:
        document.getElementById('add-amount-display')?.textContent || '',
}))
check(
    '二次進入編輯頁正常渲染且無錯誤 Toast',
    secondVisitState.toastText !== '頁面載入發生錯誤' &&
        secondVisitState.keypadDisplay === 'grid' &&
        secondVisitState.categoryCount > 0 &&
        secondVisitState.amountText !== '$0',
    JSON.stringify(secondVisitState)
)

check('全程無 pageerror', pageErrors.length === 0, pageErrors.join('; '))

await browser.close()
console.log(`\n結果：${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
