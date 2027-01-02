/**
 * Easy Accounting Sync Server — Cloudflare Worker
 *
 * 純 OAuth Proxy，僅負責：
 * 1. 用 authorization code 換取 access_token / refresh_token
 * 2. 刷新 access_token
 *
 * 不儲存任何使用者資料，所有同步資料皆存放於 Google Drive appDataFolder。
 *
 * 環境變數 (Secrets):
 *   GOOGLE_CLIENT_ID     — Google OAuth 2.0 Client ID
 *   GOOGLE_CLIENT_SECRET — Google OAuth 2.0 Client Secret
 *
 * 環境變數 (Vars):
 *   ALLOWED_ORIGINS — 逗號分隔允許的 CORS origin 列表
 */

import {
    jsonResponse,
    getCorsHeaders,
    getSecurityHeaders,
    SECURITY_HEADERS,
} from './http.js'
import { oauthLimiter, clientIp } from './auth.js'

// re-export 供既有匯入者使用
export { jsonResponse, getCorsHeaders, getSecurityHeaders, SECURITY_HEADERS }

// ──────────────────────────────────────────────
// Route Handlers
// ──────────────────────────────────────────────

// Self-hosted sync 路由（純自架、SQLite 儲存；ctx 存在時才啟用）
import { handleSelfHostRoute } from './selfhost.js'

/**
 * 自架同步路由分派。
 * @returns {Promise<Response|null>} null 表示非 self-host 路由或功能未啟用
 */
async function dispatchSelfHostRoute(request, ctx) {
    if (!ctx) return null
    return handleSelfHostRoute(request, ctx)
}

/**
 * POST /api/auth/token
 * 用 Google authorization code 換取 tokens
 *
 * Request body: { code: string, redirect_uri: string }
 * Response:     { access_token, refresh_token, expires_in, token_type, id_token }
 */
async function handleTokenExchange(request, env, corsHeaders) {
    if (
        env?.DISABLE_GOOGLE_OAUTH === '1' ||
        (typeof process !== 'undefined' && process.env?.DISABLE_GOOGLE_OAUTH === '1')
    ) {
        return jsonResponse(
            { error: 'Google OAuth is disabled on this server' },
            403,
            corsHeaders
        )
    }
    const ipKey = `oauth_token|${clientIp(request)}`
    const blocked = oauthLimiter.check(ipKey)
    if (blocked) {
        return jsonResponse(
            { error: 'Too many requests. Try again later.' },
            429,
            corsHeaders,
            { 'Retry-After': String(blocked.retryAfterSec) }
        )
    }

    let body
    try {
        body = await request.json()
    } catch (_) {
        oauthLimiter.recordFailure(ipKey)
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders)
    }

    if (!body || typeof body !== 'object') {
        oauthLimiter.recordFailure(ipKey)
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders)
    }

    const { code, redirect_uri } = body

    if (typeof code !== 'string' || code.trim().length === 0) {
        oauthLimiter.recordFailure(ipKey)
        return jsonResponse(
            { error: 'Missing authorization code' },
            400,
            corsHeaders
        )
    }

    // Web GIS popup 必須使用 'postmessage'；Android/iOS 原生 serverAuthCode 必須使用 ''（空字串）
    let normalizedRedirectUri = 'postmessage'
    if (redirect_uri !== undefined && redirect_uri !== null) {
        if (typeof redirect_uri !== 'string') {
            oauthLimiter.recordFailure(ipKey)
            return jsonResponse(
                { error: 'Invalid redirect_uri' },
                400,
                corsHeaders
            )
        }
        const trimmed = redirect_uri.trim()
        if (trimmed !== 'postmessage' && trimmed !== '') {
            oauthLimiter.recordFailure(ipKey)
            return jsonResponse(
                { error: 'Invalid redirect_uri' },
                400,
                corsHeaders
            )
        }
        normalizedRedirectUri = trimmed
    }

    try {
        const tokenParams = new URLSearchParams({
            code: code.trim(),
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: normalizedRedirectUri,
            grant_type: 'authorization_code',
        })
        const tokenResponse = await fetch(
            'https://oauth2.googleapis.com/token',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: tokenParams,
                signal: AbortSignal.timeout(10000),
            }
        )

        let data
        try {
            data = await tokenResponse.json()
        } catch (_) {
            oauthLimiter.recordFailure(ipKey)
            return jsonResponse(
                { error: 'Upstream OAuth provider returned invalid response' },
                502,
                corsHeaders
            )
        }

        if (!tokenResponse.ok) {
            oauthLimiter.recordFailure(ipKey)
            return jsonResponse(
                { error: 'Token exchange failed', details: data },
                tokenResponse.status,
                corsHeaders
            )
        }

        return jsonResponse(data, 200, corsHeaders)
    } catch (err) {
        console.error('[OAuth] handleTokenExchange error:', err)
        return jsonResponse({ error: 'Internal error' }, 500, corsHeaders)
    }
}

/**
 * POST /api/auth/refresh
 * 刷新 Google access_token
 *
 * Request body: { refresh_token: string }
 * Response:     { access_token, expires_in, token_type }
 */
async function handleTokenRefresh(request, env, corsHeaders) {
    if (
        env?.DISABLE_GOOGLE_OAUTH === '1' ||
        (typeof process !== 'undefined' && process.env?.DISABLE_GOOGLE_OAUTH === '1')
    ) {
        return jsonResponse(
            { error: 'Google OAuth is disabled on this server' },
            403,
            corsHeaders
        )
    }
    const ipKey = `oauth_refresh|${clientIp(request)}`
    const blocked = oauthLimiter.check(ipKey)
    if (blocked) {
        return jsonResponse(
            { error: 'Too many requests. Try again later.' },
            429,
            corsHeaders,
            { 'Retry-After': String(blocked.retryAfterSec) }
        )
    }

    let body
    try {
        body = await request.json()
    } catch (_) {
        oauthLimiter.recordFailure(ipKey)
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders)
    }

    if (!body || typeof body !== 'object') {
        oauthLimiter.recordFailure(ipKey)
        return jsonResponse({ error: 'Invalid JSON body' }, 400, corsHeaders)
    }

    const { refresh_token } = body

    if (
        typeof refresh_token !== 'string' ||
        refresh_token.trim().length === 0
    ) {
        oauthLimiter.recordFailure(ipKey)
        return jsonResponse(
            { error: 'Missing refresh_token' },
            400,
            corsHeaders
        )
    }

    try {
        const tokenResponse = await fetch(
            'https://oauth2.googleapis.com/token',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: new URLSearchParams({
                    refresh_token: refresh_token.trim(),
                    client_id: env.GOOGLE_CLIENT_ID,
                    client_secret: env.GOOGLE_CLIENT_SECRET,
                    grant_type: 'refresh_token',
                }),
                signal: AbortSignal.timeout(10000),
            }
        )

        let data
        try {
            data = await tokenResponse.json()
        } catch (_) {
            oauthLimiter.recordFailure(ipKey)
            return jsonResponse(
                { error: 'Upstream OAuth provider returned invalid response' },
                502,
                corsHeaders
            )
        }

        if (!tokenResponse.ok) {
            oauthLimiter.recordFailure(ipKey)
            return jsonResponse(
                { error: 'Token refresh failed', details: data },
                tokenResponse.status,
                corsHeaders
            )
        }

        return jsonResponse(data, 200, corsHeaders)
    } catch (err) {
        console.error('[OAuth] handleTokenRefresh error:', err)
        return jsonResponse({ error: 'Internal error' }, 500, corsHeaders)
    }
}

/**
 * GET /api/health
 * 健康檢查端點
 */
function handleHealth(corsHeaders, ctx) {
    const webAdminDisabled = !!ctx?.env?.SELF_HOST_DISABLE_WEB_ADMIN
    return jsonResponse(
        {
            status: 'ok',
            service: 'easy-accounting-sync',
            selfHosted: !!ctx,
            registerEnabled:
                !!ctx?.env?.SELF_HOST_ALLOW_REGISTER && !webAdminDisabled,
            webAdminEnabled: !!ctx && !webAdminDisabled,
            timestamp: new Date().toISOString(),
        },
        200,
        corsHeaders
    )
}

// ──────────────────────────────────────────────
// Router
// ──────────────────────────────────────────────

/**
 * 主路由邏輯，可被 Worker fetch handler 及 standalone server 共用
 * @param {Request} request
 * @param {{ GOOGLE_CLIENT_ID: string, GOOGLE_CLIENT_SECRET: string, ALLOWED_ORIGINS: string }} env
 * @param {{ store: import('./db.js').SqliteStore, env: object }|null} [ctx]
 *   self-hosted sync context（standalone 模式下建立；Worker 模式傳 null 僅走 OAuth Proxy）
 * @returns {Promise<Response>}
 */
export async function handleRequest(request, env, ctx = null) {
    const corsHeaders = getCorsHeaders(request, env.ALLOWED_ORIGINS)
    const url = new URL(request.url)
    const { pathname } = url
    const method = request.method.toUpperCase()

    // Self-hosted sync 路由優先（純自架模式；ctx 存在時才啟用）
    const selfHostResponse = await dispatchSelfHostRoute(request, ctx)
    if (selfHostResponse) return selfHostResponse

    // CORS preflight
    if (method === 'OPTIONS') {
        return new Response(null, {
            status: 204,
            headers: {
                ...Object.fromEntries(corsHeaders.entries()),
                ...getSecurityHeaders({ isHttps: url.protocol === 'https:' }),
            },
        })
    }

    // Route matching
    if (method === 'POST' && pathname === '/api/auth/token') {
        return handleTokenExchange(request, env, corsHeaders)
    }

    if (method === 'POST' && pathname === '/api/auth/refresh') {
        return handleTokenRefresh(request, env, corsHeaders)
    }

    if (method === 'GET' && pathname === '/api/health') {
        return handleHealth(corsHeaders, ctx)
    }

    // 404 fallback
    return jsonResponse({ error: 'Not found' }, 404, corsHeaders)
}

// ──────────────────────────────────────────────
// Cloudflare Worker Entry Point
// ──────────────────────────────────────────────

export default {
    /**
     * Cloudflare Worker fetch handler
     * @param {Request} request
     * @param {object} env  Bindings (secrets + vars)
     * @returns {Promise<Response>}
     */
    async fetch(request, env) {
        return handleRequest(request, env)
    },
}
