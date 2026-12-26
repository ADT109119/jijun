import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    normalizeVersion,
    isPrereleaseVersion,
    extractFromChangelogMd,
    extractFromChangelogJs,
    resolveReleaseNotes,
} from '../../scripts/extract-release-notes.mjs'

describe('extract-release-notes.mjs', () => {
    it('normalizeVersion 正確去除 refs/tags/、v、ver 前綴', () => {
        expect(normalizeVersion('v2.1.10.2')).toBe('2.1.10.2')
        expect(normalizeVersion('ver2.1.10.1')).toBe('2.1.10.1')
        expect(normalizeVersion('refs/tags/v2.1.9.9')).toBe('2.1.9.9')
        expect(normalizeVersion('2.1.10.2')).toBe('2.1.10.2')
    })

    it('isPrereleaseVersion 正確偵測預發布版號', () => {
        expect(isPrereleaseVersion('2.1.10.2')).toBe(false)
        expect(isPrereleaseVersion('2.1.10.2-beta.1')).toBe(true)
        expect(isPrereleaseVersion('2.1.10.2-rc1')).toBe(true)
    })

    it('extractFromChangelogMd 正確擷取指定版本段落並移除尾端分隔線', () => {
        const md = `# 更新日誌

## v2.1.10.2 (2026-12-26) - 測試標題

### 🔧 改進與優化

- **優化: 項目一**：內容一

### 🐛 錯誤修復

- **修復: 項目二**：內容二

---

## v2.1.10.1 (2026-12-26) - 舊版標題

### ✨ 新功能

- **新功能: 舊項目**：舊內容
`
        const res = extractFromChangelogMd(md, '2.1.10.2')
        expect(res).not.toBeNull()
        expect(res.source).toBe('CHANGE_LOG.md')
        expect(res.date).toBe('2026-12-26')
        expect(res.title).toBe('測試標題')
        expect(res.body).toContain('### 🔧 改進與優化')
        expect(res.body).toContain('### 🐛 錯誤修復')
        expect(res.body).not.toContain('---')
        expect(res.body).not.toContain('舊項目')
    })

    it('extractFromChangelogJs 正確將結構化日誌渲染為 Markdown', () => {
        const res = extractFromChangelogJs(
            {
                '2.1.10.9': {
                    date: '2026-12-27',
                    title: 'JS 備援測試',
                    features: ['新功能: 測試功能 — 說明文字'],
                    bugfixes: ['修復: 測試修復 — 修復說明'],
                    note: '重要提醒',
                },
            },
            '2.1.10.9'
        )
        expect(res).not.toBeNull()
        expect(res.source).toBe('src/js/changelog.js')
        expect(res.body).toContain('### ✨ 新功能')
        expect(res.body).toContain('- **新功能: 測試功能**：說明文字')
        expect(res.body).toContain('### 🐛 錯誤修復')
        expect(res.body).toContain('> **備註**：重要提醒')
    })

    it('resolveReleaseNotes 實際從專案 CHANGE_LOG.md 擷取 v2.1.10.2', async () => {
        const res = await resolveReleaseNotes('v2.1.10.2')
        expect(res.found).toBe(true)
        expect(res.source).toBe('CHANGE_LOG.md')
        expect(res.version).toBe('2.1.10.2')
        expect(res.prerelease).toBe(false)
        expect(res.title).toContain('v2.1.10.2 - ')
        expect(res.body).toContain('### 🔧 改進與優化')
        expect(res.body).toContain('### 🐛 錯誤修復')
    })

    it('resolveReleaseNotes 當 CHANGE_LOG.md 缺少該版本時自動降級讀取 src/js/changelog.js', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'jijun-rel-'))
        try {
            const emptyMd = join(dir, 'CHANGE_LOG.md')
            writeFileSync(emptyMd, '# 更新日誌\n', 'utf8')
            const res = await resolveReleaseNotes('v2.1.10.2', {
                changelogMdPath: emptyMd,
            })
            expect(res.found).toBe(true)
            expect(res.source).toBe('src/js/changelog.js')
            expect(res.title).toContain('v2.1.10.2 - ')
            expect(res.body).toContain('### 🔧 改進與優化')
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    })

    it('resolveReleaseNotes 查無版本時回傳 found=false 以便降級至 GitHub 自動產生說明', async () => {
        const res = await resolveReleaseNotes('v9.9.9.9')
        expect(res.found).toBe(false)
        expect(res.source).toBe('none')
        expect(res.title).toBe('v9.9.9.9')
        expect(res.body).toBe('')
    })
})
