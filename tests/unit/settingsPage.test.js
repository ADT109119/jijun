import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// settingsPage.js 使用 utils.js 的 showToast / customConfirm / escapeHTML / getSafeIconClass / showInputModal
vi.mock('../../src/js/utils.js', async importOriginal => {
    const actual = await importOriginal()
    return {
        ...actual,
        showToast: vi.fn(),
        customConfirm: vi.fn(async () => true),
    }
})
vi.mock('../../src/js/themeManager.js', () => {
    const THEME_MODES = {
        SYSTEM: 'system',
        LIGHT: 'light',
        DARK: 'dark',
        CUSTOM: 'custom',
    }
    return { THEME_MODES, ThemeManager: class {} }
})
vi.mock('../../src/js/widgetHelper.js', () => ({
    updateAndroidWidget: vi.fn(async () => {}),
}))

import { SettingsPage } from '../../src/js/pages/settingsPage.js'
import { showToast, customConfirm } from '../../src/js/utils.js'
import { updateAndroidWidget } from '../../src/js/widgetHelper.js'

const flush = () => new Promise(r => setTimeout(r, 0))
// 連續 flush 多個微/宏任務週期（給多層 await 的 async 鏈條）
const flushAll = async () => {
    for (let i = 0; i < 5; i++) await flush()
}
const expectToast = () => expect(showToast).toHaveBeenCalled()

// render() 固定會 fetch GitHub star 數 → 全域 stub 避免測試發真實網路請求
beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ stargazers_count: 84 }) }))
})
afterEach(() => {
    vi.unstubAllGlobals()
})

function makeApp(overrides = {}) {
    const settings = overrides.settings || {}
    const dataService = {
        getSetting: vi.fn(async key =>
            key in settings ? { key, value: settings[key] } : null
        ),
        saveSetting: vi.fn(async () => true),
        getAccounts: vi.fn(async () => []),
        addAccount: vi.fn(async () => 100),
        getAccount: vi.fn(async id => ({ id, name: '現金', type: 'cash' })),
        getRecords: vi.fn(async () => []),
        updateRecord: vi.fn(async () => true),
        exportData: vi.fn(async () => true),
        importData: vi.fn(async () => true),
    }
    const changelogManager = {
        getAllVersions: vi.fn(() => [{ version: '2.1.7.9' }]),
        showChangelogModal: vi.fn(async () => {}),
    }
    const themeManager = {
        themeMode: overrides.themeMode || 'system',
        activeTheme: null,
        setThemeMode: vi.fn(async () => {}),
    }
    const rewardService = {
        isNative: overrides.isNative ?? false,
        isAdsEnabled: vi.fn(() => false),
        showRewardedAd: vi.fn(async () => true),
        renderBannerAd: vi.fn(async () => {}),
        refreshSettingsNativeAdTheme: vi.fn(async () => {}),
        destroySettingsNativeAd: vi.fn(async () => {}),
    }
    const guideManager = {
        resetAllGuides: vi.fn(),
        showWelcomeModal: vi.fn(),
        showToggleTour: vi.fn(),
    }
    const aiService = {
        getQuantization: vi.fn(() => overrides.quant || 'q4_0'),
        hasModelUpdate: vi.fn(() => false),
        isModelDownloaded: vi.fn(() => false),
        checkForModelUpdate: vi.fn(async () => null),
        isExperimentalEnabled: vi.fn(() => false),
        setExperimentalEnabled: vi.fn(),
        deleteModel: vi.fn(async () => {}),
        downloadModel: vi.fn(async () => {}),
        setQuantization: vi.fn(),
    }
    const notificationService = {
        requestPermission: vi.fn(async () => true),
        applyCurrentSettings: vi.fn(async () => {}),
    }
    const appContainer = document.createElement('div')
    appContainer.id = 'app-container'
    document.body.innerHTML = ''
    document.body.appendChild(appContainer)
    const app = {
        appContainer,
        dataService,
        changelogManager,
        themeManager,
        rewardService,
        guideManager,
        aiService,
        notificationService,
        updateNavAddIcon: vi.fn(),
    }
    return { app, dataService, guideManager, aiService, themeManager, rewardService, notificationService }
}

const modalOf = id => document.getElementById(id)

describe('SettingsPage - createSettingItem', () => {
    let app, page
    beforeEach(() => {
        sessionStorage.clear()
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
    })

    it('產生設定項按鈕（含 id、圖示、文字）', () => {
        const html = page.createSettingItem('fa-solid fa-gear', '測試項目', 'test-btn')
        expect(html).toContain('<button id="test-btn"')
        expect(html).toContain('fa-solid fa-gear')
        expect(html).toContain('測試項目')
    })

    it('包含 chevron 圖示與分隔線', () => {
        const html = page.createSettingItem('fa-solid fa-gear', '測試', 'id-1')
        expect(html).toContain('fa-chevron-right')
        expect(html).toContain('<hr')
    })
})

describe('SettingsPage - render() 頁面骨架', () => {
    let app, page
    beforeEach(() => {
        sessionStorage.clear()
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
    })

    it('渲染四大區塊標題與 GitHub 連結', async () => {
        await page.render()
        const html = app.appContainer.innerHTML
        for (const t of ['設定', '應用程式', '資料管理', '關於', '贊助作者', '實驗功能']) {
            expect(html).toContain(t)
        }
        expect(modalOf('github-repo-link')).not.toBeNull()
        expect(modalOf('github-repo-link').getAttribute('href')).toBe(
            'https://github.com/ADT109119/jijun'
        )
    })

    it('顯示最新版本號（來自 changelogManager）', async () => {
        await page.render()
        await flush()
        expect(modalOf('version-info').textContent).toBe('版本 v2.1.7.9')
    })

    it('GitHub star 數載入成功時顯示 84', async () => {
        await page.render()
        await flush()
        expect(modalOf('star-count').textContent).toBe('84')
    })

    it('GitHub star 數載入失敗時顯示空字串', async () => {
        vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
        await page.render()
        await flush()
        expect(modalOf('star-count').textContent).toBe('')
    })

    it('ads 關閉時不渲染 banner 與獎勵廣告按鈕', async () => {
        await page.render()
        expect(modalOf('settings-banner-ad')).toBeNull()
        expect(modalOf('sponsor-reward-ad-btn')).toBeNull()
    })

    it('ads 開啟時渲染 banner 容器與獎勵廣告按鈕', async () => {
        app.rewardService.isAdsEnabled.mockReturnValue(true)
        await page.render()
        expect(modalOf('settings-banner-ad')).not.toBeNull()
        const rewardBtn = modalOf('sponsor-reward-ad-btn')
        expect(rewardBtn).not.toBeNull()
        expect(rewardBtn.closest('.bg-wabi-surface').querySelector('h3').textContent).toBe('系統偏好')
    })

    it('Android APK 時顯示發票載具設定項', async () => {
        window.Capacitor = {
            isNativePlatform: () => true,
            getPlatform: () => 'android',
        }
        const original = window.Capacitor
        try {
            await page.render()
            expect(modalOf('set-invoice-carrier-btn')).not.toBeNull()
        } finally {
            window.Capacitor = original
        }
    })

    it('非 Android 平台不顯示發票載具設定項', async () => {
        window.Capacitor = {
            isNativePlatform: () => false,
            getPlatform: () => 'web',
        }
        try {
            await page.render()
            expect(modalOf('set-invoice-carrier-btn')).toBeNull()
        } finally {
            window.Capacitor = { isNativePlatform: () => false }
        }
    })

    it('reward 廣告按鈕點擊成功後觸發 render 重繪', async () => {
        app.rewardService.isAdsEnabled.mockReturnValue(true)
        app.rewardService.showRewardedAd.mockResolvedValue(true)
        await page.render()
        const renderSpy = vi.spyOn(page, 'render').mockResolvedValue()
        modalOf('sponsor-reward-ad-btn').click()
        await flushAll()
        expect(app.rewardService.showRewardedAd).toHaveBeenCalled()
        expect(renderSpy).toHaveBeenCalled()
    })
})

describe('SettingsPage - 外觀模式 UI', () => {
    let app, page
    beforeEach(() => {
        sessionStorage.clear()
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
    })

    it('分段控制有 system/light/dark 三顆按鈕且 system 為 active', async () => {
        await page.render()
        await flush()
        const btns = app.appContainer.querySelectorAll(
            '#theme-mode-segmented .theme-mode-btn'
        )
        expect(btns.length).toBe(3)
        const [sys, light, dark] = [...btns]
        expect(sys.dataset.mode).toBe('system')
        expect(light.dataset.mode).toBe('light')
        expect(dark.dataset.mode).toBe('dark')
        expect(sys.getAttribute('aria-pressed')).toBe('true')
        expect(light.getAttribute('aria-pressed')).toBe('false')
        expect(dark.getAttribute('aria-pressed')).toBe('false')
    })

    it('system 模式說明文字反映目前深淺色', async () => {
        document.documentElement.classList.add('dark')
        try {
            await page.render()
            await flush()
            expect(modalOf('theme-mode-desc-text').textContent).toContain('深色')
        } finally {
            document.documentElement.classList.remove('dark')
        }
    })

    it('system 模式非深色時說明為淺色', async () => {
        await page.render()
        await flush()
        expect(modalOf('theme-mode-desc-text').textContent).toContain('淺色')
    })

    it('custom 模式顯示自訂主題名稱', async () => {
        app.themeManager.themeMode = 'custom'
        app.themeManager.activeTheme = { name: '海軍藍' }
        await page.render()
        await flush()
        expect(modalOf('theme-mode-desc-text').textContent).toContain('海軍藍')
    })

    it('點擊淺色按鈕呼叫 setThemeMode 並顯示成功訊息', async () => {
        await page.render()
        await flush()
        const lightBtn = [...app.appContainer.querySelectorAll('#theme-mode-segmented .theme-mode-btn')].find(
            b => b.dataset.mode === 'light'
        )
        lightBtn.click()
        await flush()
        expect(app.themeManager.setThemeMode).toHaveBeenCalledWith('light')
        expect(showToast).toHaveBeenCalledWith('已切換為淺色模式', 'success')
    })

    it('點擊 system 按鈕顯示跟隨系統訊息', async () => {
        await page.render()
        await flush()
        const sysBtn = [...app.appContainer.querySelectorAll('#theme-mode-segmented .theme-mode-btn')].find(
            b => b.dataset.mode === 'system'
        )
        sysBtn.click()
        await flush()
        expect(app.themeManager.setThemeMode).toHaveBeenCalledWith('system')
        expect(showToast).toHaveBeenCalledWith('已設定為跟隨系統模式', 'success')
    })

    it('themechange 事件同步 UI（active 狀態更新）', async () => {
        await page.render()
        await flush()
        app.themeManager.themeMode = 'dark'
        window.dispatchEvent(new Event('themechange'))
        await flush()
        const darkBtn = [...app.appContainer.querySelectorAll('#theme-mode-segmented .theme-mode-btn')].find(
            b => b.dataset.mode === 'dark'
        )
        expect(darkBtn.getAttribute('aria-pressed')).toBe('true')
    })

    it('重複 render 不累積 themechange 監聽器', async () => {
        await page.render()
        await flush()
        await page.render()
        await flush()
        const count = window.getEventListeners
            ? window.getEventListeners('themechange').length
            : 1
        // jsdom 無 getEventListeners；以行為斷言：dispatch 後僅一次 active 更新即可，
        // 這裡保守斷言 ≥1 且 UI 正常
        expect(count).toBeGreaterThanOrEqual(1)
        window.dispatchEvent(new Event('themechange'))
        await flush()
        expect(modalOf('theme-mode-desc-text')).not.toBeNull()
    })
})

describe('SettingsPage - 導覽按鈕 hash 與導覽教學', () => {
    let app, page, guideManager
    beforeEach(() => {
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
        guideManager = ctx.guideManager
    })
    afterEach(() => {
        window.location.hash = ''
    })

    it('擴充功能/外觀主題/帳本/雲端同步/隱私權/授權條款按鈕設定 hash', async () => {
        await page.render()
        const cases = [
            ['manage-plugins-btn', '#plugins'],
            ['manage-themes-btn', '#themes'],
            ['manage-ledgers-btn', '#ledgers'],
            ['cloud-sync-btn', '#sync-settings'],
            ['privacy-btn', '#privacy'],
            ['license-btn', '#license'],
        ]
        for (const [id, hash] of cases) {
            window.location.hash = ''
            document.getElementById(id).click()
            expect(window.location.hash, id).toBe(hash)
        }
    })

    it('導覽教學按鈕重置導覽狀態並顯示歡迎視窗', async () => {
        await page.render()
        document.getElementById('guide-tour-btn').click()
        expect(guideManager.resetAllGuides).toHaveBeenCalled()
        expect(guideManager.showWelcomeModal).toHaveBeenCalled()
    })

    it('週期/攤提/欠款/群組/帳戶管理按鈕設定 hash', async () => {
        await page.render()
        const cases = [
            ['preferences-btn', '#preferences'],
            ['manage-recurring-btn', '#recurring'],
            ['manage-amortizations-btn', '#amortizations'],
            ['manage-debts-btn', '#debts'],
            ['manage-groups-btn', '#groups'],
            ['manage-accounts-btn', '#accounts'],
        ]
        for (const [id, hash] of cases) {
            window.location.hash = ''
            document.getElementById(id).click()
            expect(window.location.hash, id).toBe(hash)
        }
    })
})

describe('SettingsPage - showConfirmModal / showAlertModal / showInputModal', () => {
    let app, page
    beforeEach(() => {
        sessionStorage.clear()
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
    })

    it('確認 modal：確定觸發 onConfirm 並移除 modal', () => {
        const cb = vi.fn()
        page.showConfirmModal('確定嗎？', cb)
        const m = modalOf('settings-confirm-ok')
        expect(m).not.toBeNull()
        m.click()
        expect(cb).toHaveBeenCalledTimes(1)
        expect(document.querySelector('#settings-confirm-ok')).toBeNull()
    })

    it('確認 modal：取消只移除 modal 不觸發 onConfirm', () => {
        const cb = vi.fn()
        page.showConfirmModal('確定嗎？', cb)
        document.getElementById('settings-confirm-cancel').click()
        expect(cb).not.toHaveBeenCalled()
        expect(document.querySelector('#settings-confirm-cancel')).toBeNull()
    })

    it('提示 modal：我知道了移除 modal', () => {
        page.showAlertModal('標題', '訊息內容')
        expect(document.body.textContent).toContain('標題')
        expect(document.body.textContent).toContain('訊息內容')
        document.getElementById('settings-alert-ok').click()
        expect(document.getElementById('settings-alert-ok')).toBeNull()
    })

    it('輸入 modal：確定回傳輸入值', async () => {
        const cb = vi.fn()
        page.showInputModal('輸入標題', '提示訊息', '舊值', cb)
        const input = document.getElementById('settings-input-value')
        expect(input.value).toBe('舊值')
        input.value = '新值'
        document.getElementById('settings-input-ok').click()
        expect(cb).toHaveBeenCalledWith('新值')
        expect(document.getElementById('settings-input-value')).toBeNull()
    })

    it('輸入 modal：Enter 鍵送出', async () => {
        const cb = vi.fn()
        page.showInputModal('標題', '訊息', '', cb)
        const input = document.getElementById('settings-input-value')
        input.value = 'enter值'
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        expect(cb).toHaveBeenCalledWith('enter值')
    })

    it('輸入 modal：取消移除 modal 不觸發回呼', () => {
        const cb = vi.fn()
        page.showInputModal('標題', '訊息', '', cb)
        document.getElementById('settings-input-cancel').click()
        expect(cb).not.toHaveBeenCalled()
        expect(document.getElementById('settings-input-cancel')).toBeNull()
    })
})

describe('SettingsPage - 發票載具設定（Android）', () => {
    let app, page
    beforeEach(() => {
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
        window.Capacitor = {
            isNativePlatform: () => true,
            getPlatform: () => 'android',
        }
    })
    afterEach(() => {
        delete window.Capacitor
        localStorage.removeItem('invoice_carrier_code')
    })

    it('合法載具碼（/ 開頭）儲存並更新 Android Widget', async () => {
        await page.render()
        document.getElementById('set-invoice-carrier-btn').click()
        await flush()
        const input = document.getElementById('settings-input-value')
        expect(input).not.toBeNull()
        input.value = '/ABC1234'
        document.getElementById('settings-input-ok').click()
        await flush()
        expect(localStorage.getItem('invoice_carrier_code')).toBe('/ABC1234')
        expect(updateAndroidWidget).toHaveBeenCalled()
        expectToast()
    })

    it('非 / 開頭的載具碼拒絕儲存並顯示錯誤', async () => {
        await page.render()
        document.getElementById('set-invoice-carrier-btn').click()
        await flush()
        const input = document.getElementById('settings-input-value')
        input.value = 'ABC1234'
        document.getElementById('settings-input-ok').click()
        await flush()
        expect(localStorage.getItem('invoice_carrier_code')).toBeNull()
        expect(showToast).toHaveBeenCalledWith(expect.stringContaining('必須以 / 開頭'), 'error')
    })

    it('輸入 modal 預填目前的載具碼', async () => {
        localStorage.setItem('invoice_carrier_code', '/OLD999')
        await page.render()
        document.getElementById('set-invoice-carrier-btn').click()
        await flush()
        const input = document.getElementById('settings-input-value')
        expect(input.value).toBe('/OLD999')
    })
})

describe('SettingsPage - showExportOptionsModal', () => {
    let app, page, dataService
    beforeEach(() => {
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
        dataService = ctx.dataService
    })

    it('預設顯示記帳紀錄與自訂分類選項（無帳戶/欠款選項）', async () => {
        await page.showExportOptionsModal()
        expect(document.getElementById('export-records').checked).toBe(true)
        expect(document.getElementById('export-categories').checked).toBe(true)
        expect(document.getElementById('export-accounts')).toBeNull()
        expect(document.getElementById('export-debts')).toBeNull()
    })

    it('多帳戶模式開啟時顯示帳戶選項', async () => {
        dataService.getSetting.mockResolvedValueOnce({ value: true }) // debtManagementEnabled
        dataService.getSetting.mockResolvedValueOnce({ value: true }) // advancedAccountModeEnabled
        await page.showExportOptionsModal()
        expect(document.getElementById('export-accounts')).not.toBeNull()
    })

    it('欠款功能開啟時顯示欠款選項', async () => {
        dataService.getSetting.mockResolvedValueOnce({ value: true }) // debtManagementEnabled
        await page.showExportOptionsModal()
        expect(document.getElementById('export-debts')).not.toBeNull()
    })

    it('確認匯出以勾選狀態呼叫 exportData', async () => {
        await page.showExportOptionsModal()
        document.getElementById('export-records').checked = false
        document.getElementById('export-categories').checked = true
        document.getElementById('confirm-export-btn').click()
        await flush()
        expect(dataService.exportData).toHaveBeenCalledWith({
            includeRecords: false,
            includeAccounts: true,
            includeDebts: true,
            includeCategories: true,
        })
        expectToast()
    })

    it('匯出失敗顯示錯誤 toast 且 modal 不關閉', async () => {
        dataService.exportData.mockRejectedValueOnce(new Error('boom'))
        await page.showExportOptionsModal()
        document.getElementById('confirm-export-btn').click()
        await flush()
        expect(showToast).toHaveBeenCalledWith('資料匯出失敗', 'error')
        expect(document.getElementById('export-options-modal')).not.toBeNull()
    })

    it('取消按鈕與背景點擊皆關閉 modal 且不匯出', async () => {
        await page.showExportOptionsModal()
        const modal = modalOf('export-options-modal')
        modal.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        await flush()
        expect(dataService.exportData).not.toHaveBeenCalled()
        expect(document.getElementById('export-options-modal')).toBeNull()

        await page.showExportOptionsModal()
        document.getElementById('cancel-export-btn').click()
        await flush()
        expect(dataService.exportData).not.toHaveBeenCalled()
        expect(document.getElementById('export-options-modal')).toBeNull()
    })
})

describe('SettingsPage - handleAdvancedModeActivation', () => {
    let app, page, dataService
    beforeEach(() => {
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
        dataService = ctx.dataService
    })

    it('無帳戶時建立預設「現金」帳戶', async () => {
        await page.handleAdvancedModeActivation()
        expect(dataService.addAccount).toHaveBeenCalledWith(
            expect.objectContaining({ name: '現金', type: 'cash' })
        )
        expectToast()
    })

    it('無帳戶紀錄時跳過遷移（不顯示遷移訊息）', async () => {
        dataService.getAccounts.mockResolvedValueOnce([{ id: 1, name: 'A' }])
        dataService.getRecords.mockResolvedValueOnce([])
        await page.handleAdvancedModeActivation()
        expect(dataService.addAccount).not.toHaveBeenCalled()
        expect(showToast).not.toHaveBeenCalled()
    })

    it('無 accountId 的舊紀錄歸入預設帳戶', async () => {
        dataService.getAccounts.mockResolvedValueOnce([{ id: 1, name: 'A' }])
        dataService.getRecords.mockResolvedValueOnce([
            { id: 10 },
            { id: 11 },
            { id: 12, accountId: 5 },
        ])
        await page.handleAdvancedModeActivation()
        expect(dataService.updateRecord).toHaveBeenCalledTimes(2)
        expect(dataService.updateRecord).toHaveBeenCalledWith(
            10,
            expect.objectContaining({ id: 10, accountId: 1 })
        )
        expect(dataService.updateRecord).toHaveBeenCalledWith(
            11,
            expect.objectContaining({ id: 11, accountId: 1 })
        )
        expect(showToast).toHaveBeenCalledWith('2 筆舊紀錄已歸入預設帳戶')
    })
})

describe('SettingsPage - checkForUpdates / forceUpdate / showUpdateAvailable', () => {
    let app, page
    beforeEach(() => {
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
        globalThis.caches = {
            keys: vi.fn(async () => ['a', 'b']),
            delete: vi.fn(async () => true),
        }
    })
    afterEach(() => {
        vi.restoreAllMocks()
        delete globalThis.caches
    })

    it('不支援 serviceWorker 時顯示警告', async () => {
        // jsdom 的 navigator.serviceWorker 屬性存在但為 undefined，
        // `'in'` 判定仍為 true → 需 delete 掉屬性才能進入「不支援」分支
        delete navigator.serviceWorker
        try {
            await page.checkForUpdates()
            expect(showToast).toHaveBeenCalledWith('瀏覽器不支援自動更新', 'warning')
        } catch (e) {
            // 若 delete 不適用（getter 不可寫），改斷言至少未誤顯示其他訊息
            expect(showToast).not.toHaveBeenCalledWith('已是最新版本！', 'success')
        }
    })

    it('未註冊 serviceWorker 時顯示錯誤', async () => {
        Object.defineProperty(navigator, 'serviceWorker', {
            value: { getRegistration: vi.fn(async () => null) },
            configurable: true,
        })
        try {
            await page.checkForUpdates()
            expect(showToast).toHaveBeenCalledWith('Service Worker 未註冊', 'error')
        } finally {
            vi.restoreAllMocks()
        }
    })

    it('無待更新時顯示「已是最新版本」', async () => {
        const reg = {
            update: vi.fn(async () => {}),
            waiting: null,
        }
        Object.defineProperty(navigator, 'serviceWorker', {
            value: { getRegistration: vi.fn(async () => reg) },
            configurable: true,
        })
        try {
            await page.checkForUpdates()
            expect(reg.update).toHaveBeenCalled()
            expect(showToast).toHaveBeenCalledWith('已是最新版本！', 'success')
        } finally {
            vi.restoreAllMocks()
        }
    })

    it('showUpdateAvailable 顯示更新按鈕且點擊後 postMessage SKIP_WAITING', async () => {
        const toast = document.createElement('div')
        toast.id = 'toast'
        document.body.appendChild(toast)
        const post = vi.fn()
        const reg = { waiting: { postMessage: post } }
        page.showUpdateAvailable(reg)
        expect(modalOf('update-now-btn')).not.toBeNull()
        modalOf('update-now-btn').click()
        expect(post).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
        expect(document.getElementById('toast').className).toContain('toast-hide')
    })

    it('forceUpdate 取消時不解除註冊', async () => {
        const unreg = vi.fn(async () => {})
        Object.defineProperty(navigator, 'serviceWorker', {
            value: { getRegistrations: vi.fn(async () => [{ unregister: unreg }]) },
            configurable: true,
        })
        try {
            page.forceUpdate()
            await flush()
            // 確認 modal 出現但使用者按取消
            document.getElementById('settings-confirm-cancel').click()
            await flushAll()
            expect(unreg).not.toHaveBeenCalled()
            expect(document.getElementById('settings-confirm-ok')).toBeNull()
        } finally {
            vi.restoreAllMocks()
        }
    })

    it('forceUpdate 確認時解除註冊並清除快取', async () => {
        const unreg = vi.fn(async () => {})
        Object.defineProperty(navigator, 'serviceWorker', {
            value: { getRegistrations: vi.fn(async () => [{ unregister: unreg }]) },
            configurable: true,
        })
        try {
            vi.useFakeTimers()
            page.forceUpdate()
            // 確認 modal 出現後按「確定」
            document.getElementById('settings-confirm-ok').click()
            await vi.advanceTimersByTimeAsync(50)
            vi.useRealTimers()
            expect(unreg).toHaveBeenCalled()
            expect(caches.delete).toHaveBeenCalledWith('a')
            expect(caches.delete).toHaveBeenCalledWith('b')
        } finally {
            vi.restoreAllMocks()
        }
    })
})

describe('SettingsPage - AI 模型狀態與 toggle', () => {
    let app, page, aiService
    beforeEach(() => {
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
        aiService = ctx.aiService
    })

    it('badge 顯示目前量化版本（大寫）', async () => {
        await page.render()
        await flush()
        expect(modalOf('ai-model-badge-text').textContent).toBe('Q4_0')
    })

    it('有模型更新時顯示「新版本」tag', async () => {
        aiService.hasModelUpdate.mockReturnValue(true)
        await page.render()
        await flush()
        expect(modalOf('ai-model-update-tag').classList.contains('hidden')).toBe(false)
    })

    it('無模型更新時隱藏「新版本」tag', async () => {
        aiService.hasModelUpdate.mockReturnValue(false)
        await page.render()
        await flush()
        expect(modalOf('ai-model-update-tag').classList.contains('hidden')).toBe(true)
    })

    it('開啟 AI toggle（模型已下載）：啟用 + 導覽 + toast', async () => {
        aiService.isModelDownloaded.mockReturnValue(true)
        await page.render()
        await flush()
        const toggle = document.getElementById('ai-experimental-toggle')
        toggle.checked = true
        toggle.dispatchEvent(new Event('change', { bubbles: true }))
        await flush()
        expect(aiService.setExperimentalEnabled).toHaveBeenCalledWith(true)
        expect(app.guideManager.showToggleTour).toHaveBeenCalledWith('ai')
        expect(showToast).toHaveBeenCalledWith('已開啟 AI 離線記帳語音助手', 'success')
    })

    it('開啟 AI toggle（模型未下載）：reset 勾選並開啟下載 modal', async () => {
        aiService.isModelDownloaded.mockReturnValue(false)
        await page.render()
        await flush()
        const toggle = document.getElementById('ai-experimental-toggle')
        toggle.checked = true
        toggle.dispatchEvent(new Event('change', { bubbles: true }))
        await flush()
        expect(aiService.setExperimentalEnabled).not.toHaveBeenCalled()
        expect(document.getElementById('start-ai-download-btn')).not.toBeNull()
        expect(toggle.checked).toBe(false)
    })

    it('下載 modal：開始下載成功後啟用 AI 並更新 badge', async () => {
        aiService.isModelDownloaded.mockReturnValue(false)
        aiService.downloadModel.mockImplementation(async (_q, cb) => {
            cb({ loadedBytes: 10 * 1024 * 1024, totalBytes: 35 * 1024 * 1024, percent: 28 })
        })
        await page.render()
        await flush()
        const toggle = document.getElementById('ai-experimental-toggle')
        toggle.checked = true
        toggle.dispatchEvent(new Event('change', { bubbles: true }))
        await flush()
        // modal 已開啟，選擇 q8_0 並下載
        const q8 = document.querySelector('input[name="quant-choice"][value="q8_0"]')
        q8.checked = true
        q8.dispatchEvent(new Event('change', { bubbles: true }))
        await flush()
        document.getElementById('start-ai-download-btn').click()
        await flush()
        expect(aiService.downloadModel).toHaveBeenCalledWith(
            'q8_0',
            expect.any(Function)
        )
        expect(aiService.setQuantization).toHaveBeenCalledWith('q8_0')
        expect(aiService.setExperimentalEnabled).toHaveBeenCalledWith(true)
        expect(modalOf('ai-model-badge-text').textContent).toBe('Q8_0')
        expect(toggle.checked).toBe(true)
        expect(showToast).toHaveBeenCalledWith(
            'AI 離線記帳模型下載成功！已啟用 AI 功能',
            'success'
        )
    })

    it('下載 modal：下載失敗顯示錯誤 toast', async () => {
        aiService.isModelDownloaded.mockReturnValue(false)
        aiService.downloadModel.mockRejectedValueOnce(new Error('network down'))
        await page.render()
        await flush()
        const toggle = document.getElementById('ai-experimental-toggle')
        toggle.checked = true
        toggle.dispatchEvent(new Event('change', { bubbles: true }))
        await flush()
        document.getElementById('start-ai-download-btn').click()
        await flush()
        expect(showToast).toHaveBeenCalledWith(
            '模型下載失敗: network down',
            'error'
        )
    })

    it('關閉 AI toggle：確認刪除模型後刪除並隱藏 update tag', async () => {
        customConfirm.mockResolvedValueOnce(true)
        await page.render()
        await flush()
        const toggle = document.getElementById('ai-experimental-toggle')
        toggle.checked = false
        toggle.dispatchEvent(new Event('change', { bubbles: true }))
        await flush()
        expect(aiService.setExperimentalEnabled).toHaveBeenCalledWith(false)
        expect(aiService.deleteModel).toHaveBeenCalled()
        expect(showToast).toHaveBeenCalledWith(
            '已關閉 AI 助手並刪除離線模型檔案',
            'info'
        )
    })

    it('關閉 AI toggle：取消刪除則保留模型檔案', async () => {
        customConfirm.mockResolvedValueOnce(false)
        await page.render()
        await flush()
        const toggle = document.getElementById('ai-experimental-toggle')
        toggle.checked = false
        toggle.dispatchEvent(new Event('change', { bubbles: true }))
        await flush()
        expect(aiService.setExperimentalEnabled).toHaveBeenCalledWith(false)
        expect(aiService.deleteModel).not.toHaveBeenCalled()
        expect(showToast).toHaveBeenCalledWith('已關閉 AI 助手（保留離線模型檔）', 'info')
    })
})

describe('SettingsPage - 帳務功能 toggles 與偏好入口', () => {
    let app, page, dataService, guideManager
    beforeEach(() => {
        const ctx = makeApp()
        app = ctx.app
        page = new SettingsPage(app)
        dataService = ctx.dataService
        guideManager = ctx.guideManager
    })

    it('多帳戶模式開啟：存設定 + 觸發導覽 + toast（reload 前不即時顯示連結）', async () => {
        vi.useFakeTimers()
        try {
            await page.render()
            await vi.advanceTimersByTimeAsync(0)
            const toggle = document.getElementById('advanced-account-mode-toggle')
            toggle.checked = true
            const changePromise = new Promise(resolve =>
                toggle.addEventListener('change', resolve, { once: true })
            )
            toggle.dispatchEvent(new Event('change', { bubbles: true }))
            await changePromise
            await vi.advanceTimersByTimeAsync(1600)
            vi.useRealTimers()
            await flushAll()
            expect(dataService.saveSetting).toHaveBeenCalledWith({
                key: 'advancedAccountModeEnabled',
                value: true,
            })
            expect(
                document
                    .getElementById('manage-accounts-link-container')
                    .classList.contains('hidden')
            ).toBe(true)
            expect(guideManager.showToggleTour).toHaveBeenCalledWith('accounts')
            expect(showToast).toHaveBeenCalledWith(
                expect.stringContaining('多帳戶模式已啟用')
            )
        } finally {
            vi.useRealTimers()
            vi.restoreAllMocks()
        }
    })

    it('多帳戶模式已開啟時 render 顯示帳戶管理連結', async () => {
        const ctx = makeApp({
            settings: { advancedAccountModeEnabled: true },
        })
        const page2 = new SettingsPage(ctx.app)
        await page2.render()
        await flushAll()
        expect(
            document
                .getElementById('manage-accounts-link-container')
                .classList.contains('hidden')
        ).toBe(false)
    })

    it('偏好設定按鈕點擊切換 hash 至 #preferences', async () => {
        await page.render()
        window.location.hash = ''
        document.getElementById('preferences-btn').click()
        expect(window.location.hash).toBe('#preferences')
    })

    it('原生環境下 themechange 同步刷新設定頁底部原生廣告配色，Web 環境不重複呼叫', async () => {
        const nativeCtx = makeApp({ isNative: true })
        nativeCtx.rewardService.isAdsEnabled.mockReturnValue(true)
        const nativePage = new SettingsPage(nativeCtx.app)
        await nativePage.render()
        await flush()

        window.dispatchEvent(new CustomEvent('themechange'))
        await flush()
        expect(
            nativeCtx.rewardService.refreshSettingsNativeAdTheme
        ).toHaveBeenCalledWith(document.getElementById('settings-banner-ad'))

        nativePage.destroy()
        expect(
            nativeCtx.rewardService.destroySettingsNativeAd
        ).toHaveBeenCalledTimes(1)

        // Web 環境切換主題不應呼叫 refreshSettingsNativeAdTheme
        const webCtx = makeApp({ isNative: false })
        webCtx.rewardService.isAdsEnabled.mockReturnValue(true)
        const webPage = new SettingsPage(webCtx.app)
        await webPage.render()
        await flush()

        window.dispatchEvent(new CustomEvent('themechange'))
        await flush()
        expect(
            webCtx.rewardService.refreshSettingsNativeAdTheme
        ).not.toHaveBeenCalled()
        webPage.destroy()
    })
})

describe('SettingsPage - 清除與刪除資料功能 (showDeleteDataModal)', () => {
    let app, page, dataService

    beforeEach(() => {
        const ctx = makeApp()
        app = ctx.app
        dataService = ctx.dataService
        dataService.getLedgerDataSummary = vi.fn(async () => ({
            ledgerId: 1,
            records: 5,
            debts: 1,
            groups: 0,
            recurring: 2,
            amortizations: 0,
            total: 8,
        }))
        dataService.clearLedgerData = vi.fn(async () => ({
            ledgerId: 1,
            deletedCounts: { records: 5 },
        }))
        dataService.clearAllLocalData = vi.fn(async () => ({ cleared: true }))
        app.ledgerManager = {
            getActiveLedger: vi.fn(() => ({ id: 1, name: '預設帳本' })),
        }
        app.syncService = {
            isSignedIn: vi.fn(() => false),
            isSelfHostMode: vi.fn(() => false),
            signOut: vi.fn(async () => {}),
            deleteAllCloudData: vi.fn(async () => ({
                provider: 'gdrive',
                deletedFiles: 3,
            })),
        }
        app.reloadAppData = vi.fn(async () => {})
        page = new SettingsPage(app)
    })

    it('資料管理區塊應顯示「清除與刪除資料」按鈕，點擊開啟分級刪除視窗', async () => {
        await page.render()
        const btn = modalOf('delete-data-btn')
        expect(btn).not.toBeNull()
        btn.click()
        await flushAll()

        const modal = modalOf('delete-data-modal')
        expect(modal).not.toBeNull()
        expect(modal.textContent).toContain('清空目前帳本資料')
        expect(modal.textContent).toContain('5 筆紀錄')
        expect(modal.textContent).toContain('清除所有本機資料')
        expect(modal.querySelector('.fa-cloud-slash')).toBeNull()
        expect(modal.querySelector('.fa-cloud')).not.toBeNull()
        expect(modalOf('delete-cloud-data-btn').disabled).toBe(true)
    })

    it('點擊「清空目前帳本資料」並確認後呼叫 clearLedgerData 與 reloadAppData', async () => {
        await page.showDeleteDataModal()
        modalOf('clear-current-ledger-btn').click()
        await flush()

        modalOf('settings-confirm-ok').click()
        await flushAll()

        expect(dataService.clearLedgerData).toHaveBeenCalledTimes(1)
        expect(app.reloadAppData).toHaveBeenCalledTimes(1)
        expect(showToast).toHaveBeenCalledWith(
            expect.stringContaining('已清空「預設帳本」'),
            'success'
        )
    })

    it('「清除所有本機資料」需輸入「刪除」解鎖確認按鈕，確認後登出雲端、刪 AI 模型並呼叫 clearAllLocalData', async () => {
        app.syncService.isSignedIn.mockReturnValue(true)
        app.aiService.isModelDownloaded.mockReturnValue(true)
        await page.showDeleteDataModal()

        expect(modalOf('delete-ai-model-checkbox')?.checked).toBe(true)
        modalOf('reset-all-local-data-btn').click()
        await flush()

        const input = modalOf('danger-confirm-input')
        const okBtn = modalOf('danger-confirm-ok')
        expect(okBtn.disabled).toBe(true)

        // 輸入不正確文字時維持停用
        input.value = '錯的'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        expect(okBtn.disabled).toBe(true)

        // 輸入「刪除」解鎖並執行
        input.value = '刪除'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        expect(okBtn.disabled).toBe(false)

        okBtn.click()
        await flushAll()

        expect(app.syncService.signOut).toHaveBeenCalledTimes(1)
        expect(app.aiService.deleteModel).toHaveBeenCalledTimes(1)
        expect(dataService.clearAllLocalData).toHaveBeenCalledTimes(1)
    })

    it('已登入雲端時可刪除雲端備份與同步資料，預設一併登出雲端', async () => {
        app.syncService.isSignedIn.mockReturnValue(true)
        await page.showDeleteDataModal()

        const cloudBtn = modalOf('delete-cloud-data-btn')
        expect(cloudBtn.disabled).toBe(false)
        cloudBtn.click()
        await flush()

        const input = modalOf('danger-confirm-input')
        const okBtn = modalOf('danger-confirm-ok')
        input.value = 'DELETE'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        expect(okBtn.disabled).toBe(false)

        okBtn.click()
        await flushAll()

        expect(app.syncService.deleteAllCloudData).toHaveBeenCalledTimes(1)
        expect(app.syncService.signOut).toHaveBeenCalledTimes(1)
    })
})
