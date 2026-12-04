import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { showToast } from '../../src/js/utils.js'
import { SettingsPage } from '../../src/js/pages/settingsPage.js'

const MAIN_CSS = readFileSync(resolve('src/css/main.css'), 'utf-8')
const INDEX_HTML = readFileSync(resolve('index.html'), 'utf-8')

function extractToastHtml() {
    const match = INDEX_HTML.match(
        /<div\s+id="toast"[\s\S]*?<span\s+id="toast-message"><\/span>\s*<\/div>/
    )
    if (!match) {
        throw new Error('Could not find #toast markup in index.html')
    }
    return match[0]
}

function extractToastCssRules() {
    const start = MAIN_CSS.indexOf('/* Toast animation */')
    const end = MAIN_CSS.indexOf('/* Budget Wave Widget */')
    if (start === -1 || end === -1 || end <= start) {
        throw new Error('Could not locate Toast CSS section in src/css/main.css')
    }
    return MAIN_CSS.slice(start, end)
}

function parseCssRules(cssText) {
    const cleaned = cssText
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/@keyframes\s+[\w-]+\s*\{[\s\S]*?\}\s*\}/g, '')
    const rules = []
    const ruleRe = /([^{}]+)\{([^{}]+)\}/g
    let m
    while ((m = ruleRe.exec(cleaned)) !== null) {
        rules.push({
            selector: m[1].trim(),
            declarations: m[2].trim(),
        })
    }
    return rules
}

describe('Toast 通知白框與底色同步回歸防護', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        document.head.innerHTML = ''
        document.body.innerHTML = extractToastHtml()
        document.documentElement.classList.remove('dark')
    })

    afterEach(() => {
        vi.useRealTimers()
        document.head.innerHTML = ''
        document.body.innerHTML = ''
        document.documentElement.classList.remove('dark')
    })

    it('main.css 不得對 #toast-message 套用邊框或有色背景（僅允許透明背景與無邊框重設）', () => {
        const rules = parseCssRules(extractToastCssRules())
        const messageRules = rules.filter(r =>
            r.selector.includes('#toast-message')
        )
        expect(messageRules.length).toBeGreaterThan(0)

        for (const rule of messageRules) {
            expect(rule.selector).not.toMatch(/#toast\.toast-\w+/)
            expect(rule.declarations).toMatch(
                /background-color:\s*transparent\s*!important/
            )
            expect(rule.declarations).toMatch(/border:\s*none\s*!important/)
            expect(rule.declarations).not.toMatch(/1px\s+solid/)
        }
    })

    it('main.css 各類型 Toast 在亮色模式下不應出現白色邊框，且顯示/隱藏需正確切換 pointer-events', () => {
        const rules = parseCssRules(extractToastCssRules())
        for (const typeClass of [
            '#toast.toast-info',
            '#toast.toast-success',
            '#toast.toast-error',
            '#toast.toast-warning',
        ]) {
            const rule = rules.find(r => r.selector === typeClass)
            expect(rule).toBeDefined()
            expect(rule.declarations).toMatch(/border:\s*none\s*!important/)
        }

        const showRule = rules.find(r => r.selector === '.toast-show')
        const hideRule = rules.find(r => r.selector === '.toast-hide')
        expect(showRule?.declarations).toMatch(/pointer-events:\s*auto/)
        expect(hideRule?.declarations).toMatch(/pointer-events:\s*none/)
    })

    it('index.html 中的 #toast 不應包含會導致背景色延遲漸變的 transition class', () => {
        const toastEl = document.getElementById('toast')
        expect(toastEl).not.toBeNull()
        const classes = Array.from(toastEl.classList)
        for (const cls of classes) {
            expect(cls).not.toMatch(/^transition(-|$)/)
            expect(cls).not.toMatch(/^duration-/)
        }
        expect(toastEl.classList.contains('opacity-0')).toBe(true)
        expect(toastEl.classList.contains('pointer-events-none')).toBe(true)
    })

    it('注入真實 CSS 後，四種 Toast 類型皆維持外框無白邊且 #toast-message 底色透明一致', () => {
        const style = document.createElement('style')
        style.textContent = extractToastCssRules()
        document.head.appendChild(style)

        const toast = document.getElementById('toast')
        const toastMessage = document.getElementById('toast-message')

        const expectedColors = {
            info: 'rgb(30, 41, 59)',
            success: 'rgb(5, 150, 105)',
            error: 'rgb(220, 38, 38)',
            warning: 'rgb(217, 119, 6)',
        }

        // 先顯示 success，再立即切換為 info（模擬「已是最新版本！」後再按「檢查更新」）
        for (const [type, rgb] of [
            ['success', expectedColors.success],
            ['info', expectedColors.info],
            ['error', expectedColors.error],
            ['warning', expectedColors.warning],
        ]) {
            showToast(`訊息-${type}`, type)
            const toastStyle = window.getComputedStyle(toast)
            const msgStyle = window.getComputedStyle(toastMessage)

            expect(toastStyle.backgroundColor).toBe(rgb)
            expect(toastStyle.color).toBe('rgb(255, 255, 255)')
            expect(toastStyle.borderTopStyle).toBe('none')
            expect(toastStyle.transitionDuration).not.toBe('0.3s')

            expect(['transparent', 'rgba(0, 0, 0, 0)']).toContain(
                msgStyle.backgroundColor
            )
            expect(msgStyle.borderTopStyle).toBe('none')
            expect(msgStyle.borderRightStyle).toBe('none')
            expect(msgStyle.borderBottomStyle).toBe('none')
            expect(msgStyle.borderLeftStyle).toBe('none')
        }
    })

    it('連續快速呼叫 showToast 會覆寫類型並重設自動隱藏計時器', () => {
        const toast = document.getElementById('toast')

        showToast('正在檢查更新...', 'info', 3000)
        expect(toast.classList.contains('toast-info')).toBe(true)
        expect(toast.classList.contains('toast-show')).toBe(true)

        vi.advanceTimersByTime(2500)
        showToast('已是最新版本！', 'success', 3000)
        expect(toast.classList.contains('toast-info')).toBe(false)
        expect(toast.classList.contains('toast-success')).toBe(true)
        expect(toast.classList.contains('toast-show')).toBe(true)
        expect(document.getElementById('toast-message').textContent).toBe(
            '已是最新版本！'
        )

        // 原本第一次的 3000ms 到期點（再過 600ms）不應提早隱藏第二次通知
        vi.advanceTimersByTime(600)
        expect(toast.classList.contains('toast-show')).toBe(true)
        expect(toast.classList.contains('toast-hide')).toBe(false)

        // 第二次的 3000ms 到期才隱藏
        vi.advanceTimersByTime(2400)
        expect(toast.classList.contains('toast-show')).toBe(false)
        expect(toast.classList.contains('toast-hide')).toBe(true)
    })

    it('從 toast-hide 狀態再次顯示時應移除 toast-hide 並清除殘留 transition class', () => {
        const toast = document.getElementById('toast')
        toast.classList.add('toast-hide', 'transition-all', 'transition-opacity', 'duration-300')

        showToast('發生錯誤', 'error')

        expect(toast.classList.contains('toast-hide')).toBe(false)
        expect(toast.classList.contains('toast-show')).toBe(true)
        expect(toast.classList.contains('toast-error')).toBe(true)
        expect(toast.classList.contains('transition-all')).toBe(false)
        expect(toast.classList.contains('transition-opacity')).toBe(false)
        expect(toast.classList.contains('duration-300')).toBe(false)
    })

    it('showUpdateAvailable 互動後若立即呼叫 showToast，延遲復原計時器不應覆蓋新訊息', () => {
        const settingsPage = new SettingsPage({})
        const toast = document.getElementById('toast')

        showToast('正在檢查更新...', 'info', 3000)
        settingsPage.showUpdateAvailable({
            waiting: { postMessage: vi.fn() },
        })

        expect(toast.className).toContain('toast-info')
        expect(toast.className).not.toContain('bg-wabi-primary')
        expect(toast.className).not.toContain('transition-')

        // 先前 '正在檢查更新...' 的 timeout 已被清理，3 秒後不會自動隱藏更新提示
        vi.advanceTimersByTime(3100)
        expect(toast.classList.contains('toast-show')).toBe(true)

        // 點擊立即更新後進入 300ms 復原倒數，中途觸發新 showToast
        document.getElementById('update-now-btn').click()
        vi.advanceTimersByTime(100)
        showToast('設定已儲存', 'success', 3000)

        vi.advanceTimersByTime(250)
        expect(toast.classList.contains('toast-show')).toBe(true)
        expect(toast.classList.contains('toast-success')).toBe(true)
        expect(document.getElementById('toast-message')?.textContent).toBe(
            '設定已儲存'
        )
    })
})
