import { debounce } from './utils.js'

// 內建深色主題 ID（不可刪除、自動更新）
export const DARK_THEME_ID = 'com.walkingfish.theme.dark'

// 離線首次啟動內建深色色票備援（對齊 public/themes/dark.json，確保未抓取 JSON 時仍有完整 --theme-* 變數）
const BUILTIN_DARK_THEME_FALLBACK = {
    id: DARK_THEME_ID,
    name: '深色模式 (Dark Mode)',
    description: '保護眼睛的深色主題，減少螢幕刺眼光線。',
    version: '1.0',
    colors: {
        'wabi-bg': '#0f172a',
        'wabi-primary': '#f8fafc',
        'wabi-expense': '#f87171',
        'wabi-income': '#34d399',
        'wabi-accent': '#3b82f6',
        'wabi-text-primary': '#f8fafc',
        'wabi-text-secondary': '#cbd5e1',
        'wabi-surface': '#1e293b',
        'wabi-border': '#334155',
        'wabi-keypad': '#334155',
    },
    icons: {},
}

// 主題模式常數
export const THEME_MODES = {
    SYSTEM: 'system',
    LIGHT: 'light',
    DARK: 'dark',
    CUSTOM: 'custom',
}

export class ThemeManager {
    constructor(dataService) {
        this.dataService = dataService
        this.activeTheme = null
        this.themeMode = THEME_MODES.SYSTEM // 預設為跟隨系統
        this.styleElement = null
        this.observer = null
        this.mediaQueryList = null
        this.mediaQueryHandler = null
        this.darkThemeCache = null

        // Ensure style element exists
        if (typeof document !== 'undefined') {
            this.styleElement = document.getElementById('dynamic-theme-styles')
            if (!this.styleElement) {
                this.styleElement = document.createElement('style')
                this.styleElement.id = 'dynamic-theme-styles'
                document.head.appendChild(this.styleElement)
            }
        }
    }

    // 判斷是否為內建深色主題（不可刪除）
    isBuiltinTheme(themeId) {
        return themeId === DARK_THEME_ID
    }

    // 判斷系統目前是否偏好深色模式
    isSystemDarkMode() {
        if (typeof window !== 'undefined' && window.matchMedia) {
            return window.matchMedia('(prefers-color-scheme: dark)').matches
        }
        return false
    }

    // 初始化並監聽系統色彩偏好設定變更
    _initMediaListener() {
        if (typeof window === 'undefined' || !window.matchMedia) return
        if (this.mediaQueryHandler) return // 避免重複註冊

        this.mediaQueryList = window.matchMedia('(prefers-color-scheme: dark)')
        this.mediaQueryHandler = async e => {
            if (this.themeMode === THEME_MODES.SYSTEM) {
                await this._applySystemTheme(e.matches)
            }
        }

        if (this.mediaQueryList.addEventListener) {
            this.mediaQueryList.addEventListener('change', this.mediaQueryHandler)
        } else if (this.mediaQueryList.addListener) {
            this.mediaQueryList.addListener(this.mediaQueryHandler)
        }
    }

    // 移除系統色彩偏好監聽器
    _removeMediaListener() {
        if (this.mediaQueryList && this.mediaQueryHandler) {
            if (this.mediaQueryList.removeEventListener) {
                this.mediaQueryList.removeEventListener(
                    'change',
                    this.mediaQueryHandler
                )
            } else if (this.mediaQueryList.removeListener) {
                this.mediaQueryList.removeListener(this.mediaQueryHandler)
            }
            this.mediaQueryHandler = null
            this.mediaQueryList = null
        }
    }

    // 從本地資源/快取載入內建深色主題（themes/dark.json）
    async _fetchBundledDarkTheme() {
        if (typeof fetch !== 'function') return null
        try {
            const controller =
                typeof AbortController !== 'undefined'
                    ? new AbortController()
                    : null
            const timeoutId = controller
                ? setTimeout(() => controller.abort(), 5000)
                : null
            try {
                const response = await fetch(
                    'themes/dark.json',
                    controller ? { signal: controller.signal } : undefined
                )
                if (response && response.ok) {
                    const latestDark = await response.json()
                    this.darkThemeCache = latestDark
                    if (this.dataService && this.dataService.installTheme) {
                        await this.dataService.installTheme(latestDark) // installTheme 有 upsert 語意
                    }
                    return latestDark
                }
            } finally {
                if (timeoutId !== null) clearTimeout(timeoutId)
            }
        } catch (e) {
            if (e && e.name === 'AbortError') {
                console.warn('Dark theme auto-update timed out')
            } else {
                console.warn('Failed to auto-update dark theme', e)
            }
        }
        return null
    }

    _shouldSkipRemoteDarkFetch() {
        const isOffline =
            typeof navigator !== 'undefined' &&
            typeof navigator.onLine === 'boolean' &&
            navigator.onLine === false
        const isNativeApp =
            typeof window !== 'undefined' &&
            Boolean(window.Capacitor?.isNativePlatform?.())
        // M-03：Web PWA 離線時跳過遠端抓取（避免 5 秒超時阻塞啟動）；原生 App 本地資產不受離線影響
        return isOffline && !isNativeApp
    }

    // 取得內建深色主題物件
    async getDarkTheme() {
        if (this.darkThemeCache) return this.darkThemeCache
        if (this.dataService && this.dataService.getTheme) {
            try {
                const theme = await this.dataService.getTheme(DARK_THEME_ID)
                if (theme) {
                    this.darkThemeCache = theme
                    return theme
                }
            } catch (e) {
                console.warn('Failed to load dark theme from dataService', e)
            }
        }
        if (!this._shouldSkipRemoteDarkFetch()) {
            const bundled = await this._fetchBundledDarkTheme()
            if (bundled) return bundled
        }
        return BUILTIN_DARK_THEME_FALLBACK
    }

    async init() {
        // 線上或原生 App 時更新內建深色主題（M-03：Web 離線時跳過遠端請求，改用內建深色備援）
        if (!this._shouldSkipRemoteDarkFetch()) {
            const latestDark = await this._fetchBundledDarkTheme()
            if (latestDark) {
                console.log('Built-in Dark Mode theme updated.')
            }
        }

        // 初始化系統深淺色媒體查詢監聽
        this._initMediaListener()

        const modeSetting = await this.dataService.getSetting('themeMode')
        const activeSetting = await this.dataService.getSetting('activeThemeId')
        const activeThemeId = activeSetting ? activeSetting.value : null

        // 判定初始外觀模式（向後相容舊設定）
        if (modeSetting && modeSetting.value) {
            this.themeMode = modeSetting.value
        } else if (activeThemeId === DARK_THEME_ID) {
            this.themeMode = THEME_MODES.DARK
        } else if (activeThemeId) {
            this.themeMode = THEME_MODES.CUSTOM
        } else {
            this.themeMode = THEME_MODES.SYSTEM
        }

        // 依據模式套用對應主題
        if (this.themeMode === THEME_MODES.SYSTEM) {
            await this._applySystemTheme(this.isSystemDarkMode())
        } else if (this.themeMode === THEME_MODES.DARK) {
            const darkTheme = await this.getDarkTheme()
            if (darkTheme) {
                await this._applyThemeStyles(darkTheme)
            } else if (typeof document !== 'undefined') {
                document.documentElement.classList.add('dark')
                this.updateMetaThemeColor('#0f172a')
            }
        } else if (this.themeMode === THEME_MODES.LIGHT) {
            await this._clearThemeStyles()
        } else if (this.themeMode === THEME_MODES.CUSTOM && activeThemeId) {
            const theme = await this.dataService.getTheme(activeThemeId)
            if (theme) {
                await this._applyThemeStyles(theme)
            }
        }
    }

    // 系統深淺色動態切換處理
    async _applySystemTheme(isDark) {
        if (isDark) {
            const darkTheme = await this.getDarkTheme()
            if (darkTheme) {
                await this._applyThemeStyles(darkTheme)
            } else if (typeof document !== 'undefined') {
                document.documentElement.classList.add('dark')
                this.updateMetaThemeColor('#0f172a')
            }
        } else {
            await this._clearThemeStyles()
        }
        this._dispatchThemeChange()
    }

    // 設定主題模式
    async setThemeMode(mode, customThemeId = null) {
        this.themeMode = mode
        await this.dataService.saveSetting({
            key: 'themeMode',
            value: mode,
        })

        if (mode === THEME_MODES.SYSTEM) {
            await this.dataService.saveSetting({
                key: 'activeThemeId',
                value: null,
            })
            await this._applySystemTheme(this.isSystemDarkMode())
        } else if (mode === THEME_MODES.LIGHT) {
            await this.dataService.saveSetting({
                key: 'activeThemeId',
                value: null,
            })
            await this._clearThemeStyles()
        } else if (mode === THEME_MODES.DARK) {
            await this.dataService.saveSetting({
                key: 'activeThemeId',
                value: DARK_THEME_ID,
            })
            const darkTheme = await this.getDarkTheme()
            if (darkTheme) {
                await this._applyThemeStyles(darkTheme)
            } else if (typeof document !== 'undefined') {
                document.documentElement.classList.add('dark')
                this.updateMetaThemeColor('#0f172a')
            }
        } else if (mode === THEME_MODES.CUSTOM && customThemeId) {
            await this.dataService.saveSetting({
                key: 'activeThemeId',
                value: customThemeId,
            })
            const theme = await this.dataService.getTheme(customThemeId)
            if (theme) {
                await this._applyThemeStyles(theme)
            }
        }
        this._dispatchThemeChange()
    }

    // 更新 meta theme-color 標籤
    updateMetaThemeColor(color) {
        if (typeof document === 'undefined') return
        let meta = document.querySelector('meta[name="theme-color"]')
        if (!meta) {
            meta = document.createElement('meta')
            meta.name = 'theme-color'
            document.head.appendChild(meta)
        }
        if (meta) {
            meta.setAttribute('content', color)
        }
    }

    // 同步原生 Android 狀態列圖示明暗（Capacitor 8 SystemBars：DARK=深色背景配白圖示，LIGHT=淺色背景配深圖示）
    _syncNativeSystemBars(isDark) {
        if (typeof window === 'undefined') return
        try {
            const systemBars = window.Capacitor?.Plugins?.SystemBars
            if (systemBars && typeof systemBars.setStyle === 'function') {
                const res = systemBars.setStyle({
                    style: isDark ? 'DARK' : 'LIGHT',
                })
                if (res && typeof res.catch === 'function') {
                    res.catch(() => {})
                }
            }
        } catch (_) {
            /* Web 或不支援環境忽略 */
        }
    }

    // 分派主題變更事件，讓活躍頁面同步更新狀態
    _dispatchThemeChange() {
        const isDark =
            typeof document !== 'undefined' &&
            document.documentElement.classList.contains('dark')
        this._syncNativeSystemBars(isDark)
        if (typeof window !== 'undefined' && window.dispatchEvent) {
            window.dispatchEvent(
                new CustomEvent('themechange', {
                    detail: {
                        mode: this.themeMode,
                        activeTheme: this.activeTheme,
                        isDark,
                    },
                })
            )
        }
    }

    // Utility to convert hex to RGB triplet (e.g., "#334A52" -> "51 74 82"，支援 3/4/6/8 碼 hex)
    hexToRgbTriplet(hex) {
        if (!hex || typeof hex !== 'string') {
            return null
        }
        const trimmed = hex.trim()
        // Expand shorthand 3/4-digit form (#RGB / #RGBA) to 6-digit RGB
        const shorthandMatch = /^#?([a-f\d])([a-f\d])([a-f\d])([a-f\d])?$/i.exec(
            trimmed
        )
        const normalized = shorthandMatch
            ? `${shorthandMatch[1]}${shorthandMatch[1]}${shorthandMatch[2]}${shorthandMatch[2]}${shorthandMatch[3]}${shorthandMatch[3]}`
            : trimmed

        const result =
            /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})(?:[a-f\d]{2})?$/i.exec(
                normalized
            )
        return result
            ? `${parseInt(result[1], 16)} ${parseInt(result[2], 16)} ${parseInt(result[3], 16)}`
            : null
    }

    /**
     * 將 hex 顏色解析為 [r, g, b] 陣列（共用解析，避免 luminance 計算與
     * hexToRgbTriplet 各自獨立解析 hex 造成不一致 (L-01)）。
     * @param {string} hex
     * @returns {number[]|null}
     */
    hexToRgbArray(hex) {
        const triplet = this.hexToRgbTriplet(hex)
        return triplet ? triplet.split(' ').map(Number) : null
    }

    // 套用特定主題樣式（內部核心渲染方法）
    async _applyThemeStyles(theme) {
        this.activeTheme = theme

        // Apply CSS Variables
        let cssText = ':root {\n'
        if (theme && theme.colors) {
            for (const [key, value] of Object.entries(theme.colors)) {
                const cssVarName = String(key)
                    .replace(/^wabi-/, '')
                    .replace(/[^a-zA-Z0-9_-]/g, '')
                if (!cssVarName) continue
                const rgbValue = this.hexToRgbTriplet(value)
                if (rgbValue) {
                    cssText += `  --theme-${cssVarName}: ${rgbValue};\n`
                } else {
                    const sanitized = String(value).replace(
                        /[;{}@<>]|\/\*|\*\//g,
                        ''
                    )
                    cssText += `  --theme-${cssVarName}: ${sanitized};\n`
                }
            }
        }
        cssText += '}\n'
        if (this.styleElement) {
            this.styleElement.textContent = cssText
        }

        // Toggle dark-theme class on body based on theme properties or luminance
        const isDark =
            theme &&
            (theme.id === DARK_THEME_ID ||
                theme.id.includes('dark') ||
                theme.dark ||
                (() => {
                    const bg =
                        theme.colors &&
                        (theme.colors['wabi-bg'] ||
                            theme.colors['wabi-surface'])
                    if (bg && bg.startsWith('#')) {
                        // 共用 hexToRgbArray 解析 (L-01)，避免重複 hex 解析邏輯
                        const rgb = this.hexToRgbArray(bg)
                        if (!rgb) return false
                        const [r, g, b] = rgb
                        const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
                        return luminance < 128
                    }
                    return false
                })())

        if (typeof document !== 'undefined') {
            if (isDark) {
                document.documentElement.classList.add('dark')
            } else {
                document.documentElement.classList.remove('dark')
            }
        }

        // 更新 meta theme-color
        const themeBg =
            theme?.colors?.['wabi-bg'] || (isDark ? '#0f172a' : '#f7f7f4')
        this.updateMetaThemeColor(themeBg)

        // Apply Icon Replacements
        this.stopIconObserver()
        this.clearReplacedIcons()

        if (theme && theme.icons && Object.keys(theme.icons).length > 0) {
            this.applyIconReplacements(theme.icons)
            this.startIconObserver(theme.icons)
        }
    }

    // 清除自訂樣式，恢復預設淺色風格（內部核心方法）
    async _clearThemeStyles() {
        this.activeTheme = null
        if (this.styleElement) {
            this.styleElement.textContent = ''
        }
        if (typeof document !== 'undefined') {
            document.documentElement.classList.remove('dark')
        }
        this.updateMetaThemeColor('#f7f7f4')
        this.stopIconObserver()
        this.clearReplacedIcons()
    }

    // 向後相容方法：外部呼叫 applyTheme
    async applyTheme(theme) {
        if (!theme) {
            await this.setThemeMode(THEME_MODES.LIGHT)
        } else if (theme.id === DARK_THEME_ID) {
            await this.setThemeMode(THEME_MODES.DARK)
        } else {
            await this.setThemeMode(THEME_MODES.CUSTOM, theme.id)
        }
    }

    // 向後相容方法：外部呼叫 clearTheme
    async clearTheme() {
        await this.setThemeMode(THEME_MODES.LIGHT)
    }

    clearReplacedIcons() {
        if (typeof document === 'undefined') return
        // Remove our injected replacements
        document
            .querySelectorAll('.theme-icon-replacement')
            .forEach(el => el.remove())
        // Unhide original elements
        document.querySelectorAll('[data-original-display]').forEach(el => {
            el.style.display = el.getAttribute('data-original-display') || ''
            el.removeAttribute('data-original-display')
        })
    }

    /**
     * 解析並消毒 SVG 字串，移除可執行腳本與事件處理器，防止儲存型 XSS (CR-01)。
     * @param {string} svgString
     * @returns {SVGElement|null} 消毒後的 SVG 元素，若解析失敗則回傳 null
     */
    sanitizeSVG(svgString) {
        if (typeof svgString !== 'string' || !svgString.trim()) return null
        let doc
        try {
            // 使用 text/html 解析，能完美處理未帶 xmlns 或包含 HTML 標籤格式的 SVG
            doc = new DOMParser().parseFromString(
                svgString.trim(),
                'text/html'
            )
        } catch {
            return null
        }
        const svg = doc.querySelector('svg')
        if (!svg) return null

        // 補上 xmlns 屬性確保標準 SVG 命名空間
        if (!svg.hasAttribute('xmlns')) {
            svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
        }

        // 嚴格 SVG 標籤白名單（阻斷 script, foreignObject, iframe, style, use, image, a 及 SMIL animate/set 等）
        const ALLOWED_SVG_TAGS = new Set([
            'svg',
            'path',
            'circle',
            'ellipse',
            'rect',
            'line',
            'polyline',
            'polygon',
            'g',
            'defs',
            'lineargradient',
            'radialgradient',
            'stop',
            'title',
            'clippath',
            'mask',
        ])

        for (const el of Array.from(svg.querySelectorAll('*'))) {
            const tag = el.tagName.toLowerCase()
            if (!ALLOWED_SVG_TAGS.has(tag)) {
                // 移除 <a> 連結本身防止釣魚跳轉，但保留其內部合法繪圖子節點（如 <circle>、<path>）
                if (tag === 'a' && el.parentNode) {
                    while (el.firstChild) {
                        el.parentNode.insertBefore(el.firstChild, el)
                    }
                }
                el.remove()
            }
        }

        // 遍歷所有保留節點，移除事件屬性與任何危險協議/樣式
        const URI_ATTRS = new Set([
            'href',
            'xlink:href',
            'src',
            'data',
            'action',
            'formaction',
        ])
        const nodes = [svg, ...svg.querySelectorAll('*')]
        for (const el of nodes) {
            for (const attr of Array.from(el.attributes)) {
                const name = attr.name.toLowerCase()
                // eslint-disable-next-line no-control-regex
                const normalized = attr.value.replace(/[\x00-\x20]+/g, '').toLowerCase()
                if (name.startsWith('on')) {
                    el.removeAttribute(attr.name)
                } else if (
                    name === 'style' &&
                    (normalized.includes('javascript:') ||
                        normalized.includes('vbscript:') ||
                        normalized.includes('data:') ||
                        normalized.includes('url(') ||
                        normalized.includes('expression(') ||
                        normalized.includes('@import'))
                ) {
                    el.removeAttribute(attr.name)
                } else if (
                    URI_ATTRS.has(name) &&
                    (normalized.startsWith('javascript:') ||
                        normalized.startsWith('vbscript:') ||
                        normalized.startsWith('data:'))
                ) {
                    el.removeAttribute(attr.name)
                }
            }
        }
        return svg
    }

    /**
     * 將 SVG 字串消毒後回傳乾淨的 HTML 字串，方便用於 DOM 樣板字串 (例如主題商店與主題列表預覽)。
     * @param {string} svgString
     * @returns {string|null} 消毒後的 SVG HTML 字串
     */
    sanitizeSVGToString(svgString) {
        const svg = this.sanitizeSVG(svgString)
        return svg ? svg.outerHTML : null
    }

    _isSafeReplacementImageSrc(src) {
        if (typeof src !== 'string') return false
        const trimmed = src.trim()
        if (!trimmed) return false
        if (trimmed.startsWith('//')) return false
        if (
            trimmed.startsWith('/') ||
            trimmed.startsWith('./') ||
            trimmed.startsWith('https://')
        ) {
            return true
        }
        return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(
            trimmed
        )
    }

    applyIconReplacements(iconsConfig) {
        const FORBIDDEN_SELECTOR_RE = /(?:^|[\s,+~>])(?:html|head|body|script|style|meta|link|iframe|object|embed)(?:$|[\s.#[:>+~,])/i
        for (const [selector, replacementInfo] of Object.entries(iconsConfig)) {
            if (
                typeof selector !== 'string' ||
                !selector.trim() ||
                FORBIDDEN_SELECTOR_RE.test(selector)
            ) {
                console.warn(`Blocked unsafe icon replacement selector "${selector}"`)
                continue
            }
            let elements
            try {
                elements = document.querySelectorAll(selector)
            } catch (e) {
                console.warn(`Invalid icon replacement selector "${selector}":`, e)
                continue
            }
            elements.forEach(el => {
                if (!el.parentNode) return
                if (
                    el.nextElementSibling &&
                    el.nextElementSibling.classList.contains(
                        'theme-icon-replacement'
                    )
                ) {
                    return // Already replaced
                }

                // Hide original element
                const computedDisplay = window.getComputedStyle(el).display
                if (el.style.display !== 'none') {
                    el.setAttribute('data-original-display', computedDisplay)
                    el.style.display = 'none'
                }

                // Create replacement
                let replacementNode
                if (replacementInfo.type === 'image') {
                    if (!this._isSafeReplacementImageSrc(replacementInfo.src)) {
                        console.warn(
                            `Blocked unsafe icon image src: "${replacementInfo.src}"`
                        )
                        return
                    }
                    replacementNode = document.createElement('img')
                    replacementNode.src = replacementInfo.src.trim()
                    replacementNode.className = `theme-icon-replacement ${replacementInfo.className || ''}`
                    if (replacementInfo.width)
                        replacementNode.style.width = replacementInfo.width
                    if (replacementInfo.height)
                        replacementNode.style.height = replacementInfo.height
                } else if (replacementInfo.type === 'fontawesome') {
                    replacementNode = document.createElement('i')
                    replacementNode.className = `${replacementInfo.className} theme-icon-replacement`
                } else if (replacementInfo.type === 'svg') {
                    // Parse via DOMParser and sanitize to prevent SVG/stored XSS
                    // from malicious theme sources (CR-01)
                    replacementNode = this.sanitizeSVG(replacementInfo.svg)
                    if (replacementNode) {
                        replacementNode.classList.add('theme-icon-replacement')
                        if (replacementInfo.className) {
                            replacementInfo.className
                                .split(' ')
                                .filter(Boolean)
                                .forEach(cls =>
                                    replacementNode.classList.add(cls)
                                )
                        }
                    }
                }

                if (replacementNode) {
                    el.parentNode.insertBefore(replacementNode, el.nextSibling)
                }
            })
        }
    }

    startIconObserver(iconsConfig) {
        const processMutations = debounce(() => {
            this.applyIconReplacements(iconsConfig)
        }, 100)

        this.observer = new MutationObserver(mutations => {
            let shouldProcess = false
            for (const mutation of mutations) {
                if (mutation.addedNodes.length > 0) {
                    shouldProcess = true
                    break
                }
            }
            if (shouldProcess) {
                processMutations()
            }
        })

        this.observer.observe(document.body, { childList: true, subtree: true })
    }

    stopIconObserver() {
        if (this.observer) {
            this.observer.disconnect()
            this.observer = null
        }
    }

    /**
     * 清理所有資源（L-02）：停止 icon observer、移除注入的替換圖示、
     * 移除動態主題 style element、移除系統深淺色監聽器並重置狀態。與其他管理
     * 類別（StatisticsManager、PluginManager）一致，提供明確的生命週期收尾，
     * 供測試或未來多實例場景使用。
     */
    destroy() {
        this.stopIconObserver()
        this.clearReplacedIcons()
        this._removeMediaListener()
        if (this.styleElement && this.styleElement.parentNode) {
            this.styleElement.remove()
        }
        this.styleElement = null
        this.activeTheme = null
    }
}
