/**
 * 從 CHANGE_LOG.md（優先）或 src/js/changelog.js（備援）萃取指定 tag 對應版本的 Release Notes。
 *
 * 用法：
 *   node scripts/extract-release-notes.mjs --tag v2.1.10.2 --out release-notes.md
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')

/**
 * 將 tag（如 v2.1.10.2、ver2.1.10.2、2.1.10.2）正規化為純版本號
 * @param {string} rawTag
 * @returns {string}
 */
export function normalizeVersion(rawTag) {
    return String(rawTag || '')
        .trim()
        .replace(/^refs\/tags\//i, '')
        .replace(/^(?:ver|v)/i, '')
        .trim()
}

/**
 * 判斷版本是否為預發布版本（例如 2.1.10.2-beta.1、2.1.10.2-rc1）
 * @param {string} version
 * @returns {boolean}
 */
export function isPrereleaseVersion(version) {
    return /-[0-9a-zA-Z]/.test(String(version || ''))
}

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 從 CHANGE_LOG.md 內容萃取指定版本段落
 * @param {string} markdown
 * @param {string} version
 * @returns {{ found: boolean, title: string, date: string, body: string, source: string } | null}
 */
export function extractFromChangelogMd(markdown, version) {
    if (!markdown || !version) return null

    const lines = markdown.replace(/\r\n/g, '\n').split('\n')
    const versionPattern = new RegExp(
        `^##\\s+(?:ver|v)?${escapeRegExp(version)}(?:\\s*\\(([^)]*)\\))?(?:\\s*[-—–:]\\s*(.*))?\\s*$`,
        'i'
    )

    let startIdx = -1
    let date = ''
    let summaryTitle = ''

    for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(versionPattern)
        if (match) {
            startIdx = i + 1
            date = (match[1] || '').trim()
            summaryTitle = (match[2] || '').trim()
            break
        }
    }

    if (startIdx === -1) return null

    let endIdx = lines.length
    for (let i = startIdx; i < lines.length; i++) {
        if (/^##\s+/.test(lines[i])) {
            endIdx = i
            break
        }
    }

    const bodyLines = lines.slice(startIdx, endIdx)
    // 移除尾端分隔線（---）與多餘空行
    while (
        bodyLines.length > 0 &&
        (bodyLines[bodyLines.length - 1].trim() === '' ||
            /^-{3,}$/.test(bodyLines[bodyLines.length - 1].trim()))
    ) {
        bodyLines.pop()
    }
    while (bodyLines.length > 0 && bodyLines[0].trim() === '') {
        bodyLines.shift()
    }

    const body = bodyLines.join('\n').trim()
    if (!body) return null

    return {
        found: true,
        title: summaryTitle,
        date,
        body,
        source: 'CHANGE_LOG.md',
    }
}

/**
 * 將 src/js/changelog.js 單一版本物件渲染為 Markdown
 * @param {Record<string, any>} changelogMap
 * @param {string} version
 * @returns {{ found: boolean, title: string, date: string, body: string, source: string } | null}
 */
export function extractFromChangelogJs(changelogMap, version) {
    if (!changelogMap || !version) return null
    const entry = changelogMap[version]
    if (!entry) return null

    const formatItem = item => {
        const text = String(item || '').trim()
        const sepIdx = text.indexOf(' — ')
        if (sepIdx > 0) {
            return `- **${text.slice(0, sepIdx)}**：${text.slice(sepIdx + 3)}`
        }
        return `- ${text}`
    }

    const sections = []
    if (Array.isArray(entry.features) && entry.features.length > 0) {
        sections.push(
            `### ✨ 新功能\n\n${entry.features.map(formatItem).join('\n')}`
        )
    }
    if (Array.isArray(entry.improvements) && entry.improvements.length > 0) {
        sections.push(
            `### 🔧 改進與優化\n\n${entry.improvements.map(formatItem).join('\n')}`
        )
    }
    if (Array.isArray(entry.bugfixes) && entry.bugfixes.length > 0) {
        sections.push(
            `### 🐛 錯誤修復\n\n${entry.bugfixes.map(formatItem).join('\n')}`
        )
    }
    if (entry.note) {
        sections.push(`> **備註**：${String(entry.note).trim()}`)
    }

    const body = sections.join('\n\n').trim()
    if (!body) return null

    return {
        found: true,
        title: String(entry.title || '').trim(),
        date: String(entry.date || '').trim(),
        body,
        source: 'src/js/changelog.js',
    }
}

/**
 * 解析指定 tag 的發版資訊（優先 CHANGE_LOG.md，備援 src/js/changelog.js）
 * @param {string} rawTag
 * @param {{ changelogMdPath?: string, changelogJsPath?: string }} [options]
 */
export async function resolveReleaseNotes(rawTag, options = {}) {
    const tag = String(rawTag || '')
        .trim()
        .replace(/^refs\/tags\//i, '')
    const version = normalizeVersion(tag)
    const prerelease = isPrereleaseVersion(version)

    const mdPath =
        options.changelogMdPath || resolve(REPO_ROOT, 'CHANGE_LOG.md')
    const jsPath =
        options.changelogJsPath || resolve(REPO_ROOT, 'src/js/changelog.js')

    let extracted = null

    if (existsSync(mdPath)) {
        const mdContent = readFileSync(mdPath, 'utf8')
        extracted = extractFromChangelogMd(mdContent, version)
    }

    if (!extracted && existsSync(jsPath)) {
        const mod = await import(pathToFileURL(jsPath).href)
        extracted = extractFromChangelogJs(mod.CHANGELOG, version)
    }

    const displayTag = tag || `v${version}`
    if (!extracted) {
        return {
            found: false,
            tag: displayTag,
            version,
            prerelease,
            title: displayTag,
            body: '',
            source: 'none',
        }
    }

    const releaseTitle = extracted.title
        ? `${displayTag} - ${extracted.title}`
        : displayTag

    return {
        found: true,
        tag: displayTag,
        version,
        prerelease,
        title: releaseTitle.replace(/[\r\n]+/g, ' ').trim(),
        body: extracted.body,
        source: extracted.source,
    }
}

function parseArgs(argv) {
    const args = { tag: process.env.GITHUB_REF_NAME || '', out: '' }
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--tag' && argv[i + 1]) {
            args.tag = argv[++i]
        } else if (argv[i] === '--out' && argv[i + 1]) {
            args.out = argv[++i]
        }
    }
    return args
}

async function main() {
    const { tag, out } = parseArgs(process.argv.slice(2))
    if (!tag) {
        console.error(
            '❌ 缺少 tag 參數，請提供 --tag <tag> 或設定 GITHUB_REF_NAME 環境變數。'
        )
        process.exit(1)
    }

    const result = await resolveReleaseNotes(tag)

    if (out) {
        writeFileSync(
            resolve(out),
            result.body ? `${result.body}\n` : '',
            'utf8'
        )
    }

    if (process.env.GITHUB_OUTPUT) {
        const outputLines = [
            `found=${result.found}`,
            `tag=${result.tag}`,
            `version=${result.version}`,
            `prerelease=${result.prerelease}`,
            `source=${result.source}`,
            `title=${result.title}`,
        ]
        appendFileSync(
            process.env.GITHUB_OUTPUT,
            `${outputLines.join('\n')}\n`,
            'utf8'
        )
    }

    if (result.found) {
        console.log(
            `✅ 已從 ${result.source} 萃取 ${result.tag} 更新內容：${result.title}`
        )
    } else {
        console.log(
            `⚠️ 在 CHANGE_LOG.md 與 src/js/changelog.js 找不到 ${result.version}，將改用 GitHub 自動產生更新說明。`
        )
    }
}

const isDirectRun =
    process.argv[1] &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url

if (isDirectRun) {
    main().catch(err => {
        console.error('❌ 萃取 Release Notes 失敗:', err)
        process.exit(1)
    })
}
