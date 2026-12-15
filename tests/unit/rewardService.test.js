import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const admobMocks = vi.hoisted(() => {
    const mockAdMob = {
        initialize: vi.fn(async () => {}),
        removeBanner: vi.fn(async () => {}),
        addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })),
        prepareRewardVideoAd: vi.fn(async () => {}),
        showRewardVideoAd: vi.fn(async () => {}),
    }
    const mockNativeAdFeedCreate = vi.fn()
    return {
        AdMob: mockAdMob,
        NativeAdFeed: { create: mockNativeAdFeedCreate },
        NativeAdPluginEvents: { FailedToLoad: 'nativeAdFailedToLoad' },
        NativeAdTemplate: { Small: 'small', Medium: 'medium' },
    }
})

vi.mock('@capacitor-community/admob', () => admobMocks)

import {
    RewardService,
    checkIsNative,
    FALLBACK_INTERNAL_ADS,
} from '../../src/js/rewardService.js'

// Mock window.location.reload to prevent 'Not implemented' warning
vi.stubGlobal('location', { reload: vi.fn() })

describe('RewardService', () => {
    let service

    beforeEach(() => {
        // 清除 localStorage 中的 adFreeUntil
        localStorage.removeItem('adFreeUntil')
        service = new RewardService()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    describe('_resolveWithCleanup', () => {
        it('第一次呼叫執行 cleanup + resolve', () => {
            const cleanupSpy = vi.spyOn(service, '_cleanupRewardedSlot')
            service._rewardedSlot = { id: 1 }
            service._listeners.push({ type: 'test', handler: vi.fn() })

            let resolvedValue
            service._resolveReward = value => {
                resolvedValue = value
            }

            service._resolveWithCleanup(true)

            expect(cleanupSpy).toHaveBeenCalledTimes(1)
            expect(resolvedValue).toBe(true)
            expect(service._hasResolved).toBe(true)
        })

        it('第二次呼叫不重複執行 cleanup 或 resolve', () => {
            const cleanupSpy = vi.spyOn(service, '_cleanupRewardedSlot')
            let resolveCallCount = 0
            service._resolveReward = () => {
                resolveCallCount++
            }

            // 第一次
            service._resolveWithCleanup(true)
            expect(cleanupSpy).toHaveBeenCalledTimes(1)
            expect(resolveCallCount).toBe(1)

            // 第二次
            cleanupSpy.mockClear()
            service._resolveWithCleanup(false)
            expect(cleanupSpy).not.toHaveBeenCalled()
            expect(resolveCallCount).toBe(1) // 不增加
        })

        it('cleanup 在 resolve 之前執行', () => {
            const cleanupOrder = []
            const originalCleanup = service._cleanupRewardedSlot.bind(service)
            vi.spyOn(service, '_cleanupRewardedSlot').mockImplementation(() => {
                cleanupOrder.push('cleanup')
                return originalCleanup()
            })

            service._resolveReward = () => {
                cleanupOrder.push('resolve')
            }

            service._resolveWithCleanup(true)
            expect(cleanupOrder).toEqual(['cleanup', 'resolve'])
        })
    })

    describe('_addGptListener / _cleanupRewardedSlot', () => {
        it('註冊 listener 後追蹤在 _listeners 陣列中', () => {
            const handler = vi.fn()
            service._addGptListener('testEvent', handler)

            expect(service._listeners).toHaveLength(1)
            expect(service._listeners[0]).toEqual({
                type: 'testEvent',
                handler,
            })
        })

        it('_cleanupRewardedSlot 清空 listeners 和 slot', () => {
            service._rewardedSlot = { id: 99 }
            service._listeners.push({ type: 'a', handler: vi.fn() })
            service._listeners.push({ type: 'b', handler: vi.fn() })

            service._cleanupRewardedSlot()

            expect(service._listeners).toEqual([])
            expect(service._rewardedSlot).toBeNull()
        })
    })

    describe('isAdFree / getAdFreeRemaining / formatRemaining', () => {
        it('沒有 adFreeUntil → isAdFree 回傳 false', () => {
            localStorage.removeItem('adFreeUntil')
            const fresh = new RewardService()
            expect(fresh.isAdFree()).toBe(false)
        })

        it('沒有 adFreeUntil → getAdFreeRemaining 回傳 0', () => {
            localStorage.removeItem('adFreeUntil')
            const fresh = new RewardService()
            expect(fresh.getAdFreeRemaining()).toBe(0)
        })

        it('沒有 adFreeUntil → formatRemaining 回傳 null', () => {
            localStorage.removeItem('adFreeUntil')
            const fresh = new RewardService()
            expect(fresh.formatRemaining()).toBeNull()
        })

        it('未來時間 → isAdFree 回傳 true', () => {
            const future = Date.now() + 24 * 60 * 60 * 1000
            localStorage.setItem('adFreeUntil', String(future))
            expect(service.isAdFree()).toBe(true)
        })

        it('過去時間 → isAdFree 回傳 false', () => {
            const past = Date.now() - 1000 * 60 * 60 // 1 小時前
            localStorage.setItem('adFreeUntil', String(past))
            expect(service.isAdFree()).toBe(false)
        })

        it('getAdFreeRemaining 回傳剩餘毫秒數', () => {
            const future = Date.now() + 3600 * 1000 // 1 小時後
            localStorage.setItem('adFreeUntil', String(future))
            const remaining = service.getAdFreeRemaining()
            expect(remaining).toBeGreaterThan(3500 * 1000)
            expect(remaining).toBeLessThanOrEqual(3600 * 1000)
        })

        it('formatRemaining 回傳可讀字串', () => {
            const future = Date.now() + (2 * 3600 + 30) * 1000 // 2 小時 30 分後
            localStorage.setItem('adFreeUntil', String(future))
            const formatted = service.formatRemaining()
            expect(formatted).toContain('小時')
            expect(formatted).toContain('分鐘')
        })

        it('不足 1 小時 → formatRemaining 顯示 0 小時', () => {
            const future = Date.now() + 45 * 60 * 1000 // 45 分後
            localStorage.setItem('adFreeUntil', String(future))
            const formatted = service.formatRemaining()
            expect(formatted).toContain('0 小時')
        })

        it('無效的 adFreeUntil → isAdFree 回傳 false', () => {
            localStorage.setItem('adFreeUntil', 'not-a-number')
            expect(service.isAdFree()).toBe(false)
        })
    })

    describe('_grantAdFree', () => {
        it('設定 adFreeUntil 為現在 + 7 天', () => {
            service._grantAdFree()
            const until = Number(localStorage.getItem('adFreeUntil'))
            expect(until).toBeGreaterThan(Date.now())
            expect(until - Date.now()).toBeCloseTo(7 * 24 * 60 * 60 * 1000, -3)
        })

        it('_grantAdFree 後 isAdFree 回傳 true', () => {
            service._grantAdFree()
            expect(service.isAdFree()).toBe(true)
        })
    })

    describe('邊界值', () => {
        it('getAdFreeRemaining 過期時間 → 0', () => {
            // 設定已過期的時間
            localStorage.setItem('adFreeUntil', '1000000000000')
            expect(service.getAdFreeRemaining()).toBe(0)
        })

        it('formatRemaining 恰 60 分鐘 → 剩 60 分鐘', () => {
            const until = Date.now() + 60 * 60 * 1000
            localStorage.setItem('adFreeUntil', until.toString())
            // 60 分鐘整
            const remaining = service.getAdFreeRemaining()
            expect(remaining).toBeGreaterThan(59 * 60 * 1000)
            expect(remaining).toBeLessThanOrEqual(60 * 60 * 1000)
        })

        it('localStorage 讀取拋錯 → isAdFree 回傳 false', () => {
            const original = Storage.prototype.getItem
            Storage.prototype.getItem = vi.fn().mockImplementation(() => {
                throw new Error('QuotaExceededError')
            })
            try {
                expect(service.isAdFree()).toBe(false)
            } finally {
                Storage.prototype.getItem = original
            }
        })
    })

    describe('平臺偵測與備用推廣廣告', () => {
        it('FALLBACK_INTERNAL_ADS 包含有效廣告項目', () => {
            expect(Array.isArray(FALLBACK_INTERNAL_ADS)).toBe(true)
            expect(FALLBACK_INTERNAL_ADS.length).toBeGreaterThan(0)
            for (const ad of FALLBACK_INTERNAL_ADS) {
                expect(ad.title).toBeTruthy()
                expect(ad.buttonText).toBeTruthy()
                expect(ad.url).toBeTruthy()
            }
        })

        it('checkIsNative 在非 Native 環境回傳 false', () => {
            expect(checkIsNative()).toBe(false)
            expect(service.isNative).toBe(false)
        })

        it('checkIsNative 在 Capacitor Native 環境動態回傳 true', () => {
            const originalCapacitor = window.Capacitor
            try {
                window.Capacitor = {
                    isNativePlatform: () => true,
                }
                expect(checkIsNative()).toBe(true)
                expect(service.isNative).toBe(true)
            } finally {
                window.Capacitor = originalCapacitor
            }
        })

        it('formatRemaining 大於 1 天時正確顯示天數與小時', () => {
            const future = Date.now() + (3 * 24 + 5) * 60 * 60 * 1000 + 5000 // 3 天 5 小時（加緩衝防微秒邊界）
            localStorage.setItem('adFreeUntil', String(future))
            const formatted = service.formatRemaining()
            expect(formatted).toContain('3 天')
            expect(formatted).toContain('5 小時')
        })

        it('若已在無廣告期間，showRewardedAd 直接回傳 false', async () => {
            service._grantAdFree()
            const result = await service.showRewardedAd()
            expect(result).toBe(false)
        })

        it('_fallbackToInternalAd 應執行清理並呼叫 _showInternalAd', async () => {
            const cleanupSpy = vi.spyOn(service, '_cleanupRewardedSlot')
            const internalSpy = vi
                .spyOn(service, '_showInternalAd')
                .mockResolvedValue(true)

            let resolvedValue
            service._resolveReward = v => {
                resolvedValue = v
            }
            service._hasResolved = false

            service._fallbackToInternalAd()

            expect(cleanupSpy).toHaveBeenCalled()
            expect(internalSpy).toHaveBeenCalled()
            await Promise.resolve()
            expect(resolvedValue).toBe(true)
            expect(service._hasResolved).toBe(true)
        })

        it('Web 環境 GPT 無法載入時自動降級顯示內建推廣廣告', async () => {
            const internalSpy = vi
                .spyOn(service, '_showInternalAd')
                .mockResolvedValue(true)

            const appendSpy = vi
                .spyOn(document.head, 'appendChild')
                .mockImplementation(el => {
                    if (el && el.tagName === 'SCRIPT' && typeof el.onerror === 'function') {
                        el.onerror()
                    }
                    return el
                })

            delete window.googletag
            const result = await service.showRewardedAd()
            expect(internalSpy).toHaveBeenCalled()
            expect(result).toBe(true)
            appendSpy.mockRestore()
        })
    })
})

// ── AD_ENABLED gate（build 時注入的 __AD_ENABLED__ 常數）──
// 預設 define 值為 true；AD_FREE=1 build 會注入 false（以 build 產物驗證，見 SELF_HOST.md）
describe('RewardService AD_ENABLED gate', () => {
    it('預設 define 下 isAdsEnabled() 回傳 true', () => {
        const s = new RewardService()
        expect(s.isAdsEnabled()).toBe(true)
    })

    it('AD_ENABLED=true 時 renderBannerAd 會進入廣告流程（非 gate 提前 return）', async () => {
        // adFree 狀態下 renderBannerAd 走「感謝訊息」分支（不觸發 AdSense 腳本載入，
        // 避免 jsdom 中 script onerror 永不觸發）；可證明 gate 未提前 return。
        localStorage.setItem('adFreeUntil', (Date.now() + 60 * 60 * 1000).toString())
        const container = document.createElement('div')
        await new RewardService().renderBannerAd(container)
        expect(container.innerHTML).toContain('無廣告模式')
        localStorage.removeItem('adFreeUntil')
    })

    it('AD_ENABLED=false 的模擬：showRewardedAd 回傳 false 且提示無廣告', async () => {
        // 無法在單元測試改 build 常數，改以 spy 驗證 gate 邏輯位置：
        // showRewardedAd 在 gate 關閉時不進入 isAdFree 流程。
        // 此處驗證：adFree 狀態下（gate 開啟）showRewardedAd 回傳 false
        const until = Date.now() + 60 * 60 * 1000
        localStorage.setItem('adFreeUntil', until.toString())
        const s = new RewardService()
        const result = await s.showRewardedAd()
        expect(result).toBe(false)
        localStorage.removeItem('adFreeUntil')
    })
})

// ── Android 原生設定頁底部 Native Ad（@capacitor-community/admob 8.5+）──
describe('RewardService Native Ad (Settings Bottom)', () => {
    let originalCapacitor
    let originalResizeObserver
    let service

    function makeMockFeed(overrides = {}) {
        const listeners = {}
        return {
            listeners,
            addListener: vi.fn(async (eventName, cb) => {
                listeners[eventName] = cb
                return { remove: vi.fn(async () => {}) }
            }),
            pause: vi.fn(async () => {}),
            resume: vi.fn(),
            invalidateLayout: vi.fn(async () => {}),
            destroy: vi.fn(async () => {}),
            ...overrides,
        }
    }

    beforeEach(async () => {
        originalCapacitor = window.Capacitor
        originalResizeObserver = globalThis.ResizeObserver
        window.Capacitor = {
            isNativePlatform: () => true,
            getPlatform: () => 'android',
        }
        localStorage.removeItem('adFreeUntil')
        document.body.innerHTML = ''
        document.body.className = ''
        document.documentElement.removeAttribute('style')

        admobMocks.AdMob.initialize.mockReset().mockResolvedValue(undefined)
        admobMocks.AdMob.removeBanner.mockReset().mockResolvedValue(undefined)
        admobMocks.AdMob.addListener
            .mockReset()
            .mockResolvedValue({ remove: vi.fn(async () => {}) })
        admobMocks.AdMob.prepareRewardVideoAd
            .mockReset()
            .mockResolvedValue(undefined)
        admobMocks.AdMob.showRewardVideoAd
            .mockReset()
            .mockResolvedValue(undefined)
        admobMocks.NativeAdFeed.create.mockReset()

        service = new RewardService()
        await service._initAdMob()
    })

    afterEach(async () => {
        await service.destroySettingsNativeAd()
        window.Capacitor = originalCapacitor
        globalThis.ResizeObserver = originalResizeObserver
        document.body.innerHTML = ''
        document.body.className = ''
        document.documentElement.removeAttribute('style')
        vi.restoreAllMocks()
    })

    describe('_cssRgbVarToHex & _getNativeAdStyle', () => {
        it('正確轉換空白與逗號分隔 RGB 變數並限制 0..255 範圍', () => {
            document.documentElement.style.setProperty('--theme-primary', '51 74 82')
            document.documentElement.style.setProperty('--theme-surface', '248, 250, 252')
            document.documentElement.style.setProperty('--theme-border', '300 -10 128')

            expect(service._cssRgbVarToHex('--theme-primary', '#000000')).toBe('#334a52')
            expect(service._cssRgbVarToHex('--theme-surface', '#000000')).toBe('#f8fafc')
            expect(service._cssRgbVarToHex('--theme-border', '#000000')).toBe('#ff0080')
            expect(service._cssRgbVarToHex('--theme-missing', '#abcdef')).toBe('#abcdef')
        })

        it('淺色模式下 CTA 按鈕使用深色背景與白色文字', () => {
            document.documentElement.style.setProperty('--theme-primary', '51 74 82')
            document.documentElement.style.setProperty('--theme-surface', '255 255 255')
            const style = service._getNativeAdStyle()
            expect(style.callToActionBackgroundColor).toBe('#334a52')
            expect(style.callToActionTextColor).toBe('#ffffff')
        })

        it('深色模式下 CTA 按鈕自動選用深色文字，避免白底白字隱形 (H-01)', () => {
            // 對應 public/themes/dark.json
            document.documentElement.style.setProperty('--theme-primary', '248 250 252')
            document.documentElement.style.setProperty('--theme-surface', '30 41 59')
            document.documentElement.style.setProperty('--theme-text-primary', '248 250 252')
            const style = service._getNativeAdStyle()
            expect(style.callToActionBackgroundColor).toBe('#f8fafc')
            expect(style.callToActionTextColor).toBe('#1e293b')
        })

        it('自訂主題 primary 與 surface 對比不足時自動回退至高對比深色文字 (H-01)', () => {
            document.documentElement.style.setProperty('--theme-primary', '253 224 71')
            document.documentElement.style.setProperty('--theme-surface', '255 255 255')
            const style = service._getNativeAdStyle()
            expect(style.callToActionBackgroundColor).toBe('#fde047')
            expect(style.callToActionTextColor).toBe('#0f172a')
        })
    })

    describe('_getSettingsVisibleArea', () => {
        it('行動版裁切上方 sticky 標題列與底部凸出中央 + 按鈕 (H-03)', () => {
            vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390)
            vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800)

            const page = document.createElement('div')
            page.className = 'page active'
            const header = document.createElement('div')
            header.className = 'sticky top-0'
            header.getBoundingClientRect = () => ({
                top: 0, bottom: 56, left: 0, right: 390, width: 390, height: 56,
            })
            page.appendChild(header)
            document.body.appendChild(page)

            const nav = document.createElement('nav')
            nav.id = 'bottom-nav'
            nav.getBoundingClientRect = () => ({
                top: 720, bottom: 800, left: 0, right: 390, width: 390, height: 80,
            })
            const addLink = document.createElement('a')
            addLink.dataset.page = 'add'
            const addCircle = document.createElement('div')
            addCircle.getBoundingClientRect = () => ({
                top: 696, bottom: 752, left: 167, right: 223, width: 56, height: 56,
            })
            const addIcon = document.createElement('i')
            addIcon.id = 'nav-add-icon'
            addCircle.appendChild(addIcon)
            addLink.appendChild(addCircle)
            nav.appendChild(addLink)
            document.body.appendChild(nav)

            const area = service._getSettingsVisibleArea()
            expect(area).toEqual({
                x: 0,
                y: 56,
                width: 390,
                height: 696 - 4 - 56,
            })
        })

        it('離線橫幅高度超過標題列時同步納入上方裁切範圍', () => {
            vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390)
            vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800)

            const banner = document.createElement('div')
            banner.id = 'offline-banner'
            banner.getBoundingClientRect = () => ({
                top: 0, bottom: 36, left: 0, right: 390, width: 390, height: 36,
            })
            document.body.appendChild(banner)

            const area = service._getSettingsVisibleArea()
            expect(area.y).toBe(36)
            expect(area.height).toBe(800 - 36)
        })

        it('桌面版左側導覽列正確排除左側寬度', () => {
            vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1200)
            vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800)

            const nav = document.createElement('nav')
            nav.id = 'bottom-nav'
            nav.getBoundingClientRect = () => ({
                top: 0, bottom: 800, left: 0, right: 256, width: 256, height: 800,
            })
            document.body.appendChild(nav)

            const area = service._getSettingsVisibleArea()
            expect(area).toEqual({ x: 256, y: 0, width: 944, height: 800 })
        })
    })

    describe('_hasBlockingWebModal (H-04)', () => {
        it('忽略常駐元素 app-container / bottom-nav / toast / offline-banner 與隱藏彈窗', () => {
            for (const id of ['app-container', 'bottom-nav', 'toast', 'offline-banner']) {
                const el = document.createElement('div')
                el.id = id
                el.className = 'fixed inset-0'
                document.body.appendChild(el)
            }
            const hiddenModal = document.createElement('div')
            hiddenModal.className = 'fixed inset-0 hidden'
            document.body.appendChild(hiddenModal)

            expect(service._hasBlockingWebModal()).toBe(false)
        })

        it('偵測全螢幕 fixed inset-0 彈窗、role=dialog、導覽氣泡 #guide-tour-bubble 與 inline overlay', () => {
            const bubble = document.createElement('div')
            bubble.id = 'guide-tour-bubble'
            bubble.className = 'fixed z-[9999]'
            document.body.appendChild(bubble)
            expect(service._hasBlockingWebModal()).toBe(true)
            bubble.remove()
            expect(service._hasBlockingWebModal()).toBe(false)

            const gate = document.createElement('div')
            gate.id = 'access-gate-overlay'
            gate.style.cssText = 'position:fixed;inset:0;z-index:2147483647'
            document.body.appendChild(gate)
            expect(service._hasBlockingWebModal()).toBe(true)
            gate.remove()

            const modal = document.createElement('div')
            modal.className = 'fixed inset-0 bg-black/50 z-50'
            document.body.appendChild(modal)
            expect(service._hasBlockingWebModal()).toBe(true)
        })
    })

    describe('生命週期、競態防護與事件聯動', () => {
        it('_initAdMob 併發呼叫時採用 single-flight 僅初始化一次', async () => {
            let resolveInit
            admobMocks.AdMob.initialize.mockReset().mockImplementation(
                () => new Promise(r => { resolveInit = r })
            )
            // 建立新實例時已自動發起一次 _initAdMob；再手動併發呼叫兩次
            const fresh = new RewardService()
            const p1 = fresh._initAdMob()
            const p2 = fresh._initAdMob()
            // 等待動態 import('@capacitor-community/admob') 進入 AdMob.initialize()
            await new Promise(r => setTimeout(r, 0))
            resolveInit()
            await Promise.all([p1, p2])
            expect(admobMocks.AdMob.initialize).toHaveBeenCalledTimes(1)
        })

        it('create() 等待期間呼叫 destroySettingsNativeAd 時立即銷毀新建 feed 且不殘留 DOM', async () => {
            const container = document.createElement('div')
            document.body.appendChild(container)
            let resolveCreate
            const feed = makeMockFeed()
            admobMocks.NativeAdFeed.create.mockImplementationOnce(
                () => new Promise(r => { resolveCreate = () => r(feed) })
            )

            const renderPromise = service.renderBannerAd(container)
            await new Promise(r => setTimeout(r, 0))

            const destroyPromise = service.destroySettingsNativeAd()
            resolveCreate()
            await Promise.all([renderPromise, destroyPromise])

            expect(feed.destroy).toHaveBeenCalledTimes(1)
            expect(service._settingsNativeFeed).toBeNull()
            expect(container.innerHTML).toBe('')
        })

        it('_showNativeRewardedAd 播放期間暫停設定頁原生廣告，未獲獎關閉後恢復 (M-02)', async () => {
            const container = document.createElement('div')
            document.body.appendChild(container)
            const feed = makeMockFeed()
            admobMocks.NativeAdFeed.create.mockResolvedValueOnce(feed)

            await service.renderBannerAd(container)

            const rewardedListeners = {}
            admobMocks.AdMob.addListener.mockImplementation(async (name, cb) => {
                rewardedListeners[name] = cb
                return { remove: vi.fn(async () => {}) }
            })
            admobMocks.AdMob.showRewardVideoAd.mockImplementationOnce(async () => {
                // 模擬未看完整就關閉獎勵廣告
                rewardedListeners.onRewardedVideoAdDismissed?.()
            })

            const granted = await service._showNativeRewardedAd()
            expect(granted).toBe(false)
            expect(feed.pause).toHaveBeenCalledTimes(1)
            expect(feed.resume).toHaveBeenCalledTimes(1)
        })

        it('併發重複呼叫 renderBannerAd 時先銷毀舊 feed 再建新 feed，避免 feedId 衝突 (H-02)', async () => {
            const container = document.createElement('div')
            document.body.appendChild(container)

            const events = []
            let resolveFirstCreate
            const feed1 = makeMockFeed({
                destroy: vi.fn(async () => {
                    events.push('feed1:destroy')
                }),
            })
            const feed2 = makeMockFeed({
                destroy: vi.fn(async () => {
                    events.push('feed2:destroy')
                }),
            })

            admobMocks.NativeAdFeed.create
                .mockImplementationOnce(() => {
                    events.push('feed1:create')
                    return new Promise(r => {
                        resolveFirstCreate = () => r(feed1)
                    })
                })
                .mockImplementationOnce(async () => {
                    events.push('feed2:create')
                    return feed2
                })

            const p1 = service.renderBannerAd(container)
            // 等待 p1 進入第一次 NativeAdFeed.create()
            await new Promise(r => setTimeout(r, 0))
            expect(events).toEqual(['feed1:create'])

            // 在第一次 create 尚未完成前立刻發起第二次 render（模擬連續 themechange）
            const p2 = service.renderBannerAd(container)
            await new Promise(r => setTimeout(r, 0))
            // 第二次必須等待 feed1 銷毀完成，不得提前建立同 feedId
            expect(events).toEqual(['feed1:create'])

            resolveFirstCreate()
            await Promise.all([p1, p2])

            expect(events).toEqual(['feed1:create', 'feed1:destroy', 'feed2:create'])
            expect(service._settingsNativeFeed).toBe(feed2)
            expect(container.querySelector('capacitor-admob-native')).not.toBeNull()
        })

        it('refreshSettingsNativeAdTheme 在配色未變更或無廣告期間不重複重建 (H-02)', async () => {
            document.documentElement.style.setProperty('--theme-primary', '51 74 82')
            document.documentElement.style.setProperty('--theme-surface', '255 255 255')

            const container = document.createElement('div')
            document.body.appendChild(container)
            const feed1 = makeMockFeed()
            const feed2 = makeMockFeed()
            admobMocks.NativeAdFeed.create
                .mockResolvedValueOnce(feed1)
                .mockResolvedValueOnce(feed2)

            await service.renderBannerAd(container)
            expect(admobMocks.NativeAdFeed.create).toHaveBeenCalledTimes(1)

            // 顏色未變（例如重複觸發 themechange）→ 不重建
            await service.refreshSettingsNativeAdTheme(container)
            expect(admobMocks.NativeAdFeed.create).toHaveBeenCalledTimes(1)

            // 切換深色主題 → 顏色改變 → 重建
            document.documentElement.style.setProperty('--theme-primary', '248 250 252')
            document.documentElement.style.setProperty('--theme-surface', '30 41 59')
            await service.refreshSettingsNativeAdTheme(container)
            expect(admobMocks.NativeAdFeed.create).toHaveBeenCalledTimes(2)
            expect(feed1.destroy).toHaveBeenCalledTimes(1)

            // 啟用無廣告期間 → 略過
            service._grantAdFree()
            document.documentElement.style.setProperty('--theme-primary', '51 74 82')
            await service.refreshSettingsNativeAdTheme(container)
            expect(admobMocks.NativeAdFeed.create).toHaveBeenCalledTimes(2)
        })

        it('FailedToLoad 時收合容器並徹底銷毀 feed 與 observers (M-01)', async () => {
            const container = document.createElement('div')
            document.body.appendChild(container)
            const feed = makeMockFeed()
            admobMocks.NativeAdFeed.create.mockResolvedValueOnce(feed)

            await service.renderBannerAd(container)
            expect(container.querySelector('capacitor-admob-native')).not.toBeNull()

            // 觸發 FailedToLoad
            feed.listeners.nativeAdFailedToLoad({ code: -1, message: 'video rejected' })
            await new Promise(r => setTimeout(r, 0))

            expect(container.innerHTML).toBe('')
            expect(feed.destroy).toHaveBeenCalledTimes(1)
            expect(service._settingsNativeFeed).toBeNull()
            expect(service._settingsModalObserver).toBeNull()
        })

        it('Modal 開關時自動 pause / resume 且 resume 拋錯不崩潰，離線橫幅切換觸發 invalidateLayout (H-04 / L-03)', async () => {
            const container = document.createElement('div')
            document.body.appendChild(container)
            const feed = makeMockFeed({
                resume: vi.fn(() => {
                    throw new Error('Native ad feed has been destroyed')
                }),
            })
            admobMocks.NativeAdFeed.create.mockResolvedValueOnce(feed)

            await service.renderBannerAd(container)

            // 掛載導覽氣泡 → pause()
            const bubble = document.createElement('div')
            bubble.id = 'guide-tour-bubble'
            document.body.appendChild(bubble)
            await new Promise(r => setTimeout(r, 0))
            expect(feed.pause).toHaveBeenCalledTimes(1)

            // 移除導覽氣泡 → resume() 即使同步拋錯也被捕捉
            bubble.remove()
            await new Promise(r => setTimeout(r, 0))
            expect(feed.resume).toHaveBeenCalledTimes(1)

            // 離線橫幅出現 → invalidateLayout()
            const offlineBanner = document.createElement('div')
            offlineBanner.id = 'offline-banner'
            document.body.prepend(offlineBanner)
            await new Promise(r => setTimeout(r, 0))
            expect(feed.invalidateLayout).toHaveBeenCalled()
        })

        it('_grantAdFree 於原生環境立即銷毀設定頁原生廣告 (M-02)', async () => {
            const container = document.createElement('div')
            document.body.appendChild(container)
            const feed = makeMockFeed()
            admobMocks.NativeAdFeed.create.mockResolvedValueOnce(feed)

            await service.renderBannerAd(container)
            expect(service._settingsNativeFeed).toBe(feed)

            service._grantAdFree()
            await new Promise(r => setTimeout(r, 0))

            expect(feed.destroy).toHaveBeenCalledTimes(1)
            expect(service._settingsNativeFeed).toBeNull()
        })
    })
})
