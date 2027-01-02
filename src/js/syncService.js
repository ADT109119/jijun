/**
 * SyncService — Google OAuth + Drive 備份 + 多裝置同步引擎
 *
 * 所有同步資料皆存放於 Google Drive appDataFolder，不使用外部 KV。
 * Worker 僅負責 OAuth token exchange（因 client_secret 不能暴露在前端）。
 */

// showToast 暫存以便未來使用（目前未使用）
// eslint-disable-next-line no-unused-vars
import { showToast, stripDangerousKeys } from './utils.js'
import { isValidAutoPayDebitAccount } from './dataService.js'

/** @type {string} Google OAuth Client ID（透過 .env.local 設定，不硬編碼） */
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || ''

/** @type {string} Google API Key（透過 .env.local 設定，不硬編碼） */
const GOOGLE_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY || ''

/** @type {string} 預設同步伺服器 URL（可透過 .env.local / build 環境變數 VITE_SYNC_SERVER_URL 覆蓋；未設定時退回官方伺服器） */
export const DEFAULT_SERVER_URL =
    import.meta.env.VITE_SYNC_SERVER_URL || 'https://jijun-server.the-walking-fish.com'

/** @type {string[]} 基礎登入與個人備份所需 scope */
const BASE_SCOPES = [
    'https://www.googleapis.com/auth/drive.appdata',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/userinfo.email',
]

/** @type {string[]} 共享功能額外所需 scope */
const SHARED_SCOPES = [
    'https://www.googleapis.com/auth/drive.appdata',
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/userinfo.email',
]

/**
 * @class SyncService
 * @description 提供 Google OAuth 登入、Drive 備份、多裝置同步功能
 */

/** 共用帳本允許同步的資料表白名單（禁止設定類與本機衍生 credit_statements 跨帳本覆寫） */
const ALLOWED_SHARED_STORES = new Set([
    'ledgers',
    'groupMeta',
    'group_meta',
    'accounts',
    'contacts',
    'debts',
    'recurring_transactions',
    'amortizations',
    'records',
])

const DRIVE_OWNER_ROLES = new Set(['owner', 'organizer'])

/** 校驗 Google Drive fileId / permissionId，防範 URL 路徑穿越與查詢注入 */
function assertValidDriveId(id, label = 'fileId') {
    const val = typeof id === 'string' ? id.trim() : ''
    if (
        !val ||
        val.length > 256 ||
        val.includes('..') ||
        !/^[a-zA-Z0-9._-]+$/.test(val)
    ) {
        throw new Error(`Invalid Drive ${label}`)
    }
    return val
}

function escapeDriveQueryLiteral(str) {
    return String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

const isNative =
    typeof window !== 'undefined' &&
    window.Capacitor?.isNativePlatform?.() === true

const OWNER_ROLES = new Set(['owner', 'organizer'])

/**
 * Google SDK 按需載入（批次 3：取代 index.html 的兩個 eager <script>，
 * 讓首屏不載入登入/同步才需要的 Google 基建）。
 * - GSI client → window.google.accounts（OAuth 登入，initCodeClient）
 * - gapi api.js → window.gapi（Drive Picker，共用帳本選檔）
 * 只載入一次：結果快取在 Promise 上；載入成功後兩者在 window 常駐。
 * @returns {Promise<void>} resolve 當兩支 SDK 都載入完成；reject 當載入失敗
 *   （僅影響需要網路的登入/同步操作，本機記帳不受影響）
 */
let googleSdkLoading = null
function ensureGoogleSdk() {
    if (window.google?.accounts?.oauth2 && window.gapi) {
        return Promise.resolve()
    }
    if (googleSdkLoading) return googleSdkLoading
    const inject = src =>
        new Promise((resolve, reject) => {
            const s = document.createElement('script')
            s.src = src
            s.async = true
            s.onload = () => resolve()
            s.onerror = () => reject(new Error(`Google SDK 載入失敗：${src}`))
            document.head.appendChild(s)
        })
    googleSdkLoading = Promise.all([
        inject('https://accounts.google.com/gsi/client'),
        inject('https://apis.google.com/js/api.js'),
    ])
    // 失敗時清掉快取，讓下次操作可重試
    googleSdkLoading.catch(() => {
        googleSdkLoading = null
    })
    return googleSdkLoading
}

export class SyncService {
    /**
     * @param {import('./dataService.js').default} dataService
     */
    constructor(dataService) {
        /** @type {import('./dataService.js').default} */
        this.dataService = dataService

        /** @type {string|null} */
        this.accessToken = null

        /** @type {string|null} */
        this.refreshToken = null

        /** @type {number|null} token 過期時間 (epoch ms) */
        this.tokenExpiresAt = null

        /** @type {object|null} Google user profile */
        this.userInfo = null

        /** @type {string} 同步/驗證伺服器 URL（預設值見 DEFAULT_SERVER_URL：可透過 VITE_SYNC_SERVER_URL 環境變數覆蓋） */
        this.serverUrl = DEFAULT_SERVER_URL

        /** @type {number|null} 自動同步 interval ID */
        this._autoSyncIntervalId = null

        /** @type {number|null} 自動備份 interval ID */
        this._autoBackupIntervalId = null

        /** @type {string} 裝置唯一 ID */
        this.deviceId = this.getDeviceId()

        /** @type {string|null} self-host 同步 token（純自架模式） */
        this.selfHostToken = null

        /** @type {string|null} self-host 帳號 username */
        this.selfHostUsername = null

        /** @type {boolean} 是否正在同步中 */
        this._syncing = false

        /** @type {Promise<void>|null} refreshAccessToken single-flight 去重 Promise */
        this._refreshPromise = null

        /** @type {Promise<void>} 跨操作（sync / restore / signOut / import）互斥佇列 */
        this._syncLockTail = Promise.resolve()

        /** @type {number} 目前持鎖深度（避免 restoreFromDrive / deleteAllCloudData 內觸發 signOut 自鎖） */
        this._syncLockDepth = 0

        /** @type {Map<string, number>} 本機已知刪除墓碑（storeName|uuid -> deletedAt），防止離線舊 update 復活已刪資料 */
        this._deletionTombstones = new Map()

        /** @type {number} Session epoch（登出時遞增，中止進行中的非同步寫回） */
        this._sessionEpoch = 0

        if (typeof dataService?.setSyncLockRunner === 'function') {
            dataService.setSyncLockRunner(fn => this._withSyncLock(fn))
        }
    }

    /**
     * 統一互斥鎖：序列化 performSync / restoreFromDrive / signOut / importData，
     * 並於支援 Web Locks 的瀏覽器環境額外加上跨分頁互斥，防止多分頁同時推送互蓋日誌。
     */
    _withSyncLock(fn) {
        const executeLocked = async () => {
            const runBody = async () => {
                this._syncLockDepth++
                try {
                    return await fn()
                } finally {
                    this._syncLockDepth = Math.max(0, this._syncLockDepth - 1)
                }
            }
            if (
                typeof navigator !== 'undefined' &&
                navigator.locks &&
                typeof navigator.locks.request === 'function'
            ) {
                return navigator.locks.request('jijun_sync_lock', runBody)
            }
            return runBody()
        }
        const run = this._syncLockTail.then(executeLocked)
        this._syncLockTail = run.then(
            () => undefined,
            () => undefined
        )
        return run
    }

    // ──────────────────────────────────────────────
    // Initialization
    // ──────────────────────────────────────────────

    /**
     * 從 IndexedDB 還原已儲存的 token 和設定
     */
    async init() {
        try {
            const tokenData = await this.dataService.getSetting('sync_tokens')
            if (tokenData?.value) {
                this.accessToken = tokenData.value.access_token || null
                this.refreshToken = tokenData.value.refresh_token || null
                this.tokenExpiresAt = tokenData.value.expires_at || null
                this.userInfo = tokenData.value.user_info || null
            }

            const serverSetting =
                await this.dataService.getSetting('sync_server_url')
            if (serverSetting?.value) {
                this.serverUrl = serverSetting.value
            }

            // 還原 self-host（純自架）同步憑證
            const selfHostSetting = await this.dataService.getSetting(
                'sync_selfhost'
            )
            if (selfHostSetting?.value) {
                this.selfHostToken = selfHostSetting.value.token || null
                this.selfHostUsername = selfHostSetting.value.username || null
            }

            // 雙通道互斥防禦：舊版單向互斥 bug（自架登入會清 Google、但 Google 登入
            // 不清自架）可能讓裝置同時殘留 Google token 與 selfHostToken，且該 bug 的
            // 產生路徑必然是「先自架、後 Google」→ Google 才是較新的意圖 session。
            // 若兩者並存：依 updated_at 比新舊（無時間戳的 legacy 資料視為 0，
            // tie 時留 Google）清除另一方，避免 isSelfHostMode() 與實際登入錯位。
            if (this.selfHostToken && this.accessToken && this.refreshToken) {
                const tokenTs =
                    (await this.dataService.getSetting('sync_tokens'))
                        ?.value?.updated_at || 0
                const selfHostTs =
                    (await this.dataService.getSetting('sync_selfhost'))
                        ?.value?.updated_at || 0
                if (selfHostTs > tokenTs) {
                    // self-host 較新 → 清 Google
                    this.accessToken = null
                    this.refreshToken = null
                    this.tokenExpiresAt = null
                    this.userInfo = null
                    await this.dataService.saveSetting({
                        key: 'sync_tokens',
                        value: null,
                    })
                } else {
                    // Google 較新（含無時間戳的 tie）→ 清 self-host
                    this.selfHostToken = null
                    this.selfHostUsername = null
                    await this.dataService.saveSetting({
                        key: 'sync_selfhost',
                        value: null,
                    })
                }
            }

            // 如果已登入且 token 快過期，嘗試刷新（失敗或逾時不阻斷離線/慢網啟動與後續排程）
            if (this.refreshToken && this.isTokenExpiringSoon()) {
                try {
                    await this.refreshAccessToken()
                } catch (refreshErr) {
                    console.warn(
                        '[SyncService] init token refresh skipped:',
                        refreshErr
                    )
                }
            }

            // 檢查是否需要啟動自動同步
            const autoSyncSetting =
                await this.dataService.getSetting('sync_auto_enabled')
            const isAutoSyncEnabled = autoSyncSetting?.value || false
            const ledgers = await this.dataService.getLedgers()
            const hasShared = ledgers.some(l => l.isShared)

            // 如果已經登入且有共用帳本，但尚未設定 sync_drive_file_authorized，預設為已獲得共享授權（相容舊用戶）
            const authorizedSetting = await this.dataService.getSetting(
                'sync_drive_file_authorized'
            )
            if (
                this.isSignedIn() &&
                hasShared &&
                authorizedSetting?.value === undefined
            ) {
                await this.dataService.saveSetting({
                    key: 'sync_drive_file_authorized',
                    value: true,
                })
            }

            if ((isAutoSyncEnabled || hasShared) && this.isSignedIn()) {
                this.startAutoSync()
            }

            // 檢查是否需要啟動自動備份
            const autoBackupSetting = await this.dataService.getSetting(
                'sync_auto_backup_enabled'
            )
            if (autoBackupSetting?.value && this.isSignedIn()) {
                const backupIntervalSetting = await this.dataService.getSetting(
                    'sync_auto_backup_interval'
                )
                const interval = backupIntervalSetting?.value || 'daily'
                this.startAutoBackup(interval)
            }
        } catch (err) {
            console.error('[SyncService] init error:', err)
        }
    }

    // ──────────────────────────────────────────────
    // Google OAuth
    // ──────────────────────────────────────────────

    /**
     * 是否已登入 Google
     * @returns {boolean}
     */
    isSignedIn() {
        return (
            !!(this.accessToken && this.refreshToken) || !!this.selfHostToken
        )
    }

    /** 是否為純自架（self-host）同步模式 */
    isSelfHostMode() {
        return !!this.selfHostToken
    }

    /**
     * Token 是否即將過期（5 分鐘內）
     * @returns {boolean}
     */
    isTokenExpiringSoon() {
        if (!this.tokenExpiresAt) return true
        return Date.now() > this.tokenExpiresAt - 5 * 60 * 1000
    }

    /**
     * 確保有有效的 access token
     */
    async ensureValidToken() {
        // self-host token 為持久 token，不需刷新
        if (this.selfHostToken) return
        if (this.isTokenExpiringSoon() && this.refreshToken) {
            await this.refreshAccessToken()
        }
        if (!this.accessToken) {
            throw new Error('Not signed in')
        }
    }

    /**
     * 執行 Google Drive API 請求：停用 HTTP 快取並在 401 時刷新 token 重試一次
     * @param {string} url
     * @param {RequestInit} [options={}]
     * @returns {Promise<Response>}
     */
    async _driveFetch(url, options = {}) {
        await this.ensureValidToken()
        const buildInit = () => ({
            cache: 'no-store',
            ...options,
            headers: {
                Authorization: `Bearer ${this.accessToken}`,
                ...options.headers,
            },
        })
        let res = await fetch(url, buildInit())
        if (res.status === 401 && this.refreshToken) {
            await this.refreshAccessToken()
            res = await fetch(url, buildInit())
        }
        return res
    }

    /**
     * 使用 Google Identity Services (Web) 或 GoogleAuth (Native) 發起 OAuth 登入
     * @param {boolean} [requestSharing=false] 是否要求共享權限
     * @returns {Promise<boolean>} 是否登入成功
     */
    async signIn(requestSharing = false) {
        if (isNative) {
            return this._signInNative(requestSharing)
        }
        return this._signInWeb(requestSharing)
    }

    /**
     * 原生 App 登入：使用 @capgo/capacitor-social-login
     * @param {boolean} [requestSharing=false]
     */
    async _signInNative(requestSharing = false) {
        try {
            const { SocialLogin } = await import(
                '@capgo/capacitor-social-login'
            )

            const nativeWebClientId =
                GOOGLE_CLIENT_ID ||
                '350965300840-7eutjcl4jq930h5fjvoja4ho77q30cpp.apps.googleusercontent.com'

            const nativeScopes = requestSharing
                ? [
                      'profile',
                      'email',
                      'https://www.googleapis.com/auth/drive.appdata',
                      'https://www.googleapis.com/auth/drive.file',
                  ]
                : [
                      'profile',
                      'email',
                      'https://www.googleapis.com/auth/drive.appdata',
                  ]

            await SocialLogin.initialize({
                google: {
                    webClientId: nativeWebClientId,
                    mode: 'offline',
                },
            })

            const res = await SocialLogin.login({
                provider: 'google',
                options: { scopes: nativeScopes },
            })

            // res.result.serverAuthCode 在 offline mode
            const serverAuthCode = res.result.serverAuthCode

            if (!serverAuthCode) {
                throw new Error(
                    '未取得 serverAuthCode (請確認 Google Cloud Console 設定了正確的 Web Client ID 且 offline mode 生效)'
                )
            }

            // 原生 offline serverAuthCode 換取 token 時 redirect_uri 必須為空字串（不同於 Web GIS 的 'postmessage'）
            await this.handleAuthCallback(serverAuthCode, '')
            if (requestSharing) {
                await this.dataService.saveSetting({
                    key: 'sync_drive_file_authorized',
                    value: true,
                })
            }
            return true
        } catch (e) {
            console.error('[SyncService] Native signIn error:', e)
            throw new Error(
                '原生 Google 登入失敗: ' + (e.message || JSON.stringify(e))
            )
        }
    }

    /**
     * Web 登入：使用 Google Identity Services SDK
     * @param {boolean} [requestSharing=false]
     */
    async _signInWeb(requestSharing = false) {
        // 批次 3：Google SDK 改按需載入（原 index.html eager <script>），
        // 登入時才注入 GSI client + gapi
        try {
            await ensureGoogleSdk()
        } catch (e) {
            throw new Error(
                'Google Identity Services SDK 尚未載入 (網路問題或 WebView 中不支援此方式)'
            )
        }
        return new Promise((resolve, reject) => {
            if (!window.google?.accounts?.oauth2) {
                reject(
                    new Error(
                        'Google Identity Services SDK 尚未載入 (WebView 中不支援此方式)'
                    )
                )
                return
            }

            const scopes = requestSharing ? SHARED_SCOPES : BASE_SCOPES

            const client = window.google.accounts.oauth2.initCodeClient({
                client_id: GOOGLE_CLIENT_ID,
                scope: scopes.join(' '),
                ux_mode: 'popup',
                callback: async response => {
                    if (response.error) {
                        reject(new Error(response.error))
                        return
                    }
                    try {
                        await this.handleAuthCallback(response.code)
                        if (requestSharing) {
                            await this.dataService.saveSetting({
                                key: 'sync_drive_file_authorized',
                                value: true,
                            })
                        }
                        resolve(true)
                    } catch (err) {
                        reject(err)
                    }
                },
            })

            client.requestCode()
        })
    }

    /**
     * 用 authorization code 透過 Worker 換取 tokens
     * @param {string} code  Authorization code from Google
     * @param {string} [redirectUri='postmessage']  Web GIS 用 'postmessage'；原生 Android/iOS serverAuthCode 用 ''
     */
    async handleAuthCallback(code, redirectUri = 'postmessage') {
        const serverUrl = this.serverUrl.replace(/\/+$/, '')
        const res = await fetch(`${serverUrl}/api/auth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, redirect_uri: redirectUri }),
        })

        if (!res.ok) {
            const err = await res.json().catch(() => ({}))
            throw new Error(
                err.error || `Token exchange failed (${res.status})`
            )
        }

        const data = await res.json()
        const prevEmail = this.userInfo?.email?.toLowerCase() || null
        const prevRefreshToken = this.refreshToken
        this.accessToken = data.access_token
        // Google 增量授權／重授權常省略 refresh_token，未回傳時保留既有 refreshToken（待確認是否換帳號）
        if (data.refresh_token) {
            this.refreshToken = data.refresh_token
        }
        this.tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000

        // 切換到 Google 模式時清除自架登入（與 _saveSelfHostCredentials 對稱，
        // 修復單向互斥：原本自架登入會清 Google token，但 Google 登入不會清
        // selfHostToken，會殘留殭屍憑證導致 isSelfHostMode() 永久為真）
        const wasSelfHost = !!this.selfHostToken
        this.selfHostToken = null
        this.selfHostUsername = null
        await this.dataService.saveSetting({
            key: 'sync_selfhost',
            value: null,
        })
        if (wasSelfHost) {
            await this.dataService.saveSetting({
                key: 'sync_last_backup',
                value: null,
            })
        }

        // 取得使用者資訊
        await this.fetchUserInfo()
        const newEmail = this.userInfo?.email?.toLowerCase() || null
        if (!data.refresh_token) {
            this.refreshToken =
                prevEmail && newEmail && prevEmail !== newEmail
                    ? null
                    : prevRefreshToken
        }

        // 儲存 tokens
        await this.saveTokens()

        const autoSyncSetting =
            await this.dataService.getSetting('sync_auto_enabled')
        if (
            localStorage.getItem('sync_auto_enabled') === 'true' ||
            autoSyncSetting?.value === true
        ) {
            this.startAutoSync()
        }
    }

    /**
     * 透過 Worker 刷新 access token（含 single-flight 合併鎖，防止併發刷新互毀 token）
     */
    async refreshAccessToken() {
        if (!this.refreshToken) throw new Error('No refresh token')
        if (this._refreshPromise) {
            return this._refreshPromise
        }

        const epoch = this._sessionEpoch
        this._refreshPromise = this._refreshAccessTokenImpl(epoch).finally(
            () => {
                this._refreshPromise = null
            }
        )
        return this._refreshPromise
    }

    async _refreshAccessTokenImpl(epoch) {
        if (!this.refreshToken) throw new Error('No refresh token')

        const controller =
            typeof AbortController === 'function'
                ? new AbortController()
                : null
        const timeoutId = controller
            ? setTimeout(() => controller.abort(), 5000)
            : null
        try {
            const serverUrl = this.serverUrl.replace(/\/+$/, '')
            const res = await fetch(`${serverUrl}/api/auth/refresh`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh_token: this.refreshToken }),
                ...(controller ? { signal: controller.signal } : {}),
            })

            if (!res.ok) {
                // Refresh token 可能已失效，清除登入狀態（凡持有 _withSyncLock 期間皆繞過外層鎖，避免 restoreFromDrive/deleteAllCloudData 死鎖）
                if (res.status === 400 || res.status === 401) {
                    await this.signOut({
                        bypassLock: this._syncing || this._syncLockDepth > 0,
                    })
                    throw new Error('Session expired, please sign in again')
                }
                throw new Error(`Token refresh failed (${res.status})`)
            }

            const data = await res.json()
            // 若刷新途中已登出，禁止將舊 session 的 token 寫回狀態與 IndexedDB
            if (epoch !== this._sessionEpoch) {
                return
            }
            this.accessToken = data.access_token
            this.tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000
            await this.saveTokens()
        } catch (err) {
            console.error('[SyncService] refreshAccessToken error:', err)
            throw err
        } finally {
            if (timeoutId !== null) clearTimeout(timeoutId)
        }
    }

    /**
     * 取得 Google 使用者資訊
     */
    async fetchUserInfo() {
        try {
            const res = await fetch(
                'https://www.googleapis.com/oauth2/v2/userinfo',
                {
                    cache: 'no-store',
                    headers: { Authorization: `Bearer ${this.accessToken}` },
                }
            )
            if (res.ok) {
                this.userInfo = await res.json()
            }
        } catch (err) {
            console.warn('[SyncService] fetchUserInfo error:', err)
        }
    }

    /**
     * 登出 — 清除所有 token 和狀態（透過 epoch 與互斥鎖確保進行中的同步不回寫殘留狀態）
     */
    async signOut(options = {}) {
        const { bypassLock = false } = options || {}
        this._sessionEpoch++
        this.stopAutoSync()
        this.stopAutoBackup()
        if (bypassLock) {
            return this._signOutUnlocked()
        }
        return this._withSyncLock(() => this._signOutUnlocked())
    }

    async _signOutUnlocked() {
        // 呼叫原生登出
        if (isNative) {
            try {
                const { SocialLogin } = await import(
                    '@capgo/capacitor-social-login'
                )
                await SocialLogin.logout({ provider: 'google' })
            } catch (e) {
                // offline mode 不支援 logout — 靜默忽略
                console.warn(
                    '[SyncService] Native logout not supported in offline mode'
                )
            }
        }

        if (this.selfHostToken && this.serverUrl) {
            await this._selfHostFetch('/logout', { method: 'POST' }).catch(() => {})
        }

        this.accessToken = null
        this.refreshToken = null
        this.tokenExpiresAt = null
        this.userInfo = null
        this.selfHostToken = null
        this.selfHostUsername = null
        this.stopAutoSync()
        this.stopAutoBackup()

        // 登出時輪換裝置 ID，防止同一瀏覽器切換帳號時引發裝置歸屬衝突
        localStorage.removeItem('sync_device_id')
        this.deviceId = this.getDeviceId()

        await this.dataService.saveSetting({ key: 'sync_tokens', value: null })
        await this.dataService.saveSetting({
            key: 'sync_selfhost',
            value: null,
        })
        await this.dataService.saveSetting({
            key: 'sync_last_backup',
            value: null,
        })
        await this.dataService.saveSetting({
            key: 'sync_auto_enabled',
            value: false,
        })
        await this.dataService.saveSetting({
            key: 'sync_auto_backup_enabled',
            value: false,
        })
        await this.dataService.saveSetting({
            key: 'sync_drive_file_authorized',
            value: false,
        })
    }

    /**
     * 儲存 token 到 IndexedDB
     */
    async saveTokens() {
        await this.dataService.saveSetting({
            key: 'sync_tokens',
            value: {
                access_token: this.accessToken,
                refresh_token: this.refreshToken,
                expires_at: this.tokenExpiresAt,
                user_info: this.userInfo,
                updated_at: Date.now(),
            },
        })
    }

    /**
     * 檢查是否已授權共享檔案權限
     * @returns {Promise<boolean>}
     */
    async isSharingAuthorized() {
        const setting = await this.dataService.getSetting(
            'sync_drive_file_authorized'
        )
        return !!setting?.value
    }

    /**
     * 確保已取得共享檔案權限，若無則引導使用者進行二次授權
     * @returns {Promise<boolean>}
     */
    async ensureSharingPermission() {
        await this.ensureValidToken()

        const authorized = await this.isSharingAuthorized()
        if (authorized) {
            return true
        }

        // 彈出確認提示，讓使用者知道為何要進行二次授權
        const confirm = await import('./utils.js').then(m => m.customConfirm)
        const proceeds = await confirm(
            '【共用功能授權提示】\n\n此操作需要額外的 Google Drive 讀寫權限（存取此應用程式建立的共享檔案）。\n\n我們將為您發起二次授權，請在隨後出現的 Google 登入視窗中，勾選並同意「查看及編輯使用此 App 建立的特定檔案」權限。'
        )
        if (!proceeds) {
            throw new Error('使用者取消了權限請求，無法執行此操作。')
        }

        // 發起帶有共享 scopes 的登入
        const success = await this.signIn(true)
        if (!success) {
            throw new Error('共享權限授權失敗')
        }
        return true
    }

    // ──────────────────────────────────────────────
    // Server URL Management
    // ──────────────────────────────────────────────

    /**
     * 取得同步伺服器 URL
     * @returns {string}
     */
    getServerUrl() {
        return this.serverUrl
    }

    /**
     * 設定同步伺服器 URL
     * @param {string} url
     */
    async setServerUrl(url) {
        if (!url || typeof url !== 'string' || !url.trim()) {
            this.serverUrl = ''
            await this.dataService.saveSetting({
                key: 'sync_server_url',
                value: '',
            })
            return
        }
        let parsed
        try {
            parsed = new URL(url.trim())
        } catch (_) {
            throw new Error('伺服器網址格式不正確')
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            throw new Error('伺服器網址通訊協定必須為 http 或 https')
        }
        if (parsed.username || parsed.password) {
            throw new Error('伺服器網址不得包含帳號密碼')
        }
        this.serverUrl = parsed.origin
        await this.dataService.saveSetting({
            key: 'sync_server_url',
            value: this.serverUrl,
        })
    }

    // ──────────────────────────────────────────────
    // Self-Hosted Sync（純自架伺服器，SQLite，不綁 Google）
    //
    // 與 Google Drive transport 並行的第二條資料通道：
    // 資料層（normalized change arrays / JSON 備份）完全共用，
    // 只差在 transport（HTTP REST vs Drive API）。
    // 部署與設定說明見 repo 根目錄 SELF_HOST.md。
    // ──────────────────────────────────────────────

    /** @type {string|null} 最近一次 self-host API 錯誤（供 UI 顯示） */
    _selfHostLastError = null

    _selfHostHeaders() {
        return {
            Authorization: `Bearer ${this.selfHostToken}`,
        }
    }

    async _selfHostFetch(path, options = {}) {
        const { headers: customHeaders, ...restOptions } = options
        const res = await fetch(`${this.serverUrl}/api/selfhost${path}`, {
            // self-host API 狀態回應不可快取（PUT 後緊接的 GET 若讀快取會過期）
            cache: 'no-store',
            ...restOptions,
            headers: {
                ...this._selfHostHeaders(),
                ...(options.body
                    ? { 'Content-Type': 'application/json' }
                    : {}),
                ...customHeaders,
            },
        })
        const isProxyAuthChallenge = res.headers
            ?.get?.('www-authenticate')
            ?.toLowerCase()
            ?.startsWith('basic')
        if (res.status === 401 && !isProxyAuthChallenge) {
            // token 被伺服器端清除（例如 DB 重設或主動 logout）→ 自動登出並遞增 sessionEpoch 停止排程
            this._sessionEpoch++
            this.selfHostToken = null
            this.selfHostUsername = null
            this.stopAutoSync()
            this.stopAutoBackup()
            await this.dataService
                .saveSetting({ key: 'sync_selfhost', value: null })
                .catch(() => {})
        }
        return res
    }

    /**
     * 註冊 self-host 帳號
     * @param {string} username 帳號名稱（2-32 字元：英數/_/-）
     * @param {string} pin PIN 碼（4-64 字元）
     * @returns {Promise<{username: string, alreadyRegistered: boolean}>}
     */
    async selfHostRegister(username, pin) {
        let res = await fetch(`${this.serverUrl}/api/selfhost/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username,
                pin,
                deviceId: this.deviceId,
            }),
        })
        let data = await res.json().catch(() => ({}))
        // 若此裝置已被其他帳號註冊過（切換帳號情境），自動輪換新 deviceId 重試
        if (res.status === 409 && data.error?.includes('Device belongs to another account')) {
            localStorage.removeItem('sync_device_id')
            this.deviceId = this.getDeviceId()
            res = await fetch(`${this.serverUrl}/api/selfhost/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username,
                    pin,
                    deviceId: this.deviceId,
                }),
            })
            data = await res.json().catch(() => ({}))
        }
        if (!res.ok) {
            throw new Error(data.error || `註冊失敗 (${res.status})`)
        }
        return this._saveSelfHostCredentials(data.token, data.username)
    }

    /**
     * 登入 self-host 帳號
     * @param {string} username
     * @param {string} pin
     * @returns {Promise<{username: string}>}
     */
    async selfHostLogin(username, pin) {
        const res = await fetch(`${this.serverUrl}/api/selfhost/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, pin }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
            throw new Error(data.error || `登入失敗 (${res.status})`)
        }
        return this._saveSelfHostCredentials(data.token, data.username)
    }

    /** 儲存 self-host 憑證並啟動自動同步 */
    async _saveSelfHostCredentials(token, username) {
        // 切換到 self-host 模式時清除 Google 登入（避免雙模式混淆）
        this.accessToken = null
        this.refreshToken = null
        this.tokenExpiresAt = null
        this.userInfo = null
        this.driveFileAuthorized = false
        localStorage.removeItem('sync_drive_file_authorized')
        this.selfHostToken = token
        this.selfHostUsername = username

        await this.dataService.saveSetting({
            key: 'sync_tokens',
            value: null,
        })
        await this.dataService.saveSetting({
            key: 'sync_drive_file_authorized',
            value: false,
        })
        await this.dataService.saveSetting({
            key: 'sync_last_backup',
            value: null,
        })
        await this.dataService.saveSetting({
            key: 'sync_selfhost',
            value: { token, username, updated_at: Date.now() },
        })

        // 立即跑一次同步（拉取其他裝置的歷史變更）
        await this.performSync(true).catch(err => {
            console.warn('[SyncService] 首次 self-host 同步失敗:', err)
        })
        const autoSyncSetting =
            await this.dataService.getSetting('sync_auto_enabled')
        if (
            localStorage.getItem('sync_auto_enabled') === 'true' ||
            autoSyncSetting?.value === true
        ) {
            this.startAutoSync()
        }
        return { username }
    }

    /** 測試 self-host 伺服器是否可達（GET /api/health） */
    async selfHostCheckServer(urlOverride) {
        // urlOverride：供「測試連線」按鈕測試輸入框當前值（未儲存前的地址）
        const target = urlOverride?.trim() || this.serverUrl
        const res = await fetch(`${target}/api/health`, {
            cache: 'no-store',
        })
        if (!res.ok) return false
        const data = await res.json().catch(() => ({}))
        return data.selfHosted === true
    }

    // ──────────────────────────────────────────────
    // Self-Host — Shared Ledgers（跨帳號共用帳本）
    //
    // 語意與 Google Drive 版共用帳本一致（完整比對式 log），
    // 差異在 transport：Drive file → server 端 shared ledger 記錄。
    // sharedFileId 在 self-host 模式 = ledger uuid（= 共用 code）。
    // ──────────────────────────────────────────────

    /**
     * 讀取共用帳本 content。
     * @returns {Promise<{uuid, name, content}|null>}（404 → null）
     */
    async _selfHostSharedFetch(uuid) {
        const res = await this._selfHostFetch(
            `/shared/${encodeURIComponent(uuid)}`
        )
        if (res.status === 404) return null
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            const err = new Error(
                data.error || `Shared ledger fetch failed (${res.status})`
            )
            err.status = res.status
            throw err
        }
        return res.json()
    }

    /**
     * 覆寫共用帳本 content（完整比對式，同 Drive 版 _updateFile 語意）。
     */
    async _selfHostSharedPut(uuid, content) {
        const res = await this._selfHostFetch(
            `/shared/${encodeURIComponent(uuid)}`,
            {
                method: 'PUT',
                body: JSON.stringify({ content }),
            }
        )
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            throw new Error(data.error || `Shared ledger update failed (${res.status})`)
        }
        return res.json()
    }

    /**
     * 建立共用帳本（owner = 目前帳號，附初始快照）。
     */
    async _selfHostSharedCreate(uuid, name, content) {
        const res = await this._selfHostFetch('/shared', {
            method: 'POST',
            body: JSON.stringify({ ledgerUuid: uuid, name, content }),
        })
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            throw new Error(data.error || `Shared ledger create failed (${res.status})`)
        }
        return res.json()
    }

    /** 解析共用 code（完整 uuid 或前 8 字）→ {found, uuid, name} */
    async _selfHostSharedLookup(code) {
        const res = await this._selfHostFetch(
            `/shared/lookup?code=${encodeURIComponent(code)}`
        )
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            throw new Error(data.error || `Shared ledger lookup failed (${res.status})`)
        }
        return res.json()
    }

    /** 邀請使用者加入共用帳本（owner 專用）。 */
    async _selfHostSharedAddMember(uuid, username) {
        const res = await this._selfHostFetch(
            `/shared/${encodeURIComponent(uuid)}/members`,
            {
                method: 'POST',
                body: JSON.stringify({ username }),
            }
        )
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            throw new Error(data.error || `Add shared member failed (${res.status})`)
        }
        return res.json()
    }

    /** 列出共用帳本成員。@returns {Promise<{members, isOwner}>} */
    async _selfHostSharedListMembers(uuid) {
        const res = await this._selfHostFetch(
            `/shared/${encodeURIComponent(uuid)}/members`
        )
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            throw new Error(data.error || `List shared members failed (${res.status})`)
        }
        return res.json()
    }

    /** 移除成員（owner 專用）。 */
    async _selfHostSharedRemoveMember(uuid, username) {
        const res = await this._selfHostFetch(
            `/shared/${encodeURIComponent(uuid)}/members/${encodeURIComponent(username)}`,
            { method: 'DELETE' }
        )
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            throw new Error(data.error || `Remove shared member failed (${res.status})`)
        }
        return res.json()
    }

    /** 刪除共用帳本（owner 專用）。 */
    async _selfHostSharedDelete(uuid) {
        const res = await this._selfHostFetch(
            `/shared/${encodeURIComponent(uuid)}`,
            { method: 'DELETE' }
        )
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            throw new Error(data.error || `Delete shared ledger failed (${res.status})`)
        }
        return res.json()
    }

    // ──────────────────────────────────────────────
    // Self-Host — Admin（帳號管理）
    // ──────────────────────────────────────────────

    /**
     * 管理端建立帳號（admin token）。
     * @returns {Promise<{id, username, pin}>} pin 僅回傳一次
     */
    async adminCreateUser(username, pin) {
        const res = await this._selfHostFetch('/admin/users', {
            method: 'POST',
            body: JSON.stringify({ username, pin }),
        })
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            const err = new Error(data.error || `建立帳號失敗 (${res.status})`)
            if (data.code) err.code = data.code
            throw err
        }
        return res.json()
    }

    /** @returns {Promise<{users, registerEnabled}>} */
    async adminListUsers() {
        const res = await this._selfHostFetch('/admin/users')
        if (res.status === 403) {
            const data = await res.json().catch(() => ({}))
            const err = new Error(
                data.code === 'WEB_ADMIN_DISABLED'
                    ? data.error || '網頁帳號管理已停用（僅允許 CLI）'
                    : '需要管理員權限'
            )
            if (data.code) err.code = data.code
            throw err
        }
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            const err = new Error(data.error || `帳號列表失敗 (${res.status})`)
            if (data.code) err.code = data.code
            throw err
        }
        return res.json()
    }

    /** 重置 PIN。@returns {Promise<{username, pin}>} */
    async adminResetPin(username, pin) {
        const res = await this._selfHostFetch(
            `/admin/users/${encodeURIComponent(username)}/reset-pin`,
            {
                method: 'POST',
                body: JSON.stringify({ pin }),
            }
        )
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            const err = new Error(data.error || `重置 PIN 失敗 (${res.status})`)
            if (data.code) err.code = data.code
            throw err
        }
        return res.json()
    }

    /** 刪除帳號。 */
    async adminDeleteUser(username) {
        const res = await this._selfHostFetch(
            `/admin/users/${encodeURIComponent(username)}`,
            { method: 'DELETE' }
        )
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            const err = new Error(data.error || `刪除帳號失敗 (${res.status})`)
            if (data.code) err.code = data.code
            throw err
        }
        return res.json()
    }

    /** 開關公開註冊。 */
    async adminSetRegister(enabled) {
        const res = await this._selfHostFetch('/admin/settings/register', {
            method: 'PUT',
            body: JSON.stringify({ enabled: !!enabled }),
        })
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            const err = new Error(data.error || `註冊開關失敗 (${res.status})`)
            if (data.code) err.code = data.code
            throw err
        }
        return res.json()
    }

    // ──────────────────────────────────────────────
    // Self-Host — Shared Ledger 同步（完整比對式，與 Drive 版語意一致）
    // ──────────────────────────────────────────────

    /**
     * 將本地變更推送進 self-host 共用帳本。
     * 與 Drive 版 pushSharedLedgerChanges 相同的完整比對式邏輯：
     * 本地 sync_log（該 ledger 的）vs 雲端 log，缺的補推後完整覆寫。
     */
    async _selfHostPushSharedLedgerChanges() {
        const ledgers = await this.dataService.getLedgers()
        const sharedLedgers = ledgers.filter(
            l => l.isShared && (l.sharedProvider === 'selfhost' || (!l.sharedProvider && l.sharedFileId === l.uuid))
        )

        for (const ledger of sharedLedgers) {
            try {
                const allLocalChanges = await this.dataService.getChangesSince(
                    0,
                    { sharedLedgerUuid: ledger.uuid }
                )
                if (allLocalChanges.length === 0) continue

                let shared = null
                try {
                    shared = await this._selfHostSharedFetch(ledger.sharedFileId)
                } catch (fetchErr) {
                    const isRevoked =
                        fetchErr?.status === 403 ||
                        fetchErr?.status === 404 ||
                        (fetchErr.message &&
                            (fetchErr.message.includes('403') ||
                                fetchErr.message.includes('404')))
                    if (isRevoked) {
                        console.warn(`[SyncService] 自架共用帳本 "${ledger.name}" 已被雲端刪除或權限撤銷 (403/404)，自動降級為個人帳本`)
                        await this.dataService.updateLedger(ledger.id, {
                            isShared: false,
                            sharedFileId: null,
                            sharedProvider: null,
                            type: 'personal',
                        }, true)
                        continue
                    }
                    throw fetchErr
                }
                if (!shared) {
                    console.warn(
                        `[SyncService] 自架共用帳本 "${ledger.name}" 在雲端不存在 (404)，自動降級為個人帳本`
                    )
                    await this.dataService.updateLedger(ledger.id, {
                        isShared: false,
                        sharedFileId: null,
                        sharedProvider: null,
                        type: 'personal',
                    }, true)
                    continue
                }
                const cloudChanges = shared.content?.changes || []

                const cloudKeySet = new Set()
                cloudChanges.forEach(log => {
                    cloudKeySet.add(this._changeKey(log))
                })

                const myMissingChanges = allLocalChanges
                    .map(log => ({ ...log, deviceId: this.deviceId }))
                    .filter(log => !cloudKeySet.has(this._changeKey(log)))

                if (myMissingChanges.length > 0) {
                    const payload = {
                        deviceId: this.deviceId,
                        timestamp: Date.now(),
                        changes: myMissingChanges,
                    }
                    await this._selfHostSharedPut(ledger.sharedFileId, payload)
                    console.log(
                        `[SyncService] pushShared (self-host): "${ledger.name}" 推送了 ${myMissingChanges.length} 筆變更`
                    )
                }

                const pushedIds = allLocalChanges
                    .filter(log => typeof log.id === 'number')
                    .map(log => log.id)
                if (
                    pushedIds.length > 0 &&
                    this.dataService.deleteSyncLogsByIds
                ) {
                    await this.dataService.deleteSyncLogsByIds(pushedIds)
                }
            } catch (e) {
                console.error(
                    `[SyncService] pushSharedLedgerChanges (self-host) failed for "${ledger.name}":`,
                    e.message
                )
            }
        }
    }

    /**
     * 從 self-host 共用帳本拉取其他成員的變更（完整比對式）。
     * 與 Drive 版 pullSharedLedgerChanges 相同的 appliedKeys 去重邏輯。
     */
    async _selfHostPullSharedLedgerChanges() {
        const ledgers = await this.dataService.getLedgers()
        // 僅拉取自架共用帳本（排除 Google Drive 共用帳本）
        const sharedLedgers = ledgers.filter(
            l =>
                l.isShared &&
                l.sharedFileId &&
                l.sharedProvider !== 'gdrive' &&
                !l.sharedManifestId
        )

        const appliedKeysSetting = await this.dataService.getSetting(
            'sync_shared_applied_keys'
        )
        const appliedKeys = new Set(appliedKeysSetting?.value || [])
        const seenInBatch = new Set()
        let appliedAdded = false

        for (const ledger of sharedLedgers) {
            try {
                const shared = await this._selfHostSharedFetch(ledger.sharedFileId)
                const changes = shared?.content?.changes
                if (!Array.isArray(changes)) continue

                const ledgerChanges = []
                for (const change of changes) {
                    if (
                        !change ||
                        typeof change !== 'object' ||
                        !ALLOWED_SHARED_STORES.has(change.storeName)
                    ) {
                        continue
                    }
                    if (change.deviceId === this.deviceId) continue
                    if (
                        change.storeName === 'ledgers' &&
                        change.data?.uuid &&
                        change.data.uuid !== ledger.uuid
                    ) {
                        continue
                    }
                    if (
                        change.storeName !== 'ledgers' &&
                        change.data?.ledgerUuid &&
                        change.data.ledgerUuid !== ledger.uuid
                    ) {
                        continue
                    }
                    if (
                        change.storeName !== 'ledgers' &&
                        change.data &&
                        !change.data.ledgerUuid
                    ) {
                        change.data = {
                            ...change.data,
                            ledgerUuid: ledger.uuid,
                        }
                    }
                    const key = this._changeKey(change)
                    if (appliedKeys.has(key) || seenInBatch.has(key)) continue
                    seenInBatch.add(key)
                    ledgerChanges.push(change)
                }

                if (ledgerChanges.length > 0) {
                    console.log(
                        `[SyncService] pullShared (self-host): 收到 ${ledgerChanges.length} 筆遠端變更，準備套用...`
                    )
                    ledgerChanges.sort((a, b) => a.timestamp - b.timestamp)
                    const appliedNow = await this.applyRemoteChanges(
                        ledgerChanges,
                        { isShared: true, allowedLedgerUuid: ledger.uuid }
                    )
                    const successfulKeys =
                        appliedNow instanceof Set || Array.isArray(appliedNow)
                            ? appliedNow
                            : ledgerChanges.map(c => this._changeKey(c))
                    for (const key of successfulKeys) {
                        if (!appliedKeys.has(key)) {
                            appliedKeys.add(key)
                            appliedAdded = true
                        }
                    }
                }
            } catch (e) {
                console.warn(
                    `[SyncService] pullSharedLedgerChanges (self-host) failed for ledger ${ledger.name}:`,
                    e.message
                )
            }
        }

        // 僅於有新增已套用鍵時持久化（全量保留，與 Drive 版 C2 / R1 / N1 / N4 對齊）
        if (appliedAdded) {
            await this.dataService.saveSetting({
                key: 'sync_shared_applied_keys',
                value: [...appliedKeys],
            })
        }
    }

    /**
     * 將本地 change log 推送到自架伺服器
     * （changes 收集邏輯與 Google Drive 版完全相同）
     */
    async _selfHostPushChanges() {
        if (!this.selfHostToken) return

        const pushKey = `sync_last_push_timestamp_selfhost_${this.selfHostUsername || 'default'}`
        const lastPush = await this.dataService.getSetting(pushKey)
        let since = lastPush?.value || 0

        // 時鐘回撥防禦：若記錄的水位高於當前時間，代表系統時鐘曾回撥，重設水位自 0 重推未同步項目
        if (since > Date.now()) {
            since = 0
        }

        // 若為此自架伺服器/帳號之初次推送，且本機已有既有資料，確保本機所有歷史資料皆已編入 sync_log 供完整遷移
        if (!lastPush || !lastPush.value) {
            if (typeof this.dataService.seedAllDataToSyncLog === 'function') {
                await this.dataService.seedAllDataToSyncLog()
            }
            since = 0
        }
        let guard = 0
        const pushedKeys = new Set()

        // 批次推送：從最舊的變更開始，逐批（≤5000 筆/批，server 端上限）推完。
        // 安全前提：
        // - getChangesSince 用 >= 邊界；本輪推送以 pushedKeys 記憶體去重防重覆
        // - 若批次於同時間戳截斷，優先在時間戳交界處切分批次或保持當前時間戳游標，避免 maxTimestamp + 1 漏掉同毫秒變更
        // - server 端以 5-part key 去重（冪等），邊界重送/重試皆安全
        while (guard++ < 1000) {
            const rawChanges = await this.dataService.getChangesSince(since)
            const changes = rawChanges.filter(c => !pushedKeys.has(this._changeKey(c)))
            if (changes.length === 0) break

            let batch
            if (changes.length > 5000) {
                if (
                    changes[4999].timestamp === changes[5000].timestamp &&
                    changes[0].timestamp < changes[4999].timestamp
                ) {
                    const cutoffTs = changes[4999].timestamp
                    const cutIdx = changes.findIndex(c => c.timestamp === cutoffTs)
                    batch = changes.slice(0, cutIdx > 0 ? cutIdx : 5000)
                } else {
                    batch = changes.slice(0, 5000)
                }
            } else {
                batch = changes
            }

            const res = await this._selfHostFetch('/push', {
                method: 'POST',
                body: JSON.stringify({
                    deviceId: this.deviceId,
                    changes: batch,
                }),
            })
            if (!res.ok) {
                const data = await res.json().catch(() => ({}))
                if (res.status === 403 && data.error?.includes('Device belongs to another account')) {
                    localStorage.removeItem('sync_device_id')
                    this.deviceId = this.getDeviceId()
                }
                this._selfHostLastError = data.error || `push 失敗 (${res.status})`
                throw new Error(this._selfHostLastError)
            }

            for (const c of batch) {
                pushedKeys.add(this._changeKey(c))
            }

            const ledgers = (await this.dataService.getLedgers?.()) || []
            const sharedUuids = new Set(
                ledgers.filter(l => l.isShared).map(l => l.uuid)
            )
            const idsToDelete = batch
                .filter(
                    c =>
                        typeof c.id === 'number' &&
                        !(
                            c.storeName === 'ledgers' &&
                            sharedUuids.has(c.data?.uuid)
                        )
                )
                .map(c => c.id)
            if (
                idsToDelete.length > 0 &&
                this.dataService.deleteSyncLogsByIds
            ) {
                await this.dataService.deleteSyncLogsByIds(idsToDelete)
            }

            const maxTimestamp = Math.max(...batch.map(c => c.timestamp))
            await this.dataService.saveSetting({
                key: pushKey,
                value: maxTimestamp,
            })
            await this.dataService.saveSetting({
                key: 'sync_last_push_timestamp',
                value: maxTimestamp,
            })

            const hasMoreSameTs =
                changes.length > batch.length &&
                changes[batch.length].timestamp === maxTimestamp
            since = hasMoreSameTs ? maxTimestamp : maxTimestamp + 1
        }
    }

    /**
     * 從自架伺服器拉取其他裝置的變更並合併
     */
    async _selfHostPullChanges() {
        if (!this.selfHostToken) return

        // 全量拉取 + 本端 appliedKeys 去重（與 _selfHostPullSharedLedgerChanges
        // 相同模式）。
        // 舊實作用本端 Date.now() 記錄上次拉取時間、server 端再以
        // c.timestamp >= since 過濾遠端變更——但 c.timestamp 是各裝置「產生變更
        // 時」的本地時間，裝置 B 離線期間產生的變更時間戳早於 A 的上次拉取時間，
        // 會被永久過濾掉，造成跨裝置漏帳。
        // 安全前提：applyRemoteChanges 冪等（add 遇同 uuid 轉 update、
        // update/delete 皆冪等），重放已套用過的變更等同 no-op。
        const res = await this._selfHostFetch(
            `/pull?deviceId=${encodeURIComponent(this.deviceId)}`
        )
        if (!res.ok) {
            const data = await res.json().catch(() => ({}))
            this._selfHostLastError = data.error || `pull 失敗 (${res.status})`
            throw new Error(this._selfHostLastError)
        }
        const data = await res.json()

        const appliedKeysSetting = await this.dataService.getSetting(
            'sync_selfhost_applied_keys'
        )
        const appliedKeys = new Set(appliedKeysSetting?.value || [])
        const seenInBatch = new Set()

        const allRemoteChanges = []
        for (const device of data.devices || []) {
            for (const change of device.changes || []) {
                if (change.deviceId === this.deviceId) continue
                const key = this._changeKey(change)
                const legacyKey = `${change.deviceId || 'unknown'}|${change.timestamp}|${change.operation}|${change.storeName}`
                if (
                    appliedKeys.has(key) ||
                    appliedKeys.has(legacyKey) ||
                    seenInBatch.has(key)
                )
                    continue
                seenInBatch.add(key)
                allRemoteChanges.push(change)
            }
        }

        let appliedAdded = false
        if (allRemoteChanges.length > 0) {
            allRemoteChanges.sort((a, b) => a.timestamp - b.timestamp)
            const appliedNow = await this.applyRemoteChanges(allRemoteChanges)
            const successfulKeys =
                appliedNow instanceof Set || Array.isArray(appliedNow)
                    ? appliedNow
                    : allRemoteChanges.map(c => this._changeKey(c))
            for (const key of successfulKeys) {
                if (!appliedKeys.has(key)) {
                    appliedKeys.add(key)
                    appliedAdded = true
                }
            }
        }

        // 僅於有新增已套用鍵時持久化（全量保留，與 Drive 版 C2 / R1 / N1 / N4 對齊）
        if (appliedAdded) {
            await this.dataService.saveSetting({
                key: 'sync_selfhost_applied_keys',
                value: [...appliedKeys],
            })
        }
        await this.dataService.saveSetting({
            key: 'sync_last_sync',
            value: Date.now(),
        })
    }

    /** 備份資料到自架伺服器（JSON 內容與 Drive 版相同） */
    async _selfHostBackup() {
        if (!this.selfHostToken) return

        const exportData = await this.dataService.exportDataForSync()
        exportData.backup_device = this.deviceId
        exportData.backup_timestamp = Date.now()

        const fileName = `backup_${new Date().toISOString().replace(/[:.]/g, '-')}.json`
        const content = JSON.stringify(exportData)

        const res = await this._selfHostFetch('/backup', {
            method: 'POST',
            body: JSON.stringify({ fileName, content, deviceId: this.deviceId }),
        })
        if (!res.ok && res.status !== 201) {
            const data = await res.json().catch(() => ({}))
            this._selfHostLastError = data.error || `backup 失敗 (${res.status})`
            throw new Error(this._selfHostLastError)
        }

        await this.dataService.saveSetting({
            key: 'sync_last_backup',
            value: { timestamp: Date.now(), fileName, provider: 'selfhost' },
        })
    }

    /** 列出自架伺服器上的備份（回傳格式與 Drive 版相容：id/name/size/createdTime） */
    async _selfHostListBackups() {
        if (!this.selfHostToken) return []
        const res = await this._selfHostFetch('/backups')
        if (!res.ok) throw new Error(`Failed to list backups (${res.status})`)
        const data = await res.json()
        return data.backups || []
    }

    /** 從自架伺服器下載備份內容 */
    async _selfHostRestore(backupId) {
        if (!this.selfHostToken) throw new Error('Not signed in')
        const res = await this._selfHostFetch(`/backups/${encodeURIComponent(backupId)}`)
        if (!res.ok) {
            throw new Error(`Failed to download backup (${res.status})`)
        }
        return await res.json()
    }

    /** 刪除自架伺服器上的備份 */
    async _selfHostDeleteBackup(backupId) {
        if (!this.selfHostToken) return
        const res = await this._selfHostFetch(
            `/backups/${encodeURIComponent(backupId)}`,
            { method: 'DELETE' }
        )
        if (!res.ok && res.status !== 404) {
            throw new Error(`Failed to delete backup (${res.status})`)
        }
    }

    // ──────────────────────────────────────────────
    // Google Drive — Backup
    // ──────────────────────────────────────────────

    /**
     * 備份資料到雲端（Google Drive 或自架伺服器）
     * @returns {Promise<object>} 備份檔案的 metadata
     */
    async backupToDrive() {
        const runBackup = async () => {
            if (this.selfHostToken) return this._selfHostBackup()
            await this.ensureValidToken()

            const exportData = await this.dataService.exportDataForSync()
            exportData.backup_device = this.deviceId
            exportData.backup_timestamp = Date.now()

            const fileName = `backup_${new Date().toISOString().replace(/[:.]/g, '-')}.json`
            const fileContent = JSON.stringify(exportData)

            // 使用 multipart upload
            const metadata = {
                name: fileName,
                parents: ['appDataFolder'],
                mimeType: 'application/json',
            }

            const boundary = '-------314159265358979323846'
            const body = [
                `--${boundary}`,
                'Content-Type: application/json; charset=UTF-8',
                '',
                JSON.stringify(metadata),
                `--${boundary}`,
                'Content-Type: application/json; charset=UTF-8',
                '',
                fileContent,
                `--${boundary}--`,
            ].join('\r\n')

            const res = await this._driveFetch(
                'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': `multipart/related; boundary=${boundary}`,
                    },
                    body,
                }
            )

            if (!res.ok) {
                const err = await res.json().catch(() => ({}))
                throw new Error(
                    err.error?.message || `Backup failed (${res.status})`
                )
            }

            const uploaded = await res.json()
            if (!uploaded?.id) {
                throw new Error('Backup failed: missing file id from Drive')
            }

            // 記錄最後備份時間（僅在確認 Drive 回傳檔案 ID 後寫入）
            await this.dataService.saveSetting({
                key: 'sync_last_backup',
                value: {
                    timestamp: Date.now(),
                    fileName,
                    fileId: uploaded.id,
                    provider: 'gdrive',
                },
            })

            // 備份成功後再清理舊備份（避免上傳失敗時先誤刪舊備份）
            await this.cleanupOldBackups()

            return uploaded
        }
        return this._syncLockDepth > 0
            ? runBackup()
            : this._withSyncLock(runBackup)
    }

    /**
     * 列出所有備份檔案（Google Drive 或自架伺服器）
     * @returns {Promise<Array>} 備份列表
     */
    async listBackups() {
        if (this.selfHostToken) return this._selfHostListBackups()

        const allFiles = []
        let pageToken = null
        const fields = encodeURIComponent(
            'nextPageToken,files(id,name,size,createdTime,modifiedTime,trashed)'
        )
        const orderBy = encodeURIComponent('createdTime desc')
        do {
            const pageParam = pageToken
                ? `&pageToken=${encodeURIComponent(pageToken)}`
                : ''
            const res = await this._driveFetch(
                `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=${fields}&orderBy=${orderBy}&pageSize=100${pageParam}`
            )

            if (!res.ok)
                throw new Error(`Failed to list backups (${res.status})`)
            const data = await res.json()
            if (Array.isArray(data.files)) {
                allFiles.push(...data.files)
            }
            pageToken = data.nextPageToken || null
        } while (pageToken)

        // 直接列出 appDataFolder 後於客戶端過濾與排序：
        // 避免 Drive `name contains 'backup_'` 底線分詞/搜尋索引延遲導致剛備份檔案漏失，
        // 並確保即使 Drive API 忽略 orderBy 或跨頁排序不一致，最新備份仍排在最前
        return allFiles
            .filter(
                f =>
                    f &&
                    !f.trashed &&
                    (typeof f.name !== 'string' || f.name.startsWith('backup_'))
            )
            .sort((a, b) => {
                const ta =
                    Date.parse(a.createdTime || a.modifiedTime || '') || 0
                const tb =
                    Date.parse(b.createdTime || b.modifiedTime || '') || 0
                return tb - ta
            })
    }

    /**
     * 還原指定備份（Google Drive 或自架伺服器）
     * @param {string} fileId  備份 ID
     * @returns {Promise<object>} 備份資料
     */
    async restoreFromDrive(fileId) {
        return this._withSyncLock(async () => {
            if (this.selfHostToken) return this._selfHostRestore(fileId)

            const res = await this._driveFetch(
                `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`
            )

            if (!res.ok)
                throw new Error(`Failed to download backup (${res.status})`)
            return await res.json()
        })
    }

    /**
     * 刪除指定備份（Google Drive 或自架伺服器）
     * @param {string} fileId  備份 ID
     */
    async deleteBackup(fileId) {
        if (this.selfHostToken) return this._selfHostDeleteBackup(fileId)

        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
            {
                method: 'DELETE',
            }
        )

        if (!res.ok && res.status !== 404) {
            throw new Error(`Failed to delete backup (${res.status})`)
        }
    }

    /**
     * 刪除目前雲端通道（Google Drive appDataFolder 或自架伺服器）上的所有個人備份與同步日誌
     * （共用帳本與帳號本身維持不變；並重置本機個人同步游標避免舊狀態殘留）
     * @returns {Promise<{ provider: string, deletedFiles?: number, deletedBackups?: number, deletedDeviceLogs?: number, deletedSyncChanges?: number, fallback?: boolean }>}
     */
    async deleteAllCloudData() {
        return this._withSyncLock(async () => {
            if (!this.isSignedIn()) {
                throw new Error('尚未登入雲端同步服務')
            }

            if (this.selfHostToken) {
                const res = await this._selfHostFetch('/me/data', {
                    method: 'DELETE',
                })
                let summary
                if (res.ok) {
                    const data = await res.json().catch(() => ({}))
                    summary = {
                        provider: 'selfhost',
                        deletedBackups: Number(data.deletedBackups) || 0,
                        deletedDeviceLogs: Number(data.deletedDeviceLogs) || 0,
                        deletedSyncChanges:
                            Number(data.deletedSyncChanges) || 0,
                    }
                } else if (res.status === 404) {
                    // 舊版自架伺服器尚未提供 DELETE /me/data：退回逐筆刪除雲端備份檔
                    const backups = await this._selfHostListBackups()
                    let deletedBackups = 0
                    for (const b of backups) {
                        if (b?.id != null) {
                            await this._selfHostDeleteBackup(b.id)
                            deletedBackups++
                        }
                    }
                    summary = {
                        provider: 'selfhost',
                        deletedBackups,
                        deletedDeviceLogs: 0,
                        deletedSyncChanges: 0,
                        fallback: true,
                    }
                } else {
                    const errData = await res.json().catch(() => ({}))
                    throw new Error(
                        errData.error ||
                            `刪除自架雲端資料失敗 (${res.status})`
                    )
                }

                const pushKey = `sync_last_push_timestamp_selfhost_${this.selfHostUsername || 'default'}`
                await this.dataService.saveSetting({
                    key: 'sync_last_backup',
                    value: null,
                })
                await this.dataService.saveSetting({
                    key: 'sync_last_sync',
                    value: null,
                })
                await this.dataService.saveSetting({
                    key: 'sync_last_push_timestamp',
                    value: null,
                })
                await this.dataService.saveSetting({
                    key: pushKey,
                    value: null,
                })
                await this.dataService.saveSetting({
                    key: 'sync_selfhost_applied_keys',
                    value: [],
                })
                return summary
            }

            // Google Drive appDataFolder 通道：列出所有應用程式專屬檔案並逐一刪除
            await this.ensureValidToken()
            const allFiles = []
            let pageToken = null
            const fields = encodeURIComponent(
                'nextPageToken,files(id,name,trashed)'
            )
            do {
                const pageParam = pageToken
                    ? `&pageToken=${encodeURIComponent(pageToken)}`
                    : ''
                const res = await this._driveFetch(
                    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=${fields}&pageSize=100${pageParam}`
                )
                if (!res.ok) {
                    throw new Error(`無法讀取雲端檔案清單 (${res.status})`)
                }
                const data = await res.json()
                if (Array.isArray(data.files)) {
                    allFiles.push(...data.files)
                }
                pageToken = data.nextPageToken || null
            } while (pageToken)

            const targets = allFiles.filter(f => f && f.id && !f.trashed)
            let deletedFiles = 0
            for (const file of targets) {
                const delRes = await this._driveFetch(
                    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}`,
                    { method: 'DELETE' }
                )
                if (!delRes.ok && delRes.status !== 404) {
                    throw new Error(`刪除雲端檔案失敗 (${delRes.status})`)
                }
                deletedFiles++
            }

            await this.dataService.saveSetting({
                key: 'sync_last_backup',
                value: null,
            })
            await this.dataService.saveSetting({
                key: 'sync_last_sync',
                value: null,
            })
            await this.dataService.saveSetting({
                key: 'sync_last_push_timestamp',
                value: null,
            })
            await this.dataService.saveSetting({
                key: 'sync_last_push_timestamp_drive',
                value: null,
            })
            await this.dataService.saveSetting({
                key: 'sync_personal_checked_map',
                value: {},
            })
            await this.dataService.saveSetting({
                key: 'sync_personal_applied_keys',
                value: [],
            })

            return { provider: 'gdrive', deletedFiles }
        })
    }

    // ──────────────────────────────────────────────
    // Google Drive — Multi-device Sync
    // ──────────────────────────────────────────────

    /**
     * 將本地 change log 推送到雲端（Google Drive 或自架伺服器）
     */
    async pushChanges() {
        if (this.selfHostToken) return this._selfHostPushChanges()
        await this.ensureValidToken()

        const drivePushKey = 'sync_last_push_timestamp_drive'
        const lastPush = await this.dataService.getSetting(drivePushKey)
        // 唯有 Drive 專屬水位不存在或為 null（例如清空雲端資料後），一律執行 seedAllDataToSyncLog 確保歷史資料完整上傳
        let since = lastPush?.value ?? 0
        if (!lastPush || !lastPush.value) {
            if (typeof this.dataService.seedAllDataToSyncLog === 'function') {
                await this.dataService.seedAllDataToSyncLog()
            }
            since = 0
        }
        const changes = await this.dataService.getChangesSince(since)

        // ============================================
        // 緊急補丁：修復因之前的過濾 bug 而遺失在 personal sync 中的 shared ledger 狀態
        const patchedFlag = await this.dataService.getSetting(
            'repair_shared_sync_done'
        )
        let shouldMarkRepairDone = false
        if (!patchedFlag || !patchedFlag.value) {
            const ledgers = await this.dataService.getLedgers()
            const sharedLedgers = ledgers.filter(l => l.isShared)

            if (sharedLedgers.length > 0) {
                for (const l of sharedLedgers) {
                    // 確保目前批次內沒有重複
                    const hasUpdate = changes.some(
                        c =>
                            c.storeName === 'ledgers' &&
                            c.recordId === l.id &&
                            c.operation === 'update'
                    )
                    if (!hasUpdate) {
                        changes.push({
                            deviceId: this.deviceId,
                            operation: 'update',
                            storeName: 'ledgers',
                            recordId: l.id,
                            timestamp: Date.now(),
                            data: l,
                        })
                    }
                }
            }
            shouldMarkRepairDone = true
        }
        // ============================================

        if (changes.length === 0) {
            if (shouldMarkRepairDone) {
                await this.dataService.saveSetting({
                    key: 'repair_shared_sync_done',
                    value: true,
                })
            }
            return null
        }

        const syncData = {
            deviceId: this.deviceId,
            timestamp: Date.now(),
            changes,
        }

        const fileName = `sync_log_${this.deviceId}.json`

        // 先找到已存在的 sync log file
        const existingFileId = await this._findFile(fileName)

        const formattedChanges = changes.map(c => ({
            ...c,
            deviceId: c.deviceId || this.deviceId,
        }))

        if (existingFileId) {
            // 嚴格下載現有內容，合併後以 ETag If-Match 樂觀鎖重試更新，防多分頁併發覆蓋
            let uploaded = false
            for (let attempt = 0; attempt < 3; attempt++) {
                const res = await this._downloadFileStrict(existingFileId, {
                    withMeta: true,
                })
                const existing =
                    res && typeof res === 'object' && 'data' in res
                        ? res.data || { changes: [] }
                        : res || { changes: [] }
                const etag = res?.etag || null
                const existingChanges = Array.isArray(existing.changes)
                    ? existing.changes
                    : []
                const cloudKeys = new Set(
                    existingChanges.map(c => this._changeKey(c))
                )
                const seenIncoming = new Set()
                const missing = formattedChanges.filter(c => {
                    const key = this._changeKey(c)
                    if (cloudKeys.has(key) || seenIncoming.has(key)) return false
                    seenIncoming.add(key)
                    return true
                })

                // N1 防護：雲端日誌按 _changeKey 去重，防止重試或滯留日誌重複附加造成雲端日誌膨脹
                if (missing.length === 0) {
                    uploaded = true
                    break
                }
                existing.changes = [...existingChanges, ...missing]
                existing.timestamp = Date.now()
                existing.deviceId = this.deviceId
                try {
                    await this._updateFile(
                        existingFileId,
                        JSON.stringify(existing),
                        etag
                    )
                    uploaded = true
                    break
                } catch (updErr) {
                    if (updErr?.message?.includes('412') && attempt < 2) {
                        continue
                    }
                    throw updErr
                }
            }
            if (!uploaded) {
                throw new Error('Failed to push sync log after retries')
            }
        } else {
            // 建立新檔案前亦去除批次內重複鍵
            const seenIncoming = new Set()
            const uniqueChanges = formattedChanges.filter(c => {
                const key = this._changeKey(c)
                if (seenIncoming.has(key)) return false
                seenIncoming.add(key)
                return true
            })
            syncData.changes = uniqueChanges
            await this._createFile(fileName, JSON.stringify(syncData))
        }

        if (shouldMarkRepairDone) {
            await this.dataService.saveSetting({
                key: 'repair_shared_sync_done',
                value: true,
            })
        }

        // 成功推送至個人雲端日誌後，以 ID 精準清除本地 sync_log
        // R3 / N2 修復：僅以 sharedUuids.has(uuid)（帳本當前現況）作為保留依據，
        // 排除快照 c.data.isShared，避免「改名→取消共用」離線場景下形成永不清除的孤島日誌
        const ledgers = await this.dataService.getLedgers()
        const sharedUuids = new Set(
            ledgers.filter(l => l.isShared).map(l => l.uuid)
        )
        const pushedIds = changes
            .filter(
                c =>
                    typeof c.id === 'number' &&
                    !(
                        c.storeName === 'ledgers' &&
                        sharedUuids.has(c.data?.uuid)
                    )
            )
            .map(c => c.id)
        if (pushedIds.length > 0) {
            await this.dataService.deleteSyncLogsByIds(pushedIds)
        }

        // 記錄推送的最新時間
        const maxTimestamp = Math.max(...changes.map(c => c.timestamp))
        await this.dataService.saveSetting({
            key: 'sync_last_push_timestamp_drive',
            value: maxTimestamp,
        })
        await this.dataService.saveSetting({
            key: 'sync_last_push_timestamp',
            value: maxTimestamp,
        })

        return maxTimestamp
    }

    /**
     * 從雲端拉取其他裝置的變更並合併（Google Drive 或自架伺服器）
     * Drive 版使用 checkedMap (依 modifiedTime 跳過未變更檔) 與 appliedKeys 去重。
     */
    async pullChanges() {
        if (this.selfHostToken) return this._selfHostPullChanges()
        await this.ensureValidToken()

        const files = []
        let pageToken = null
        do {
            const pageParam = pageToken
                ? `&pageToken=${encodeURIComponent(pageToken)}`
                : ''
            // 直接列出 appDataFolder 並於客戶端過濾 sync_log_，避免 Drive q=name contains 底線分詞與索引延遲
            const resList = await this._driveFetch(
                `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=nextPageToken,files(id,name,modifiedTime,trashed)&pageSize=100${pageParam}`
            )

            if (!resList.ok)
                throw new Error(`Failed to list sync logs (${resList.status})`)
            const data = await resList.json()
            if (Array.isArray(data.files)) {
                files.push(
                    ...data.files.filter(
                        f =>
                            f &&
                            !f.trashed &&
                            typeof f.name === 'string' &&
                            f.name.startsWith('sync_log_')
                    )
                )
            }
            pageToken = data.nextPageToken || null
        } while (pageToken)

        const checkedSetting = await this.dataService.getSetting(
            'sync_personal_checked_map'
        )
        const checkedMap = checkedSetting?.value || {}
        const pendingCheckpoints = []

        const appliedSetting = await this.dataService.getSetting(
            'sync_personal_applied_keys'
        )
        const appliedKeys = new Set(appliedSetting?.value || [])
        const pendingKeys = new Set(appliedKeys)
        const allRemoteChanges = []

        for (const file of files) {
            if (file.name === `sync_log_${this.deviceId}.json`) continue

            const modifiedMs = file.modifiedTime
                ? new Date(file.modifiedTime).getTime()
                : 0
            if (
                modifiedMs &&
                checkedMap[file.id] &&
                modifiedMs <= checkedMap[file.id]
            ) {
                continue
            }

            const resFile = await this._downloadFile(file.id)
            const syncLog = resFile?.data
            if (!syncLog?.changes) continue

            const fileKeys = []
            for (const change of syncLog.changes) {
                const key = this._changeKey(change)
                if (pendingKeys.has(key)) continue
                pendingKeys.add(key)
                fileKeys.push(key)
                allRemoteChanges.push(change)
            }
            if (modifiedMs) {
                pendingCheckpoints.push({
                    fileId: file.id,
                    modifiedMs,
                    keys: fileKeys,
                })
            }
        }

        const successfulKeySet = new Set()
        if (allRemoteChanges.length > 0) {
            allRemoteChanges.sort((a, b) => a.timestamp - b.timestamp)
            const appliedNow = await this.applyRemoteChanges(allRemoteChanges)
            const successfulKeys =
                appliedNow instanceof Set || Array.isArray(appliedNow)
                    ? appliedNow
                    : allRemoteChanges.map(c => this._changeKey(c))
            for (const key of successfulKeys) {
                appliedKeys.add(key)
                successfulKeySet.add(key)
            }
        }

        // 僅在該檔案的所有變更均成功套用後，才推進 checkedMap
        let checkedChanged = false
        for (const cp of pendingCheckpoints) {
            const allSucceeded = cp.keys.every(k => successfulKeySet.has(k))
            if (allSucceeded) {
                checkedMap[cp.fileId] = cp.modifiedMs
                checkedChanged = true
            }
        }
        if (checkedChanged) {
            await this.dataService.saveSetting({
                key: 'sync_personal_checked_map',
                value: checkedMap,
            })
        }

        // 持久化已套用鍵（全量保留，杜絕個人日誌重新重播導致已刪除或舊紀錄幽靈復活，與共用側對齊 N1；N4 防護：有新套用鍵時才寫入 IDB）
        if (successfulKeySet.size > 0) {
            await this.dataService.saveSetting({
                key: 'sync_personal_applied_keys',
                value: [...appliedKeys],
            })
        }

        // 記錄最後同步時間
        await this.dataService.saveSetting({
            key: 'sync_last_sync',
            value: Date.now(),
        })
    }

    /**
     * 合併遠端變更到本地 IndexedDB
     * @param {Array} changes 變更列表
     * @param {object} [options={}]
     */
    async applyRemoteChanges(changes, options = {}) {
        if (!changes || changes.length === 0) return new Set()

        // 定義建立依賴的拓撲順序：
        // 類別 -> 帳本 -> 專案群組 -> 帳戶 -> 聯絡人 -> 欠款/借貸 -> 攤提計畫 -> 收支明細 -> 定期收支
        const topoOrder = [
            'custom_categories',
            'category_order',
            'hidden_categories',
            'ledgers',
            'groupMeta',
            'group_meta',
            'accounts',
            'contacts',
            'debts',
            'amortizations',
            'records',
            'recurring_transactions',
            // #SYNC-AMORT: amortizations 依賴 accounts（accountId 外鍵），排在 accounts 之後即可；
            // credit_statements 為各裝置本機計算產物，套用端刻意跳過（見 _applyAdd 的 case 註解），
            // 此處僅作同 timestamp 的穩定排序預留
            'credit_statements',
        ]

        // 嚴格排序邏輯：
        // 1. 主要依據 timestamp (由舊到新)
        // 2. 若 timestamp 相同，則依據操作類型 (add > update > delete)
        // 3. 若操作類型也相同，則依據 topoOrder（未知 store 排在最後，防止 -1 跑到最前）
        const sortedChanges = [...changes].sort((a, b) => {
            if (a.timestamp !== b.timestamp) {
                return a.timestamp - b.timestamp
            }

            const opWeight = { add: 0, update: 1, delete: 2 }
            if (a.operation !== b.operation) {
                return opWeight[a.operation] - opWeight[b.operation]
            }

            const idxA = topoOrder.indexOf(a.storeName)
            const idxB = topoOrder.indexOf(b.storeName)
            const orderA = idxA === -1 ? 999 : idxA
            const orderB = idxB === -1 ? 999 : idxB
            return orderA - orderB
        })

        const appliedKeys = new Set()

        for (const change of sortedChanges) {
            try {
                const { operation, storeName, recordId, data } = change
                const changeOptions = change._allowedLedgerUuid
                    ? { ...options, allowedLedgerUuid: change._allowedLedgerUuid }
                    : options
                console.log(
                    `[SyncService] applyRemoteChange: ${operation} ${storeName}`,
                    data?.uuid || data?.name || recordId
                )

                // 共用帳本強制 store 白名單與 allowedLedgerUuid 隔離，防止惡意協作者跨帳本竄改個人設定/主帳本
                if (changeOptions?.isShared) {
                    if (!ALLOWED_SHARED_STORES.has(storeName)) {
                        console.warn(
                            `[SyncService] 拒絕共用帳本非法 store 變更: ${storeName}`
                        )
                        appliedKeys.add(this._changeKey(change))
                        continue
                    }
                    if (
                        changeOptions.allowedLedgerUuid &&
                        data &&
                        typeof data === 'object'
                    ) {
                        const changeLedgerUuid =
                            storeName === 'ledgers' ? data.uuid : data.ledgerUuid
                        if (
                            changeLedgerUuid &&
                            changeLedgerUuid !== changeOptions.allowedLedgerUuid
                        ) {
                            console.warn(
                                `[SyncService] 拒絕跨帳本共用變更: ${changeLedgerUuid} !== ${changeOptions.allowedLedgerUuid}`
                            )
                            appliedKeys.add(this._changeKey(change))
                            continue
                        }
                    }
                }

                // 防護 data 為 null/非物件的毒丸變更永久卡死 checkedMap
                if (
                    (operation === 'add' || operation === 'update') &&
                    (!data || typeof data !== 'object')
                ) {
                    appliedKeys.add(this._changeKey(change))
                    continue
                }

                // 預檢測：如果是 add 且 UUID 已存在，視為冪等成功略過，避免舊建立快照覆蓋本機較新資料
                if (operation === 'add' && data?.uuid) {
                    const existing = await this.dataService.getByUUID(
                        storeName,
                        data.uuid
                    )
                    if (existing) {
                        appliedKeys.add(this._changeKey(change))
                        continue
                    }
                }

                // 帳戶與聯絡人同名冪等防護：若為 add 且同帳本同名項目已存在，視為冪等略過，杜絕備份還原與同步重播生成同名重複帳戶/聯絡人
                if (
                    operation === 'add' &&
                    (storeName === 'accounts' || storeName === 'contacts')
                ) {
                    const resolved = await this._resolveLedgerId(data, options)
                    const targetLedgerId = resolved.ledgerId || 1
                    const normName = (resolved.name || '').trim().toLowerCase()
                    if (normName) {
                        if (storeName === 'accounts') {
                            const accounts =
                                await this.dataService.getAccounts({
                                    allLedgers: true,
                                })
                            const existing = accounts.find(
                                a =>
                                    (a.ledgerId || 1) === targetLedgerId &&
                                    (a.name || '').trim().toLowerCase() ===
                                        normName
                            )
                            if (existing) {
                                if (data?.uuid && existing.uuid !== data.uuid) {
                                    if (typeof this.dataService.alignAccountUuid === 'function') {
                                        await this.dataService.alignAccountUuid(
                                            existing.id,
                                            data.uuid,
                                            existing.uuid
                                        )
                                    } else {
                                        await this.dataService.updateAccount(
                                            existing.id,
                                            { uuid: data.uuid },
                                            true
                                        )
                                    }
                                }
                                appliedKeys.add(this._changeKey(change))
                                continue
                            }
                        } else if (storeName === 'contacts') {
                            const contacts =
                                await this.dataService.getContacts({
                                    allLedgers: true,
                                })
                            const existing = contacts.find(
                                c =>
                                    (c.ledgerId || 1) === targetLedgerId &&
                                    (c.name || '').trim().toLowerCase() ===
                                        normName
                            )
                            if (existing) {
                                if (data?.uuid && existing.uuid !== data.uuid) {
                                    if (typeof this.dataService.alignContactUuid === 'function') {
                                        await this.dataService.alignContactUuid(
                                            existing.id,
                                            data.uuid,
                                            existing.uuid
                                        )
                                    } else {
                                        await this.dataService.updateContact(
                                            existing.id,
                                            { uuid: data.uuid },
                                            true
                                        )
                                    }
                                }
                                appliedKeys.add(this._changeKey(change))
                                continue
                            }
                        }
                    }
                }

                switch (operation) {
                    case 'add':
                        await this._applyAdd(storeName, data, changeOptions)
                        break
                    case 'update':
                        await this._applyUpdate(
                            storeName,
                            recordId,
                            data,
                            changeOptions,
                            change.timestamp
                        )
                        break
                    case 'delete':
                        await this._applyDelete(
                            storeName,
                            recordId,
                            data,
                            changeOptions,
                            change.timestamp
                        )
                        break
                    default:
                        console.warn(
                            '[SyncService] Unknown operation:',
                            operation
                        )
                }
                appliedKeys.add(this._changeKey(change))
            } catch (err) {
                console.error(
                    '[SyncService] Error applying change:',
                    err,
                    change
                )
            }
        }

        // 若本次變更批次包含帳戶或聯絡人，執行自動去重整併
        try {
            await this.dataService.deduplicateAccounts()
            await this.dataService.deduplicateContacts()
        } catch (_) {}

        return appliedKeys
    }

    /**
     * 將所有遠端變更標記為已套用（用於 Restore 後避免重複套用舊變更）
     */
    async markAllRemoteChangesAsPulled() {
        if (this.selfHostToken) {
            try {
                const res = await this._selfHostFetch(
                    `/pull?deviceId=${encodeURIComponent(this.deviceId)}`
                )
                if (res.ok) {
                    const data = await res.json()
                    const appliedSetting = await this.dataService.getSetting(
                        'sync_selfhost_applied_keys'
                    )
                    const appliedKeys = new Set(appliedSetting?.value || [])
                    for (const device of data.devices || []) {
                        for (const c of device.changes || []) {
                            appliedKeys.add(this._changeKey(c))
                        }
                    }
                    await this.dataService.saveSetting({
                        key: 'sync_selfhost_applied_keys',
                        value: [...appliedKeys],
                    })
                }

                const sharedAppliedSetting = await this.dataService.getSetting(
                    'sync_shared_applied_keys'
                )
                const sharedAppliedKeys = new Set(
                    sharedAppliedSetting?.value || []
                )
                const ledgers = (await this.dataService.getLedgers?.()) || []
                for (const l of ledgers.filter(
                    item => item.isShared && item.sharedFileId
                )) {
                    try {
                        const shared = await this._selfHostSharedFetch(
                            l.sharedFileId
                        )
                        for (const c of shared?.content?.changes || []) {
                            sharedAppliedKeys.add(this._changeKey(c))
                        }
                    } catch (_) {}
                }
                await this.dataService.saveSetting({
                    key: 'sync_shared_applied_keys',
                    value: [...sharedAppliedKeys],
                })

                const now = Date.now()
                await this.dataService.saveSetting({
                    key: 'sync_last_sync',
                    value: now,
                })
                await this.dataService.saveSetting({
                    key: 'sync_last_push_timestamp',
                    value: now,
                })
                await this.dataService.saveSetting({
                    key: `sync_last_push_timestamp_selfhost_${this.selfHostUsername || 'default'}`,
                    value: now,
                })
            } catch (err) {
                console.error(
                    '[SyncService] markAllRemoteChangesAsPulled (self-host) error:',
                    err
                )
            }
            return
        }

        await this.ensureValidToken()
        try {
            const allFiles = []
            let pageToken = null
            do {
                const pageParam = pageToken
                    ? `&pageToken=${encodeURIComponent(pageToken)}`
                    : ''
                const resList = await this._driveFetch(
                    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&fields=nextPageToken,files(id,name,modifiedTime,trashed)&pageSize=100${pageParam}`
                )
                if (!resList.ok) throw new Error('Failed to list sync logs')
                const data = await resList.json()
                if (Array.isArray(data.files)) {
                    allFiles.push(
                        ...data.files.filter(
                            f =>
                                f &&
                                !f.trashed &&
                                typeof f.name === 'string' &&
                                f.name.startsWith('sync_log_')
                        )
                    )
                }
                pageToken = data.nextPageToken || null
            } while (pageToken)
            const files = allFiles

            const checkedSetting = await this.dataService.getSetting(
                'sync_personal_checked_map'
            )
            const checkedMap = checkedSetting?.value || {}

            const appliedSetting = await this.dataService.getSetting(
                'sync_personal_applied_keys'
            )
            const appliedKeys = new Set(appliedSetting?.value || [])

            for (const file of files) {
                const modifiedMs = file.modifiedTime
                    ? new Date(file.modifiedTime).getTime()
                    : 0
                try {
                    const resFile = await this._downloadFile(file.id)
                    for (const c of resFile?.data?.changes || []) {
                        appliedKeys.add(this._changeKey(c))
                    }
                    // 僅在下載並記錄完 appliedKeys 成功後才推進 checkedMap，避免短暫網路錯誤永久跳過
                    if (modifiedMs) {
                        checkedMap[file.id] = modifiedMs
                    }
                } catch (_) {}
            }

            // 持久化已檢查時間戳與已套用鍵（全量保留，杜絕個人日誌重新重播導致已刪除或舊紀錄幽靈復活，與共用側對齊 R1）
            await this.dataService.saveSetting({
                key: 'sync_personal_checked_map',
                value: checkedMap,
            })
            await this.dataService.saveSetting({
                key: 'sync_personal_applied_keys',
                value: [...appliedKeys],
            })
            const now = Date.now()
            await this.dataService.saveSetting({
                key: 'sync_last_sync',
                value: now,
            })
            await this.dataService.saveSetting({
                key: 'sync_last_push_timestamp_drive',
                value: now,
            })
            await this.dataService.saveSetting({
                key: 'sync_last_push_timestamp',
                value: now,
            })
            console.log('[SyncService] Marked all remote changes as pulled.')
        } catch (err) {
            console.error(
                '[SyncService] markAllRemoteChangesAsPulled error:',
                err
            )
        }
    }

    /**
     * 將共用帳本的本地變更推送到「自己的」per-device 日誌檔（零競爭）
     * @returns {Promise<{ok: boolean, maxTs: number|null}>} 推送狀態與最大時間戳
     */
    async pushSharedLedgerChanges() {
        if (this.selfHostToken) {
            return this._selfHostPushSharedLedgerChanges()
        }
        await this.ensureValidToken()

        if (!(await this.isSharingAuthorized())) {
            console.warn('[SyncService] pushShared: 未授權共用權限，略過')
            return null
        }

        const ledgers = await this.dataService.getLedgers()
        const sharedLedgers = ledgers.filter(
            l => l.isShared && l.sharedProvider !== 'selfhost' && (l.sharedManifestId || l.sharedFileId)
        )
        let maxPushed = null
        let allSucceeded = true

        for (const ledger of sharedLedgers) {
            try {
                // 先比對本地是否有該共用帳本待推送變更，無變更時略過以節省 Drive API 配額（pull 會統一校準基礎設施）
                const allLocal = await this.dataService.getChangesSince(0, {
                    sharedLedgerUuid: ledger.uuid,
                })
                if (allLocal.length === 0) continue

                const infra = await this._ensureSharedInfra(ledger)

                const mine = allLocal.map(log => ({
                    ...log,
                    deviceId: this.deviceId,
                }))
                const appended = await this._appendToDeviceLog(
                    infra.devLogId,
                    mine
                )
                if (appended > 0) {
                    console.log(
                        `[SyncService] pushShared: "${infra.ledger.name}" 推送 ${appended} 筆變更`
                    )
                }
                // 成功附加至共用日誌後，以 ID 精準清除本地已推送的 sync_log（包含已推送至共用 DevLog 的 ledgers 變更 R3）
                const pushedIds = allLocal
                    .filter(log => typeof log.id === 'number')
                    .map(log => log.id)
                if (pushedIds.length > 0) {
                    await this.dataService.deleteSyncLogsByIds(pushedIds)
                }

                if (mine.length > 0) {
                    const ts = Math.max(...mine.map(c => c.timestamp))
                    maxPushed = maxPushed === null ? ts : Math.max(maxPushed, ts)
                }
            } catch (e) {
                allSucceeded = false
                console.error(
                    `[SyncService] pushSharedLedgerChanges failed for "${ledger.name}":`,
                    e
                )
            }
        }
        // 任一帳本失敗即回傳 null，讓 performSync 跳過本地日誌清理，避免誤刪未成功上傳的變更
        return allSucceeded ? (maxPushed !== null ? maxPushed : undefined) : null
    }

    /**
     * 從 manifest 列出的各成員日誌檔拉取遠端變更（appliedKeys 去重 + modifiedTime 快取）
     */
    async pullSharedLedgerChanges() {
        if (this.selfHostToken) {
            return this._selfHostPullSharedLedgerChanges()
        }
        await this.ensureValidToken()

        if (!(await this.isSharingAuthorized())) {
            console.warn('[SyncService] pullShared: 未授權共用權限，略過')
            return
        }

        const ledgers = await this.dataService.getLedgers()
        const sharedLedgers = ledgers.filter(
            l => l.isShared && l.sharedProvider !== 'selfhost' && (l.sharedManifestId || l.sharedFileId)
        )

        const appliedSetting = await this.dataService.getSetting(
            'sync_shared_applied_keys'
        )
        const appliedKeys = new Set(appliedSetting?.value || [])
        const pendingKeys = new Set(appliedKeys)
        const allRemoteChanges = []
        const pendingCheckpoints = []

        for (const ledger of sharedLedgers) {
            try {
                const infra = await this._ensureSharedInfra(ledger)
                const manifest = (await this._downloadFile(infra.manifestId))
                    ?.data
                if (!manifest?.members) continue

                const checkedKey = `sync_shared_member_checked_${infra.ledger.uuid}`
                const checkedMap =
                    (await this.dataService.getSetting(checkedKey))?.value || {}

                for (const member of manifest.members) {
                    if (member.deviceId === this.deviceId) continue
                    if (!member.fileId) continue

                    let modifiedMs = 0
                    try {
                        modifiedMs = await this._getFileModifiedTime(
                            member.fileId
                        )
                    } catch (_) {
                        continue // 檔案不存在（成員刪除帳號等），保守跳過
                    }
                    if ((checkedMap[member.fileId] || 0) >= modifiedMs) {
                        continue // 自上次檢查後沒有修改
                    }

                    const resFile = await this._downloadFile(member.fileId)
                    if (!resFile || !resFile.data) {
                        continue // 下載失敗（網路短暫中斷/500等），不更新 checkedMap 以便下次重試
                    }
                    const data = resFile.data
                    const targetUuid = infra.ledger.uuid
                    const memberKeys = []
                    for (const change of data?.changes || []) {
                        if (change.deviceId === this.deviceId) continue
                        if (!ALLOWED_SHARED_STORES.has(change.storeName)) {
                            console.warn(
                                `[SyncService] pullShared 略過非白名單 store: ${change.storeName}`
                            )
                            continue
                        }
                        // M2/P2: 嚴格驗證 ledgerUuid 防範跨帳本資料污染
                        const changeLedgerUuid =
                            change.storeName === 'ledgers'
                                ? change.data?.uuid
                                : change.data?.ledgerUuid
                        if (targetUuid && changeLedgerUuid !== targetUuid) {
                            console.warn(
                                `[SyncService] 略過非本帳本變更 (${changeLedgerUuid} !== ${targetUuid})`
                            )
                            continue
                        }
                        const key = this._changeKey(change)
                        if (pendingKeys.has(key)) continue
                        pendingKeys.add(key)
                        memberKeys.push(key)
                        allRemoteChanges.push({
                            ...change,
                            _allowedLedgerUuid: targetUuid,
                        })
                    }
                    pendingCheckpoints.push({
                        checkedKey,
                        checkedMap,
                        fileId: member.fileId,
                        modifiedMs,
                        keys: memberKeys,
                    })
                }
            } catch (e) {
                console.warn(
                    `[SyncService] pullShared failed for "${ledger.name}":`,
                    e
                )
            }
        }

        const successfulKeySet = new Set()
        if (allRemoteChanges.length > 0) {
            console.log(
                `[SyncService] pullShared: 套用 ${allRemoteChanges.length} 筆遠端變更`
            )
            allRemoteChanges.sort((a, b) => a.timestamp - b.timestamp)
            const appliedNow = await this.applyRemoteChanges(allRemoteChanges, {
                isShared: true,
            })
            const successfulKeys =
                appliedNow instanceof Set || Array.isArray(appliedNow)
                    ? appliedNow
                    : allRemoteChanges.map(c => this._changeKey(c))
            for (const key of successfulKeys) {
                appliedKeys.add(key)
                successfulKeySet.add(key)
            }
        }

        // 僅在該成員日誌中所有待套用變更均成功寫入本地後，才推進該成員的 checkedMap checkpoint；
        // 若有任何變更套用失敗，保留舊時間戳使下次能重新下載並重試失敗項目（成功項目由 appliedKeys 去重）
        const updatedCheckedKeys = new Set()
        for (const cp of pendingCheckpoints) {
            const allSucceeded = cp.keys.every(k => successfulKeySet.has(k))
            if (allSucceeded) {
                cp.checkedMap[cp.fileId] = cp.modifiedMs
                updatedCheckedKeys.add(cp.checkedKey)
            }
        }
        for (const cp of pendingCheckpoints) {
            if (updatedCheckedKeys.has(cp.checkedKey)) {
                await this.dataService.saveSetting({
                    key: cp.checkedKey,
                    value: cp.checkedMap,
                })
                updatedCheckedKeys.delete(cp.checkedKey)
            }
        }

        // C2 修復：持久化已套用鍵集合（全量保留，杜絕過期後因成員日誌更新重新下載而重播已套用之變更；N4 防護：有新套用鍵時才寫入 IDB）
        if (successfulKeySet.size > 0) {
            await this.dataService.saveSetting({
                key: 'sync_shared_applied_keys',
                value: [...appliedKeys],
            })
        }
    }

    /**
     * 執行完整同步（push + pull + shared）
     * @param {boolean} isManual 是否為手動觸發（忽略個人同步的關閉設定）
     */
    async performSync(isManual = false) {
        if (this._syncing) return
        return this._withSyncLock(async () => {
            if (this._syncing) return
            const epoch = this._sessionEpoch
            this._syncing = true
            this._syncInfraCache = new Map()

            try {
                const autoSyncSetting = await this.dataService.getSetting(
                    'sync_auto_enabled'
                )
                if (epoch !== this._sessionEpoch) return
                const isPersonalEnabled = isManual || !!autoSyncSetting?.value

                console.log('[SyncService] performSync start', {
                    isManual,
                    isPersonalEnabled,
                })

                if (isPersonalEnabled) await this.pushChanges()
                if (epoch !== this._sessionEpoch) return
                const sharedMaxTs = await this.pushSharedLedgerChanges()
                if (epoch !== this._sessionEpoch) return

                if (isPersonalEnabled) await this.pullChanges()
                if (epoch !== this._sessionEpoch) return
                await this.pullSharedLedgerChanges()

                if (sharedMaxTs === null) {
                    console.warn(
                        '[SyncService] 部分共用帳本推送未完全成功，未成功之變更將於下次同步重試'
                    )
                }

                console.log('[SyncService] performSync complete')
            } finally {
                this._syncInfraCache = null
                this._syncing = false
            }
        })
    }

    /**
     * 確保共用帳本的自動同步已啟動（在加入/建立共用帳本後呼叫）
     */
    async ensureSharedSync() {
        if (!this.isSignedIn()) return
        this.startAutoSync()
    }

    // ────────────────────────────────────────────────
    // Backup Retention Policy
    // ────────────────────────────────────────────────

    /**
     * 清理舊備份：
     * - 近 7 天的備份全部保留
     * - 7 天以前、一年以內：每月僅保留第一筆
     * - 一年以前的全部刪除
     */
    async cleanupOldBackups() {
        try {
            const backups = await this.listBackups()
            if (backups.length === 0) return

            const now = Date.now()
            const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000
            const ONE_YEAR = 365 * 24 * 60 * 60 * 1000

            // 分類備份
            const toKeep = []
            const toDelete = []
            const monthlyBuckets = {} // key: 'YYYY-MM', value: 該月最早的備份

            for (const backup of backups) {
                const tsStr = backup.createdTime || backup.modifiedTime
                const createdAt = tsStr ? new Date(tsStr).getTime() : NaN
                if (!Number.isFinite(createdAt)) continue
                const age = now - createdAt

                if (age <= SEVEN_DAYS) {
                    // 近 7 天 → 全部保留
                    toKeep.push(backup)
                } else if (age <= ONE_YEAR) {
                    // 7天~1年 → 每月保留第一筆（最早的）
                    const monthKey = new Date(createdAt)
                        .toISOString()
                        .slice(0, 7) // 'YYYY-MM'
                    if (!monthlyBuckets[monthKey]) {
                        monthlyBuckets[monthKey] = { backup, createdAt }
                    } else if (createdAt < monthlyBuckets[monthKey].createdAt) {
                        // 這筆更早，替換為保留的，把舊的加到刪除列表
                        toDelete.push(monthlyBuckets[monthKey].backup)
                        monthlyBuckets[monthKey] = { backup, createdAt }
                    } else {
                        // 這筆更晚，刪除
                        toDelete.push(backup)
                    }
                } else {
                    // 超過 1 年 → 刪除
                    toDelete.push(backup)
                }
            }

            // 執行刪除
            for (const backup of toDelete) {
                try {
                    await this.deleteBackup(backup.id)
                    console.log(
                        `[SyncService] Deleted old backup: ${backup.name}`
                    )
                } catch (err) {
                    console.warn(
                        `[SyncService] Failed to delete backup ${backup.name}:`,
                        err
                    )
                }
            }

            if (toDelete.length > 0) {
                console.log(
                    `[SyncService] Cleanup: deleted ${toDelete.length} old backups, kept ${toKeep.length + Object.keys(monthlyBuckets).length}`
                )
            }
        } catch (err) {
            console.error('[SyncService] cleanupOldBackups error:', err)
            // 清理失敗不應阻擋備份
        }
    }

    /**
     * 啟動自動同步（僅在開啟時和回到前景時觸發，避免持續消耗流量）
     */
    startAutoSync() {
        this.stopAutoSync()

        // 啟動後立即同步一次
        this.performSync(false).catch(err =>
            console.error('[SyncService] Auto sync error:', err)
        )

        // 頁面回到前景時觸發同步（例如切換 APP、鎖螢幕後回來）
        this._visibilityHandler = () => {
            if (document.visibilityState === 'visible' && this.isSignedIn()) {
                this.performSync(false).catch(err =>
                    console.error('[SyncService] Visibility sync error:', err)
                )
            }
        }
        document.addEventListener('visibilitychange', this._visibilityHandler)
    }

    /**
     * 停止自動同步
     */
    stopAutoSync() {
        if (this._autoSyncIntervalId) {
            clearInterval(this._autoSyncIntervalId)
            this._autoSyncIntervalId = null
        }
        if (this._visibilityHandler) {
            document.removeEventListener(
                'visibilitychange',
                this._visibilityHandler
            )
            this._visibilityHandler = null
        }
    }

    // ────────────────────────────────────────────────
    // Auto Backup
    // ────────────────────────────────────────────────

    /**
     * 啟動自動備份
     * @param {'daily'|'3days'|'weekly'} interval 備份間隔
     */
    startAutoBackup(interval = 'daily') {
        this.stopAutoBackup()

        const intervalMap = {
            daily: 24 * 60 * 60 * 1000,
            '3days': 3 * 24 * 60 * 60 * 1000,
            weekly: 7 * 24 * 60 * 60 * 1000,
        }
        const ms = intervalMap[interval] || intervalMap.daily

        // 檢查是否需要立即備份（上次備份已過期）
        this._checkAndRunBackup(ms)

        this._autoBackupIntervalId = setInterval(
            () => {
                this._checkAndRunBackup(ms)
            },
            60 * 60 * 1000
        ) // 每小時檢查一次是否到期
    }

    /**
     * 檢查是否需要執行自動備份
     * @param {number} intervalMs 備份間隔毫秒
     */
    async _checkAndRunBackup(intervalMs) {
        try {
            if (!this.isSignedIn()) return

            const lastBackup =
                await this.dataService.getSetting('sync_last_backup')
            const lastTime = lastBackup?.value?.timestamp || 0
            const elapsed = Date.now() - lastTime

            if (elapsed >= intervalMs) {
                console.log('[SyncService] Auto backup triggered')
                await this.backupToDrive()
                console.log('[SyncService] Auto backup completed')
            }
        } catch (err) {
            console.error('[SyncService] Auto backup error:', err)
        }
    }

    /**
     * 停止自動備份
     */
    stopAutoBackup() {
        if (this._autoBackupIntervalId) {
            clearInterval(this._autoBackupIntervalId)
            this._autoBackupIntervalId = null
        }
    }

    // ──────────────────────────────────────────────
    // Device ID
    // ──────────────────────────────────────────────

    /**
     * 取得或生成裝置唯一 ID
     * @returns {string}
     */
    getDeviceId() {
        let id = localStorage.getItem('sync_device_id')
        if (!id) {
            if (
                typeof crypto !== 'undefined' &&
                typeof crypto.randomUUID === 'function'
            ) {
                id = 'dev_' + crypto.randomUUID().replace(/-/g, '')
            } else {
                id =
                    'dev_' +
                    Date.now().toString(36) +
                    '_' +
                    Math.random().toString(36).slice(2, 10)
            }
            localStorage.setItem('sync_device_id', id)
        }
        if (this.dataService) {
            this.dataService._syncDeviceId = id
        }
        return id
    }

    // ──────────────────────────────────────────────
    // Google Drive Helpers
    // ──────────────────────────────────────────────

    /**
     * 變更日誌的唯一鍵（去重用），格式：deviceId|timestamp|operation|storeName[|recordIdentifier]
     * @param {object} change
     * @returns {string}
     */
    _changeKey(change) {
        const recordIdentifier =
            change.data?.uuid ??
            (change.recordId !== undefined && change.recordId !== null
                ? change.recordId
                : (change.data?.id ?? (change.data?.key ?? (change.id ?? ''))))
        return `${change.deviceId || 'unknown'}|${change.timestamp}|${change.operation}|${change.storeName}${recordIdentifier ? `|${recordIdentifier}` : ''}`
    }

    /**
     * 共用帳本 manifest 檔名（uuid 前 8 碼足夠唯一且可讀）
     * @param {string} ledgerUuid
     * @returns {string}
     */
    _manifestFileName(ledgerUuid) {
        return `EasyAccounting_SharedManifest_${String(ledgerUuid).slice(0, 8)}.json`
    }

    /**
     * 自己裝置的共用日誌檔名
     * @param {string} ledgerUuid
     * @returns {string}
     */
    _deviceLogFileName(ledgerUuid) {
        return `EasyAccounting_SharedLog_${String(ledgerUuid).slice(0, 8)}_${this.deviceId}.json`
    }

    /**
     * 在自己的 Drive 根目錄（非 appDataFolder）搜尋指定名稱檔案
     * @param {string} fileName
     * @returns {Promise<string|null>} file ID or null
     */
    async _findFileInDrive(fileName) {
        const safeName = escapeDriveQueryLiteral(fileName)
        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`name='${safeName}' and trashed=false`)}&fields=files(id)`
        )
        if (!res.ok) {
            throw new Error(`Drive search failed (${res.status})`)
        }
        const data = await res.json()
        return data.files?.[0]?.id || null
    }

    /**
     * 取得檔案的 modifiedTime（epoch ms）；檔案不存在或無權限時 throw
     * @param {string} fileId
     * @returns {Promise<number>}
     */
    async _getFileModifiedTime(fileId) {
        const safeId = assertValidDriveId(fileId, 'fileId')
        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}?fields=modifiedTime`
        )
        if (!res.ok) throw new Error(`Failed to get file meta (${res.status})`)
        const data = await res.json()
        return new Date(data.modifiedTime).getTime()
    }

    /**
     * 將變更附加到「自己的」裝置日誌檔。
     * 依 _changeKey 去重（雲端既有內容與傳入批次內部皆會去重）；
     * 雲端日誌全量保留變更歷史（不裁切），確保新舊成員皆能完整同步。
     * 支援 ETag CAS 樂觀鎖與 412 衝突重試。
     * @param {string} devLogId
     * @param {Array<object>} incomingChanges
     * @param {number} [maxRetries=3]
     * @returns {Promise<number>} 實際寫入的新增筆數
     */
    async _appendToDeviceLog(devLogId, incomingChanges, maxRetries = 3) {
        if (!devLogId || !incomingChanges.length) return 0

        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                // 嚴格下載：任何失敗都拋出，避免把雲端既有內容誤判為空而整份覆寫；附帶 ETag 進行樂觀鎖更新
                const { data: cloud, etag } = await this._downloadFileStrict(
                    devLogId,
                    { withMeta: true }
                )
                if (!Array.isArray(cloud.changes)) cloud.changes = []
                const existing = Array.isArray(cloud.changes) ? cloud.changes : []
                const cloudKeys = new Set(existing.map(c => this._changeKey(c)))
                const seenIncoming = new Set()
                const missing = incomingChanges.filter(c => {
                    const key = this._changeKey(c)
                    if (cloudKeys.has(key) || seenIncoming.has(key)) return false
                    seenIncoming.add(key)
                    return true
                })
                if (missing.length === 0) return 0

                // 雲端日誌全量保留變更歷史（不進行 90 天裁切），
                // 確保新加入成員或長期離線成員能獲得完整歷史，避免已刪除紀錄復活或早期交易遺失
                cloud.changes = [...existing, ...missing]
                cloud.deviceId = this.deviceId
                cloud.timestamp = Date.now()
                await this._updateFile(devLogId, JSON.stringify(cloud), etag)
                return missing.length
            } catch (e) {
                if (
                    attempt < maxRetries - 1 &&
                    (e.status === 412 || e.message?.includes('412'))
                ) {
                    console.warn(
                        `[SyncService] appendToDeviceLog 併發衝突，進行重試 ${attempt + 1}/${maxRetries}`
                    )
                    continue
                }
                throw e
            }
        }
    }

    /**
     * 檢查當前裝置或使用者是否被列入共用清單的 removedMembers 黑名單
     * @param {object} manifest
     * @returns {boolean}
     */
    _isBlockedInManifest(manifest) {
        if (!manifest || !Array.isArray(manifest.removedMembers)) return false
        const myEmail = this.userInfo?.email?.toLowerCase() || ''
        const myDevId = this.deviceId?.toLowerCase() || ''
        return manifest.removedMembers.some(rm => {
            if (typeof rm === 'string') {
                const s = rm.toLowerCase()
                return (myDevId && s === myDevId) || (myEmail && s === myEmail)
            }
            if (rm && typeof rm === 'object') {
                return (
                    (myDevId &&
                        rm.deviceId &&
                        rm.deviceId.toLowerCase() === myDevId) ||
                    (myEmail && rm.email && rm.email.toLowerCase() === myEmail)
                )
            }
            return false
        })
    }

    /**
     * 把自己（deviceId + 日誌檔 ID）註冊進 manifest；競爭時重新下載合併重試
     * @param {string} manifestId
     * @param {string} devLogId
     * @param {number} [maxRetries=3]
     * @returns {Promise<boolean>}
     */
    async _registerSelfInManifest(manifestId, devLogId, maxRetries = 3) {
        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                // 嚴格下載：任何失敗都拋出進入重試，絕不把雲端成員清單誤判為空而整份覆寫；獲取 ETag 用於樂觀鎖
                const { data: current, etag } =
                    await this._downloadFileStrict(manifestId, {
                        withMeta: true,
                    })
                if (!Array.isArray(current.members)) {
                    throw new Error('manifest 格式錯誤')
                }
                const myEmail = this.userInfo?.email?.toLowerCase() || ''
                if (this._isBlockedInManifest(current)) {
                    console.warn(
                        `[SyncService] 裝置 ${this.deviceId} (${myEmail || 'unknown'}) 已被移除，拒絕註冊`
                    )
                    return false
                }

                const me = current.members.find(
                    m => m.deviceId === this.deviceId
                )
                if (me) {
                    if (me.fileId !== devLogId) {
                        me.fileId = devLogId
                        current.timestamp = Date.now()
                        await this._updateFile(
                            manifestId,
                            JSON.stringify(current),
                            etag
                        )
                    }
                } else {
                    current.members.push({
                        deviceId: this.deviceId,
                        ownerEmail: this.userInfo?.email || '',
                        fileId: devLogId,
                    })
                    current.timestamp = Date.now()
                    await this._updateFile(
                        manifestId,
                        JSON.stringify(current),
                        etag
                    )
                }
                return true
            } catch (e) {
                console.warn(
                    `[SyncService] registerSelfInManifest 重試 ${attempt + 1}/${maxRetries}:`,
                    e.message
                )
            }
        }
        console.error('[SyncService] registerSelfInManifest 重試次數用盡')
        return false
    }

    /**
     * 從 manifest 移除某個成員（取消共用單一成員用）
     * @param {string} manifestId
     * @param {string} deviceId
     * @param {string|null} [removedEmail=null]
     * @param {number} [maxRetries=3]
     * @returns {Promise<boolean>}
     */
    async _removeManifestMember(
        manifestId,
        deviceId,
        removedEmail = null,
        maxRetries = 3
    ) {
        let finalEmail = removedEmail
        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                // 嚴格下載：獲取 ETag 用於樂觀鎖
                const { data: current, etag } =
                    await this._downloadFileStrict(manifestId, {
                        withMeta: true,
                    })
                if (!current?.members) return false
                const target = current.members.find(
                    m => m.deviceId === deviceId
                )
                if (target?.ownerEmail) {
                    finalEmail = target.ownerEmail
                }
                const originalLength = current.members.length
                current.members = current.members.filter(
                    m => m.deviceId !== deviceId
                )
                if (current.members.length === originalLength && !finalEmail) {
                    return true
                }
                current.removedMembers = Array.isArray(current.removedMembers)
                    ? current.removedMembers
                    : []
                const entry = {
                    deviceId: deviceId.toLowerCase(),
                    email: finalEmail ? finalEmail.toLowerCase() : null,
                }
                const alreadyRecorded = current.removedMembers.some(rm => {
                    if (typeof rm === 'string') {
                        return (
                            rm.toLowerCase() === entry.deviceId ||
                            (entry.email && rm.toLowerCase() === entry.email)
                        )
                    }
                    if (rm && typeof rm === 'object') {
                        return (
                            rm.deviceId === entry.deviceId ||
                            (entry.email && rm.email === entry.email)
                        )
                    }
                    return false
                })
                if (!alreadyRecorded) {
                    current.removedMembers.push(entry)
                }
                current.timestamp = Date.now()
                await this._updateFile(
                    manifestId,
                    JSON.stringify(current),
                    etag
                )
                return true
            } catch (e) {
                console.warn(
                    `[SyncService] removeManifestMember 重試 ${attempt + 1}/${maxRetries}:`,
                    e.message
                )
            }
        }
        return false
    }

    /**
     * 從 manifest 移除成員（公開給 ledgerManager 用）
     * @param {string} manifestId
     * @param {string} deviceId
     * @param {string|null} [removedEmail=null]
     * @returns {Promise<boolean>}
     */
    async removeManifestMember(manifestId, deviceId, removedEmail = null) {
        await this.ensureSharingPermission()
        return await this._removeManifestMember(
            manifestId,
            deviceId,
            removedEmail
        )
    }

    /**
     * 從 manifest.removedMembers 解除封鎖（當擁有者重新邀請成員時調用）
     * @param {string} manifestId
     * @param {string} email
     * @param {number} [maxRetries=3]
     * @returns {Promise<boolean>}
     */
    async _unblockManifestMember(manifestId, email, maxRetries = 3) {
        if (!email) return false
        const targetEmail = email.toLowerCase()
        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                const { data: current, etag } =
                    await this._downloadFileStrict(manifestId, {
                        withMeta: true,
                    })
                if (!current?.removedMembers || !Array.isArray(current.removedMembers)) {
                    return true
                }
                const originalLength = current.removedMembers.length
                current.removedMembers = current.removedMembers.filter(item => {
                    if (typeof item === 'string') {
                        return item.toLowerCase() !== targetEmail
                    }
                    if (item && typeof item === 'object') {
                        return item.email?.toLowerCase() !== targetEmail
                    }
                    return true
                })
                if (current.removedMembers.length === originalLength) {
                    return true
                }
                current.timestamp = Date.now()
                await this._updateFile(
                    manifestId,
                    JSON.stringify(current),
                    etag
                )
                return true
            } catch (e) {
                console.warn(
                    `[SyncService] unblockManifestMember 重試 ${attempt + 1}/${maxRetries}:`,
                    e.message
                )
            }
        }
        return false
    }

    /**
     * 解除成員在 manifest 上的封鎖（公開給 ledgerManager 用）
     * @param {string} manifestId
     * @param {string} email
     * @returns {Promise<boolean>}
     */
    async unblockManifestMember(manifestId, email) {
        await this.ensureSharingPermission()
        return await this._unblockManifestMember(manifestId, email)
    }

    /**
     * 把自己的日誌檔授權（writer）給 manifest 中所有其他成員。
     * 以 settings 記錄已授權 email，之後新成員加入時只補授權差額（節省 API 配額）
     * @param {string} ledgerUuid
     * @param {string} manifestId
     * @param {string} devLogId
     */
    async _grantDevLogPermissions(ledgerUuid, manifestId, devLogId) {
        try {
            const grantedKey = `sync_shared_granted_${ledgerUuid}_${devLogId}`
            const grantedSetting =
                await this.dataService.getSetting(grantedKey)
            const granted = new Set(grantedSetting?.value || [])
            let m = null
            try {
                const res = await this._downloadFileStrict(manifestId)
                m = res?.data || res
            } catch (e) {
                console.warn(
                    '[SyncService] _grantDevLogPermissions 無法下載 manifest，略過權限對齊:',
                    e.message
                )
                return
            }

            if (!m || !Array.isArray(m.members)) {
                console.warn(
                    '[SyncService] _grantDevLogPermissions manifest 無效或無成員清單，略過權限對齊'
                )
                return
            }

            const myEmail = this.userInfo?.email || ''
            // M3 修復：取得 manifest 在 Google Drive 的真實授權名單，防止惡意成員在 manifest JSON 偽造 ownerEmail 定向外洩讀取權限
            let validDriveEmails = null
            try {
                const manifestDrivePerms =
                    await this.getFilePermissions(manifestId)
                validDriveEmails = new Set(
                    (manifestDrivePerms || [])
                        .map(p => p.emailAddress?.toLowerCase())
                        .filter(Boolean)
                )
            } catch (pErr) {
                console.warn(
                    '[SyncService] _grantDevLogPermissions 無法獲取 manifest Drive 權限名單，暫緩權限對齊:',
                    pErr.message
                )
                return
            }

            const activeMembers = m.members.filter(member => {
                if (!member.ownerEmail) return false
                return validDriveEmails.has(member.ownerEmail.toLowerCase())
            })
            const activeEmails = new Set(
                activeMembers
                    .map(item => item.ownerEmail?.toLowerCase())
                    .filter(Boolean)
            )

            let changed = false

            // 1. 去中心化撤銷對齊：僅以 Google Drive 伺服器端 ACL（validDriveEmails）為唯一真相源，
            //    避免一般 writer 刪除 manifest.members 中的他人項目而誘導對等裝置撤銷受害者讀取權
            const toRevoke = [...granted].filter(
                email => !validDriveEmails.has(email.toLowerCase())
            )
            if (toRevoke.length > 0) {
                try {
                    const permissions = await this.getFilePermissions(devLogId)
                    for (const email of toRevoke) {
                        const p = (permissions || []).find(
                            item =>
                                item.emailAddress?.toLowerCase() ===
                                email.toLowerCase()
                        )
                        if (p?.id) {
                            try {
                                await this.removeFilePermission(devLogId, p.id)
                                granted.delete(email)
                                granted.delete(email.toLowerCase())
                                changed = true
                            } catch (revErr) {
                                console.warn(
                                    `[SyncService] 撤銷日誌權限失敗 (${email})，保留於快取待下輪重試:`,
                                    revErr
                                )
                            }
                        } else {
                            // 權限在 Google Drive 上已不存在，安全從快取移除
                            granted.delete(email)
                            granted.delete(email.toLowerCase())
                            changed = true
                        }
                    }
                } catch (revErr) {
                    console.warn(
                        '[SyncService] Reconcile revoked permissions failed:',
                        revErr
                    )
                }
            }

            // 2. 差額補授權：每台裝置日誌僅需給其他成員 'reader' 唯讀權限
            const myEmailLower = myEmail.toLowerCase()
            const pending = activeMembers.filter(
                member =>
                    member.ownerEmail &&
                    member.ownerEmail.toLowerCase() !== myEmailLower &&
                    !granted.has(member.ownerEmail.toLowerCase())
            )
            for (const member of pending) {
                try {
                    await this.grantFilePermission(
                        devLogId,
                        member.ownerEmail,
                        'reader'
                    )
                    granted.add(member.ownerEmail.toLowerCase())
                    changed = true
                } catch (_) {
                    // 已授權過或暫時性錯誤，靜默忽略（下次同步會再試）
                }
            }
            if (changed) {
                await this.dataService.saveSetting({
                    key: grantedKey,
                    value: [...granted],
                })
            }
        } catch (e) {
            console.warn('[SyncService] grantDevLogPermissions failed:', e)
        }
    }

    /**
     * 確保共用帳本的 per-device 基礎設施就緒：
     * 1. 從舊式共用檔解析 manifest 指標與歷史變更
     * 2. 建立/定位 manifest（僅在本機尚無指標時建立；每輪依舊檔指標重校準，
     *    多台競爭時輸家採用贏家並刪除孤兒檔）
     * 3. 建立/定位自己的裝置日誌檔、補授權並註冊進 manifest
     * 4. （首次）將舊檔歷史併入自己的日誌並種入 appliedKeys
     * @param {object} ledger 本地帳本記錄（isShared 且有 sharedFileId）
     * @returns {Promise<{ledger: object, devLogId: string, manifestId: string}>}
     */
    async _ensureSharedInfra(ledger) {
        if (this._syncInfraCache?.has(ledger.uuid)) {
            return this._syncInfraCache.get(ledger.uuid)
        }

        const migratedKey = `shared_migrated_${ledger.uuid}`
        const migrated = await this.dataService.getSetting(migratedKey)
        let manifestId = ledger.sharedManifestId || null
        let legacyChanges = []
        let oldData = null

        // 1) 讀取舊式共用檔（每輪至多一次 GET：歷史變更與指標共用這份資料）
        if (ledger.sharedFileId && (!migrated?.value || !manifestId)) {
            try {
                oldData = await this._downloadFileStrict(ledger.sharedFileId)
                if (!manifestId && oldData?.manifestFileId) {
                    manifestId = oldData.manifestFileId
                }
                if (!migrated?.value && Array.isArray(oldData?.changes)) {
                    legacyChanges = oldData.changes
                }
            } catch (err) {
                if (err.message && err.message.includes('404')) {
                    // 舊檔在雲端已被刪除，視為已無歷史資料可遷移
                    oldData = { changes: [] }
                } else {
                    // 暫時性網路錯誤/500 等，拋錯中斷當次同步，絕不可將 migrated 標記為 true
                    throw new Error(
                        `Failed to download legacy shared file for "${ledger.name}": ${err.message}`
                    )
                }
            }
        }

        // M6 / P1 防護：若已知 manifestId，預檢驗證雲端檔案是否存在；若明確為 404（擁有者已取消共用）或被列入黑名單，自動降級本地帳本為個人帳本
        if (manifestId) {
            try {
                const mfRes = await this._downloadFileStrict(manifestId)
                const mfData = mfRes?.data || mfRes
                if (mfData && this._isBlockedInManifest(mfData)) {
                    // 安全防護：一般 writer 可編輯 manifest JSON；若本帳號經 Drive 伺服器端 ACL 驗證為擁有者（owner/organizer），
                    // 絕不可採信可被竄改的 manifest.removedMembers 而自我降級或刪除自己的 devLog
                    let isDriveOwner = false
                    try {
                        const myEmail = this.userInfo?.email?.toLowerCase() || ''
                        const perms = await this.getFilePermissions(
                            manifestId,
                            { interactive: false }
                        )
                        isDriveOwner =
                            !!myEmail &&
                            (perms || []).some(
                                p =>
                                    p.emailAddress?.toLowerCase() === myEmail &&
                                    DRIVE_OWNER_ROLES.has(p.role)
                            )
                    } catch (_) {
                        isDriveOwner = false
                    }
                    if (!isDriveOwner) {
                        console.warn(
                            `[SyncService] 裝置已從共用帳本 "${ledger.name}" 移除，自動降級為個人帳本`
                        )
                        await this.dataService.updateLedger(
                            ledger.id,
                            {
                                isShared: false,
                                sharedManifestId: null,
                                sharedFileId: null,
                            },
                            true
                        )
                        ledger.isShared = false
                        ledger.sharedManifestId = null
                        ledger.sharedFileId = null

                        const devLogKey = `sync_shared_devlog_${ledger.uuid}`
                        const devLogId = (
                            await this.dataService.getSetting(devLogKey)
                        )?.value
                        if (devLogId) {
                            try {
                                await this.deleteFile(devLogId)
                            } catch (_) {}
                            await this.dataService.saveSetting({
                                key: devLogKey,
                                value: null,
                            })
                        }
                        throw new Error(`您已被移出共用帳本 "${ledger.name}"`)
                    }
                }
            } catch (mfErr) {
                if (mfErr.message && mfErr.message.includes('404')) {
                    console.warn(
                        `[SyncService] 共用帳本 "${ledger.name}" 的雲端 Manifest 已被刪除 (404)，自動降級為個人帳本`
                    )
                    await this.dataService.updateLedger(
                        ledger.id,
                        {
                            isShared: false,
                            sharedManifestId: null,
                            sharedFileId: null,
                        },
                        true
                    )
                    ledger.isShared = false
                    ledger.sharedManifestId = null
                    ledger.sharedFileId = null

                    const devLogKey = `sync_shared_devlog_${ledger.uuid}`
                    const devLogId = (
                        await this.dataService.getSetting(devLogKey)
                    )?.value
                    if (devLogId) {
                        try {
                            await this.deleteFile(devLogId)
                        } catch (_) {}
                        await this.dataService.saveSetting({
                            key: devLogKey,
                            value: null,
                        })
                    }
                    throw new Error(
                        `共用帳本 "${ledger.name}" 已被擁有者取消共用 (404)`
                    )
                }
                throw mfErr
            }
        }

        // 2) 解析或建立 manifest（建立僅發生在本機尚無任何指標時）
        if (!manifestId) {
            const name = this._manifestFileName(ledger.uuid)
            manifestId = await this._findFileInDrive(name)
            if (!manifestId) {
                // 從舊共用檔權限查詢真正擁有者，避免位置判定的擁有者錯亂
                let ownerEmail = this.userInfo?.email || ''
                let legacyPerms = []
                let isLegacyOwner
                if (ledger.sharedFileId) {
                    isLegacyOwner = false
                    try {
                        legacyPerms =
                            (await this.getFilePermissions(
                                ledger.sharedFileId
                            )) || []
                        const owner = legacyPerms.find(
                            p => OWNER_ROLES.has(p.role)
                        )
                        if (owner?.emailAddress) {
                            ownerEmail = owner.emailAddress
                            const myEmail = this.userInfo?.email || ''
                            isLegacyOwner =
                                !!myEmail &&
                                owner.emailAddress.toLowerCase() ===
                                    myEmail.toLowerCase()
                        }
                    } catch (e) {
                        throw new Error(
                            `無法驗證舊共用檔擁有者權限，暫緩建立 manifest: ${e.message}`
                        )
                    }

                    // H1 / N4 防護：若自己不是舊共用檔擁有者，禁止在自己 Drive 搶先建立 manifest，避免架空擁有者
                    if (!isLegacyOwner) {
                        throw new Error(
                            `共用帳本 "${ledger.name}" 尚未由擁有者完成新版遷移，請等待擁有者升級`
                        )
                    }
                }
                const created = await this._createSharedFile(
                    name,
                    JSON.stringify({
                        ledgerUuid: ledger.uuid,
                        ownerEmail,
                        legacySharedFileId: ledger.sharedFileId || null,
                        ledgerMeta: {
                            name: ledger.name,
                            color: ledger.color,
                            icon: ledger.icon,
                            currency: ledger.currency || 'TWD',
                        },
                        members: [
                            {
                                deviceId: this.deviceId,
                                ownerEmail: this.userInfo?.email || '',
                                fileId: null,
                            },
                        ],
                    })
                )
                manifestId = created.id

                // C4/R4 修復：擁有者建立 manifest 後，記錄舊檔既有協作者名單至 pending 設定，支援失敗重試補償
                if (ledger.sharedFileId && legacyPerms.length > 0) {
                    const pendingEmails = legacyPerms
                        .filter(p => p.role !== 'owner' && p.emailAddress)
                        .map(p => p.emailAddress)
                    if (pendingEmails.length > 0) {
                        await this.dataService.saveSetting({
                            key: `sync_manifest_pending_${manifestId}`,
                            value: pendingEmails,
                        })
                    }
                }
            }
            // 把指標寫回舊檔協調其他裝置（帶 ETag 樂觀鎖；多台同時建立時，412 衝突者自動採用贏家指標並刪除孤兒 manifest）
            if (ledger.sharedFileId) {
                try {
                    const { data: latest, etag } =
                        await this._downloadFileStrict(ledger.sharedFileId, {
                            withMeta: true,
                        })
                    if (!latest.manifestFileId) {
                        latest.manifestFileId = manifestId
                        latest.timestamp = Date.now()
                        await this._updateFile(
                            ledger.sharedFileId,
                            JSON.stringify(latest),
                            etag
                        )
                    } else if (latest.manifestFileId !== manifestId) {
                        try {
                            await this.deleteFile(manifestId)
                        } catch (_) {}
                        await this.dataService.saveSetting({
                            key: `sync_manifest_pending_${manifestId}`,
                            value: null,
                        })
                        manifestId = latest.manifestFileId
                    }
                } catch (confErr) {
                    if (
                        confErr.status === 412 ||
                        confErr.message?.includes('412')
                    ) {
                        try {
                            const fresh = await this._downloadFileStrict(
                                ledger.sharedFileId
                            )
                            if (
                                fresh?.manifestFileId &&
                                fresh.manifestFileId !== manifestId
                            ) {
                                try {
                                    await this.deleteFile(manifestId)
                                } catch (_) {}
                                await this.dataService.saveSetting({
                                    key: `sync_manifest_pending_${manifestId}`,
                                    value: null,
                                })
                                manifestId = fresh.manifestFileId
                            }
                        } catch (_) {}
                    }
                }
            }
        } else if (oldData) {
            // 指標重校準（舊檔遷移階段執行）：帳本記錄的指標可能已過期，
            // 以本次讀到的舊檔指標為準，確保分裂的 manifest 收斂到同一個
            if (
                oldData.manifestFileId &&
                oldData.manifestFileId !== manifestId
            ) {
                manifestId = oldData.manifestFileId
            } else if (!oldData.manifestFileId) {
                // 舊檔缺指標：補寫回目前已知指標，協調尚未升級的裝置
                try {
                    oldData.manifestFileId = manifestId
                    oldData.timestamp = Date.now()
                    await this._updateFile(
                        ledger.sharedFileId,
                        JSON.stringify(oldData)
                    )
                } catch (_) {}
            }
        }

        // 確保 manifest 記錄了 legacySharedFileId（以 ETag 樂觀鎖更新）
        if (manifestId && ledger.sharedFileId) {
            try {
                const { data: mfData, etag } =
                    await this._downloadFileStrict(manifestId, {
                        withMeta: true,
                    })
                if (mfData && !mfData.legacySharedFileId) {
                    mfData.legacySharedFileId = ledger.sharedFileId
                    mfData.timestamp = Date.now()
                    await this._updateFile(
                        manifestId,
                        JSON.stringify(mfData),
                        etag
                    )
                }
            } catch (_) {}
        }

        // R4/N3 補償：遷移授權重試機制。若建立 manifest 時授予舊檔成員權限失敗，於後續同步重試補償
        // N3 防護：對 400/404 永久失效 email 或達重試上限 (3次) 自動放棄，避免每輪同步燒配額
        if (manifestId) {
            const pendingKey = `sync_manifest_pending_${manifestId}`
            const pendingSetting = await this.dataService.getSetting(pendingKey)
            const pendingItems = pendingSetting?.value
            if (Array.isArray(pendingItems) && pendingItems.length > 0) {
                const remaining = []
                for (const item of pendingItems) {
                    const email = typeof item === 'string' ? item : item.email
                    const retries =
                        (typeof item === 'object' && item?.retries) || 0
                    try {
                        await this.grantFilePermission(
                            manifestId,
                            email,
                            'writer'
                        )
                    } catch (gErr) {
                        const isPermanent =
                            gErr.status === 400 ||
                            gErr.status === 404 ||
                            gErr.message?.includes('(400)') ||
                            gErr.message?.includes('(404)')
                        if (isPermanent || retries >= 2) {
                            console.warn(
                                `[SyncService] 遷移授權成員 ${email} 永久失敗或達重試上限 (${retries + 1})，放棄重試:`,
                                gErr
                            )
                        } else {
                            console.warn(
                                `[SyncService] 遷移授權成員 ${email} 失敗，保留至下次同步重試:`,
                                gErr
                            )
                            remaining.push({ email, retries: retries + 1 })
                        }
                    }
                }
                await this.dataService.saveSetting({
                    key: pendingKey,
                    value: remaining.length > 0 ? remaining : null,
                })
            }
        }

        // 3) 確保自己的裝置日誌檔
        const devLogKey = `sync_shared_devlog_${ledger.uuid}`
        let devLogId =
            (await this.dataService.getSetting(devLogKey))?.value || null
        if (!devLogId) {
            const name = this._deviceLogFileName(ledger.uuid)
            devLogId = await this._findFileInDrive(name)
            if (!devLogId) {
                const created = await this._createSharedFile(
                    name,
                    JSON.stringify({
                        ledgerUuid: ledger.uuid,
                        deviceId: this.deviceId,
                        changes: [],
                    })
                )
                devLogId = created.id
            }
            await this.dataService.saveSetting({
                key: devLogKey,
                value: devLogId,
            })
        }
        // 補授權給 manifest 中尚未授權的成員（日誌檔已存在時也要跑，
        // 處理晚加入的成員；內部以 granted-email 快取節省 API 配額）
        await this._grantDevLogPermissions(
            ledger.uuid,
            manifestId,
            devLogId
        )

        // 將自己的日誌檔註冊進 manifest（含首次建立與 fileId 變更的補登）
        const registered = await this._registerSelfInManifest(
            manifestId,
            devLogId
        )
        if (!registered) {
            throw new Error(
                `Failed to register device in manifest for "${ledger.name}"`
            )
        }

        // 4) 遷移：舊檔歷史正規化並併入自己的日誌 + 種入 appliedKeys（補齊 ledgerUuid 以防新成員遺漏歷史紀錄）
        if (legacyChanges.length > 0) {
            const mine = legacyChanges.map(c => {
                const normalizedData = c.data ? { ...c.data } : c.data
                if (normalizedData && !normalizedData.ledgerUuid) {
                    normalizedData.ledgerUuid =
                        c.storeName === 'ledgers'
                            ? (normalizedData.uuid || ledger.uuid)
                            : ledger.uuid
                }
                return {
                    ...c,
                    deviceId: c.deviceId || this.deviceId,
                    data: normalizedData,
                }
            })
            await this._appendToDeviceLog(devLogId, mine)
            const appliedSetting = await this.dataService.getSetting(
                'sync_shared_applied_keys'
            )
            const appliedKeys = new Set(appliedSetting?.value || [])
            mine.forEach(c => appliedKeys.add(this._changeKey(c)))
            await this.dataService.saveSetting({
                key: 'sync_shared_applied_keys',
                value: [...appliedKeys],
            })
        }

        // 5) 更新帳本記錄與遷移旗標
        if (manifestId && manifestId !== ledger.sharedManifestId) {
            await this.dataService.updateLedger(
                ledger.id,
                { sharedManifestId: manifestId },
                true
            )
            ledger.sharedManifestId = manifestId
        }
        if (!migrated?.value && (!ledger.sharedFileId || oldData !== null)) {
            await this.dataService.saveSetting({
                key: migratedKey,
                value: true,
            })
        }

        const result = { ledger, devLogId, manifestId }
        this._syncInfraCache?.set(ledger.uuid, result)
        return result
    }

    /**
     * 以 manifest 檔加入共用帳本：
     * 套用所有成員日誌的變更 → 建立自己的日誌檔並授權 → 註冊進 manifest → 種入 appliedKeys
     * @param {string} manifestId
     * @returns {Promise<string>} 共用帳本的 uuid
     */
    async joinViaManifest(manifestId) {
        await this.ensureValidToken()
        let manifest
        try {
            const res = await this._downloadFile(manifestId)
            if (res?.status === 404) {
                throw new Error('共用帳本清單檔不存在或已被刪除 (404)')
            }
            if (res?.status === 403) {
                throw new Error('無權限存取此共用帳本，請確認擁有者已授權 (403)')
            }
            if (res?.status && res.status >= 400) {
                throw new Error(`下載共用帳本清單檔失敗 (${res.status})`)
            }
            manifest = res?.data
        } catch (err) {
            if (err.message && err.message.includes('404')) {
                throw new Error('共用帳本清單檔不存在或已被刪除 (404)')
            }
            if (err.message && err.message.includes('403')) {
                throw new Error('無權限存取此共用帳本，請確認擁有者已授權 (403)')
            }
            throw err
        }
        if (!manifest?.members) throw new Error('無效的共用帳本清單檔')

        const targetUuid = manifest.ledgerUuid

        if (this._isBlockedInManifest(manifest)) {
            throw new Error('此裝置或使用者已被從共用帳本中移除，無法加入')
        }

        // 1. 收集所有成員日誌的變更（key 去重）
        const seen = new Set()
        const allChanges = []
        const collect = changes => {
            for (const c of changes || []) {
                if (!c || !ALLOWED_SHARED_STORES.has(c.storeName)) {
                    console.warn(
                        `[SyncService] joinViaManifest 略過非白名單 store: ${c?.storeName}`
                    )
                    continue
                }
                // M2/N3/P2: 嚴格驗證 ledgerUuid 防範跨帳本資料污染
                const changeLedgerUuid =
                    c.storeName === 'ledgers'
                        ? c.data?.uuid
                        : c.data?.ledgerUuid
                if (targetUuid && changeLedgerUuid !== targetUuid) {
                    console.warn(
                        `[SyncService] joinViaManifest 略過非本帳本變更 (${changeLedgerUuid} !== ${targetUuid})`
                    )
                    continue
                }
                const key = this._changeKey(c)
                if (!seen.has(key)) {
                    seen.add(key)
                    allChanges.push(c)
                }
            }
        }
        let hasIncompleteLogs = false
        for (const member of manifest.members) {
            if (!member.fileId) continue
            try {
                const d = await this._downloadFileStrict(member.fileId)
                collect(d?.changes)
            } catch (err) {
                // 404/403 表示該成員日誌檔已被刪除或權限尚未準備完成
                if (
                    err.message &&
                    (err.message.includes('404') || err.message.includes('403'))
                ) {
                    hasIncompleteLogs = true
                    console.warn(
                        `[SyncService] joinViaManifest 成員日誌 ${member.fileId} 尚不可存取 (403/404)，待後續同步自動補齊:`,
                        err.message
                    )
                } else {
                    // 網路異常或 5xx 錯誤應拋出終止加入，避免造成本地歷史資料缺漏
                    throw err
                }
            }
        }
        if (manifest.legacySharedFileId) {
            try {
                const d = await this._downloadFileStrict(
                    manifest.legacySharedFileId
                )
                // P1-2: 舊版單一共享檔之歷史紀錄可能未含 ledgerUuid，讀取時正規化補齊
                const normalizedLegacy = (d?.changes || []).map(c => {
                    if (c?.data && !c.data.ledgerUuid) {
                        return {
                            ...c,
                            data: {
                                ...c.data,
                                ledgerUuid:
                                    c.storeName === 'ledgers'
                                        ? (c.data.uuid || targetUuid)
                                        : targetUuid,
                            },
                        }
                    }
                    return c
                })
                collect(normalizedLegacy)
            } catch (err) {
                if (
                    err.message &&
                    (err.message.includes('404') || err.message.includes('403'))
                ) {
                    console.warn(
                        `[SyncService] joinViaManifest legacy file not accessible, skipping:`,
                        err.message
                    )
                } else {
                    throw err
                }
            }
        }
        allChanges.sort((a, b) => a.timestamp - b.timestamp)
        const appliedNow = await this.applyRemoteChanges(allChanges, {
            isShared: true,
        })
        const successfulKeySet =
            appliedNow instanceof Set
                ? appliedNow
                : new Set(
                      Array.isArray(appliedNow)
                          ? appliedNow
                          : allChanges.map(c => this._changeKey(c))
                  )

        let ledgerChange = allChanges.find(
            c =>
                c.storeName === 'ledgers' &&
                c.data?.uuid &&
                (!targetUuid || c.data.uuid === targetUuid)
        )
        const isLedgerChangeApplied =
            ledgerChange && successfulKeySet.has(this._changeKey(ledgerChange))

        const allLedgers = await this.dataService.getLedgers()
        let localLedger = targetUuid
            ? allLedgers.find(l => l.uuid === targetUuid)
            : null

        if (!localLedger && !isLedgerChangeApplied) {
            if (manifest.ledgerMeta && manifest.ledgerUuid) {
                const fallbackLedger = {
                    uuid: manifest.ledgerUuid,
                    name: manifest.ledgerMeta.name || '共用帳本',
                    color: manifest.ledgerMeta.color || '#3b82f6',
                    icon: manifest.ledgerMeta.icon || 'fa-book',
                    type: 'shared',
                    isShared: true,
                    sharedManifestId: manifestId,
                    currency: manifest.ledgerMeta.currency || 'TWD',
                }
                await this.dataService.addLedger(fallbackLedger)
                localLedger = fallbackLedger
                ledgerChange = { data: fallbackLedger }
            } else {
                throw new Error(
                    '帳本建立失敗或未包含有效帳本定義，加入流程已中止'
                )
            }
        }
        if (!localLedger && !ledgerChange) throw new Error('無法從共用資料解析帳本')
        const ledgerUuid =
            targetUuid || localLedger?.uuid || ledgerChange.data.uuid

        if (hasIncompleteLogs) {
            await this.dataService.saveSetting({
                key: `sync_shared_incomplete_${ledgerUuid}`,
                value: true,
            })
        }

        // 2. 建立自己的裝置日誌檔、授權、註冊進 manifest
        const name = this._deviceLogFileName(ledgerUuid)
        let devLogId = await this._findFileInDrive(name)
        if (!devLogId) {
            const created = await this._createSharedFile(
                name,
                JSON.stringify({
                    ledgerUuid,
                    deviceId: this.deviceId,
                    changes: [],
                })
            )
            devLogId = created.id
        }
        await this.dataService.saveSetting({
            key: `sync_shared_devlog_${ledgerUuid}`,
            value: devLogId,
        })
        await this._grantDevLogPermissions(ledgerUuid, manifestId, devLogId)
        const registered = await this._registerSelfInManifest(
            manifestId,
            devLogId
        )
        if (!registered) {
            throw new Error(`Failed to register device in manifest ${manifestId}`)
        }

        // 3. 種入 appliedKeys，之後 pull 不會重複套用這些變更
        // 併入現有 appliedKeys（其他共用帳本的鍵不可清除）
        const appliedSetting = await this.dataService.getSetting(
            'sync_shared_applied_keys'
        )
        const merged = new Set([
            ...(appliedSetting?.value || []),
            ...successfulKeySet,
        ])
        await this.dataService.saveSetting({
            key: 'sync_shared_applied_keys',
            value: [...merged],
        })

        return ledgerUuid
    }

    /**
     * 在 appDataFolder 中搜尋指定名稱的檔案
     * @param {string} fileName
     * @returns {Promise<string|null>} file ID or null
     */
    async _findFile(fileName) {
        const safeName = escapeDriveQueryLiteral(fileName)
        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${encodeURIComponent(`name='${safeName}' and trashed=false`)}&fields=files(id)`
        )
        if (!res.ok) return null
        const data = await res.json()
        return data.files?.[0]?.id || null
    }

    /**
     * 刪除 Google Drive 上的檔案
     * @param {string} fileId
     */
    async deleteFile(fileId) {
        const safeId = assertValidDriveId(fileId, 'fileId')
        await this.ensureSharingPermission()
        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}`,
            {
                method: 'DELETE',
            }
        )
        if (!res.ok && res.status !== 404) {
            throw new Error(`刪除檔案失敗 (${res.status})`)
        }
    }

    /**
     * 下載檔案內容
     * @param {string} fileId
     * @returns {Promise<{data: object, etag: string}|null>}
     */
    async _downloadFile(fileId) {
        const safeId = assertValidDriveId(fileId, 'fileId')
        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}?alt=media`
        )
        if (!res.ok) return { data: null, status: res.status }
        const data = await res.json()
        return { data, status: res.status }
    }

    /**
     * 下載檔案內容；任何非 OK 狀態都拋出（與 _downloadFile 的寬鬆版不同，
     * 用於「絕不能把雲端內容誤判為空」的讀寫路徑）
     * @param {string} fileId
     * @param {object} [options={}]
     * @param {boolean} [options.withMeta=false] - 是否一併回傳 ETag 等中繼資訊
     * @returns {Promise<object>} 解析後的 JSON 內容（若 withMeta 為 true 則回傳 { data, etag }）
     */
    async _downloadFileStrict(fileId, { withMeta = false } = {}) {
        const safeId = assertValidDriveId(fileId, 'fileId')
        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}?alt=media`
        )
        if (!res.ok) throw new Error(`Failed to download file (${res.status})`)
        const data = await res.json()
        if (withMeta) {
            const etag =
                res.headers?.get?.('ETag') ||
                res.headers?.get?.('etag') ||
                res.headers?.etag ||
                (res._etag ?? null)
            if (!etag) {
                console.warn(
                    `[SyncService] 未能從回應標頭中取得 ETag (CORS 未暴露或 API 未提供)，降級為無樂觀鎖寫入: ${safeId}`
                )
            }
            return {
                data,
                etag: etag || null,
            }
        }
        return data
    }

    /**
     * 建立新檔案到 appDataFolder
     * @param {string} fileName
     * @param {string} content
     * @returns {Promise<object>}
     */
    async _createFile(fileName, content) {
        const metadata = {
            name: fileName,
            parents: ['appDataFolder'],
            mimeType: 'application/json',
        }

        const boundary = '-------314159265358979323846'
        const body = [
            `--${boundary}`,
            'Content-Type: application/json; charset=UTF-8',
            '',
            JSON.stringify(metadata),
            `--${boundary}`,
            'Content-Type: application/json',
            '',
            content,
            `--${boundary}--`,
        ].join('\r\n')

        const res = await this._driveFetch(
            'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
            {
                method: 'POST',
                headers: {
                    'Content-Type': `multipart/related; boundary=${boundary}`,
                },
                body,
            }
        )

        if (!res.ok) throw new Error(`Failed to create file (${res.status})`)
        return await res.json()
    }

    /**
     * 建立共用檔案到外部 (Drive Root)
     * @param {string} fileName
     * @param {string} content
     * @returns {Promise<object>}
     */
    async _createSharedFile(fileName, content) {
        await this.ensureSharingPermission()
        const metadata = {
            name: fileName,
            // 不指定 parents，預設放在使用者的根目錄
            mimeType: 'application/json',
        }

        const boundary = '-------314159265358979323846'
        const body = [
            `--${boundary}`,
            'Content-Type: application/json; charset=UTF-8',
            '',
            JSON.stringify(metadata),
            `--${boundary}`,
            'Content-Type: application/json',
            '',
            content,
            `--${boundary}--`,
        ].join('\r\n')

        const res = await this._driveFetch(
            'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
            {
                method: 'POST',
                headers: {
                    'Content-Type': `multipart/related; boundary=${boundary}`,
                },
                body,
            }
        )

        if (!res.ok)
            throw new Error(`Failed to create shared file (${res.status})`)
        return await res.json()
    }

    /**
     * 將指定檔案授權給其他 Email (預設 writer，日誌檔可指定 reader)
     * @param {string} fileId
     * @param {string} emailAddress
     * @param {string} [role='writer']
     */
    async grantFilePermission(fileId, emailAddress, role = 'writer') {
        const safeId = assertValidDriveId(fileId, 'fileId')
        await this.ensureSharingPermission()

        const body = {
            role,
            type: 'user',
            emailAddress: emailAddress,
        }

        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}/permissions?sendNotificationEmail=false`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(body),
            }
        )

        if (!res.ok) {
            let errStr = ''
            try {
                const errJson = await res.json()
                errStr = errJson.error?.message || ''
            } catch (e) {
                console.warn('Failed to parse error response', e)
            }
            throw new Error(
                `Failed to grant permission (${res.status}): ${errStr}`
            )
        }
        return await res.json()
    }

    /**
     * 拿取檔案目前的權限清單
     * @param {string} fileId
     * @param {{ interactive?: boolean }} [options]
     * @returns {Promise<Array>}
     */
    async getFilePermissions(fileId, { interactive = true } = {}) {
        const safeId = assertValidDriveId(fileId, 'fileId')
        if (interactive) {
            await this.ensureSharingPermission()
        } else {
            await this.ensureValidToken()
        }
        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}/permissions?fields=permissions(id,type,emailAddress,role,displayName)`
        )
        if (!res.ok) throw new Error('Failed to get permissions')
        const data = await res.json()
        return data.permissions
    }

    /**
     * 移除檔案分享權限
     * @param {string} fileId
     * @param {string} permissionId
     */
    async removeFilePermission(fileId, permissionId) {
        const safeFileId = assertValidDriveId(fileId, 'fileId')
        const safePermId = assertValidDriveId(permissionId, 'permissionId')
        await this.ensureSharingPermission()
        const res = await this._driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeFileId)}/permissions/${encodeURIComponent(safePermId)}`,
            {
                method: 'DELETE',
            }
        )
        if (!res.ok) throw new Error('Failed to remove permission')
    }

    /**
     * 更新既有檔案內容
     * @param {string} fileId
     * @param {string} content
     * @param {string|null} [matchTag=null] - 用於樂觀鎖的 ETag
     */
    async _updateFile(fileId, content, matchTag = null) {
        const safeId = assertValidDriveId(fileId, 'fileId')
        const headers = {
            'Content-Type': 'application/json',
        }
        if (matchTag) {
            headers['If-Match'] = matchTag
        }
        const res = await this._driveFetch(
            `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(safeId)}?uploadType=media`,
            {
                method: 'PATCH',
                headers,
                body: content,
            }
        )
        if (!res.ok) {
            let errMsg = `Failed to update file (${res.status})`
            try {
                const j = await res.json()
                errMsg += ': ' + (j.error?.message || '')
            } catch (_) {
                console.warn('Failed to parse error', _)
            }
            console.error('[SyncService] _updateFile error:', errMsg)
            const err = new Error(errMsg)
            err.status = res.status
            throw err
        }
    }

    // ──────────────────────────────────────────────
    // Apply Remote Changes — UUID Resolve Helpers
    // ──────────────────────────────────────────────

    /**
     * 將遠端 debt 的 contactUuid 解析為本地 contactId。
     * @param {object} data
     * @returns {object} 已修正 contactId 的 data
     */
    async _resolveDebtContactId(data) {
        if (!data.contactUuid) return data
        try {
            const contacts = await this.dataService.getContacts({ allLedgers: true })
            const matched = contacts.find(c => c.uuid === data.contactUuid)
            return { ...data, contactId: matched ? matched.id : null }
        } catch (_) {
            return data
        }
    }

    /**
     * 將遠端 debt 的 recordUuid 解析為本地 recordId。
     * @param {object} data
     * @returns {object} 已修正 recordId 的 data
     */
    async _resolveDebtRecordId(data) {
        if (!data.recordUuid) return data
        try {
            const rec = await this.dataService.getByUUID(
                'records',
                data.recordUuid
            )
            return { ...data, recordId: rec ? rec.id : null }
        } catch (_) {
            return data
        }
    }

    /**
     * 將遠端 debt 的 payments 陣列內的 recordUuid 解析為本地 recordId。
     * @param {object} data
     * @returns {object} 已修正 payments 內 recordId 的 data
     */
    async _resolveDebtPayments(data) {
        if (!data.payments || !Array.isArray(data.payments)) return data
        try {
            const newPayments = []
            for (const p of data.payments) {
                if (p.recordUuid) {
                    const rec = await this.dataService.getByUUID(
                        'records',
                        p.recordUuid
                    )
                    newPayments.push({ ...p, recordId: rec ? rec.id : null })
                } else {
                    newPayments.push(p)
                }
            }
            return { ...data, payments: newPayments }
        } catch (_) {
            return data
        }
    }

    /**
     * 將遠端 record 的 ledgerUuid 解析為本地 ledgerId。
     * @param {object} data
     * @param {object} data
     * @param {object} [options={}]
     * @returns {object} 已修正 ledgerId 的 data
     */
    async _resolveLedgerId(data, options = {}) {
        if (!data.ledgerUuid) return data
        try {
            const ledgers = await this.dataService.getLedgers()
            let matched = ledgers.find(l => l.uuid === data.ledgerUuid)

            // If no exact UUID match, but the data indicates it belongs to the default ledger
            // （僅在非共用帳本同步時允許回退至本地預設帳本 #1）
            if (
                !matched &&
                !options?.isShared &&
                (data.ledgerId === 1 || data.ledgerName === '預設帳本')
            ) {
                matched = ledgers.find(l => l.id === 1)
            }

            console.log(
                `[SyncService] _resolveLedgerId: uuid=${data.ledgerUuid}, matched=${matched?.id} (${matched?.name}), activeLedgerId=${this.dataService.activeLedgerId}`
            )
            // 共用帳本若未匹配到任何帳本，絕不保留遠端整數 ledgerId (如 1)，Fail-Closed 標記未解析
            if (!matched && options?.isShared) {
                return {
                    ...data,
                    ledgerId: null,
                    _unresolvedSharedLedger: true,
                }
            }
            return {
                ...data,
                ledgerId: matched
                    ? matched.id
                    : this.dataService.activeLedgerId,
            }
        } catch (_) {
            if (options?.isShared) {
                return {
                    ...data,
                    ledgerId: null,
                    _unresolvedSharedLedger: true,
                }
            }
            return data
        }
    }

    /**
     * 將遠端 record 的 accountUuid 解析為本地 accountId。
     * @param {object} data
     * @returns {object} 已修正 accountId 的 data
     */
    /**
     * 將 credit_card account 的 autoPayAccountUuid 解析為本地 autoPayAccountId（#AUTOPAY-XSS / #AUTOPAY-INT）。
     *
     * 安全防禦（遠端整數 autoPayAccountId 洗白缺口封堵）：
     *  - 遠端裝置的整數主鍵在本機毫無語意，甚至可能撞上本機其他帳本帳戶或信用卡；
     *    凡缺少 autoPayAccountUuid 或查無合法目標或解析異常，一律 Fail-Closed 洗白為 null，
     *    絕不讓遠端整數 autoPayAccountId 原樣穿透寫入本機 DB。
     *  - 目標帳戶命中後必須通過 isValidAutoPayDebitAccount(matched, cardContext)
     *    （非信用卡、非自身、同帳本）；命中不相容帳戶時一併清除 autoPayAccountUuid。
     *  - 非信用卡帳戶若夾帶 autoPay 欄位則一併清零。
     *
     * @param {object} data
     * @param {object|null} [existingLocalAccount=null] - _applyUpdateWithId 時之本地既有關聯帳戶（補齊 partial update 缺省的 type/ledgerId/uuid）
     * @returns {Promise<object>}
     */
    async _resolveAccountAutoPayAccountId(data, existingLocalAccount = null) {
        if (!data || typeof data !== 'object') return data

        const effectiveType = data.type ?? existingLocalAccount?.type
        if (effectiveType && effectiveType !== 'credit_card') {
            if (
                data.autoPayEnabled ||
                data.autoPayAccountId !== undefined ||
                data.autoPayAccountUuid !== undefined
            ) {
                return {
                    ...data,
                    autoPayEnabled: false,
                    autoPayAccountId: null,
                    autoPayAccountUuid: null,
                }
            }
            return data
        }

        const hasAutoPayField =
            data.autoPayAccountId !== undefined ||
            data.autoPayAccountUuid !== undefined
        if (effectiveType !== 'credit_card' && !hasAutoPayField) {
            return data
        }

        // 缺少 autoPayAccountUuid：絕不信任遠端整數 autoPayAccountId，強制洗白為 null
        if (!data.autoPayAccountUuid) {
            if (data.autoPayAccountId !== undefined && data.autoPayAccountId !== null) {
                return { ...data, autoPayAccountId: null }
            }
            return data
        }

        const cardContext = {
            ...(existingLocalAccount || {}),
            ...data,
            type: effectiveType || 'credit_card',
        }

        try {
            const accounts = await this.dataService.getAccounts({
                allLedgers: true,
            })
            const matched = (accounts || []).find(
                a => a.uuid === data.autoPayAccountUuid
            )
            if (matched) {
                if (isValidAutoPayDebitAccount(matched, cardContext)) {
                    return { ...data, autoPayAccountId: matched.id }
                }
                // 目標存在但不相容（信用卡／自引用／跨帳本）→ 同時洗白 id 與 uuid
                return {
                    ...data,
                    autoPayAccountId: null,
                    autoPayAccountUuid: null,
                }
            }
            // 目標扣款帳戶尚未同步到達：保留 autoPayAccountUuid 待後續自癒，但必須洗白遠端整數 id
            return { ...data, autoPayAccountId: null }
        } catch (_) {
            // Fail-Closed：查詢失敗亦不得放行遠端整數 id
            return { ...data, autoPayAccountId: null }
        }
    }

    async _resolveRecordAccountId(data) {
        if (!data.accountUuid) return data
        try {
            const accounts = await this.dataService.getAccounts({
                allLedgers: true,
            })
            const matched = accounts.find(a => a.uuid === data.accountUuid)
            return { ...data, accountId: matched ? matched.id : null }
        } catch (_) {
            return data
        }
    }

    /**
     * 將遠端 record 的 debtUuid 解析為本地 debtId。
     * @param {object} data
     * @returns {object} 已修正 debtId 的 data
     */
    async _resolveRecordDebtId(data) {
        if (!data.debtUuid) return data
        try {
            const debt = await this.dataService.getByUUID(
                'debts',
                data.debtUuid
            )
            return { ...data, debtId: debt ? debt.id : null }
        } catch (_) {
            return data
        }
    }

    /**
     * 將遠端 recurring_transaction 的 accountUuid 解析為本地 accountId。
     * @param {object} data
     * @returns {object} 已修正 accountId 的 data
     */
    async _resolveRecurringAccountId(data) {
        if (!data.accountUuid) {
            return { ...data, accountId: null }
        }
        try {
            const accounts = await this.dataService.getAccounts({
                allLedgers: true,
            })
            const matched = accounts.find(a => a.uuid === data.accountUuid)
            return { ...data, accountId: matched ? matched.id : null }
        } catch (_) {
            return { ...data, accountId: null }
        }
    }

    /**
     * 將遠端 amortization 的 accountUuid 解析為本地 accountId（#SYNC-AMORT）。
     * 與 _resolveRecurringAccountId 語意相同，但保留「無 accountUuid 舊資料不動」行為：
     * 攤提的 accountId 為選填（periodic 可無帳戶），無 uuid 時無法解析，維持原值。
     * @param {object} data
     * @returns {object} 已修正 accountId 的 data
     */
    async _resolveAmortizationAccountId(data) {
        if (!data.accountUuid) return data
        try {
            const accounts = await this.dataService.getAccounts({
                allLedgers: true,
            })
            const matched = accounts.find(a => a.uuid === data.accountUuid)
            // 解析不到時清為 null：來源裝置的整數 id 在本機會撞名到其他帳戶，
            // null（processAmortizations 依無帳戶處理）比掛到錯誤帳戶安全
            return { ...data, accountId: matched ? matched.id : null }
        } catch (_) {
            return data
        }
    }

    /**
     * 將遠端 record 的 groupUuid 解析為本地 groupId。
     * @param {object} data
     * @returns {object} 已修正 groupId 的 data
     */
    async _resolveRecordGroupId(data) {
        if (!data.groupUuid) return data
        try {
            const group = await this.dataService.getByUUID(
                'groupMeta',
                data.groupUuid
            )
            // Fail-Closed：查無 UUID 時置 null，絕不保留來源裝置整數/外來 groupId 錯掛
            return { ...data, groupId: group ? group.id : null }
        } catch (_) {
            return { ...data, groupId: null }
        }
    }

    async _resolveRecordAmortizationId(data) {
        if (!data.amortizationUuid) return data
        try {
            const amort = await this.dataService.getByUUID(
                'amortizations',
                data.amortizationUuid
            )
            // Fail-Closed：查無 UUID 時置 null，絕不保留來源裝置整數 PK
            return {
                ...data,
                amortizationId: amort ? amort.id : null,
            }
        } catch (_) {
            return { ...data, amortizationId: null }
        }
    }

    async _resolveAllForeignKeys(storeName, data) {
        if (!data) return data
        let resolved = await this._resolveLedgerId(data)
        if (storeName === 'records') {
            resolved = await this._resolveRecordAccountId(resolved)
            resolved = await this._resolveRecordDebtId(resolved)
            resolved = await this._resolveRecordGroupId(resolved)
            resolved = await this._resolveRecordAmortizationId(resolved)
        } else if (storeName === 'debts') {
            resolved = await this._resolveRecordAccountId(resolved)
            resolved = await this._resolveRecordDebtId(resolved)
        }
        if (storeName === 'recurring_transactions') {
            resolved = await this._resolveRecurringAccountId(resolved)
        } else if (storeName === 'amortizations') {
            resolved = await this._resolveAmortizationAccountId(resolved)
        } else if (storeName === 'accounts') {
            resolved = await this._resolveAccountAutoPayAccountId(resolved)
        }
        return resolved
    }

    /**
     * @param {string} storeName
     * @param {object} data
     * @param {object} [options={}]
     */
    async _applyAdd(storeName, data, options = {}) {
        // Per-ledger custom_categories: custom_categories_${ledgerId}
        // Per-ledger custom_categories
        if (
            storeName === 'custom_categories' ||
            storeName?.startsWith('custom_categories_')
        ) {
            const parts = storeName.split('_')
            const suffixId =
                parts.length > 2 ? parseInt(parts[parts.length - 1]) : null
            const isTargetActiveLedger =
                suffixId === null ||
                suffixId === this.dataService.activeLedgerId

            const safeData = stripDangerousKeys(data)
            if (
                isTargetActiveLedger &&
                window.app &&
                window.app.categoryManager
            ) {
                window.app.categoryManager.customCategories = safeData
                window.app.categoryManager.saveCustomCategories(true)
            } else {
                const targetLedgerId =
                    suffixId || this.dataService.activeLedgerId
                await this.dataService.saveCategorySetting(
                    'custom_categories',
                    safeData,
                    targetLedgerId
                )
            }
            return
        }

        // Per-ledger category_order: category_order_${ledgerId}
        if (
            storeName === 'category_order' ||
            storeName?.startsWith('category_order_')
        ) {
            const parts = storeName.split('_')
            const suffixId =
                parts.length > 2 ? parseInt(parts[parts.length - 1]) : null
            const isTargetActiveLedger =
                suffixId === null ||
                suffixId === this.dataService.activeLedgerId

            const safeData = stripDangerousKeys(data)
            if (
                isTargetActiveLedger &&
                window.app &&
                window.app.categoryManager
            ) {
                window.app.categoryManager.categoryOrder = safeData
                await window.app.categoryManager.saveCategorySettings(true)
            } else {
                const targetLedgerId =
                    suffixId || this.dataService.activeLedgerId
                await this.dataService.saveCategorySetting(
                    'category_order',
                    safeData,
                    targetLedgerId
                )
            }
            return
        }

        // Per-ledger hidden_categories: hidden_categories_${ledgerId}
        if (
            storeName === 'hidden_categories' ||
            storeName?.startsWith('hidden_categories_')
        ) {
            const parts = storeName.split('_')
            const suffixId =
                parts.length > 2 ? parseInt(parts[parts.length - 1]) : null
            const isTargetActiveLedger =
                suffixId === null ||
                suffixId === this.dataService.activeLedgerId

            const safeData = stripDangerousKeys(data)
            if (
                isTargetActiveLedger &&
                window.app &&
                window.app.categoryManager
            ) {
                window.app.categoryManager.hiddenCategories = safeData
                await window.app.categoryManager.saveCategorySettings(true)
            } else {
                const targetLedgerId =
                    suffixId || this.dataService.activeLedgerId
                await this.dataService.saveCategorySetting(
                    'hidden_categories',
                    safeData,
                    targetLedgerId
                )
            }
            return
        }

        // Per-ledger budget_settings: budget_settings_${ledgerId}
        if (
            storeName === 'budget_settings' ||
            storeName?.startsWith('budget_settings_')
        ) {
            const parts = storeName.split('_')
            const suffixId =
                parts.length > 2 ? parseInt(parts[parts.length - 1]) : null
            const isTargetActiveLedger =
                suffixId === null ||
                suffixId === this.dataService.activeLedgerId

            const safeData =
                data && typeof data === 'object' ? stripDangerousKeys(data) : {}
            if (
                isTargetActiveLedger &&
                window.app &&
                window.app.budgetManager
            ) {
                window.app.budgetManager.currentBudget =
                    safeData.monthlyBudget || 0
                window.app.budgetManager.categoryBudgets =
                    safeData.categoryBudgets || {}
                window.app.budgetManager.categoryBudgetOrder =
                    safeData.categoryBudgetOrder || []
                window.app.budgetManager.excludedBudgetCategories =
                    safeData.excludedBudgetCategories || []
                await window.app.budgetManager.saveBudget(
                    window.app.budgetManager.currentBudget,
                    window.app.budgetManager.categoryBudgets,
                    window.app.budgetManager.categoryBudgetOrder,
                    window.app.budgetManager.excludedBudgetCategories,
                    true
                )
                if (
                    window.app.router &&
                    window.app.router.routes['home'] &&
                    typeof window.app.router.routes['home'].loadBudgetWidget ===
                        'function'
                ) {
                    window.app.router.routes['home'].loadBudgetWidget() // Auto refresh if available
                }
            } else {
                await this.dataService.saveSetting({
                    key: storeName,
                    value: safeData,
                })
                const suffix = suffixId ? `_${suffixId}` : ''
                localStorage.setItem(
                    `monthlyBudget${suffix}`,
                    (data.monthlyBudget || 0).toString()
                )
                localStorage.setItem(
                    `categoryBudgets${suffix}`,
                    JSON.stringify(data.categoryBudgets || {})
                )
                localStorage.setItem(
                    `categoryBudgetOrder${suffix}`,
                    JSON.stringify(data.categoryBudgetOrder || [])
                )
                localStorage.setItem(
                    `excludedBudgetCategories${suffix}`,
                    JSON.stringify(data.excludedBudgetCategories || [])
                )
            }
            return
        }

        // 如果 UUID 已存在則視為冪等略過，避免重複且防止舊建立快照覆蓋本機較新資料
        if (data.uuid) {
            const existing = await this.dataService.getByUUID(
                storeName,
                data.uuid
            )
            if (existing) {
                return
            }
        }

        // 針對預設帳本 (id: 1) 的特殊處理：不同裝置初始化時預設帳本會有不同的 UUID，
        // 若個人同步時發現來源為個人預設帳本，且本地也有預設帳本，則應合併（更新）而非新增，避免產生多個預設帳本。
        // 但若為共用帳本 (data.isShared 或 options.isShared)，嚴禁覆寫受邀者的本地預設帳本！
        if (
            storeName === 'ledgers' &&
            !data.isShared &&
            !options?.isShared &&
            (data.id === 1 || data.name === '預設帳本')
        ) {
            const localDefaultLedger = await this.dataService.getLedger(1)
            if (localDefaultLedger && !localDefaultLedger.isShared) {
                await this._applyUpdateWithId(storeName, 1, data, options)
                return
            }
        }

        switch (storeName) {
            case 'groupMeta':
            case 'group_meta': {
                const resolvedGroupMeta = await this._resolveLedgerId(
                    data,
                    options
                )
                if (resolvedGroupMeta._unresolvedSharedLedger) return
                await this.dataService.saveGroupMeta(resolvedGroupMeta, true)
                break
            }
            case 'ledgers': {
                await this.dataService.addLedger(data, true)
                break
            }
            case 'records': {
                // 同步時解析全部外鍵 UUID（含 groupUuid）
                let resolvedRecord = await this._resolveLedgerId(data, options)
                if (resolvedRecord._unresolvedSharedLedger) return
                resolvedRecord =
                    await this._resolveRecordAccountId(resolvedRecord)
                resolvedRecord = await this._resolveRecordDebtId(resolvedRecord)
                resolvedRecord =
                    await this._resolveRecordGroupId(resolvedRecord)
                resolvedRecord =
                    await this._resolveRecordAmortizationId(resolvedRecord)
                await this.dataService.addRecord(resolvedRecord, true)
                break
            }
            case 'accounts': {
                let resolvedAccount = await this._resolveLedgerId(
                    data,
                    options
                )
                if (resolvedAccount._unresolvedSharedLedger) return
                resolvedAccount =
                    await this._resolveAccountAutoPayAccountId(resolvedAccount)
                const targetLedgerId = resolvedAccount.ledgerId || 1
                const normName = (resolvedAccount.name || '').trim().toLowerCase()
                if (normName) {
                    const accounts = await this.dataService.getAccounts({
                        allLedgers: true,
                    })
                    const existingAcc = accounts.find(
                        a =>
                            (a.ledgerId || 1) === targetLedgerId &&
                            (a.name || '').trim().toLowerCase() === normName
                    )
                    if (existingAcc) {
                        const updates = {}
                        if (resolvedAccount.uuid && existingAcc.uuid !== resolvedAccount.uuid) {
                            updates.uuid = resolvedAccount.uuid
                        }
                        if (resolvedAccount.type === 'credit_card') {
                            if (resolvedAccount.autoPayEnabled !== undefined) {
                                updates.autoPayEnabled = resolvedAccount.autoPayEnabled
                            }
                            if (resolvedAccount.autoPayAccountId !== undefined) {
                                updates.autoPayAccountId = resolvedAccount.autoPayAccountId
                            }
                            if (resolvedAccount.autoPayAccountUuid !== undefined) {
                                updates.autoPayAccountUuid = resolvedAccount.autoPayAccountUuid
                            }
                            if (resolvedAccount.billingCycleDay !== undefined) {
                                updates.billingCycleDay = resolvedAccount.billingCycleDay
                            }
                            if (resolvedAccount.dueDay !== undefined) {
                                updates.dueDay = resolvedAccount.dueDay
                            }
                        }
                        if (updates.uuid && typeof this.dataService.alignAccountUuid === 'function') {
                            await this.dataService.alignAccountUuid(
                                existingAcc.id,
                                updates.uuid,
                                existingAcc.uuid
                            )
                            delete updates.uuid
                        }
                        if (Object.keys(updates).length > 0) {
                            await this.dataService.updateAccount(
                                existingAcc.id,
                                updates,
                                true
                            )
                        }
                        break
                    }
                }
                await this.dataService.addAccount(resolvedAccount, true)
                break
            }
            case 'contacts': {
                const resolvedContact = await this._resolveLedgerId(
                    data,
                    options
                )
                const targetLedgerId = resolvedContact.ledgerId || 1
                const normName = (resolvedContact.name || '').trim().toLowerCase()
                if (normName) {
                    const contacts = await this.dataService.getContacts({
                        allLedgers: true,
                    })
                    const existingContact = contacts.find(
                        c =>
                            (c.ledgerId || 1) === targetLedgerId &&
                            (c.name || '').trim().toLowerCase() === normName
                    )
                    if (existingContact) {
                        if (resolvedContact.uuid && existingContact.uuid !== resolvedContact.uuid) {
                            if (typeof this.dataService.alignContactUuid === 'function') {
                                await this.dataService.alignContactUuid(
                                    existingContact.id,
                                    resolvedContact.uuid,
                                    existingContact.uuid
                                )
                            } else {
                                await this.dataService.updateContact(
                                    existingContact.id,
                                    { uuid: resolvedContact.uuid },
                                    true
                                )
                            }
                        }
                        break
                    }
                }
                await this.dataService.addContact(resolvedContact, true)
                break
            }
            case 'debts': {
                // 同步時解析 contactUuid → contactId， recordUuid → recordId
                let resolvedDebt = await this._resolveLedgerId(data, options)
                resolvedDebt = await this._resolveDebtContactId(resolvedDebt)
                resolvedDebt = await this._resolveDebtRecordId(resolvedDebt)
                resolvedDebt = await this._resolveDebtPayments(resolvedDebt)
                const debtId = await this.dataService.addDebt(
                    resolvedDebt,
                    true
                )

                // 如果該欠款關聯了一個紀錄 (包含初次建立紀錄與還款紀錄)，且該紀錄在本地已存在
                // 則反向更新該紀錄的 debtId，解決 topoOrder 造成的單向綁定問題
                if (resolvedDebt.recordId && debtId) {
                    await this.dataService.updateRecord(
                        resolvedDebt.recordId,
                        { debtId: debtId },
                        true
                    )
                }
                if (
                    resolvedDebt.payments &&
                    Array.isArray(resolvedDebt.payments) &&
                    debtId
                ) {
                    for (const p of resolvedDebt.payments) {
                        if (p.recordId) {
                            await this.dataService.updateRecord(
                                p.recordId,
                                { debtId: debtId },
                                true
                            )
                        }
                    }
                }
                break
            }
            case 'recurring_transactions': {
                let resolvedRecurring = await this._resolveLedgerId(
                    data,
                    options
                )
                resolvedRecurring =
                    await this._resolveRecurringAccountId(resolvedRecurring)
                const targetLedgerId = resolvedRecurring.ledgerId || 1
                if (typeof this.dataService.getRecurringTransactions === 'function') {
                    const recurringTxs =
                        await this.dataService.getRecurringTransactions({
                            allLedgers: true,
                        })
                    const existingRt = (recurringTxs || []).find(
                        r =>
                            (r.ledgerId || 1) === targetLedgerId &&
                            (r.description || '').trim() ===
                                (resolvedRecurring.description || '').trim() &&
                            r.type === resolvedRecurring.type &&
                            Number(r.amount) === Number(resolvedRecurring.amount) &&
                            r.frequency === resolvedRecurring.frequency
                    )
                    if (existingRt) {
                        if (
                            resolvedRecurring.uuid &&
                            existingRt.uuid !== resolvedRecurring.uuid
                        ) {
                            if (typeof this.dataService.alignRecurringTransactionUuid === 'function') {
                                await this.dataService.alignRecurringTransactionUuid(
                                    existingRt.id,
                                    resolvedRecurring.uuid
                                )
                            } else {
                                await this.dataService.updateRecurringTransaction(
                                    existingRt.id,
                                    { uuid: resolvedRecurring.uuid },
                                    true
                                )
                            }
                        }
                        break
                    }
                }
                await this.dataService.addRecurringTransaction(
                    resolvedRecurring,
                    true
                )
                break
            }
            case 'amortizations': {
                // #SYNC-AMORT: 遠端整數 id 在本機可能撞名到不相干的分期計畫
                // （autoIncrement store 的 add 接受明確 key → ConstraintError），
                // 移除後交由本機 autoIncrement 產生
                const restData = { ...data }
                delete restData.id
                let resolvedAmort = await this._resolveLedgerId(restData, options)
                resolvedAmort =
                    await this._resolveAmortizationAccountId(resolvedAmort)
                // skipLog=true：接收端不重複入 sync_log，避免回音放大
                await this.dataService.addAmortization(resolvedAmort, true)
                break
            }
            case 'credit_statements': {
                // #SYNC-AMORT: 刻意跳過——帳單為各裝置本機計算產物
                // （addRecord/updateCreditStatementsStatus 自動生成 + FIFO 沖銷），
                // 套用遠端帳單會與本機生成重複/衝突，維持各端自行生成語意
                console.log(
                    '[SyncService] credit_statements is device-local computed, skip apply:',
                    data?.uuid || data?.id
                )
                break
            }
            default:
                console.warn('[SyncService] Unknown store for add:', storeName)
        }
    }

    /**
     * @param {string} storeName
     * @param {number|string} recordId
     * @param {object} data
     * @param {object} [options={}]
     */
    async _applyUpdate(
        storeName,
        recordId,
        data,
        options = {},
        changeTimestamp = null
    ) {
        if (!data || typeof data !== 'object') return
        if (options?.isShared && !ALLOWED_SHARED_STORES.has(storeName)) {
            return
        }
        // Per-ledger custom_categories
        if (
            storeName === 'custom_categories' ||
            storeName?.startsWith('custom_categories_')
        ) {
            const parts = storeName.split('_')
            const suffixId =
                parts.length > 2 ? parseInt(parts[parts.length - 1]) : null
            const isTargetActiveLedger =
                suffixId === null ||
                suffixId === this.dataService.activeLedgerId

            const safeData = stripDangerousKeys(data)
            if (
                isTargetActiveLedger &&
                window.app &&
                window.app.categoryManager
            ) {
                window.app.categoryManager.customCategories = safeData
                window.app.categoryManager.saveCustomCategories(true)
            } else {
                const targetLedgerId =
                    suffixId || this.dataService.activeLedgerId
                await this.dataService.saveCategorySetting(
                    'custom_categories',
                    safeData,
                    targetLedgerId
                )
            }
            return
        }

        // Per-ledger category_order
        if (
            storeName === 'category_order' ||
            storeName?.startsWith('category_order_')
        ) {
            const parts = storeName.split('_')
            const suffixId =
                parts.length > 2 ? parseInt(parts[parts.length - 1]) : null
            const isTargetActiveLedger =
                suffixId === null ||
                suffixId === this.dataService.activeLedgerId

            const safeData = stripDangerousKeys(data)
            if (
                isTargetActiveLedger &&
                window.app &&
                window.app.categoryManager
            ) {
                window.app.categoryManager.categoryOrder = safeData
                await window.app.categoryManager.saveCategorySettings(true)
            } else {
                const targetLedgerId =
                    suffixId || this.dataService.activeLedgerId
                await this.dataService.saveCategorySetting(
                    'category_order',
                    safeData,
                    targetLedgerId
                )
            }
            return
        }

        // Per-ledger hidden_categories
        if (
            storeName === 'hidden_categories' ||
            storeName?.startsWith('hidden_categories_')
        ) {
            const parts = storeName.split('_')
            const suffixId =
                parts.length > 2 ? parseInt(parts[parts.length - 1]) : null
            const isTargetActiveLedger =
                suffixId === null ||
                suffixId === this.dataService.activeLedgerId

            const safeData = stripDangerousKeys(data)
            if (
                isTargetActiveLedger &&
                window.app &&
                window.app.categoryManager
            ) {
                window.app.categoryManager.hiddenCategories = safeData
                await window.app.categoryManager.saveCategorySettings(true)
            } else {
                const targetLedgerId =
                    suffixId || this.dataService.activeLedgerId
                await this.dataService.saveCategorySetting(
                    'hidden_categories',
                    safeData,
                    targetLedgerId
                )
            }
            return
        }

        // Per-ledger budget_settings: budget_settings_${ledgerId}
        if (
            storeName === 'budget_settings' ||
            storeName?.startsWith('budget_settings_')
        ) {
            const parts = storeName.split('_')
            const suffixId =
                parts.length > 2 ? parseInt(parts[parts.length - 1]) : null
            const isTargetActiveLedger =
                suffixId === null ||
                suffixId === this.dataService.activeLedgerId

            const safeData =
                data && typeof data === 'object' ? stripDangerousKeys(data) : {}
            if (
                isTargetActiveLedger &&
                window.app &&
                window.app.budgetManager
            ) {
                window.app.budgetManager.currentBudget =
                    safeData.monthlyBudget || 0
                window.app.budgetManager.categoryBudgets =
                    safeData.categoryBudgets || {}
                window.app.budgetManager.categoryBudgetOrder =
                    safeData.categoryBudgetOrder || []
                window.app.budgetManager.excludedBudgetCategories =
                    safeData.excludedBudgetCategories || []
                await window.app.budgetManager.saveBudget(
                    window.app.budgetManager.currentBudget,
                    window.app.budgetManager.categoryBudgets,
                    window.app.budgetManager.categoryBudgetOrder,
                    window.app.budgetManager.excludedBudgetCategories,
                    true
                )
                if (
                    window.app.router &&
                    window.app.router.routes['home'] &&
                    typeof window.app.router.routes['home'].loadBudgetWidget ===
                        'function'
                ) {
                    window.app.router.routes['home'].loadBudgetWidget() // Auto refresh if available
                }
            } else {
                await this.dataService.saveSetting({
                    key: storeName,
                    value: safeData,
                })
                const suffix = suffixId ? `_${suffixId}` : ''
                localStorage.setItem(
                    `monthlyBudget${suffix}`,
                    (data.monthlyBudget || 0).toString()
                )
                localStorage.setItem(
                    `categoryBudgets${suffix}`,
                    JSON.stringify(data.categoryBudgets || {})
                )
                localStorage.setItem(
                    `categoryBudgetOrder${suffix}`,
                    JSON.stringify(data.categoryBudgetOrder || [])
                )
                localStorage.setItem(
                    `excludedBudgetCategories${suffix}`,
                    JSON.stringify(data.excludedBudgetCategories || [])
                )
            }
            return
        }

        // 如果 UUID 已存在則當新增處理，避免重複
        if (data.uuid) {
            const existing = await this.dataService.getByUUID(
                storeName,
                data.uuid
            )
            if (existing) {
                if (
                    !(await this._isAllowedSharedTarget(
                        storeName,
                        existing,
                        data,
                        options
                    ))
                ) {
                    console.warn(
                        `[SyncService] 拒絕共用帳本跨帳本更新: ${storeName} (${data.uuid})`
                    )
                    return
                }
                // LWW 時間戳保護：若本機紀錄的 updatedAt 明確晚於遠端變更時間戳，略過過期離線覆寫
                const incomingTs = Number(changeTimestamp ?? data.updatedAt) || 0
                const localTs = Number(existing.updatedAt) || 0
                if (incomingTs > 0 && localTs > incomingTs) {
                    console.log(
                        `[SyncService] 略過較舊遠端更新 (${incomingTs} < ${localTs}): ${storeName} ${data.uuid}`
                    )
                    return
                }
                await this._applyUpdateWithId(
                    storeName,
                    existing.id,
                    data,
                    options
                )
                return
            } else {
                // 刪除墓碑防護：若此 UUID 已被較新的 delete 刪除，禁止較舊離線 update 透過 upsert 幽靈復活
                const tombstoneKey = `${storeName}|${data.uuid}`
                const deletedAt = this._deletionTombstones.get(tombstoneKey) || 0
                const incomingTs = Number(changeTimestamp ?? data.updatedAt) || 0
                if (deletedAt > 0 && (incomingTs === 0 || incomingTs <= deletedAt)) {
                    console.log(
                        `[SyncService] 略過已刪除項目之過期更新（防幽靈復活）: ${storeName} ${data.uuid}`
                    )
                    return
                }
                // 針對預設帳本 (id: 1) 的特殊處理：不同裝置初始化時預設帳本會有不同的 UUID，
                // 若個人同步時發現來源為個人預設帳本，且本地也有預設帳本，則應合併（更新）而非新增。
                // 但若為共用帳本 (data.isShared 或 options.isShared)，嚴禁覆寫受邀者的本地預設帳本！(C3 / N2 防護)
                if (
                    storeName === 'ledgers' &&
                    !data.isShared &&
                    !options?.isShared &&
                    (data.id === 1 || data.name === '預設帳本')
                ) {
                    const localDefaultLedger =
                        await this.dataService.getLedger(1)
                    if (localDefaultLedger && !localDefaultLedger.isShared) {
                        await this._applyUpdateWithId(
                            storeName,
                            1,
                            data,
                            options
                        )
                        return
                    }
                }

                // 業務鍵對齊防護：若 UUID 不匹配，先用業務特徵尋找本地實體，就地對齊 UUID 並更新，絕不退回 _applyAdd 產生重複項！
                if (storeName === 'accounts' && typeof this.dataService.getAccounts === 'function') {
                    const resolvedAcc = await this._resolveLedgerId(data, options)
                    const targetLedgerId = resolvedAcc.ledgerId || 1
                    const normName = (resolvedAcc.name || '').trim().toLowerCase()
                    if (normName) {
                        const accounts = await this.dataService.getAccounts({
                            allLedgers: true,
                        })
                        const matchedAcc = (accounts || []).find(
                            a =>
                                (a.ledgerId || 1) === targetLedgerId &&
                                (a.name || '').trim().toLowerCase() === normName
                        )
                        if (matchedAcc) {
                            if (data.uuid && matchedAcc.uuid !== data.uuid) {
                                if (typeof this.dataService.alignAccountUuid === 'function') {
                                    await this.dataService.alignAccountUuid(
                                        matchedAcc.id,
                                        data.uuid,
                                        matchedAcc.uuid
                                    )
                                } else {
                                    await this.dataService.updateAccount(
                                        matchedAcc.id,
                                        { uuid: data.uuid },
                                        true
                                    )
                                }
                            }
                            await this._applyUpdateWithId(
                                storeName,
                                matchedAcc.id,
                                data,
                                options
                            )
                            return
                        }
                    }
                } else if (storeName === 'contacts' && typeof this.dataService.getContacts === 'function') {
                    const resolvedContact = await this._resolveLedgerId(data, options)
                    const targetLedgerId = resolvedContact.ledgerId || 1
                    const normName = (resolvedContact.name || '').trim().toLowerCase()
                    if (normName) {
                        const contacts = await this.dataService.getContacts({
                            allLedgers: true,
                        })
                        const matchedContact = (contacts || []).find(
                            c =>
                                (c.ledgerId || 1) === targetLedgerId &&
                                (c.name || '').trim().toLowerCase() === normName
                        )
                        if (matchedContact) {
                            if (data.uuid && matchedContact.uuid !== data.uuid) {
                                if (typeof this.dataService.alignContactUuid === 'function') {
                                    await this.dataService.alignContactUuid(
                                        matchedContact.id,
                                        data.uuid,
                                        matchedContact.uuid
                                    )
                                } else {
                                    await this.dataService.updateContact(
                                        matchedContact.id,
                                        { uuid: data.uuid },
                                        true
                                    )
                                }
                            }
                            await this._applyUpdateWithId(
                                storeName,
                                matchedContact.id,
                                data,
                                options
                            )
                            return
                        }
                    }
                } else if (storeName === 'recurring_transactions' && typeof this.dataService.getRecurringTransactions === 'function') {
                    const resolvedRt = await this._resolveLedgerId(data, options)
                    const targetLedgerId = resolvedRt.ledgerId || 1
                    const recurringTxs =
                        await this.dataService.getRecurringTransactions({
                            allLedgers: true,
                        })
                    const matchedRt = (recurringTxs || []).find(
                        r =>
                            (r.ledgerId || 1) === targetLedgerId &&
                            (r.description || '').trim() ===
                                (resolvedRt.description || '').trim() &&
                            r.type === resolvedRt.type &&
                            Number(r.amount) === Number(resolvedRt.amount)
                    )
                    if (matchedRt) {
                        if (data.uuid && matchedRt.uuid !== data.uuid) {
                            if (typeof this.dataService.alignRecurringTransactionUuid === 'function') {
                                await this.dataService.alignRecurringTransactionUuid(
                                    matchedRt.id,
                                    data.uuid
                                )
                            } else {
                                await this.dataService.updateRecurringTransaction(
                                    matchedRt.id,
                                    { uuid: data.uuid },
                                    true
                                )
                            }
                        }
                        await this._applyUpdateWithId(
                            storeName,
                            matchedRt.id,
                            data,
                            options
                        )
                        return
                    }
                }

                // Not found by UUID or business key, treat as Add (upsert)
                await this._applyAdd(storeName, data, options)
                return
            }
        }

        // Legacy fallback (might fail or duplicate if ID mismatches, but unavoidable without UUID)
        console.warn(
            '[SyncService] Legacy update without UUID ignored:',
            storeName
        )
    }

    async _applyUpdateWithId(storeName, id, data, options = {}) {
        switch (storeName) {
            case 'groupMeta':
            case 'group_meta': {
                const resolvedGroupMeta = await this._resolveLedgerId(
                    data,
                    options
                )
                await this.dataService.saveGroupMeta(
                    { ...resolvedGroupMeta, id },
                    true
                )
                break
            }
            case 'ledgers': {
                // 保護本地的共用元資料，防止被遠端的舊資料（無此欄位）覆蓋
                // 只有當 remote data 沒有指定這些欄位時，才用 local 的值填補
                const localLedger = await this.dataService.getLedger(id)
                const protectedData = { ...data }
                if (localLedger) {
                    if (protectedData.isShared === undefined)
                        protectedData.isShared = localLedger.isShared
                    if (protectedData.sharedFileId === undefined)
                        protectedData.sharedFileId = localLedger.sharedFileId
                    if (protectedData.sharedManifestId === undefined)
                        protectedData.sharedManifestId =
                            localLedger.sharedManifestId
                    if (protectedData.type === undefined)
                        protectedData.type = localLedger.type
                }
                await this.dataService.updateLedger(id, protectedData, true)
                break
            }
            case 'records': {
                // 同步時解析全部外鍵 UUID（含 groupUuid）
                let resolvedRecord = await this._resolveLedgerId(data, options)
                if (resolvedRecord._unresolvedSharedLedger) return
                resolvedRecord =
                    await this._resolveRecordAccountId(resolvedRecord)
                resolvedRecord = await this._resolveRecordDebtId(resolvedRecord)
                resolvedRecord =
                    await this._resolveRecordGroupId(resolvedRecord)
                resolvedRecord =
                    await this._resolveRecordAmortizationId(resolvedRecord)
                await this.dataService.updateRecord(id, resolvedRecord, true)
                break
            }
            case 'accounts': {
                let resolvedAccount = await this._resolveLedgerId(
                    data,
                    options
                )
                const existingAcc =
                    typeof this.dataService.getAccount === 'function'
                        ? await this.dataService.getAccount(id)
                        : null
                resolvedAccount = await this._resolveAccountAutoPayAccountId(
                    resolvedAccount,
                    existingAcc
                )
                await this.dataService.updateAccount(id, resolvedAccount, true)
                break
            }
            case 'contacts': {
                const resolvedContact = await this._resolveLedgerId(
                    data,
                    options
                )
                await this.dataService.updateContact(id, resolvedContact, true)
                break
            }
            case 'debts': {
                // 同步時解析 contactUuid → contactId， recordUuid → recordId
                let resolvedDebt = await this._resolveLedgerId(data, options)
                resolvedDebt = await this._resolveDebtContactId(resolvedDebt)
                resolvedDebt = await this._resolveDebtRecordId(resolvedDebt)
                resolvedDebt = await this._resolveDebtPayments(resolvedDebt)
                await this.dataService.updateDebt(id, resolvedDebt, true)

                // 同步更新關聯紀錄 (包含初次建立紀錄與還款紀錄)
                if (resolvedDebt.recordId) {
                    await this.dataService.updateRecord(
                        resolvedDebt.recordId,
                        { debtId: id },
                        true
                    )
                }
                if (
                    resolvedDebt.payments &&
                    Array.isArray(resolvedDebt.payments)
                ) {
                    for (const p of resolvedDebt.payments) {
                        if (p.recordId) {
                            await this.dataService.updateRecord(
                                p.recordId,
                                { debtId: id },
                                true
                            )
                        }
                    }
                }
                break
            }
            case 'recurring_transactions': {
                // P01 修復：先用 UUID 查找本地 ID，避免遠端整數 ID 不匹配
                let targetId = id
                if (data?.uuid) {
                    const existing = await this.dataService.getByUUID(
                        'recurring_transactions',
                        data.uuid
                    )
                    if (existing) {
                        targetId = existing.id
                    } else {
                        console.log(
                            '[SyncService] recurring_transactions update skipped (not found locally):',
                            data.uuid
                        )
                        break
                    }
                }
                let resolvedRecurring = await this._resolveLedgerId(
                    data,
                    options
                )
                resolvedRecurring =
                    await this._resolveRecurringAccountId(resolvedRecurring)
                await this.dataService.updateRecurringTransaction(
                    targetId,
                    resolvedRecurring,
                    true
                )
                break
            }
            case 'amortizations': {
                // #SYNC-AMORT: 仿 recurring_transactions 的 P01 修法——
                // 先用 UUID 查找本地 ID，避免遠端整數 ID 不匹配改到不相干計畫；
                // 本地不存在則跳過（add 會由後續或上層 upsert 處理）
                let targetId = id
                if (data?.uuid) {
                    const existing = await this.dataService.getByUUID(
                        'amortizations',
                        data.uuid
                    )
                    if (existing) {
                        targetId = existing.id
                    } else {
                        console.log(
                            '[SyncService] amortizations update skipped (not found locally):',
                            data.uuid
                        )
                        break
                    }
                }
                let resolvedAmort = await this._resolveLedgerId(data, options)
                resolvedAmort =
                    await this._resolveAmortizationAccountId(resolvedAmort)
                await this.dataService.updateAmortization(
                    targetId,
                    resolvedAmort,
                    true
                )
                break
            }
            case 'credit_statements': {
                // #SYNC-AMORT: 本機計算產物，刻意跳過（語意同 _applyAdd 的 case 註解）
                break
            }
            default:
                console.warn(
                    '[SyncService] Unknown store for update:',
                    storeName
                )
        }
    }

    /**
     * 檢查共用同步是否允許存取本地實體（禁止共用帳本變更操作不屬於目標共用帳本的本機個人資料）。
     */
    async _isAllowedSharedTarget(storeName, existing, data, options = {}) {
        if (!options?.isShared) return true
        if (!ALLOWED_SHARED_STORES.has(storeName)) return false
        if (storeName === 'ledgers') {
            if (existing?.id === 1 && !existing?.isShared) return false
            if (
                options.allowedLedgerUuid &&
                existing?.uuid &&
                existing.uuid !== options.allowedLedgerUuid
            ) {
                return false
            }
            return true
        }
        const targetUuid = options.allowedLedgerUuid || data?.ledgerUuid
        if (!targetUuid) return false
        const ledgers = await this.dataService.getLedgers()
        const targetLedger = (ledgers || []).find(l => l.uuid === targetUuid)
        if (!targetLedger || !targetLedger.isShared) return false
        return (existing?.ledgerId || 1) === targetLedger.id
    }

    /**
     * @param {string} storeName
     * @param {number|string} recordId
     * @param {object} data (Optional, may contain UUID)
     * @param {object} [options={}]
     * @param {number|null} [changeTimestamp=null]
     */
    async _applyDelete(
        storeName,
        recordId,
        data,
        options = {},
        changeTimestamp = null
    ) {
        if (options?.isShared && !ALLOWED_SHARED_STORES.has(storeName)) {
            return
        }
        // Try to find by UUID
        if (data && data.uuid) {
            // 記錄刪除墓碑，避免後續抵達的較舊離線 update 透過 upsert 復活已刪資料
            const tombstoneKey = `${storeName}|${data.uuid}`
            const deletedAt = Number(changeTimestamp) || Date.now()
            this._deletionTombstones.set(
                tombstoneKey,
                Math.max(this._deletionTombstones.get(tombstoneKey) || 0, deletedAt)
            )

            const existing = await this.dataService.getByUUID(
                storeName,
                data.uuid
            )
            if (existing) {
                if (
                    !(await this._isAllowedSharedTarget(
                        storeName,
                        existing,
                        data,
                        options
                    ))
                ) {
                    console.warn(
                        `[SyncService] 拒絕共用帳本跨帳本刪除: ${storeName} (${data.uuid})`
                    )
                    return
                }
                await this._applyDeleteWithId(storeName, existing.id)
                return
            } else {
                // Secondary business key lookup for delete:
                // 絕不信任遠端整數 data.ledgerId || 1，統一經 _resolveLedgerId 解析目標帳本 ID
                const resolvedDelete = await this._resolveLedgerId(data, options)
                if (options?.isShared && (resolvedDelete._unresolvedSharedLedger || !resolvedDelete.ledgerId)) {
                    return
                }
                const targetLedgerId = resolvedDelete.ledgerId || 1
                if (storeName === 'accounts' && data.name && typeof this.dataService.getAccounts === 'function') {
                    const normName = data.name.trim().toLowerCase()
                    const accounts = await this.dataService.getAccounts({
                        allLedgers: true,
                    })
                    const match = (accounts || []).find(
                        a =>
                            (a.ledgerId || 1) === targetLedgerId &&
                            (a.name || '').trim().toLowerCase() === normName
                    )
                    if (
                        match &&
                        (await this._isAllowedSharedTarget(
                            storeName,
                            match,
                            data,
                            options
                        ))
                    ) {
                        await this._applyDeleteWithId(storeName, match.id)
                        return
                    }
                } else if (storeName === 'contacts' && data.name && typeof this.dataService.getContacts === 'function') {
                    const normName = data.name.trim().toLowerCase()
                    const contacts = await this.dataService.getContacts({
                        allLedgers: true,
                    })
                    const match = (contacts || []).find(
                        c =>
                            (c.ledgerId || 1) === targetLedgerId &&
                            (c.name || '').trim().toLowerCase() === normName
                    )
                    if (
                        match &&
                        (await this._isAllowedSharedTarget(
                            storeName,
                            match,
                            data,
                            options
                        ))
                    ) {
                        await this._applyDeleteWithId(storeName, match.id)
                        return
                    }
                } else if (
                    storeName === 'recurring_transactions' &&
                    data.description &&
                    typeof this.dataService.getRecurringTransactions === 'function'
                ) {
                    const recurringTxs =
                        await this.dataService.getRecurringTransactions({
                            allLedgers: true,
                        })
                    const match = (recurringTxs || []).find(
                        r =>
                            (r.ledgerId || 1) === targetLedgerId &&
                            (r.description || '').trim() ===
                                data.description.trim()
                    )
                    if (
                        match &&
                        (await this._isAllowedSharedTarget(
                            storeName,
                            match,
                            data,
                            options
                        ))
                    ) {
                        await this._applyDeleteWithId(storeName, match.id)
                        return
                    }
                }
                // Not found, maybe already deleted
                return
            }
        }

        // Legacy fallback
        console.warn(
            '[SyncService] Legacy delete without UUID ignored:',
            storeName
        )
    }

    async _applyDeleteWithId(storeName, id) {
        switch (storeName) {
            case 'groupMeta':
            case 'group_meta':
                await this.dataService.deleteGroupMeta(id, true)
                break
            case 'ledgers':
                await this.dataService.deleteLedger(id, true)
                break
            case 'records':
                await this.dataService.deleteRecord(id, true)
                break
            case 'accounts':
                await this.dataService.deleteAccount(id, true)
                break
            case 'contacts':
                await this.dataService.deleteContact(id, true)
                break
            case 'debts':
                await this.dataService.deleteDebt(id, true)
                break
            case 'recurring_transactions':
                await this.dataService.deleteRecurringTransaction(id, true)
                break
            case 'amortizations':
                // #SYNC-AMORT: 刪除分期計畫不連帶刪除已自動生成的記帳紀錄
                // （與本機 deleteAmortization 行為一致：歷史紀錄保留可追溯）
                await this.dataService.deleteAmortization(id, true)
                break
            case 'credit_statements':
                // #SYNC-AMORT: 本機計算產物，刻意跳過（語意同 _applyAdd 的 case 註解）
                break
            default:
                console.warn(
                    '[SyncService] Unknown store for delete:',
                    storeName
                )
        }
    }

    // ──────────────────────────────────────────────
    // Google Picker API
    // ──────────────────────────────────────────────

    /**
     * 打開 Google Picker 選擇共用帳本檔案
     * 透過這個方式選取的/授權的檔案，會被 Google 自動賦予 drive.file 權限
     * @param {string|string[]} [fileIds=null] - 若已知 File ID，可傳入加速授權流程
     * @returns {Promise<string>} 回傳選擇的檔案 ID
     */
    async openSharedLedgerPicker(fileIds = null) {
        await this.ensureSharingPermission()
        // 批次 3：gapi（Google Picker）改按需載入
        try {
            await ensureGoogleSdk()
        } catch (e) {
            throw new Error('Google API 未載入（網路問題）')
        }
        if (typeof gapi === 'undefined') {
            throw new Error('Google API 未載入')
        }

        return new Promise((resolve, reject) => {
            gapi.load('picker', {
                callback: () => {
                    const view = new google.picker.DocsView(
                        google.picker.ViewId.DOCS
                    ).setMimeTypes('application/json')

                    const builder = new google.picker.PickerBuilder()
                        .addView(view)
                        .setTitle(
                            fileIds
                                ? '請同意授權存取此共用帳本'
                                : '在「與我共用」尋找共用帳本 (EasyAccounting_Shared 開頭)'
                        )
                        .setOAuthToken(this.accessToken)
                        .setCallback(data => {
                            if (data.action === google.picker.Action.PICKED) {
                                const file = data.docs[0]
                                resolve(file.id)
                            } else if (
                                data.action === google.picker.Action.CANCEL
                            ) {
                                reject(new Error('使用者取消選擇'))
                            }
                        })

                    // 如果有 API Key 則設定，沒有也能跑（僅在公開連結或特殊情況下可能會有影響）
                    if (GOOGLE_API_KEY) {
                        builder.setDeveloperKey(GOOGLE_API_KEY)
                    }

                    // 解析 App ID
                    if (GOOGLE_CLIENT_ID) {
                        const appId = GOOGLE_CLIENT_ID.split('-')[0]
                        if (appId) {
                            builder.setAppId(appId)
                        }
                    }

                    // 新版 API 支援傳入已知 File ID（例如從輸入框貼上的代碼）進行無縫授權
                    if (fileIds) {
                        const idsString = Array.isArray(fileIds)
                            ? fileIds.join(',')
                            : fileIds
                        if (typeof view.setFileIds === 'function') {
                            view.setFileIds(idsString)
                        } else {
                            // 退回最傳統的搜尋方式
                            view.setQuery(idsString)
                        }
                    } else {
                        // 沒有提供 File ID 時，傳統的瀏覽模式
                        view.setMode(google.picker.DocsViewMode.LIST)
                    }

                    const picker = builder.build()
                    picker.setVisible(true)
                },
            })
        })
    }
}

export default SyncService
