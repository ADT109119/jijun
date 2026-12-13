import { defineConfig, searchForWorkspaceRoot } from 'vite'
import legacy from '@vitejs/plugin-legacy'
import { readFileSync, writeFileSync, readdirSync } from 'fs'
import { resolve } from 'path'
import { createHash } from 'crypto'

// ==================== 版本號與廣告設定統一來源 ====================
// 皆從 package.json 讀取，build 時注入到 JS
const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'))
const APP_VERSION = pkg.version
const adConfig = pkg.adConfig || {}

/**
 * Vite 插件：build 完成後處理 public/serviceWorker.js（不經過 Vite 轉換）
 * 1. 注入 APP_VERSION（package.json 版本號）
 * 2. 注入 BUILD_HASH（index.html 內容 hash，作為快取命名與 precache 失效依據）
 * 3. 解析 build 後的 index.html，列出所有 /assets/* 本地資源，
 *    寫出 dist/precachemanifest.json 供 SW install 時預快取
 *    （斷網/離線存活不再依賴瀏覽器 HTTP cache TTL）
 */
function serviceWorkerVersionPlugin() {
    let outDir = 'dist'
    return {
        name: 'sw-version-inject',
        apply: 'build',
        configResolved(config) {
            outDir = config.build?.outDir || 'dist'
        },
        closeBundle() {
            const swPath = resolve(outDir, 'serviceWorker.js')
            const indexPath = resolve(outDir, 'index.html')
            const indexHtml = readFileSync(indexPath, 'utf-8')

            // BUILD_HASH：index.html 內容的短 hash（build 變更即變）
            const buildHash = createHash('sha256')
                .update(indexHtml)
                .digest('hex')
                .slice(0, 8)

            // 解析 index.html 引用的本地首屏資源：
            // - /assets/*（js/css/legacy 鏈，build 產物）
            // 這些進 precache → 離線存活不依賴 HTTP cache
            const assetUrls = new Set()
            const refRe = /(?:src|href)="(\/[^"#][^"]*)"/g
            let m
            while ((m = refRe.exec(indexHtml)) !== null) {
                const url = m[1]
                if (url.startsWith('/assets/')) {
                    assetUrls.add(url)
                }
            }

            // 本地字體 woff2（Font Awesome + @fontsource Inter/Noto Sans TC）：
            // 被 CSS url() 引用、不在 index.html 裡，需從 dist/assets/ 掃描補進
            // precache，讓「裝完 PWA 即可離線顯示正確字體」（woff 舊版備援不預載）。
            const assetsDir = resolve(outDir, 'assets')
            for (const f of readdirSync(assetsDir)) {
                if (f.endsWith('.woff2')) assetUrls.add(`/assets/${f}`)
            }

            // 寫出 precache manifest（SW install 時 fetch 這個檔）
            writeFileSync(
                resolve(outDir, 'precachemanifest.json'),
                JSON.stringify(
                    {
                        version: APP_VERSION,
                        buildHash,
                        assets: [...assetUrls],
                    },
                    null,
                    2
                ),
                'utf-8'
            )

            // 注入 SW 版本號 + build hash
            let content = readFileSync(swPath, 'utf-8')
            content = content.replace(
                /const APP_VERSION = '.*?'/,
                `const APP_VERSION = '${APP_VERSION}'`
            )
            content = content.replace(
                /const BUILD_HASH = '.*?'/,
                `const BUILD_HASH = '${buildHash}'`
            )
            writeFileSync(swPath, content, 'utf-8')
            console.log(
                `✅ Service Worker 已注入 v${APP_VERSION} / build ${buildHash}（precache ${assetUrls.size} 個本機 assets）`
            )
        },
    }
}

/**
 * Vite 插件：自架版注入 no-index meta 標籤（防爬蟲索引）
 * 預設若 process.env.NO_INDEX === '1' 或 process.env.SELF_HOST_NO_INDEX === '1'，
 * 則在 <head> 內自動注入 <meta name="robots" content="noindex, nofollow" />
 */
function noIndexPlugin() {
    return {
        name: 'no-index-plugin',
        transformIndexHtml(html) {
            const noIndex =
                process.env.NO_INDEX === '1' ||
                process.env.SELF_HOST_NO_INDEX === '1'
            if (noIndex) {
                return html.replace(
                    '</head>',
                    '    <meta name="robots" content="noindex, nofollow" />\n    </head>'
                )
            }
            return html
        },
    }
}

const defines = {
    // 編譯時常數：所有 src/ 下的 JS 都可直接使用
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    // 廣告設定 (來源：package.json → adConfig)
    // __AD_ENABLED__: 總開關。build 時設 AD_FREE=1 可關閉全部廣告
    // （純自架部署用，見 SELF_HOST.md）
    __AD_ENABLED__: JSON.stringify(
        process.env.AD_FREE === '1'
            ? false
            : adConfig.enabled ?? true
    ),
    __AD_IS_TESTING__: JSON.stringify(adConfig.isTesting ?? true),
    __AD_ADSENSE_CLIENT_ID__: JSON.stringify(
        adConfig.adsenseClientId ?? ''
    ),
    __AD_ADSENSE_AD_SLOT__: JSON.stringify(adConfig.adsenseAdSlot ?? ''),
    __AD_GPT_REWARDED_PATH__: JSON.stringify(
        adConfig.gptRewardedAdUnitPath ?? ''
    ),
    __AD_ADMOB_BANNER_ID__: JSON.stringify(adConfig.admobBannerId ?? ''),
    __AD_ADMOB_REWARDED_ID__: JSON.stringify(
        adConfig.admobRewardedId ?? ''
    ),
    __WEB_STORE_URL__: JSON.stringify(
        adConfig.webStoreUrl ?? 'https://jijun.the-walking-fish.com'
    ),
    // __ACCESS_CODE__: 前端存取驗證碼（純自架部署的 UX 門檻）。
    __ACCESS_CODE__: JSON.stringify(process.env.ACCESS_CODE || ''),
}

/**
 * Vite 插件：在開發模式 (dev/serve) 下將 define 巨集常數替換注入到 JS 檔案中。
 * 補足 Vite 8 預設在 client 模式下跳過 JS 檔案 define 替換的問題。
 */
function devDefinePlugin(defMap) {
    return {
        name: 'dev-define-plugin',
        apply: 'serve',
        transform(code, id) {
            if (!id.endsWith('.js') && !id.includes('.js?')) return null
            let transformed = code
            for (const [k, v] of Object.entries(defMap)) {
                if (transformed.includes(k)) {
                    transformed = transformed.replaceAll(k, v)
                }
            }
            return transformed !== code ? transformed : null
        },
    }
}

export default defineConfig({
    plugins: [
        // The self-host CSP blocks the legacy plugin's data: script probes.
        ...(process.env.JIJUN_SELF_HOST_BUILD === '1'
            ? []
            : [legacy({ targets: ['defaults', 'not IE 11'] })]),
        serviceWorkerVersionPlugin(),
        noIndexPlugin(),
        devDefinePlugin(defines),
    ],
    define: defines,
    build: {
        outDir: 'dist',
        assetsDir: 'assets',
        rollupOptions: {
            input: {
                main: 'index.html',
            },
        },
    },
    server: {
        host: 'localhost',
        port: 3000,
        open: true,
        fs: {
            allow: [searchForWorkspaceRoot(process.cwd())],
        },
    },
    test: {
        globals: true,
        environment: 'jsdom',
        setupFiles: ['./tests/unit/setup.js'],
        include: ['tests/unit/**/*.test.js'],
        sequence: { concurrent: false }, // 避免平行執行導致 mock state 污染
    },
})
