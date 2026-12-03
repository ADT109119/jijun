// ESLint flat config（ESLint 10 起不再支援 .eslintrc.* 舊格式，#70 依賴升級後本檔接管）
// 本檔為舊 .eslintrc.json 的忠實遷移版：
//   - env: browser/serviceworker/jest/node 以 globals 套件等价合併提供（舊版 env 為全域生效，故主區塊同時含 browser+node）
//   - extends eslint:recommended 對齊 ESLint 8 時代的推薦規則集：
//     新規則 no-useless-assignment(ESLint 9)/preserve-caught-error(ESLint 9) 非舊行為，降為 warn/off 維持零錯誤基線，
//     後續可作為程式碼品質改進单独排程（避免工具遷移摻入大量 src 行為面改動）
//   - rules/globals 一一對應舊檔
import js from '@eslint/js';
import globals from 'globals';

const browserProjectGlobals = {
    __APP_VERSION__: 'readonly',
    googletag: 'readonly',
    TimestampTrigger: 'readonly',
    QRCode: 'readonly',
    Html5Qrcode: 'readonly',
    __AD_ADSENSE_CLIENT_ID__: 'readonly',
    __AD_ENABLED__: 'readonly',
    __ACCESS_CODE__: 'readonly',
    __AD_ADSENSE_AD_SLOT__: 'readonly',
    __AD_GPT_REWARDED_PATH__: 'readonly',
    __AD_ADMOB_BANNER_ID__: 'readonly',
    __AD_ADMOB_REWARDED_ID__: 'readonly',
    __AD_IS_TESTING__: 'readonly',
    __WEB_STORE_URL__: 'readonly',
    gapi: 'readonly',
    google: 'readonly',
};

const vitestGlobals = {
    vi: 'readonly',
    describe: 'readonly',
    it: 'readonly',
    test: 'readonly',
    expect: 'readonly',
    beforeEach: 'readonly',
    afterEach: 'readonly',
    beforeAll: 'readonly',
    afterAll: 'readonly',
};

export default [
    // 構成品與第三方 vendored 程式碼：不進 lint
    // （vendor 為上游打包產物，其 no-var/eqeqeq 屬上游風格，不適用本專案規則）
    {
        ignores: [
            'dist/**',
            'node_modules/**',
            'coverage/**',
            '.worktrees/**',
            'tools/**', // git submodule（AI 訓練工具，獨立專案）
            'src/vendor/**', // qrcode.js / wllama 上游打包產物
            'android/app/build/**',
            'android/app/src/main/assets/public/**', // capacitor sync 產物
            'android/**', // 原生專案由 Android 工具鏈管理
            '*.min.js'
        ]
    },
    js.configs.recommended,
    {
        // 全專案共用規則（預設前端瀏覽器環境，避免 src/ 誤用 Node 全域變數）
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: {
                ...globals.browser,
                ...browserProjectGlobals
            }
        },
        rules: {
            'no-unused-vars': ['warn', {
                caughtErrors: 'none',
                ignoreRestSiblings: true,
                args: 'after-used',
                argsIgnorePattern: '^_',
                varsIgnorePattern: '^_'
            }],
            'no-console': 'off',
            'prefer-const': 'error',
            'no-var': 'error',
            'no-dupe-keys': 'error',
            'no-duplicate-case': 'error',
            'no-fallthrough': 'error',
            'eqeqeq': ['error', 'always', { null: 'ignore' }],
            'no-empty': ['error', { allowEmptyCatch: true }],
            'no-useless-assignment': 'warn',
            'preserve-caught-error': 'off'
        }
    },
    {
        // utils.js 以 typeof process 守門做 Vitest 環境偵測
        files: ['src/js/utils.js'],
        languageOptions: {
            globals: {
                ...globals.browser,
                ...browserProjectGlobals,
                process: 'readonly'
            }
        }
    },
    {
        // Node.js 後端與根目錄建置設定檔：限定 Node globals，避免誤用 window/document
        files: [
            'server/**/*.js',
            'server/**/*.mjs',
            '*.config.js',
            'scripts/**/*.js',
            'scripts/**/*.mjs'
        ],
        languageOptions: {
            globals: {
                ...globals.node
            }
        }
    },
    {
        // 測試檔：同時允許 jsdom browser + Node + Vitest globals
        files: ['tests/**/*.js', 'tests/**/*.mjs'],
        languageOptions: {
            globals: {
                ...globals.browser,
                ...globals.node,
                ...browserProjectGlobals,
                ...vitestGlobals
            }
        }
    },
    {
        // Service Worker：用自己的 SW global scope 環境（覆蓋主區塊的 window/document 假設）
        files: ['public/serviceWorker.js'],
        languageOptions: {
            globals: { ...globals.serviceworker, ...browserProjectGlobals }
        }
    }
];
