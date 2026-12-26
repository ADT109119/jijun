import {
    showToast,
    customConfirm,
    showProgressModal,
    closeModalWithAnimation,
    escapeHTML,
    getSafeIconClass,
    showInputModal as openInputModal,
} from '../utils.js'
import { THEME_MODES } from '../themeManager.js'

export class SettingsPage {
    constructor(app) {
        this.app = app
    }

    async render() {
        const isAndroidApk = typeof window !== 'undefined' && 
                             window.Capacitor && 
                             window.Capacitor.isNativePlatform?.() && 
                             window.Capacitor.getPlatform?.() === 'android';

        const isAdFree = this.app.rewardService?.isAdFree?.()
        const adFreeRemaining = isAdFree
            ? this.app.rewardService.formatRemaining()
            : null

        this.app.appContainer.innerHTML = `
            <div class="page active max-w-3xl mx-auto">
                <div class="flex items-center p-4 pb-3 justify-between bg-wabi-bg/85 backdrop-blur-md border-b border-wabi-border/50 sticky top-0 z-10">
                    <h2 class="text-wabi-primary text-lg font-bold flex-1 text-center">設定</h2>
                </div>
                <div class="p-4 space-y-6">

                    <!-- 1. 帳務功能模組 (原實驗功能成熟移出) -->
                    <div class="bg-wabi-surface rounded-xl overflow-hidden shadow-sm">
                        <div class="px-4 pt-4 pb-2">
                            <h3 class="text-wabi-primary text-base font-bold">帳務功能</h3>
                            <p class="text-xs text-wabi-text-secondary">進階帳務與資金追蹤管理工具</p>
                        </div>

                        <!-- 多帳戶模式 -->
                        <div class="w-full flex items-center gap-3.5 bg-transparent px-4 min-h-14 py-2.5 justify-between">
                            <div class="flex items-center gap-3.5 flex-1 min-w-0">
                                <div class="text-wabi-primary flex items-center justify-center rounded-lg bg-wabi-primary/10 shrink-0 size-10">
                                    <i class="fa-solid fa-wallet"></i>
                                </div>
                                <div>
                                    <p class="text-wabi-text-primary text-base font-normal">多帳戶模式</p>
                                    <p class="text-xs text-wabi-text-secondary">管理現金、銀行、信用卡與轉帳</p>
                                </div>
                            </div>
                            <label class="relative inline-flex items-center cursor-pointer shrink-0">
                                <input type="checkbox" id="advanced-account-mode-toggle" class="sr-only peer">
                                <div class="w-11 h-6 bg-wabi-bg border border-wabi-border rounded-full peer peer-focus:ring-4 peer-focus:ring-wabi-accent/30 peer-checked:bg-wabi-primary peer-checked:border-wabi-primary transition-colors"></div>
                                <span class="absolute left-1 top-1 w-4 h-4 bg-wabi-surface rounded-full transition-transform peer-checked:translate-x-full"></span>
                            </label>
                        </div>
                        <div id="manage-accounts-link-container" class="hidden">
                            ${this.createSettingItem('fa-solid fa-credit-card', '帳戶管理', 'manage-accounts-btn')}
                        </div>
                        <div class="pl-16 pr-4"><hr class="border-wabi-border"/></div>

                        <!-- 週期性交易 -->
                        ${this.createSettingItem('fa-solid fa-repeat', '週期性交易', 'manage-recurring-btn', '定時自動記帳與固定收支')}

                        <!-- 攤提/分期管理 -->
                        <div class="w-full flex items-center gap-3.5 bg-transparent px-4 min-h-14 py-2.5 justify-between">
                            <div class="flex items-center gap-3.5 flex-1 min-w-0">
                                <div class="text-wabi-primary flex items-center justify-center rounded-lg bg-wabi-primary/10 shrink-0 size-10">
                                    <i class="fa-solid fa-chart-gantt"></i>
                                </div>
                                <div>
                                    <p class="text-wabi-text-primary text-base font-normal">攤提/分期管理</p>
                                    <p class="text-xs text-wabi-text-secondary">大額消費分期付款與資產折舊追蹤</p>
                                </div>
                            </div>
                            <label class="relative inline-flex items-center cursor-pointer shrink-0">
                                <input type="checkbox" id="amortization-management-toggle" class="sr-only peer">
                                <div class="w-11 h-6 bg-wabi-bg border border-wabi-border rounded-full peer peer-focus:ring-4 peer-focus:ring-wabi-accent/30 peer-checked:bg-wabi-primary peer-checked:border-wabi-primary transition-colors"></div>
                                <span class="absolute left-1 top-1 w-4 h-4 bg-wabi-surface rounded-full transition-transform peer-checked:translate-x-full"></span>
                            </label>
                        </div>
                        <div id="manage-amortizations-link-container" class="hidden">
                             ${this.createSettingItem('fa-solid fa-chart-gantt', '攤提/分期計畫管理', 'manage-amortizations-btn')}
                        </div>
                        <div class="pl-16 pr-4"><hr class="border-wabi-border"/></div>

                        <!-- 欠款管理 -->
                        <div class="w-full flex items-center gap-3.5 bg-transparent px-4 min-h-14 py-2.5 justify-between">
                            <div class="flex items-center gap-3.5 flex-1 min-w-0">
                                <div class="text-wabi-primary flex items-center justify-center rounded-lg bg-wabi-primary/10 shrink-0 size-10">
                                    <i class="fa-solid fa-handshake"></i>
                                </div>
                                <div>
                                    <p class="text-wabi-text-primary text-base font-normal">欠款管理</p>
                                    <p class="text-xs text-wabi-text-secondary">借出、借入與聯絡人帳務記錄</p>
                                </div>
                            </div>
                            <label class="relative inline-flex items-center cursor-pointer shrink-0">
                                <input type="checkbox" id="debt-management-toggle" class="sr-only peer">
                                <div class="w-11 h-6 bg-wabi-bg border border-wabi-border rounded-full peer peer-focus:ring-4 peer-focus:ring-wabi-accent/30 peer-checked:bg-wabi-primary peer-checked:border-wabi-primary transition-colors"></div>
                                <span class="absolute left-1 top-1 w-4 h-4 bg-wabi-surface rounded-full transition-transform peer-checked:translate-x-full"></span>
                            </label>
                        </div>
                        <div id="manage-debts-link-container" class="hidden">
                             ${this.createSettingItem('fa-solid fa-receipt', '欠款與還款管理', 'manage-debts-btn')}
                        </div>
                        <div class="pl-16 pr-4"><hr class="border-wabi-border"/></div>

                        <!-- 群組功能 -->
                        <div class="w-full flex items-center gap-3.5 bg-transparent px-4 min-h-14 py-2.5 justify-between">
                            <div class="flex items-center gap-3.5 flex-1 min-w-0">
                                <div class="text-wabi-primary flex items-center justify-center rounded-lg bg-wabi-primary/10 shrink-0 size-10">
                                    <i class="fa-solid fa-layer-group"></i>
                                </div>
                                <div>
                                    <p class="text-wabi-text-primary text-base font-normal">群組功能</p>
                                    <p class="text-xs text-wabi-text-secondary">分帳、專案與活動收支分組</p>
                                </div>
                            </div>
                            <label class="relative inline-flex items-center cursor-pointer shrink-0">
                                <input type="checkbox" id="group-management-toggle" class="sr-only peer">
                                <div class="w-11 h-6 bg-wabi-bg border border-wabi-border rounded-full peer peer-focus:ring-4 peer-focus:ring-wabi-accent/30 peer-checked:bg-wabi-primary peer-checked:border-wabi-primary transition-colors"></div>
                                <span class="absolute left-1 top-1 w-4 h-4 bg-wabi-surface rounded-full transition-transform peer-checked:translate-x-full"></span>
                            </label>
                        </div>
                        <div id="manage-groups-link-container" class="hidden">
                             ${this.createSettingItem('fa-solid fa-layer-group', '群組與專案管理', 'manage-groups-btn')}
                        </div>
                    </div>

                    <!-- 2. 系統偏好設定 (進入內層 PreferencesPage) -->
                    <div class="bg-wabi-surface rounded-xl overflow-hidden shadow-sm">
                        <h3 class="text-wabi-primary text-base font-bold px-4 pb-2 pt-4">系統偏好</h3>
                        ${this.createSettingItem('fa-solid fa-sliders', '記帳與偏好設定', 'preferences-btn', '計算機小鍵盤、明細預設範圍、每日提醒、餘額警示')}
                        ${isAndroidApk ? this.createSettingItem('fa-solid fa-barcode', '設定發票載具', 'set-invoice-carrier-btn') : ''}
                        ${
                            this.app.rewardService?.isAdsEnabled?.()
                                ? isAdFree
                                  ? this.createSettingItem(
                                        'fa-solid fa-shield-heart text-green-600',
                                        `已啟用無廣告模式 <span class="text-xs text-green-600 dark:text-green-400 font-medium ml-1">(${adFreeRemaining})</span>`,
                                        'sponsor-reward-ad-btn'
                                    )
                                  : this.createSettingItem(
                                        'fa-solid fa-rectangle-ad',
                                        '觀看廣告以移除廣告 7 天',
                                        'sponsor-reward-ad-btn',
                                        '觀看一則獎勵廣告可暫時停用應用程式內廣告'
                                    )
                                : ''
                        }
                    </div>

                    <!-- 3. 外觀與個人化 -->
                    <div class="bg-wabi-surface rounded-xl overflow-hidden shadow-sm">
                        <h3 class="text-wabi-primary text-base font-bold px-4 pb-2 pt-4">外觀與個人化</h3>
                        
                        <!-- 外觀模式快速切換 (跟隨系統 / 淺色 / 深色) -->
                        <div class="w-full flex flex-col sm:flex-row sm:items-center gap-3 bg-transparent px-4 py-3.5 justify-between border-b border-wabi-border/30">
                            <div class="flex items-center gap-4">
                                <div class="text-wabi-primary flex items-center justify-center rounded-lg bg-wabi-primary/10 shrink-0 size-10">
                                    <i id="theme-mode-main-icon" class="fa-solid fa-circle-half-stroke"></i>
                                </div>
                                <div>
                                    <p class="text-wabi-text-primary text-base font-normal">外觀模式</p>
                                    <p id="theme-mode-desc-text" class="text-xs text-wabi-text-secondary">配合系統設定自動切換深淺色</p>
                                </div>
                            </div>
                            <div class="w-full sm:w-auto flex items-center justify-between bg-wabi-bg p-1 rounded-xl border border-wabi-border/60 shrink-0 break-keep" id="theme-mode-segmented">
                                <button type="button" data-mode="system" class="theme-mode-btn flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all text-wabi-text-secondary hover:text-wabi-text-primary cursor-pointer" title="跟隨系統設定自動切換深淺色">
                                    <i class="fa-solid fa-circle-half-stroke"></i>
                                    <span>跟隨系統</span>
                                </button>
                                <button type="button" data-mode="light" class="theme-mode-btn flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all text-wabi-text-secondary hover:text-wabi-text-primary cursor-pointer" title="固定使用淺色模式">
                                    <i class="fa-solid fa-sun"></i>
                                    <span>淺色</span>
                                </button>
                                <button type="button" data-mode="dark" class="theme-mode-btn flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all text-wabi-text-secondary hover:text-wabi-text-primary cursor-pointer" title="固定使用深色模式">
                                    <i class="fa-solid fa-moon"></i>
                                    <span>深色</span>
                                </button>
                            </div>
                        </div>

                        ${this.createSettingItem('fa-solid fa-palette', '外觀主題', 'manage-themes-btn', '切換自訂主題配色風格')}
                        ${this.createSettingItem('fa-solid fa-puzzle-piece', '擴充功能管理', 'manage-plugins-btn', '管理自訂外觀與擴充模組')}
                    </div>

                    <!-- 4. 資料管理 -->
                    <div class="bg-wabi-surface rounded-xl overflow-hidden shadow-sm">
                        <h3 class="text-wabi-primary text-base font-bold px-4 pb-2 pt-4">資料管理</h3>
                        ${this.createSettingItem('fa-solid fa-book-bookmark', '帳本管理', 'manage-ledgers-btn', '切換、建立或管理多人共用帳本')}
                        ${this.createSettingItem('fa-solid fa-cloud', '雲端備份&同步', 'cloud-sync-btn', 'Google Drive 與自架伺服器同步設定')}
                        ${this.createSettingItem('fa-solid fa-download', '匯出資料', 'export-data-btn', '備份所有帳本、紀錄、設定與偏好為 JSON')}
                        ${this.createSettingItem('fa-solid fa-upload', '匯入資料', 'import-data-btn', '從備份檔案還原資料')}
                        <input type="file" id="import-file-input" accept=".json" class="hidden">
                        <button id="delete-data-btn" class="w-full flex items-center gap-3.5 bg-transparent px-4 min-h-14 py-3 justify-between hover:bg-wabi-expense/5 active:bg-wabi-expense/10 text-left transition-colors cursor-pointer">
                            <div class="flex items-center gap-3.5 flex-1 min-w-0">
                                <div class="text-wabi-expense flex items-center justify-center rounded-xl bg-wabi-expense/10 shrink-0 size-10">
                                    <i class="fa-solid fa-trash-can"></i>
                                </div>
                                <div class="flex-1 min-w-0">
                                    <p class="text-wabi-expense text-base font-medium leading-snug">清除與刪除資料</p>
                                    <p class="text-xs text-wabi-text-secondary leading-relaxed mt-0.5">清空目前帳本、恢復原廠設定或刪除雲端備份</p>
                                </div>
                            </div>
                            <div class="shrink-0 text-wabi-text-secondary/70 ml-2">
                                <i class="fa-solid fa-chevron-right text-sm"></i>
                            </div>
                        </button>
                    </div>

                    <!-- 5. 實驗室 (Lab) -->
                    <div class="bg-wabi-surface rounded-xl overflow-hidden shadow-sm">
                        <h3 class="text-wabi-primary text-base font-bold px-4 pb-2 pt-4">實驗室 (Lab)</h3>
                        <div class="w-full flex items-center gap-3.5 bg-transparent px-4 min-h-14 py-2.5 justify-between">
                            <div class="flex items-center gap-3.5 flex-1 min-w-0">
                                <div class="text-wabi-primary flex items-center justify-center rounded-lg bg-wabi-primary/10 shrink-0 size-10">
                                    <i class="fa-solid fa-microchip"></i>
                                </div>
                                <div>
                                    <p class="text-wabi-text-primary text-base font-normal">AI 離線記帳語音助手</p>
                                    <p class="text-xs text-wabi-text-secondary">端側 58M LLM 離線解析口語與語音記帳</p>
                                </div>
                            </div>
                            <div class="flex items-center gap-2 shrink-0">
                                <button id="ai-model-select-btn" class="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg bg-wabi-primary/10 text-wabi-primary hover:bg-wabi-primary/20 transition-colors cursor-pointer whitespace-nowrap shrink-0" title="點擊設定或更新 AI 模型量化版本">
                                    <i class="fa-solid fa-layer-group text-[10px]"></i>
                                    <span id="ai-model-badge-text">Q4_0</span>
                                    <span id="ai-model-update-tag" class="hidden px-1.5 py-0.5 text-[10px] font-bold bg-amber-500 text-white rounded-full">新版本</span>
                                </button>
                                <label class="relative inline-flex items-center cursor-pointer shrink-0">
                                    <input type="checkbox" id="ai-experimental-toggle" class="sr-only peer">
                                    <div class="w-11 h-6 bg-wabi-bg border border-wabi-border rounded-full peer peer-focus:ring-4 peer-focus:ring-wabi-accent/30 peer-checked:bg-wabi-primary peer-checked:border-wabi-primary transition-colors"></div>
                                    <span class="absolute left-1 top-1 w-4 h-4 bg-wabi-surface rounded-full transition-transform peer-checked:translate-x-full"></span>
                                </label>
                            </div>
                        </div>
                    </div>

                    <!-- 6. 關於與系統 -->
                    <div class="bg-wabi-surface rounded-xl overflow-hidden shadow-sm">
                        <h3 class="text-wabi-primary text-base font-bold px-4 pb-2 pt-4">關於與系統</h3>
                        ${this.createSettingItem('fa-solid fa-arrows-rotate', '檢查更新', 'check-update-btn')}
                        ${this.createSettingItem('fa-solid fa-cloud-arrow-down', '強制更新', 'force-update-btn', '清除快取並重新載入最新版本')}
                        ${this.createSettingItem('fa-solid fa-file-lines', '更新日誌', 'changelog-btn')}
                        ${this.createSettingItem('fa-solid fa-compass-drafting', '導覽教學', 'guide-tour-btn')}
                        ${this.createSettingItem('fa-solid fa-share-nodes', '分享此 App', 'share-app-btn')}
                        <div id="install-pwa-btn-container" class="hidden">
                            ${this.createSettingItem('fa-solid fa-mobile-screen-button', '安裝為應用程式', 'install-pwa-btn')}
                        </div>
                        ${this.createSettingItem('fa-solid fa-shield-halved', '隱私權政策', 'privacy-btn')}
                        ${
                            this.app.rewardService?.isPrivacyOptionsRequired?.()
                                ? this.createSettingItem(
                                      'fa-solid fa-user-shield',
                                      '廣告隱私權同意設定',
                                      'ad-privacy-options-btn',
                                      '檢視或調整個人化廣告隱私偏好'
                                  )
                                : ''
                        }
                        ${this.createSettingItem('fa-solid fa-scale-balanced', '授權條款', 'license-btn')}
                        <a id="github-repo-link" href="https://github.com/ADT109119/jijun" target="_blank" rel="noopener noreferrer" class="w-full flex items-center gap-4 bg-transparent px-4 min-h-14 justify-between hover:bg-wabi-bg/50">
                            <div class="flex items-center gap-4">
                                <div class="text-wabi-primary flex items-center justify-center rounded-lg bg-wabi-primary/10 shrink-0 size-10">
                                    <i class="fa-brands fa-github"></i>
                                </div>
                                <p class="text-wabi-text-primary text-base font-normal">GitHub 儲存庫</p>
                            </div>
                            <div class="flex items-center gap-2 shrink-0">
                                <span id="github-stars" class="flex items-center gap-1 text-wabi-text-secondary text-sm whitespace-nowrap tabular-nums">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .587l3.668 7.568 8.332 1.151-6.064 5.828 1.48 8.279-7.416-3.967-7.417 3.967 1.481-8.279-6.064-5.828 8.332-1.151z"/></svg>
                                    <span id="star-count">載入中...</span>
                                </span>
                                <i class="fa-solid fa-chevron-right text-wabi-text-secondary"></i>
                            </div>
                        </a>
                        <div class="pl-16 pr-4"><hr class="border-wabi-border"/></div>
                        <div id="version-info" class="px-4 py-3 text-xs text-center text-wabi-text-secondary"></div>
                    </div>

                    <!-- 7. 贊助作者（Android Play 商店版隱藏外部贊助連結以符合 Google Play 付款政策） -->
                    ${
                        isAndroidApk
                            ? ''
                            : `
                    <div class="bg-wabi-surface rounded-xl overflow-hidden shadow-sm">
                        <h3 class="text-wabi-primary text-base font-bold px-4 pb-2 pt-4">贊助作者</h3>
                        <a href="https://buymeacoffee.com/thewalkingfish" target="_blank" rel="noopener noreferrer" class="w-full flex items-center gap-4 bg-transparent px-4 min-h-14 justify-between hover:bg-wabi-bg/50">
                            <div class="flex items-center gap-4">
                                <div class="text-wabi-primary flex items-center justify-center rounded-lg bg-wabi-primary/10 shrink-0 size-10">
                                    <i class="fa-solid fa-mug-hot"></i>
                                </div>
                                <p class="text-wabi-text-primary text-base font-normal">Buy me a Coffee</p>
                            </div>
                            <div class="shrink-0 text-wabi-text-secondary">
                                <i class="fa-solid fa-arrow-up-right-from-square"></i>
                            </div>
                        </a>
                    </div>
                    `
                    }

                    <!-- Banner Ad（AD_FREE build 不渲染） -->
                    ${
                        this.app.rewardService?.isAdsEnabled?.()
                            ? '<div id="settings-banner-ad" class="rounded-xl overflow-hidden"></div>'
                            : ''
                    }

                    <div class="pb-24"></div>
                </div>
            </div>
        `
        await this.setupSettingsPageListeners()

        // 系統偏好設定
        const preferencesBtn = document.getElementById('preferences-btn')
        if (preferencesBtn) {
            preferencesBtn.addEventListener('click', () => {
                window.location.hash = '#preferences'
            })
        }

        const adPrivacyBtn = document.getElementById('ad-privacy-options-btn')
        if (adPrivacyBtn) {
            adPrivacyBtn.addEventListener('click', async () => {
                const ok = await this.app.rewardService?.showPrivacyOptionsForm?.()
                if (!ok) {
                    showToast('目前無法開啟廣告隱私設定，請稍後再試', 'info')
                }
            })
        }

        // Invoice Carrier setting button
        const setInvoiceCarrierBtn = document.getElementById('set-invoice-carrier-btn')
        if (setInvoiceCarrierBtn) {
            setInvoiceCarrierBtn.addEventListener('click', () => {
                const currentCarrier = localStorage.getItem('invoice_carrier_code') || ''
                this.showInputModal(
                    '設定發票載具',
                    '請輸入發票載具號碼 (例如: /ABC1234):',
                    currentCarrier,
                    async (newCarrier) => {
                        const trimmed = newCarrier.trim()
                        if (trimmed && !trimmed.startsWith('/')) {
                            showToast('發票載具必須以 / 開頭！', 'error')
                            return
                        }
                        localStorage.setItem('invoice_carrier_code', trimmed)
                        showToast('發票載具設定成功！', 'success')
                        
                        const { updateAndroidWidget } = await import('../widgetHelper.js')
                        updateAndroidWidget(this.app.dataService, this.app.budgetManager)
                    }
                )
            })
        }

        // Add listener for plugin manager button
        const managePluginsBtn = document.getElementById('manage-plugins-btn')
        if (managePluginsBtn) {
            managePluginsBtn.addEventListener('click', () => {
                window.location.hash = '#plugins'
            })
        }
        // Themes manager button
        const manageThemesBtn = document.getElementById('manage-themes-btn')
        if (manageThemesBtn) {
            manageThemesBtn.addEventListener('click', () => {
                window.location.hash = '#themes'
            })
        }
        // Ledger management button
        const manageLedgersBtn = document.getElementById('manage-ledgers-btn')
        if (manageLedgersBtn) {
            manageLedgersBtn.addEventListener('click', () => {
                window.location.hash = '#ledgers'
            })
        }
        // Cloud sync button
        const cloudSyncBtn = document.getElementById('cloud-sync-btn')
        if (cloudSyncBtn) {
            cloudSyncBtn.addEventListener('click', () => {
                window.location.hash = '#sync-settings'
            })
        }
        // 系統偏好 - 觀看獎勵廣告以移除廣告 7 天
        const rewardAdBtn = document.getElementById('sponsor-reward-ad-btn')
        if (rewardAdBtn) {
            rewardAdBtn.addEventListener('click', async () => {
                if (this.app.rewardService?.isAdFree?.()) {
                    const remaining = this.app.rewardService.formatRemaining()
                    showToast(
                        `已啟用無廣告模式（剩餘 ${remaining}），期間內不會顯示任何廣告！`,
                        'success'
                    )
                    return
                }
                try {
                    const granted =
                        await this.app.rewardService.showRewardedAd()
                    if (granted) {
                        this.render()
                    }
                } catch (e) {
                    console.warn('獎勵廣告流程失敗:', e)
                }
            })
        }
        // 渲染底部橫幅廣告
        this.app.rewardService
            .renderBannerAd(document.getElementById('settings-banner-ad'))
            .catch(() => {})

        // PWA install button visibility
        if (this.app.deferredInstallPrompt) {
            const installBtnContainer = document.getElementById(
                'install-pwa-btn-container'
            )
            if (installBtnContainer) {
                installBtnContainer.classList.remove('hidden')
            }
        }
    }

    createSettingItem(icon, text, id, subtitle = '') {
        return `
            <button id="${id}" class="w-full flex items-center gap-3.5 bg-transparent px-4 min-h-14 py-3 justify-between hover:bg-wabi-bg/50 active:bg-wabi-bg/70 text-left transition-colors cursor-pointer">
                <div class="flex items-center gap-3.5 flex-1 min-w-0">
                    <div class="text-wabi-primary flex items-center justify-center rounded-xl bg-wabi-primary/10 shrink-0 size-10">
                        <i class="${icon}"></i>
                    </div>
                    <div class="flex-1 min-w-0">
                        <p class="text-wabi-text-primary text-base font-normal leading-snug">${text}</p>
                        ${subtitle ? `<p class="text-xs text-wabi-text-secondary leading-relaxed mt-0.5">${subtitle}</p>` : ''}
                    </div>
                </div>
                <div class="shrink-0 text-wabi-text-secondary/70 ml-2">
                    <i class="fa-solid fa-chevron-right text-sm"></i>
                </div>
            </button>
            <div class="pl-16 pr-4"><hr class="border-wabi-border"/></div>
        `.trim()
    }

    async setupSettingsPageListeners() {
        document
            .getElementById('export-data-btn')
            .addEventListener('click', async () => {
                // Show export options dialog
                await this.showExportOptionsModal()
            })

        const deleteDataBtn = document.getElementById('delete-data-btn')
        if (deleteDataBtn) {
            deleteDataBtn.addEventListener('click', async () => {
                await this.showDeleteDataModal()
            })
        }

        const importFileInput = document.getElementById('import-file-input')
        document
            .getElementById('import-data-btn')
            .addEventListener('click', () => {
                importFileInput.click()
            })

        importFileInput.addEventListener('change', async event => {
            const file = event.target.files[0]
            if (!file) return

            this.showConfirmModal(
                '匯入資料將會覆蓋所有現有紀錄，確定要繼續嗎？',
                async () => {
                    const progressModal = showProgressModal(
                        '匯入資料',
                        '正在準備匯入...'
                    )
                    try {
                        const result = await this.app.dataService.importData(file, {
                            skipConfirm: true,
                            onProgress: (percent, message) => {
                                progressModal.update(percent, message)
                            },
                        })
                        if (result && result.success) {
                            progressModal.update(95, '正在重新載入資料...')
                            await this.app.reloadAppData()
                            progressModal.update(100, '資料匯入完成！')
                            setTimeout(() => {
                                progressModal.close(() => {
                                    showToast('資料已成功匯入！正在重整...', 'success')
                                    setTimeout(() => window.location.reload(), 300)
                                })
                            }, 500)
                        } else {
                            progressModal.close()
                            showToast(result?.message || '資料匯入取消或失敗', 'error')
                        }
                    } catch (error) {
                        progressModal.close()
                        console.error('匯入失敗:', error)
                        showToast('資料匯入失敗', 'error')
                    }
                }
            )
            importFileInput.value = '' // Reset input
        })

        document
            .getElementById('check-update-btn')
            .addEventListener('click', () => this.checkForUpdates())
        document
            .getElementById('changelog-btn')
            .addEventListener('click', () =>
                this.app.changelogManager.showChangelogModal()
            )
        // 導覽教學：重置導引狀態並重新展示歡迎教學
        const guideTourBtn = document.getElementById('guide-tour-btn')
        if (guideTourBtn) {
            guideTourBtn.addEventListener('click', () => {
                this.app.guideManager.resetAllGuides()
                this.app.guideManager.showWelcomeModal()
            })
        }
        document.getElementById('privacy-btn').addEventListener('click', () => {
            window.location.hash = '#privacy'
        })
        document.getElementById('license-btn').addEventListener('click', () => {
            window.location.hash = '#license'
        })

        // New Listeners
        document
            .getElementById('force-update-btn')
            .addEventListener('click', () => this.forceUpdate())

        const installBtn = document.getElementById('install-pwa-btn')
        if (installBtn) {
            installBtn.addEventListener('click', async () => {
                if (this.app.deferredInstallPrompt) {
                    this.app.deferredInstallPrompt.prompt()
                    const { outcome } =
                        await this.app.deferredInstallPrompt.userChoice
                    console.log(
                        `User response to the install prompt: ${outcome}`
                    )
                    this.app.deferredInstallPrompt = null
                    document
                        .getElementById('install-pwa-btn-container')
                        .classList.add('hidden')
                }
            })
        }

        const shareBtn = document.getElementById('share-app-btn')
        if (shareBtn) {
            shareBtn.addEventListener('click', () => {
                if (navigator.share) {
                    navigator
                        .share({
                            title: '輕鬆記帳',
                            text: '快來試試這款簡單好用的記帳 App！',
                            url: window.location.origin,
                        })
                        .then(() => console.log('Successful share'))
                        .catch(error => console.log('Error sharing', error))
                } else {
                    showToast('您的瀏覽器不支援分享功能', 'warning')
                }
            })
        }

        const versionInfo = document.getElementById('version-info')
        if (versionInfo) {
            const latestVersion = this.app.changelogManager.getAllVersions()[0]
            versionInfo.textContent = `版本 v${latestVersion.version}`
        }

        // GitHub Star 數量 (透過 GitHub API 動態取得，sessionStorage 快取 30 分鐘避免每次進設定頁重複外撥)
        const starCount = document.getElementById('star-count')
        if (starCount) {
            let cachedStars = null
            try {
                const raw = sessionStorage.getItem('jijun_github_stars_cache')
                if (raw) {
                    const parsed = JSON.parse(raw)
                    if (
                        parsed &&
                        typeof parsed.count === 'number' &&
                        Date.now() - (parsed.ts || 0) < 30 * 60 * 1000
                    ) {
                        cachedStars = parsed.count
                    }
                }
            } catch (_) {}
            if (cachedStars !== null) {
                starCount.textContent = cachedStars
            } else {
                fetch('https://api.github.com/repos/ADT109119/jijun')
                    .then(res => res.json())
                    .then(data => {
                        const count = data.stargazers_count || 0
                        starCount.textContent = count
                        try {
                            sessionStorage.setItem(
                                'jijun_github_stars_cache',
                                JSON.stringify({ count, ts: Date.now() })
                            )
                        } catch (_) {}
                    })
                    .catch(() => {
                        starCount.textContent = ''
                    })
            }
        }

        // 外觀模式快速切換 (跟隨系統 / 淺色 / 深色)
        const updateThemeModeUI = () => {
            const currentMode =
                this.app.themeManager.themeMode || THEME_MODES.SYSTEM
            const isDark = document.documentElement.classList.contains('dark')
            const descEl = document.getElementById('theme-mode-desc-text')
            const iconEl = document.getElementById('theme-mode-main-icon')

            // 更新按鈕樣式
            document
                .querySelectorAll('#theme-mode-segmented .theme-mode-btn')
                .forEach(btn => {
                    const mode = btn.dataset.mode
                    const isActive = mode === currentMode
                    btn.setAttribute('aria-pressed', String(isActive))
                    btn.className = isActive
                        ? 'theme-mode-btn flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all bg-wabi-surface text-wabi-primary shadow-sm cursor-pointer'
                        : 'theme-mode-btn flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-all text-wabi-text-secondary hover:text-wabi-text-primary cursor-pointer'
                })

            // 更新說明文字與圖示
            if (iconEl && descEl) {
                if (currentMode === THEME_MODES.SYSTEM) {
                    iconEl.className = 'fa-solid fa-circle-half-stroke'
                    descEl.textContent = `跟隨系統自動切換 (目前：${isDark ? '深色' : '淺色'})`
                } else if (currentMode === THEME_MODES.LIGHT) {
                    iconEl.className = 'fa-solid fa-sun'
                    descEl.textContent = '固定使用淺色模式'
                } else if (currentMode === THEME_MODES.DARK) {
                    iconEl.className = 'fa-solid fa-moon'
                    descEl.textContent = '固定使用深色模式'
                } else if (currentMode === THEME_MODES.CUSTOM) {
                    iconEl.className = 'fa-solid fa-palette'
                    const themeName =
                        this.app.themeManager.activeTheme?.name || '自訂'
                    descEl.textContent = `目前套用自訂主題：${themeName}`
                }
            }
        }

        updateThemeModeUI()

        document
            .querySelectorAll('#theme-mode-segmented .theme-mode-btn')
            .forEach(btn => {
                btn.addEventListener('click', async () => {
                    const targetMode = btn.dataset.mode
                    await this.app.themeManager.setThemeMode(targetMode)
                    updateThemeModeUI()
                    const toastMsg =
                        targetMode === THEME_MODES.SYSTEM
                            ? '已設定為跟隨系統模式'
                            : targetMode === THEME_MODES.LIGHT
                              ? '已切換為淺色模式'
                              : '已切換為深色模式'
                    showToast(toastMsg, 'success')
                })
            })

        // 監聽系統或全域主題切換事件同步 UI（先移除舊監聽器，避免重複 render
        // 累積 window-level listener 與過期 DOM 閉包）
        if (this._themeChangeListener) {
            window.removeEventListener('themechange', this._themeChangeListener)
        }
        this._themeChangeListener = () => {
            updateThemeModeUI()
            // 切換深淺色或自訂主題時同步刷新設定頁底部原生廣告配色（配色未變或無廣告時內部略過）
            const adEl = document.getElementById('settings-banner-ad')
            if (adEl && this.app.rewardService?.isNative) {
                const refresh =
                    this.app.rewardService.refreshSettingsNativeAdTheme ||
                    this.app.rewardService.renderBannerAd
                refresh?.call(this.app.rewardService, adEl)?.catch?.(() => {})
            }
        }
        window.addEventListener('themechange', this._themeChangeListener)

        const advancedModeToggle = document.getElementById(
            'advanced-account-mode-toggle'
        )
        if (advancedModeToggle) {
            this.app.dataService
                .getSetting('advancedAccountModeEnabled')
                .then(setting => {
                    const isEnabled = !!setting?.value
                    advancedModeToggle.checked = isEnabled
                    if (isEnabled) {
                        document
                            .getElementById('manage-accounts-link-container')
                            .classList.remove('hidden')
                    }
                })

            advancedModeToggle.addEventListener('change', async e => {
                const isEnabled = e.target.checked
                await this.app.dataService.saveSetting({
                    key: 'advancedAccountModeEnabled',
                    value: isEnabled,
                })
                if (isEnabled) {
                    await this.handleAdvancedModeActivation()
                    // 第一次開啟多帳戶模式時立即顯示功能介紹
                    if (this.app.guideManager) {
                        this.app.guideManager.showToggleTour('accounts')
                    }
                }
                showToast(
                    `多帳戶模式已${isEnabled ? '啟用' : '停用'}，將重新載入...`
                )
                setTimeout(() => window.location.reload(), 1500)
            })
        }

        const manageAccountsBtn = document.getElementById('manage-accounts-btn')
        if (manageAccountsBtn) {
            manageAccountsBtn.addEventListener('click', () => {
                window.location.hash = '#accounts'
            })
        }

        const manageRecurringBtn = document.getElementById(
            'manage-recurring-btn'
        )
        if (manageRecurringBtn) {
            manageRecurringBtn.addEventListener('click', () => {
                window.location.hash = '#recurring'
            })
        }

        // Amortization Management Toggle
        const amortizationManagementToggle = document.getElementById(
            'amortization-management-toggle'
        )
        if (amortizationManagementToggle) {
            this.app.dataService
                .getSetting('amortizationEnabled')
                .then(setting => {
                    const isEnabled = !!setting?.value
                    amortizationManagementToggle.checked = isEnabled
                    if (isEnabled) {
                        document
                            .getElementById(
                                'manage-amortizations-link-container'
                            )
                            .classList.remove('hidden')
                    }
                })

            amortizationManagementToggle.addEventListener('change', async e => {
                const isEnabled = e.target.checked
                await this.app.dataService.saveSetting({
                    key: 'amortizationEnabled',
                    value: isEnabled,
                })
                if (isEnabled) {
                    document
                        .getElementById('manage-amortizations-link-container')
                        .classList.remove('hidden')
                    // 第一次開啟攤提/分期時立即顯示功能介紹
                    if (this.app.guideManager) {
                        this.app.guideManager.showToggleTour('amortizations')
                    }
                } else {
                    document
                        .getElementById('manage-amortizations-link-container')
                        .classList.add('hidden')
                }
                showToast(`攤提/分期管理已${isEnabled ? '啟用' : '停用'}`)
            })
        }

        const manageAmortizationsBtn = document.getElementById(
            'manage-amortizations-btn'
        )
        if (manageAmortizationsBtn) {
            manageAmortizationsBtn.addEventListener('click', () => {
                window.location.hash = '#amortizations'
            })
        }

        // Debt Management Toggle
        const debtManagementToggle = document.getElementById(
            'debt-management-toggle'
        )
        if (debtManagementToggle) {
            this.app.dataService.getSetting('debtManagementEnabled').then(setting => {
                const isEnabled = setting ? !!setting.value : false;
                debtManagementToggle.checked = isEnabled;
                if (isEnabled) {
                    document.getElementById('manage-debts-link-container')?.classList.remove('hidden');
                } else {
                    document.getElementById('manage-debts-link-container')?.classList.add('hidden');
                }
            });

            debtManagementToggle.addEventListener('change', async e => {
                const isEnabled = e.target.checked
                await this.app.dataService.saveSetting({
                    key: 'debtManagementEnabled',
                    value: isEnabled,
                })
                if (isEnabled) {
                    document.getElementById('manage-debts-link-container')?.classList.remove('hidden');
                    // 第一次開啟欠款管理時立即顯示功能介紹
                    if (this.app.guideManager) {
                        this.app.guideManager.showToggleTour('debts')
                    }
                } else {
                    document.getElementById('manage-debts-link-container')?.classList.add('hidden');
                }
                showToast(`欠款管理已${isEnabled ? '啟用' : '停用'}`);
            });
        }

        // Group Management Toggle
        const groupManagementToggle = document.getElementById(
            'group-management-toggle'
        )
        if (groupManagementToggle) {
            this.app.dataService.getSetting('groupManagementEnabled').then(setting => {
                const isEnabled = setting ? !!setting.value : false;
                groupManagementToggle.checked = isEnabled;
                if (isEnabled) {
                    document.getElementById('manage-groups-link-container')?.classList.remove('hidden');
                } else {
                    document.getElementById('manage-groups-link-container')?.classList.add('hidden');
                }
            });

            groupManagementToggle.addEventListener('change', async e => {
                const isEnabled = e.target.checked
                await this.app.dataService.saveSetting({
                    key: 'groupManagementEnabled',
                    value: isEnabled,
                })
                if (isEnabled) {
                    document.getElementById('manage-groups-link-container')?.classList.remove('hidden');
                    // 第一次開啟群組功能時立即顯示功能介紹
                    if (this.app.guideManager) {
                        this.app.guideManager.showToggleTour('groups')
                    }
                } else {
                    document.getElementById('manage-groups-link-container')?.classList.add('hidden');
                }
                showToast(`群組功能已${isEnabled ? '啟用' : '停用'}`);
            });
        }

        // AI Experimental Feature Toggle & Model Select Button
        const aiExperimentalToggle = document.getElementById('ai-experimental-toggle')
        const aiModelSelectBtn = document.getElementById('ai-model-select-btn')
        const aiModelBadgeText = document.getElementById('ai-model-badge-text')
        const aiModelUpdateTag = document.getElementById('ai-model-update-tag')

        if (aiModelBadgeText) {
            const currentQuant = this.app.aiService.getQuantization()
            aiModelBadgeText.textContent = currentQuant.toUpperCase()
        }

        if (this.app.aiService.hasModelUpdate() && aiModelUpdateTag) {
            aiModelUpdateTag.classList.remove('hidden')
        } else if (this.app.aiService.isModelDownloaded()) {
            this.app.aiService.checkForModelUpdate().then(res => {
                if (res && res.hasUpdate && aiModelUpdateTag) {
                    aiModelUpdateTag.classList.remove('hidden')
                }
            }).catch(() => {})
        }

        if (aiModelSelectBtn) {
            aiModelSelectBtn.addEventListener('click', () => {
                this.showAIDownloadModal(aiExperimentalToggle)
            })
        }

        if (aiExperimentalToggle) {
            const isEnabled = this.app.aiService.isExperimentalEnabled()
            aiExperimentalToggle.checked = isEnabled

            aiExperimentalToggle.addEventListener('change', async e => {
                const wantEnable = e.target.checked
                if (wantEnable) {
                    if (this.app.aiService.isModelDownloaded()) {
                        this.app.aiService.setExperimentalEnabled(true)
                        if (this.app.updateNavAddIcon) this.app.updateNavAddIcon()
                        // 第一次開啟 AI 語音記帳時立即顯示功能介紹
                        if (this.app.guideManager) {
                            this.app.guideManager.showToggleTour('ai')
                        }
                        showToast('已開啟 AI 離線記帳語音助手', 'success')
                    } else {
                        e.target.checked = false // Wait for modal completion
                        this.showAIDownloadModal(aiExperimentalToggle)
                    }
                } else {
                    this.app.aiService.setExperimentalEnabled(false)
                    if (this.app.updateNavAddIcon) this.app.updateNavAddIcon()

                    const shouldDeleteModel = await customConfirm(
                        '已關閉 AI 離線記帳助手。請問是否一併刪除已下載的 AI 模型檔案以釋放裝置儲存空間？',
                        '刪除模型檔案確認'
                    )

                    if (shouldDeleteModel) {
                        await this.app.aiService.deleteModel()
                        if (aiModelUpdateTag) aiModelUpdateTag.classList.add('hidden')
                        showToast('已關閉 AI 助手並刪除離線模型檔案', 'info')
                    } else {
                        showToast('已關閉 AI 助手（保留離線模型檔）', 'info')
                    }
                }
            })
        }

        const manageDebtsBtn = document.getElementById('manage-debts-btn')
        if (manageDebtsBtn) {
            manageDebtsBtn.addEventListener('click', () => {
                window.location.hash = '#debts'
            })
        }

        const manageGroupsBtn = document.getElementById('manage-groups-btn')
        if (manageGroupsBtn) {
            manageGroupsBtn.addEventListener('click', () => {
                window.location.hash = '#groups'
            })
        }
    }

    async showExportOptionsModal() {
        const debtEnabled = await this.app.dataService.getSetting(
            'debtManagementEnabled'
        )
        const showDebtOption = !!debtEnabled?.value
        const advancedModeEnabled = await this.app.dataService.getSetting(
            'advancedAccountModeEnabled'
        )
        const showAccountOption = !!advancedModeEnabled?.value

        const modal = document.createElement('div')
        modal.id = 'export-options-modal'
        modal.className =
            'fixed inset-0 bg-black/50 backdrop-blur-[1px] z-50 flex items-center justify-center p-4 animate-fade-in'
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        modal.innerHTML = `
            <div class="bg-wabi-bg border border-wabi-border rounded-2xl max-w-sm w-full p-6 shadow-2xl animate-modal-pop">
                <h3 class="text-lg font-bold text-wabi-primary mb-4">匯出資料選項</h3>
                <div class="space-y-3 mb-4">
                    <label class="flex items-center gap-3 p-3 bg-wabi-surface rounded-lg border border-wabi-border cursor-pointer">
                        <input type="checkbox" id="export-records" checked class="w-5 h-5 rounded border-wabi-border text-wabi-primary focus:ring-wabi-primary">
                        <div>
                            <p class="font-medium text-wabi-text-primary">記帳紀錄</p>
                            <p class="text-xs text-wabi-text-secondary">所有收支紀錄</p>
                        </div>
                    </label>
                    ${
                        showAccountOption
                            ? `
                    <label class="flex items-center gap-3 p-3 bg-wabi-surface rounded-lg border border-wabi-border cursor-pointer">
                        <input type="checkbox" id="export-accounts" checked class="w-5 h-5 rounded border-wabi-border text-wabi-primary focus:ring-wabi-primary">
                        <div>
                            <p class="font-medium text-wabi-text-primary">帳戶</p>
                            <p class="text-xs text-wabi-text-secondary">多帳戶設定及餘額</p>
                        </div>
                    </label>
                    `
                            : ''
                    }
                    ${
                        showDebtOption
                            ? `
                    <label class="flex items-center gap-3 p-3 bg-wabi-surface rounded-lg border border-wabi-border cursor-pointer">
                        <input type="checkbox" id="export-debts" checked class="w-5 h-5 rounded border-wabi-border text-wabi-primary focus:ring-wabi-primary">
                        <div>
                            <p class="font-medium text-wabi-text-primary">欠款資料</p>
                            <p class="text-xs text-wabi-text-secondary">聯絡人、頭像及欠款紀錄</p>
                        </div>
                    </label>
                    `
                            : ''
                    }
                    <label class="flex items-center gap-3 p-3 bg-wabi-surface rounded-lg border border-wabi-border cursor-pointer">
                        <input type="checkbox" id="export-categories" checked class="w-5 h-5 rounded border-wabi-border text-wabi-primary focus:ring-wabi-primary">
                        <div>
                            <p class="font-medium text-wabi-text-primary">自訂分類</p>
                            <p class="text-xs text-wabi-text-secondary">自訂分類、排序與隱藏設定</p>
                        </div>
                    </label>
                </div>
                <p class="text-xs text-wabi-text-secondary leading-relaxed mb-5 px-1">
                    <i class="fa-solid fa-circle-info mr-1 text-wabi-primary"></i>所有帳本、預算、週期／分期計畫、群組與系統偏好設定皆會一併完整備份。
                </p>
                <div class="flex space-x-3">
                    <button id="confirm-export-btn" class="flex-1 bg-wabi-primary hover:bg-wabi-primary-hover text-wabi-surface font-bold py-3 rounded-xl transition-colors shadow-sm">
                        <i class="fa-solid fa-download mr-2"></i>匯出
                    </button>
                    <button id="cancel-export-btn" class="px-6 bg-wabi-surface border border-wabi-border hover:bg-wabi-bg text-wabi-text-primary py-3 rounded-xl transition-colors">
                        取消
                    </button>
                </div>
            </div>
        `

        modal.setAttribute('data-route-modal', 'true')
        document.body.appendChild(modal)

        const closeModal = () =>
            closeModalWithAnimation(modal, modal.firstElementChild)

        modal
            .querySelector('#cancel-export-btn')
            .addEventListener('click', closeModal)
        modal.addEventListener('click', e => {
            if (e.target === modal) closeModal()
        })

        modal
            .querySelector('#confirm-export-btn')
            .addEventListener('click', async () => {
                const options = {
                    includeRecords:
                        modal.querySelector('#export-records')?.checked ?? true,
                    includeAccounts:
                        modal.querySelector('#export-accounts')?.checked ??
                        true,
                    includeDebts:
                        modal.querySelector('#export-debts')?.checked ?? true,
                    includeCategories:
                        modal.querySelector('#export-categories')?.checked ??
                        true,
                }

                try {
                    await this.app.dataService.exportData(options)
                    showToast('資料已成功匯出！', 'success')
                    closeModal()
                } catch (error) {
                    console.error('匯出失敗:', error)
                    showToast('資料匯出失敗', 'error')
                }
            })
    }

    /**
     * 顯示「清除與刪除資料」分級選擇彈窗（清空目前帳本 / 清除所有本機資料 / 刪除雲端資料）
     */
    async showDeleteDataModal() {
        document.getElementById('delete-data-modal')?.remove()

        const activeLedger = this.app.ledgerManager?.getActiveLedger?.()
        const ledgerName = activeLedger?.name || '預設帳本'
        const summary =
            (await this.app.dataService
                ?.getLedgerDataSummary?.()
                .catch(() => null)) || {
                records: 0,
                debts: 0,
                groups: 0,
                recurring: 0,
                amortizations: 0,
                total: 0,
            }

        const isCloudSignedIn = !!this.app.syncService?.isSignedIn?.()
        const isSelfHost = !!this.app.syncService?.isSelfHostMode?.()
        const cloudChannelName = isSelfHost ? '自架伺服器' : 'Google Drive'
        const hasAiModel = !!this.app.aiService?.isModelDownloaded?.()

        const summaryParts = []
        if (summary.records > 0) summaryParts.push(`${summary.records} 筆紀錄`)
        if (summary.debts > 0) summaryParts.push(`${summary.debts} 筆欠款`)
        if (summary.groups > 0) summaryParts.push(`${summary.groups} 個群組`)
        if (summary.recurring > 0)
            summaryParts.push(`${summary.recurring} 筆週期`)
        if (summary.amortizations > 0)
            summaryParts.push(`${summary.amortizations} 筆分期`)
        const summaryText =
            summaryParts.length > 0
                ? `目前包含：${summaryParts.join('、')}`
                : '目前此帳本尚無交易紀錄'

        const modal = document.createElement('div')
        modal.id = 'delete-data-modal'
        modal.className =
            'fixed inset-0 bg-black/50 backdrop-blur-[1px] z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in'
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        modal.setAttribute('aria-labelledby', 'delete-data-modal-title')
        modal.innerHTML = `
            <div class="add-modal-sheet bg-wabi-bg border border-wabi-border rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[88vh] flex flex-col shadow-2xl overflow-hidden animate-slide-up">
                <div class="flex items-center justify-between px-5 pt-4 pb-3 border-b border-wabi-border/60 shrink-0">
                    <span id="delete-data-modal-title" class="font-bold text-base text-wabi-expense flex items-center gap-2">
                        <span class="size-7 rounded-lg bg-wabi-expense/15 text-wabi-expense flex items-center justify-center text-sm"><i class="fa-solid fa-trash-can"></i></span>
                        <span>清除與刪除資料</span>
                    </span>
                    <button type="button" id="close-delete-data-modal-x" class="size-8 flex items-center justify-center rounded-full text-wabi-text-secondary hover:text-wabi-primary hover:bg-wabi-surface transition-colors" aria-label="關閉刪除資料視窗">
                        <i class="fa-solid fa-xmark text-lg"></i>
                    </button>
                </div>

                <div class="p-4 overflow-y-auto space-y-3.5 flex-1">
                    <!-- 建議先備份提示 -->
                    <div class="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center justify-between gap-3">
                        <div class="flex items-start gap-2 min-w-0">
                            <i class="fa-solid fa-shield-halved text-amber-600 mt-0.5 shrink-0"></i>
                            <p class="text-xs text-amber-800 dark:text-amber-200 leading-relaxed">刪除操作無法復原，建議先匯出一份 JSON 備份檔案。</p>
                        </div>
                        <button type="button" id="delete-modal-export-first-btn" class="px-2.5 py-1.5 text-xs font-semibold bg-wabi-surface border border-amber-500/40 text-amber-700 dark:text-amber-300 rounded-lg hover:bg-amber-500/10 transition-colors shrink-0 whitespace-nowrap">
                            先匯出備份
                        </button>
                    </div>

                    <!-- 選項 1：清空目前帳本 -->
                    <div class="p-4 bg-wabi-surface border border-wabi-border rounded-xl space-y-2.5">
                        <div class="flex items-start gap-3">
                            <div class="size-9 rounded-lg bg-amber-500/15 text-amber-600 flex items-center justify-center shrink-0 mt-0.5">
                                <i class="fa-solid fa-broom"></i>
                            </div>
                            <div class="flex-1 min-w-0">
                                <p class="font-bold text-sm text-wabi-text-primary">清空目前帳本資料</p>
                                <p class="text-xs text-wabi-text-secondary mt-0.5 leading-relaxed">
                                    刪除「${escapeHTML(ledgerName)}」內所有收支紀錄、欠款、群組、週期交易與分期計畫；保留帳本、帳戶、聯絡人、分類與偏好設定。
                                </p>
                                <p class="text-[11px] text-wabi-text-secondary/80 mt-1">${escapeHTML(summaryText)}</p>
                            </div>
                        </div>
                        <button type="button" id="clear-current-ledger-btn" class="w-full py-2 text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg transition-colors">
                            清空「${escapeHTML(ledgerName)}」資料
                        </button>
                    </div>

                    <!-- 選項 2：清除所有本機資料（恢復原廠設定） -->
                    <div class="p-4 bg-wabi-surface border border-wabi-expense/35 rounded-xl space-y-2.5">
                        <div class="flex items-start gap-3">
                            <div class="size-9 rounded-lg bg-wabi-expense/15 text-wabi-expense flex items-center justify-center shrink-0 mt-0.5">
                                <i class="fa-solid fa-triangle-exclamation"></i>
                            </div>
                            <div class="flex-1 min-w-0">
                                <p class="font-bold text-sm text-wabi-expense">清除所有本機資料（恢復原廠設定）</p>
                                <p class="text-xs text-wabi-text-secondary mt-0.5 leading-relaxed">
                                    永久刪除本裝置上所有帳本、紀錄、帳戶、欠款、聯絡人、分類、預算、附件、主題與擴充功能，並自動登出雲端同步。
                                </p>
                            </div>
                        </div>
                        ${
                            hasAiModel
                                ? `
                        <label class="flex items-center gap-2 pt-1 text-xs text-wabi-text-secondary cursor-pointer">
                            <input type="checkbox" id="delete-ai-model-checkbox" checked class="w-4 h-4 rounded border-wabi-border text-wabi-expense focus:ring-wabi-expense">
                            <span>同時刪除已下載的離線 AI 模型檔（釋放裝置空間）</span>
                        </label>
                        `
                                : ''
                        }
                        <button type="button" id="reset-all-local-data-btn" class="w-full py-2 text-xs font-bold text-white bg-wabi-expense hover:opacity-90 rounded-lg transition-opacity">
                            清除所有本機資料
                        </button>
                    </div>

                    <!-- 選項 3：刪除雲端備份與同步資料 -->
                    <div class="p-4 bg-wabi-surface border border-wabi-border rounded-xl space-y-2.5 ${isCloudSignedIn ? '' : 'opacity-65'}">
                        <div class="flex items-start gap-3">
                            <div class="relative size-9 rounded-lg bg-wabi-primary/10 text-wabi-primary flex items-center justify-center shrink-0 mt-0.5">
                                <i class="fa-solid fa-cloud" aria-hidden="true"></i>
                                <span class="absolute -bottom-0.5 -right-0.5 size-4 rounded-full bg-wabi-expense text-white ring-2 ring-wabi-surface flex items-center justify-center" aria-hidden="true">
                                    <i class="fa-solid fa-xmark text-[9px]"></i>
                                </span>
                            </div>
                            <div class="flex-1 min-w-0">
                                <p class="font-bold text-sm text-wabi-text-primary">刪除雲端備份與同步資料</p>
                                <p class="text-xs text-wabi-text-secondary mt-0.5 leading-relaxed">
                                    ${
                                        isCloudSignedIn
                                            ? `刪除您目前連結的 ${escapeHTML(cloudChannelName)} 中所有個人備份檔與同步日誌（不影響本機資料；共用帳本請至帳本管理個別處理）。`
                                            : '目前未登入 Google Drive 或自架伺服器，無雲端資料可刪除。'
                                    }
                                </p>
                            </div>
                        </div>
                        ${
                            isCloudSignedIn
                                ? `
                        <label class="flex items-center gap-2 pt-1 text-xs text-wabi-text-secondary cursor-pointer">
                            <input type="checkbox" id="delete-cloud-signout-checkbox" checked class="w-4 h-4 rounded border-wabi-border text-wabi-expense focus:ring-wabi-expense">
                            <span>刪除後同步登出雲端帳號（避免自動同步立即重新上傳）</span>
                        </label>
                        <button type="button" id="delete-cloud-data-btn" class="w-full py-2 text-xs font-bold text-wabi-expense bg-wabi-expense/10 hover:bg-wabi-expense/20 border border-wabi-expense/30 rounded-lg transition-colors">
                            刪除 ${escapeHTML(cloudChannelName)} 雲端資料
                        </button>
                        `
                                : `
                        <button type="button" id="delete-cloud-data-btn" disabled class="w-full py-2 text-xs font-medium text-wabi-text-secondary bg-wabi-bg border border-wabi-border rounded-lg cursor-not-allowed">
                            尚未登入雲端同步
                        </button>
                        `
                        }
                    </div>
                </div>

                <div class="modal-safe-bottom px-5 py-3.5 border-t border-wabi-border/60 bg-wabi-bg shrink-0">
                    <button type="button" id="close-delete-data-modal-btn" class="w-full py-2.5 bg-wabi-surface border border-wabi-border text-wabi-text-primary font-medium text-sm rounded-xl hover:bg-wabi-border/40 transition-colors">
                        關閉
                    </button>
                </div>
            </div>
        `

        modal.setAttribute('data-route-modal', 'true')
        document.body.appendChild(modal)

        const onEscape = e => {
            if (e.key === 'Escape') closeModal()
        }
        document.addEventListener('keydown', onEscape)
        modal._routeCleanup = () => {
            document.removeEventListener('keydown', onEscape)
        }

        const closeModal = onComplete => {
            document.removeEventListener('keydown', onEscape)
            closeModalWithAnimation(modal, modal.firstElementChild, onComplete)
        }

        modal
            .querySelector('#close-delete-data-modal-x')
            .addEventListener('click', () => closeModal())
        modal
            .querySelector('#close-delete-data-modal-btn')
            .addEventListener('click', () => closeModal())
        modal.addEventListener('click', e => {
            if (e.target === modal) closeModal()
        })

        // 快捷：先匯出備份
        modal
            .querySelector('#delete-modal-export-first-btn')
            ?.addEventListener('click', () => {
                closeModal(() => {
                    this.showExportOptionsModal()
                })
            })

        // 動作 1：清空目前帳本資料
        modal
            .querySelector('#clear-current-ledger-btn')
            ?.addEventListener('click', () => {
                this.showConfirmModal(
                    `確定要清空帳本「${ledgerName}」的所有交易資料嗎？（${summaryText}）此操作無法復原。`,
                    async () => {
                        try {
                            await this.app.dataService.clearLedgerData()
                            await this.app.reloadAppData?.()
                            try {
                                const { updateAndroidWidget } = await import(
                                    '../widgetHelper.js'
                                )
                                await updateAndroidWidget(
                                    this.app.dataService,
                                    this.app.budgetManager
                                )
                            } catch (_) {}
                            closeModal()
                            showToast(`已清空「${ledgerName}」的交易資料`, 'success')
                        } catch (error) {
                            console.error('清空帳本資料失敗:', error)
                            showToast('清空帳本資料失敗', 'error')
                        }
                    }
                )
            })

        // 動作 2：清除所有本機資料（恢復原廠設定，需輸入「刪除」二次確認）
        modal
            .querySelector('#reset-all-local-data-btn')
            ?.addEventListener('click', () => {
                const deleteAiModel =
                    modal.querySelector('#delete-ai-model-checkbox')?.checked ??
                    false
                this.showTypedDangerConfirmModal({
                    title: '確定要清除所有本機資料？',
                    message:
                        '這將永久刪除本裝置上所有的帳本、收支紀錄、帳戶、欠款、聯絡人、分類、預算、附件、外觀主題與擴充功能，並登出雲端同步。此操作無法復原。',
                    confirmWord: '刪除',
                    confirmButtonText: '永久清除所有本機資料',
                    onConfirm: async () => {
                        const progress = showProgressModal(
                            '清除本機資料',
                            '正在清理資料...'
                        )
                        try {
                            if (this.app.syncService?.isSignedIn?.()) {
                                progress.update(20, '正在登出雲端同步...')
                                await this.app.syncService.signOut()
                            }
                            if (
                                deleteAiModel &&
                                typeof this.app.aiService?.deleteModel ===
                                    'function'
                            ) {
                                progress.update(45, '正在刪除離線 AI 模型...')
                                await this.app.aiService
                                    .deleteModel()
                                    .catch(() => {})
                            }
                            progress.update(70, '正在清空本機資料庫...')
                            await this.app.dataService.clearAllLocalData()
                            if (this.app.quickSelectManager) {
                                this.app.quickSelectManager.records = []
                            }
                            try {
                                const { updateAndroidWidget } = await import(
                                    '../widgetHelper.js'
                                )
                                await updateAndroidWidget(
                                    this.app.dataService,
                                    this.app.budgetManager
                                )
                            } catch (_) {}
                            progress.update(100, '所有本機資料已清除！')
                            closeModal()
                            setTimeout(() => {
                                progress.close(() => {
                                    showToast(
                                        '已清除所有本機資料，正在重新啟動...',
                                        'success'
                                    )
                                    window.location.hash = '#home'
                                    setTimeout(
                                        () => window.location.reload(),
                                        300
                                    )
                                })
                            }, 350)
                        } catch (error) {
                            progress.close()
                            console.error('清除本機資料失敗:', error)
                            showToast(
                                '清除本機資料失敗：' +
                                    (error?.message || '未知錯誤'),
                                'error'
                            )
                        }
                    },
                })
            })

        // 動作 3：刪除雲端備份與同步資料（需輸入「刪除」二次確認）
        if (isCloudSignedIn) {
            modal
                .querySelector('#delete-cloud-data-btn')
                ?.addEventListener('click', () => {
                    const shouldSignOut =
                        modal.querySelector('#delete-cloud-signout-checkbox')
                            ?.checked ?? true
                    this.showTypedDangerConfirmModal({
                        title: `確定要刪除 ${cloudChannelName} 雲端資料？`,
                        message: `這將永久刪除您在 ${cloudChannelName} 上的所有個人備份與同步日誌（不影響本機資料）。此操作無法復原。`,
                        confirmWord: '刪除',
                        confirmButtonText: '永久刪除雲端資料',
                        onConfirm: async () => {
                            const progress = showProgressModal(
                                '刪除雲端資料',
                                `正在清除 ${cloudChannelName} 上的備份與同步資料...`
                            )
                            try {
                                progress.update(40, '正在刪除雲端檔案...')
                                const res =
                                    await this.app.syncService.deleteAllCloudData()
                                if (shouldSignOut) {
                                    progress.update(80, '正在登出雲端帳號...')
                                    await this.app.syncService.signOut()
                                }
                                progress.update(100, '雲端資料已刪除！')
                                const countLabel =
                                    res?.provider === 'gdrive'
                                        ? `共刪除 ${res.deletedFiles || 0} 個雲端檔案`
                                        : `已清除 ${res?.deletedBackups || 0} 份雲端備份與同步日誌`
                                closeModal()
                                setTimeout(() => {
                                    progress.close(() => {
                                        showToast(
                                            `雲端資料已刪除（${countLabel}）`,
                                            'success'
                                        )
                                    })
                                }, 300)
                            } catch (error) {
                                progress.close()
                                console.error('刪除雲端資料失敗:', error)
                                showToast(
                                    '刪除雲端資料失敗：' +
                                        (error?.message || '未知錯誤'),
                                    'error'
                                )
                            }
                        },
                    })
                })
        }
    }

    /**
     * 高風險不可逆刪除二次確認彈窗（需輸入指定確認詞才解鎖確定按鈕）
     */
    showTypedDangerConfirmModal({
        title,
        message,
        confirmWord = '刪除',
        confirmButtonText = '確定刪除',
        onConfirm,
    }) {
        document.getElementById('typed-danger-confirm-modal')?.remove()
        const modal = document.createElement('div')
        modal.id = 'typed-danger-confirm-modal'
        modal.setAttribute('data-route-modal', 'true')
        modal.className =
            'fixed inset-0 bg-black/60 backdrop-blur-[2px] z-[70] flex items-center justify-center p-4 animate-fade-in'
        modal.setAttribute('role', 'dialog')
        modal.setAttribute('aria-modal', 'true')
        modal.innerHTML = `
            <div class="bg-wabi-bg border border-wabi-border rounded-2xl max-w-sm w-full p-6 shadow-2xl animate-modal-pop">
                <div class="size-12 bg-wabi-expense/15 rounded-full flex items-center justify-center mx-auto mb-3">
                    <i class="fa-solid fa-triangle-exclamation text-2xl text-wabi-expense"></i>
                </div>
                <h3 class="text-lg font-bold text-wabi-expense text-center mb-2">${escapeHTML(title)}</h3>
                <p class="text-xs text-wabi-text-secondary leading-relaxed text-center mb-4">${escapeHTML(message)}</p>
                <div class="mb-5">
                    <label for="danger-confirm-input" class="block text-xs font-medium text-wabi-text-primary mb-1.5">
                        請輸入「<strong class="text-wabi-expense">${escapeHTML(confirmWord)}</strong>」以確認操作
                    </label>
                    <input type="text" id="danger-confirm-input" autocomplete="off" placeholder="輸入 ${escapeHTML(confirmWord)}"
                        class="w-full px-3 py-2.5 bg-wabi-surface border border-wabi-border rounded-xl text-sm text-wabi-text-primary focus:outline-none focus:border-wabi-expense">
                </div>
                <div class="flex gap-3">
                    <button type="button" id="danger-confirm-cancel" class="px-5 py-2.5 bg-wabi-surface border border-wabi-border hover:bg-wabi-bg text-wabi-text-primary text-sm font-medium rounded-xl transition-colors">
                        取消
                    </button>
                    <button type="button" id="danger-confirm-ok" disabled class="flex-1 py-2.5 bg-wabi-expense text-white text-sm font-bold rounded-xl opacity-40 cursor-not-allowed transition-opacity">
                        ${escapeHTML(confirmButtonText)}
                    </button>
                </div>
            </div>
        `
        document.body.appendChild(modal)

        const input = modal.querySelector('#danger-confirm-input')
        const okBtn = modal.querySelector('#danger-confirm-ok')
        const closeModal = () =>
            closeModalWithAnimation(modal, modal.firstElementChild)

        const isMatched = () => {
            const val = (input?.value || '').trim()
            return val === confirmWord || val.toUpperCase() === 'DELETE'
        }

        const updateOkState = () => {
            const matched = isMatched()
            okBtn.disabled = !matched
            okBtn.classList.toggle('opacity-40', !matched)
            okBtn.classList.toggle('cursor-not-allowed', !matched)
        }

        input?.addEventListener('input', updateOkState)
        modal
            .querySelector('#danger-confirm-cancel')
            ?.addEventListener('click', closeModal)
        modal.addEventListener('click', e => {
            if (e.target === modal) closeModal()
        })
        okBtn?.addEventListener('click', () => {
            if (!isMatched()) return
            closeModal()
            onConfirm()
        })
        setTimeout(() => input?.focus(), 80)
    }

    async checkForUpdates() {
        if (!('serviceWorker' in navigator)) {
            showToast('瀏覽器不支援自動更新', 'warning')
            return
        }
        const registration = await navigator.serviceWorker.getRegistration()
        if (!registration) {
            showToast('Service Worker 未註冊', 'error')
            return
        }

        showToast('正在檢查更新...')
        await registration.update()

        if (registration.waiting) {
            this.showUpdateAvailable(registration)
        } else if (registration.installing) {
            const installingWorker = registration.installing
            showToast('發現新版本，正在背景下載...', 'info')
            installingWorker.addEventListener('statechange', () => {
                if (
                    installingWorker.state === 'installed' &&
                    navigator.serviceWorker.controller
                ) {
                    this.showUpdateAvailable(registration)
                }
            })
        } else {
            showToast('已是最新版本！', 'success')
        }
    }

    async forceUpdate() {
        this.showConfirmModal(
            '確定要強制更新嗎？這將會清除所有快取資料並重新載入 App。',
            async () => {
                showToast('強制更新中...')
                try {
                    if ('serviceWorker' in navigator) {
                        const registrations = await navigator.serviceWorker.getRegistrations()
                        for (const registration of registrations) {
                            await registration.unregister()
                        }
                    }
                    const keys = await caches.keys()
                    await Promise.all(keys.map(key => caches.delete(key)))
                    window.location.reload(true)
                } catch (error) {
                    console.error('強制更新失敗:', error)
                    showToast('強制更新失敗', 'error')
                }
            }
        )
    }

    showConfirmModal(message, onConfirm) {
        const modal = document.createElement('div')
        modal.className =
            'fixed inset-0 bg-black bg-opacity-50 z-[60] flex items-center justify-center p-4 backdrop-blur-[2px]'
        modal.innerHTML = `
            <div class="bg-wabi-bg rounded-lg max-w-sm w-full p-6 text-center shadow-xl">
                <div class="size-12 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                    <i class="fa-solid fa-triangle-exclamation text-2xl text-wabi-expense"></i>
                </div>
                <h3 class="text-xl font-bold text-wabi-expense mb-2">確認操作</h3>
                <p class="text-wabi-text-primary font-medium mb-6">${escapeHTML(message)}</p>
                <div class="flex space-x-3">
                    <button id="settings-confirm-ok" class="flex-1 bg-wabi-expense hover:bg-red-600 text-wabi-surface font-bold py-3 rounded-lg transition-colors shadow-sm">
                        確定
                    </button>
                    <button id="settings-confirm-cancel" class="px-6 bg-wabi-surface border border-wabi-border hover:bg-wabi-bg text-wabi-text-primary py-3 rounded-lg transition-colors">
                        取消
                    </button>
                </div>
            </div>
        `
        document.body.appendChild(modal)

        modal
            .querySelector('#settings-confirm-cancel')
            .addEventListener('click', () => modal.remove())
        modal
            .querySelector('#settings-confirm-ok')
            .addEventListener('click', () => {
                modal.remove()
                onConfirm()
            })
    }

    showAlertModal(
        title,
        message,
        icon = 'fa-solid fa-circle-info',
        iconColor = 'text-wabi-primary'
    ) {
        const safeIcon = getSafeIconClass(icon, 'fa-solid fa-circle-info')
        const safeIconColor =
            typeof iconColor === 'string' &&
            /^text-[a-z0-9-]+(?:\/[0-9]+)?$/.test(iconColor.trim())
                ? iconColor.trim()
                : 'text-wabi-primary'
        const modal = document.createElement('div')
        modal.className =
            'fixed inset-0 bg-black bg-opacity-50 z-[60] flex items-center justify-center p-4 backdrop-blur-[2px]'
        modal.innerHTML = `
            <div class="bg-wabi-bg rounded-lg max-w-sm w-full p-6 text-center shadow-xl">
                <div class="size-12 bg-wabi-bg rounded-full flex items-center justify-center mx-auto mb-4">
                    <i class="${safeIcon} text-2xl ${safeIconColor}"></i>
                </div>
                <h3 class="text-xl font-bold text-wabi-primary mb-2">${escapeHTML(title)}</h3>
                <p class="text-wabi-text-primary font-medium mb-6">${escapeHTML(message)}</p>
                <button id="settings-alert-ok" class="w-full bg-wabi-primary hover:bg-wabi-primary-hover text-wabi-surface font-bold py-3 rounded-lg transition-colors shadow-sm">
                    我知道了
                </button>
            </div>
        `
        document.body.appendChild(modal)

        modal
            .querySelector('#settings-alert-ok')
            .addEventListener('click', () => modal.remove())
    }

    showInputModal(title, message, defaultValue, onConfirm) {
        return openInputModal(title, message, defaultValue, onConfirm, {
            inputId: 'settings-input-value',
            okId: 'settings-input-ok',
            cancelId: 'settings-input-cancel',
            placeholder: '例如: /ABC1234',
        })
    }

    showUpdateAvailable(registration) {
        const toast = document.getElementById('toast')
        if (!toast) return
        if (toast._hideTimeout) {
            clearTimeout(toast._hideTimeout)
            toast._hideTimeout = null
        }
        if (toast._resetTimeout) {
            clearTimeout(toast._resetTimeout)
            toast._resetTimeout = null
        }
        toast.innerHTML = `
            <span>發現新版本！</span>
            <button id="update-now-btn" class="ml-4 font-bold underline">立即更新</button>
        `
        toast.className =
            'fixed top-5 left-1/2 -translate-x-1/2 px-6 py-3 rounded-lg shadow-lg opacity-0 pointer-events-none z-[100] text-sm font-medium toast-info toast-show'

        document
            .getElementById('update-now-btn')
            .addEventListener('click', () => {
                if (registration.waiting) {
                    registration.waiting.postMessage({ type: 'SKIP_WAITING' })
                }
                toast.classList.replace('toast-show', 'toast-hide')
                // reset toast inner HTML and classes for subsequent uses
                toast._resetTimeout = setTimeout(() => {
                    toast._resetTimeout = null
                    toast.innerHTML = '<span id="toast-message"></span>'
                    toast.className =
                        'fixed top-5 left-1/2 -translate-x-1/2 px-6 py-3 rounded-lg shadow-lg opacity-0 pointer-events-none z-50 text-sm font-medium'
                }, 300)
            })
    }

    async handleAdvancedModeActivation() {
        const accounts = await this.app.dataService.getAccounts()
        let defaultAccount

        if (accounts.length === 0) {
            console.log('No accounts found, creating a default account.')
            const newAccount = {
                name: '現金',
                balance: 0,
                type: 'cash',
                icon: 'fa-solid fa-money-bill-wave',
                color: 'bg-green-500',
            }
            const newAccountId =
                await this.app.dataService.addAccount(newAccount)
            defaultAccount = await this.app.dataService.getAccount(newAccountId)
            showToast('已建立預設「現金」帳戶')
        } else {
            defaultAccount = accounts[0]
        }

        if (!defaultAccount) {
            console.error('Failed to get or create a default account.')
            return
        }

        const allRecords = await this.app.dataService.getRecords()
        const recordsToUpdate = allRecords.filter(
            r => r.accountId === undefined
        )

        if (recordsToUpdate.length > 0) {
            console.log(
                `Migrating ${recordsToUpdate.length} records to default account...`
            )
            for (const record of recordsToUpdate) {
                await this.app.dataService.updateRecord(record.id, {
                    ...record,
                    accountId: defaultAccount.id,
                })
            }
            console.log('Record migration complete.')
            showToast(`${recordsToUpdate.length} 筆舊紀錄已歸入預設帳戶`)
        }
    }

    showAIDownloadModal(toggleElement) {
        const aiService = this.app.aiService
        let activeQuant = aiService.getQuantization()
        const hasUpdate = aiService.hasModelUpdate(activeQuant)
        const isCurrentDownloaded = aiService.isModelDownloaded(activeQuant)

        const getQuantBadge = quant => {
            const downloaded = aiService.isModelDownloaded(quant)
            const isActive = (quant === activeQuant)
            if (isActive) {
                return '<span class="text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-md flex items-center gap-1"><i class="fa-solid fa-circle-check text-[10px]"></i> 使用中</span>'
            }
            if (downloaded) {
                return '<span class="text-xs font-bold text-slate-600 dark:text-slate-400 bg-slate-500/10 border border-slate-500/20 px-2 py-0.5 rounded-md">已下載</span>'
            }
            return ''
        }

        const modal = document.createElement('div')
        modal.setAttribute('data-route-modal', 'true')
        modal.className = 'fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in'
        modal.innerHTML = `
            <div class="bg-wabi-surface rounded-3xl p-6 max-w-md w-full border border-wabi-border shadow-2xl space-y-5 relative animate-modal-pop">
                <div class="flex items-center justify-between border-b border-wabi-border/60 pb-3">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-xl bg-wabi-accent/20 text-wabi-primary flex items-center justify-center text-xl shrink-0">
                            <i class="fa-solid fa-microchip"></i>
                        </div>
                        <div>
                            <h3 class="text-lg font-bold text-wabi-text-primary">${hasUpdate ? '更新 AI 離線記帳模型' : (isCurrentDownloaded ? '管理 AI 離線模型' : '下載 AI 離線記帳模型')}</h3>
                            <p class="text-xs text-wabi-text-secondary">使用端側輕量化 LLM，無須連網保障隱私</p>
                        </div>
                    </div>
                    <button id="close-ai-download-modal-btn" class="text-wabi-text-secondary hover:text-wabi-text-primary p-1 text-lg shrink-0 cursor-pointer" title="關閉">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>

                ${hasUpdate ? `
                    <div class="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                        <i class="fa-solid fa-cloud-arrow-down text-amber-500 text-sm shrink-0"></i>
                        <div>發現新版本模型！點擊下方按鈕即可重新下載並更新至最新版。</div>
                    </div>
                ` : ''}

                <div class="text-sm text-wabi-text-primary space-y-2">
                    <p>開啟此功能需下載離線 AI 模型檔至您的裝置中。請選擇適合您的量化版本：</p>
                    <div class="space-y-2 pt-1" id="quant-options">
                        <label class="flex items-center justify-between p-3 rounded-xl border border-wabi-border hover:bg-wabi-bg/50 cursor-pointer transition-colors">
                            <div class="flex items-center gap-3">
                                <input type="radio" name="quant-choice" value="q4_0" ${activeQuant === 'q4_0' ? 'checked' : ''} class="text-wabi-primary focus:ring-wabi-primary">
                                <div>
                                    <p class="font-bold text-sm text-wabi-text-primary">Q4_0 量化版 (推薦)</p>
                                    <p class="text-xs text-wabi-text-secondary">推論極快、低記憶體消耗</p>
                                </div>
                            </div>
                            <div class="flex items-center gap-2">
                                <span id="badge-q4_0">${getQuantBadge('q4_0')}</span>
                                <span class="text-xs font-bold text-wabi-primary bg-wabi-primary/10 px-2 py-1 rounded-md">~35.2 MB</span>
                            </div>
                        </label>

                        <label class="flex items-center justify-between p-3 rounded-xl border border-wabi-border hover:bg-wabi-bg/50 cursor-pointer transition-colors">
                            <div class="flex items-center gap-3">
                                <input type="radio" name="quant-choice" value="q8_0" ${activeQuant === 'q8_0' ? 'checked' : ''} class="text-wabi-primary focus:ring-wabi-primary">
                                <div>
                                    <p class="font-bold text-sm text-wabi-text-primary">Q8_0 量化版</p>
                                    <p class="text-xs text-wabi-text-secondary">高精確度、對複雜語意理解佳</p>
                                </div>
                            </div>
                            <div class="flex items-center gap-2">
                                <span id="badge-q8_0">${getQuantBadge('q8_0')}</span>
                                <span class="text-xs font-bold text-wabi-primary bg-wabi-primary/10 px-2 py-1 rounded-md">~65.4 MB</span>
                            </div>
                        </label>

                        <label class="flex items-center justify-between p-3 rounded-xl border border-wabi-border hover:bg-wabi-bg/50 cursor-pointer transition-colors">
                            <div class="flex items-center gap-3">
                                <input type="radio" name="quant-choice" value="fp16" ${activeQuant === 'fp16' ? 'checked' : ''} class="text-wabi-primary focus:ring-wabi-primary">
                                <div>
                                    <p class="font-bold text-sm text-wabi-text-primary">FP16 全精度版</p>
                                    <p class="text-xs text-wabi-text-secondary">無損耗原生浮點精度</p>
                                </div>
                            </div>
                            <div class="flex items-center gap-2">
                                <span id="badge-fp16">${getQuantBadge('fp16')}</span>
                                <span class="text-xs font-bold text-wabi-primary bg-wabi-primary/10 px-2 py-1 rounded-md">~116.2 MB</span>
                            </div>
                        </label>
                    </div>
                </div>

                <!-- Download Progress Container -->
                <div id="ai-download-progress-box" class="hidden space-y-2 bg-wabi-bg/60 p-4 rounded-xl border border-wabi-border/60">
                    <div class="flex justify-between text-xs font-bold text-wabi-text-primary">
                        <span id="ai-download-status-text">正在下載模型檔案...</span>
                        <span id="ai-download-percent-text">0%</span>
                    </div>
                    <div class="w-full h-3 bg-wabi-border/60 rounded-full overflow-hidden">
                        <div id="ai-download-bar" class="h-full bg-wabi-primary transition-all duration-150" style="width: 0%"></div>
                    </div>
                    <p id="ai-download-size-text" class="text-xs text-right text-wabi-text-secondary">0.0 MB / 35.2 MB</p>
                </div>

                <div class="flex gap-3 pt-2">
                    <button id="cancel-ai-download-btn" class="flex-1 py-2.5 rounded-xl border border-wabi-border text-wabi-text-secondary font-bold text-sm hover:bg-wabi-bg transition-colors cursor-pointer">
                        取消
                    </button>
                    <button id="start-ai-download-btn" class="flex-1 py-2.5 rounded-xl bg-wabi-primary text-wabi-surface font-bold text-sm hover:opacity-90 transition-all cursor-pointer">
                        <i class="fa-solid fa-download mr-1"></i> 開始下載
                    </button>
                </div>
                <div id="re-download-container" class="hidden text-center pt-1">
                    <button id="re-download-btn" class="text-xs text-wabi-text-secondary hover:text-wabi-primary underline cursor-pointer transition-colors">
                        檔案損壞或需要重下載？點此重新下載
                    </button>
                </div>
            </div>
        `
        document.body.appendChild(modal)

        const cancelBtn = modal.querySelector('#cancel-ai-download-btn')
        const closeXBtn = modal.querySelector('#close-ai-download-modal-btn')
        const startBtn = modal.querySelector('#start-ai-download-btn')
        const reDownloadContainer = modal.querySelector('#re-download-container')
        const reDownloadBtn = modal.querySelector('#re-download-btn')
        const progressBox = modal.querySelector('#ai-download-progress-box')
        const percentText = modal.querySelector('#ai-download-percent-text')
        const bar = modal.querySelector('#ai-download-bar')
        const sizeText = modal.querySelector('#ai-download-size-text')
        const quantOptions = modal.querySelector('#quant-options')

        const refreshQuantBadges = () => {
            ['q4_0', 'q8_0', 'fp16'].forEach(q => {
                const el = modal.querySelector(`#badge-${q}`)
                if (el) el.innerHTML = getQuantBadge(q)
            })
        }

        const updateBtnState = selectedQuant => {
            const downloaded = aiService.isModelDownloaded(selectedQuant)
            const modelUpdate = aiService.hasModelUpdate(selectedQuant)
            const isActive = (selectedQuant === activeQuant)

            if (modelUpdate) {
                startBtn.disabled = false
                startBtn.className = 'flex-1 py-2.5 rounded-xl bg-amber-500 text-white font-bold text-sm hover:bg-amber-600 transition-all cursor-pointer shadow-md'
                startBtn.innerHTML = '<i class="fa-solid fa-cloud-arrow-down mr-1"></i> 下載更新模型'
                if (reDownloadContainer) reDownloadContainer.classList.add('hidden')
            } else if (!downloaded) {
                startBtn.disabled = false
                startBtn.className = 'flex-1 py-2.5 rounded-xl bg-wabi-primary text-wabi-surface font-bold text-sm hover:opacity-90 transition-all cursor-pointer shadow-md'
                startBtn.innerHTML = '<i class="fa-solid fa-download mr-1"></i> 開始下載'
                if (reDownloadContainer) reDownloadContainer.classList.add('hidden')
            } else if (isActive) {
                // 已下載 且 目前作用中 (無法重複切換 -> disabled、變淡、打勾標示)
                startBtn.disabled = true
                startBtn.className = 'flex-1 py-2.5 rounded-xl bg-wabi-primary/10 text-wabi-primary/50 font-bold text-sm cursor-not-allowed border border-wabi-primary/20 opacity-60 transition-all flex items-center justify-center gap-1.5'
                startBtn.innerHTML = '<i class="fa-solid fa-circle-check text-emerald-500 text-base"></i> 目前使用中'
                if (reDownloadContainer) reDownloadContainer.classList.remove('hidden')
            } else {
                // 已下載 且 非作用中 (可點擊切換)
                startBtn.disabled = false
                startBtn.className = 'flex-1 py-2.5 rounded-xl bg-wabi-primary text-wabi-surface font-bold text-sm hover:opacity-90 transition-all cursor-pointer shadow-md flex items-center justify-center gap-1.5'
                startBtn.innerHTML = '<i class="fa-solid fa-right-left mr-1"></i> 切換使用此模型'
                if (reDownloadContainer) reDownloadContainer.classList.remove('hidden')
            }
        }

        updateBtnState(activeQuant)

        // 開啟彈窗時即時連線比對 Hash，若 Hugging Face 有新版本立即提示
        if (isCurrentDownloaded) {
            aiService.checkForModelUpdate(activeQuant, { force: true }).then(res => {
                if (res && res.hasUpdate) {
                    const currentSelected = modal.querySelector('input[name="quant-choice"]:checked')?.value || activeQuant
                    updateBtnState(currentSelected)
                    const headerTitle = modal.querySelector('h3')
                    if (headerTitle) headerTitle.textContent = '更新 AI 離線記帳模型'
                    let updateNotice = modal.querySelector('#ai-update-notice-banner')
                    if (!updateNotice) {
                        updateNotice = document.createElement('div')
                        updateNotice.id = 'ai-update-notice-banner'
                        updateNotice.className = 'p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2'
                        updateNotice.innerHTML = `
                            <i class="fa-solid fa-cloud-arrow-down text-amber-500 text-sm shrink-0"></i>
                            <div>發現新版本模型！比對伺服器版本有更新，點擊下方按鈕即可重新下載並更新至最新版。</div>
                        `
                        const quantDesc = modal.querySelector('.text-sm.text-wabi-text-primary')
                        if (quantDesc && quantDesc.parentNode) {
                            quantDesc.parentNode.insertBefore(updateNotice, quantDesc)
                        }
                    }
                    const updateTagEl = document.getElementById('ai-model-update-tag')
                    if (updateTagEl) updateTagEl.classList.remove('hidden')
                }
            }).catch(() => {})
        }

        quantOptions.querySelectorAll('input[name="quant-choice"]').forEach(radio => {
            radio.addEventListener('change', e => {
                const selected = e.target.value
                updateBtnState(selected)
                if (aiService.isModelDownloaded(selected)) {
                    aiService.checkForModelUpdate(selected, { force: true }).then(res => {
                        if (res && res.hasUpdate) {
                            updateBtnState(selected)
                        }
                    }).catch(() => {})
                }
            })
        })

        const closeModal = () => {
            const card = modal.querySelector('.animate-modal-pop')
            if (card) {
                card.classList.remove('animate-modal-pop')
                card.classList.add('animate-modal-pop-down')
            }
            modal.classList.add('animate-fade-out')

            setTimeout(() => {
                modal.remove()
                if (toggleElement && !aiService.isExperimentalEnabled()) {
                    toggleElement.checked = false
                }
            }, 180)
        }

        cancelBtn.addEventListener('click', closeModal)
        if (closeXBtn) closeXBtn.addEventListener('click', closeModal)
        modal.addEventListener('click', e => {
            if (e.target === modal) closeModal()
        })

        const executeModelDownload = async selectedQuant => {
            startBtn.disabled = true
            cancelBtn.disabled = true
            if (reDownloadBtn) reDownloadBtn.disabled = true
            if (reDownloadContainer) reDownloadContainer.classList.add('hidden')
            quantOptions.classList.add('pointer-events-none', 'opacity-60')
            progressBox.classList.remove('hidden')

            try {
                await aiService.downloadModel(selectedQuant, ({ loadedBytes, totalBytes, percent }) => {
                    const loadedMB = (loadedBytes / (1024 * 1024)).toFixed(1)
                    const totalMB = (totalBytes / (1024 * 1024)).toFixed(1)
                    bar.style.width = `${percent}%`
                    percentText.textContent = `${percent}%`
                    sizeText.textContent = `${loadedMB} MB / ${totalMB} MB`
                })

                aiService.setQuantization(selectedQuant)
                activeQuant = selectedQuant
                aiService.setExperimentalEnabled(true)
                if (toggleElement) toggleElement.checked = true
                if (this.app.updateNavAddIcon) this.app.updateNavAddIcon()

                const badgeTextEl = document.getElementById('ai-model-badge-text')
                const updateTagEl = document.getElementById('ai-model-update-tag')
                if (badgeTextEl) badgeTextEl.textContent = selectedQuant.toUpperCase()
                if (updateTagEl) updateTagEl.classList.add('hidden')

                showToast('AI 離線記帳模型下載成功！已啟用 AI 功能', 'success')
                modal.remove()
            } catch (err) {
                console.error('模型下載失敗:', err);
                showToast('模型下載失敗: ' + err.message, 'error')
                closeModal()
            }
        }

        startBtn.addEventListener('click', async () => {
            const selectedRadio = modal.querySelector('input[name="quant-choice"]:checked')
            const selectedQuant = selectedRadio ? selectedRadio.value : 'q4_0'
            const downloaded = aiService.isModelDownloaded(selectedQuant)
            const modelUpdate = aiService.hasModelUpdate(selectedQuant)

            // 若選擇的模型已下載且無更新，直接進行模型切換，無須重複下載
            if (downloaded && !modelUpdate) {
                aiService.setQuantization(selectedQuant)
                aiService.setExperimentalEnabled(true)
                activeQuant = selectedQuant

                // 更新 UI 狀態：重新整理清單 Badges 並將按鈕轉為「目前使用中」(Disabled + 打勾)
                refreshQuantBadges()
                updateBtnState(selectedQuant)

                if (toggleElement) toggleElement.checked = true
                if (this.app.updateNavAddIcon) this.app.updateNavAddIcon()

                const badgeTextEl = document.getElementById('ai-model-badge-text')
                const updateTagEl = document.getElementById('ai-model-update-tag')
                if (badgeTextEl) badgeTextEl.textContent = selectedQuant.toUpperCase()
                if (updateTagEl) updateTagEl.classList.add('hidden')

                showToast(`已成功切換至 ${selectedQuant.toUpperCase()} AI 離線模型`, 'success')

                // 短暫展示切換後打勾狀態再自動關閉視窗
                setTimeout(() => {
                    closeModal()
                }, 400)
                return
            }

            await executeModelDownload(selectedQuant)
        })

        if (reDownloadBtn) {
            reDownloadBtn.addEventListener('click', async () => {
                const selectedRadio = modal.querySelector('input[name="quant-choice"]:checked')
                const selectedQuant = selectedRadio ? selectedRadio.value : 'q4_0'
                await executeModelDownload(selectedQuant)
            })
        }
    }

    destroy() {
        if (this._themeChangeListener) {
            window.removeEventListener('themechange', this._themeChangeListener)
            this._themeChangeListener = null
        }
        for (const id of [
            'export-options-modal',
            'delete-data-modal',
            'typed-danger-confirm-modal',
        ]) {
            const el = document.getElementById(id)
            if (el) {
                el._routeCleanup?.()
                el.remove()
            }
        }
        // 離開設定頁時銷毀底部原生廣告，確保不殘留於其他頁面
        this.app.rewardService?.destroySettingsNativeAd?.().catch?.(() => {})
    }
}
