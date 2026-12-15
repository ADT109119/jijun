import { describe, it, expect, beforeEach } from 'vitest'
import {
    NativeSqliteIdbAdapter,
    STORE_SCHEMAS,
    CRITICAL_LOCAL_STORAGE_KEYS,
    buildSchemaStatements,
    buildKeyRangeClause,
    serializeRecord,
    deserializeRow,
    installCriticalLocalStorageMirror,
    isNativeAndroidPlatform,
} from '../../src/js/nativeSqliteAdapter.js'

/**
 * 輕量記憶體版 NativeSqlitePlugin 替身：
 * 模擬 Android NativeSqlitePlugin.java 的 open/run/query/executeBatch/beginTransaction/
 * commitTransaction/rollbackTransaction 與 writeFileBlob/readFileBlob/deleteFileBlob 介面。
 */
function createInMemorySqlitePlugin() {
    let tables = new Map()
    let sequences = new Map()
    let meta = new Map()
    let kvBackup = new Map()
    const blobFiles = new Map()
    let snapshot = null

    function ensureTable(tbl) {
        if (!tables.has(tbl)) {
            tables.set(tbl, new Map())
            sequences.set(tbl, 0)
        }
    }

    function cloneState() {
        const tCopy = new Map()
        for (const [k, m] of tables.entries()) {
            const inner = new Map()
            for (const [pk, row] of m.entries()) inner.set(pk, { ...row })
            tCopy.set(k, inner)
        }
        return {
            tables: tCopy,
            sequences: new Map(sequences),
            meta: new Map(meta),
            kvBackup: new Map(kvBackup),
        }
    }

    function evalWhere(row, whereStr, params) {
        if (!whereStr) return true
        const parts = whereStr.split(/\s+AND\s+/i)
        let pIdx = 0
        for (const rawPart of parts) {
            const part = rawPart.trim()
            let m = part.match(/^"?(\w+)"?\s+IS\s+NOT\s+NULL$/i)
            if (m) {
                if (row[m[1]] === null || row[m[1]] === undefined) return false
                continue
            }
            m = part.match(/^"?(\w+)"?\s*(=|>=|<=|>|<)\s*\?$/)
            if (m) {
                const col = m[1]
                const op = m[2]
                const expected = params[pIdx++]
                const actual = row[col]
                if (actual === null || actual === undefined) return false
                if (op === '=' && actual !== expected) return false
                if (op === '>=' && !(actual >= expected)) return false
                if (op === '<=' && !(actual <= expected)) return false
                if (op === '>' && !(actual > expected)) return false
                if (op === '<' && !(actual < expected)) return false
                continue
            }
            throw new Error(`Unsupported WHERE clause in mock: ${part}`)
        }
        return true
    }

    function checkUniqueUuid(tbl, candidatePk, uuidVal) {
        if (uuidVal === null || uuidVal === undefined) return
        const tblMap = tables.get(tbl)
        for (const [pk, existing] of tblMap.entries()) {
            if (pk !== candidatePk && existing.idx_uuid === uuidVal) {
                throw new Error(`UNIQUE constraint failed: ${tbl}.idx_uuid`)
            }
        }
    }

    const plugin = {
        openedDb: null,
        async open({ dbName }) {
            this.openedDb = dbName
            return { ok: true, dbName, dbPath: `/data/user/0/app/databases/${dbName}.db` }
        },
        async close() {
            this.openedDb = null
            return { ok: true }
        },
        async beginTransaction() {
            snapshot = cloneState()
            return { ok: true }
        },
        async commitTransaction() {
            snapshot = null
            return { ok: true }
        },
        async rollbackTransaction() {
            if (snapshot) {
                tables = snapshot.tables
                sequences = snapshot.sequences
                meta = snapshot.meta
                kvBackup = snapshot.kvBackup
                snapshot = null
            }
            return { ok: true }
        },
        async writeFileBlob({ fileName, base64 }) {
            blobFiles.set(fileName, base64)
            return { ok: true, fileName, size: base64.length }
        },
        async readFileBlob({ fileName }) {
            return { exists: blobFiles.has(fileName), base64: blobFiles.get(fileName) || '' }
        },
        async deleteFileBlob({ fileName }) {
            blobFiles.delete(fileName)
            return { ok: true }
        },
        getBlobFileCount() {
            return blobFiles.size
        },
        async run({ sql, params = [] }) {
            const trimmed = sql.trim()
            if (/^CREATE\s+(TABLE|UNIQUE\s+INDEX|INDEX)/i.test(trimmed)) {
                const m = trimmed.match(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+"(\w+)"/i)
                if (m) ensureTable(m[1])
                return { changes: 0, lastInsertRowId: -1 }
            }
            if (/^INSERT\s+OR\s+REPLACE\s+INTO\s+_meta/i.test(trimmed)) {
                meta.set(params[0], params[1])
                return { changes: 1, lastInsertRowId: 1 }
            }
            if (/^INSERT\s+OR\s+REPLACE\s+INTO\s+_kv_backup/i.test(trimmed)) {
                kvBackup.set(params[0], params[1])
                return { changes: 1, lastInsertRowId: 1 }
            }
            if (/^DELETE\s+FROM\s+_kv_backup\s+WHERE\s+key\s*=\s*\?/i.test(trimmed)) {
                kvBackup.delete(params[0])
                return { changes: 1, lastInsertRowId: -1 }
            }

            const updateMatch = trimmed.match(/^UPDATE\s+"(\w+)"\s+SET\s+(.+)\s+WHERE\s+pk\s*=\s*\?$/i)
            if (updateMatch) {
                const tbl = updateMatch[1]
                ensureTable(tbl)
                const sets = updateMatch[2].split(',').map(s => s.split('=')[0].trim().replace(/^"|"$/g, ''))
                const pk = params[params.length - 1]
                const tblMap = tables.get(tbl)
                if (!tblMap.has(pk)) return { changes: 0, lastInsertRowId: -1 }
                const updated = { ...tblMap.get(pk) }
                sets.forEach((col, i) => {
                    updated[col] = params[i]
                })
                checkUniqueUuid(tbl, pk, updated.idx_uuid)
                tblMap.set(pk, updated)
                return { changes: 1, lastInsertRowId: -1 }
            }

            const insertMatch = trimmed.match(
                /^(INSERT(?:\s+OR\s+REPLACE)?)\s+INTO\s+"(\w+)"\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i
            )
            if (insertMatch) {
                const isReplace = /OR\s+REPLACE/i.test(insertMatch[1])
                const tbl = insertMatch[2]
                ensureTable(tbl)
                const cols = insertMatch[3].split(',').map(c => c.trim().replace(/^"|"$/g, ''))
                const row = {}
                cols.forEach((c, idx) => {
                    row[c] = params[idx]
                })
                if (row.pk === undefined || row.pk === null) {
                    const nextId = (sequences.get(tbl) || 0) + 1
                    sequences.set(tbl, nextId)
                    row.pk = nextId
                } else if (typeof row.pk === 'number' && row.pk > (sequences.get(tbl) || 0)) {
                    sequences.set(tbl, row.pk)
                }
                const tblMap = tables.get(tbl)
                if (!isReplace && tblMap.has(row.pk)) {
                    throw new Error(`UNIQUE constraint failed: ${tbl}.pk`)
                }
                if (!isReplace) {
                    checkUniqueUuid(tbl, row.pk, row.idx_uuid)
                }
                tblMap.set(row.pk, row)
                return { changes: 1, lastInsertRowId: typeof row.pk === 'number' ? row.pk : 1 }
            }

            const delWhereMatch = trimmed.match(/^DELETE\s+FROM\s+"(\w+)"\s+WHERE\s+pk\s*=\s*\?/i)
            if (delWhereMatch) {
                const tbl = delWhereMatch[1]
                ensureTable(tbl)
                const deleted = tables.get(tbl).delete(params[0]) ? 1 : 0
                return { changes: deleted, lastInsertRowId: -1 }
            }

            const delAllMatch = trimmed.match(/^DELETE\s+FROM\s+"(\w+)"$/i)
            if (delAllMatch) {
                const tbl = delAllMatch[1]
                ensureTable(tbl)
                const size = tables.get(tbl).size
                tables.get(tbl).clear()
                return { changes: size, lastInsertRowId: -1 }
            }

            throw new Error(`Unsupported SQL in mock run(): ${trimmed}`)
        },
        async query({ sql, params = [] }) {
            const trimmed = sql.trim()
            if (/^SELECT\s+value\s+FROM\s+_meta\s+WHERE\s+key\s*=\s*\?/i.test(trimmed)) {
                return { rows: meta.has(params[0]) ? [{ value: meta.get(params[0]) }] : [] }
            }
            if (/^SELECT\s+key,\s*value\s+FROM\s+_kv_backup$/i.test(trimmed)) {
                return {
                    rows: Array.from(kvBackup.entries()).map(([key, value]) => ({ key, value })),
                }
            }
            const existsMatch = trimmed.match(
                /^SELECT\s+1\s+FROM\s+"(\w+)"(?:\s+WHERE\s+pk\s*=\s*\?)?\s+LIMIT\s+1$/i
            )
            if (existsMatch) {
                ensureTable(existsMatch[1])
                const tblMap = tables.get(existsMatch[1])
                if (params.length > 0) {
                    return { rows: tblMap.has(params[0]) ? [{ 1: 1 }] : [] }
                }
                return { rows: tblMap.size > 0 ? [{ 1: 1 }] : [] }
            }
            const countMatch = trimmed.match(
                /^SELECT\s+COUNT\(\*\)\s+AS\s+cnt\s+FROM\s+"(\w+)"(?:\s+WHERE\s+(.+))?$/i
            )
            if (countMatch) {
                const tbl = countMatch[1]
                ensureTable(tbl)
                const rows = Array.from(tables.get(tbl).values()).filter(r =>
                    evalWhere(r, countMatch[2] || '', params)
                )
                return { rows: [{ cnt: rows.length }] }
            }
            const jsonSelMatch = trimmed.match(
                /^SELECT\s+json\s+FROM\s+"(\w+)"(?:\s+WHERE\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i
            )
            if (jsonSelMatch) {
                const tbl = jsonSelMatch[1]
                const limit = jsonSelMatch[3] ? parseInt(jsonSelMatch[3], 10) : null
                ensureTable(tbl)
                let rows = Array.from(tables.get(tbl).values()).filter(r =>
                    evalWhere(r, jsonSelMatch[2] || '', params)
                )
                if (limit !== null) rows = rows.slice(0, limit)
                return { rows: rows.map(r => ({ json: r.json })) }
            }

            const selMatch = trimmed.match(
                /^SELECT\s+pk,\s*json\s+FROM\s+"(\w+)"(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i
            )
            if (selMatch) {
                const tbl = selMatch[1]
                const whereStr = selMatch[2] || ''
                const orderStr = selMatch[3] || ''
                const limit = selMatch[4] ? parseInt(selMatch[4], 10) : null
                ensureTable(tbl)

                let rows = Array.from(tables.get(tbl).values()).filter(r =>
                    evalWhere(r, whereStr, params)
                )
                if (orderStr) {
                    const orderSpecs = orderStr.split(',').map(s => {
                        const isDesc = /\s+DESC$/i.test(s.trim())
                        const col = s.trim().replace(/\s+(ASC|DESC)$/i, '').replace(/^"|"$/g, '')
                        return { col, desc: isDesc }
                    })
                    rows.sort((a, b) => {
                        for (const { col, desc } of orderSpecs) {
                            if (a[col] < b[col]) return desc ? 1 : -1
                            if (a[col] > b[col]) return desc ? -1 : 1
                        }
                        return 0
                    })
                }
                if (limit !== null) rows = rows.slice(0, limit)
                return { rows: rows.map(r => ({ pk: r.pk, json: r.json })) }
            }

            throw new Error(`Unsupported SQL in mock query(): ${trimmed}`)
        },
        async executeBatch({ statements }) {
            const snap = cloneState()
            try {
                const results = []
                for (const stmt of statements) {
                    results.push(await this.run(stmt))
                }
                return { results }
            } catch (err) {
                tables = snap.tables
                sequences = snap.sequences
                meta = snap.meta
                kvBackup = snap.kvBackup
                throw err
            }
        },
    }

    return plugin
}

describe('NativeSqliteIdbAdapter — Android 原生 SQLite idb 相容層', () => {
    let plugin
    let adapter

    beforeEach(async () => {
        plugin = createInMemorySqlitePlugin()
        adapter = new NativeSqliteIdbAdapter(plugin, { name: 'EasyAccountingDB', version: 15 })
        await adapter.init()
    })

    it('初始化應建立全部 14 張 Schema v15 資料表與相容 API 23+ DDL', () => {
        const storeNames = Object.keys(STORE_SCHEMAS)
        expect(storeNames).toHaveLength(14)
        for (const name of storeNames) {
            expect(adapter.objectStoreNames.contains(name)).toBe(true)
        }
        const ddl = buildSchemaStatements()
        expect(ddl.length).toBeGreaterThan(30)
        for (const stmt of ddl) {
            expect(stmt.sql).not.toMatch(/json_extract|GENERATED\s+ALWAYS/i)
        }
    })

    it('支援 autoIncrement add / put / get / getAll / delete / clear 與 null key 防呆', async () => {
        expect(await adapter.get('records', null)).toBeUndefined()
        expect(await adapter.get('records', undefined)).toBeUndefined()

        const tx = adapter.transaction('records', 'readwrite')
        const id1 = await tx.store.add({
            uuid: 'rec-1',
            date: '2026-12-01',
            type: 'expense',
            category: 'food',
            amount: 120,
            accountId: 1,
            ledgerId: 1,
        })
        const id2 = await tx.store.add({
            uuid: 'rec-2',
            date: '2026-12-05',
            type: 'income',
            category: 'salary',
            amount: 50000,
            accountId: 1,
            ledgerId: 1,
        })
        await tx.done

        expect(id1).toBe(1)
        expect(id2).toBe(2)

        const got1 = await adapter.get('records', id1)
        expect(got1.id).toBe(1)
        expect(got1.amount).toBe(120)

        await adapter.put('records', { ...got1, amount: 150 })
        expect((await adapter.get('records', id1)).amount).toBe(150)

        expect(await adapter.getAll('records')).toHaveLength(2)
        await adapter.delete('records', id1)
        expect(await adapter.getAll('records')).toHaveLength(1)
        await adapter.clear('records')
        expect(await adapter.getAll('records')).toHaveLength(0)
    })

    it('put() 遇 UNIQUE uuid 衝突應拋錯而不靜默刪舊列，且空字串 uuid 允許重複', async () => {
        await adapter.put('records', { id: 10, uuid: 'u-dup', amount: 100 })
        await expect(adapter.put('records', { id: 11, uuid: 'u-dup', amount: 200 })).rejects.toThrow(
            /UNIQUE/
        )
        // 原紀錄 id=10 必須存活
        expect((await adapter.get('records', 10)).amount).toBe(100)

        // 空字串 uuid 正規化為 NULL，兩筆皆可共存
        await adapter.put('records', { id: 20, uuid: '', amount: 50 })
        await adapter.put('records', { id: 21, uuid: '', amount: 60 })
        expect((await adapter.get('records', 20)).amount).toBe(50)
        expect((await adapter.get('records', 21)).amount).toBe(60)
    })

    it('支援 ACID 交易回滾、tx.abort()、穩定 tx.done 與併發交易隔離', async () => {
        // 1. tx.abort() 回滾並讓 tx.done reject
        const txAbort = adapter.transaction('records', 'readwrite')
        expect(txAbort.done).toBe(txAbort.done)
        await txAbort.store.add({ uuid: 'aborted-1', amount: 99 })
        txAbort.abort()
        await expect(txAbort.done).rejects.toThrow(/aborted/i)
        expect(await adapter.getAll('records')).toHaveLength(0)

        // 2. 併發 read-modify-write 交易互不覆蓋（計數器 0 -> 3）
        await adapter.put('settings', { key: 'counter', value: 0 })
        const inc = async () => {
            const tx = adapter.transaction('settings', 'readwrite')
            const done = tx.done
            const cur = await tx.store.get('counter')
            await tx.store.put({ key: 'counter', value: cur.value + 1 })
            await done
        }
        await Promise.all([inc(), inc(), inc()])
        expect((await adapter.get('settings', 'counter')).value).toBe(3)
    })

    it('支援 openCursor 方向參數（prev）與索引游標刪除', async () => {
        await adapter.add('sync_log', { timestamp: 100, action: 'a' })
        await adapter.add('sync_log', { timestamp: 200, action: 'b' })
        await adapter.add('sync_log', { timestamp: 300, action: 'c' })

        const txRead = adapter.transaction('sync_log', 'readonly')
        const descOrder = []
        let cur = await txRead.store.openCursor(null, 'prev')
        while (cur) {
            descOrder.push(cur.value.timestamp)
            cur = await cur.continue()
        }
        await txRead.done
        expect(descOrder).toEqual([300, 200, 100])
    })

    it('files store 透過原生檔案儲存 Blob 並在刪除時清理檔案', async () => {
        const rawBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
        const inputBlob = new Blob([rawBytes], { type: 'image/png' })
        const fileId = await adapter.add('files', { name: 'avatar.png', data: inputBlob })
        expect(plugin.getBlobFileCount()).toBe(1)

        const fetched = await adapter.get('files', fileId)
        expect(fetched.id).toBe(fileId)
        expect(fetched.data).toBeInstanceOf(Blob)
        expect(fetched.data.type).toBe('image/png')
        expect(Array.from(new Uint8Array(await fetched.data.arrayBuffer()))).toEqual(
            Array.from(rawBytes)
        )

        await adapter.delete('files', fileId)
        expect(plugin.getBlobFileCount()).toBe(0)

        // 同步內嵌模式也相容
        const inlineJson = await serializeRecord({ name: 'a.png', data: inputBlob })
        const inlineRevived = deserializeRow('files', { pk: 7, json: inlineJson })
        expect(inlineRevived.data).toBeInstanceOf(Blob)
    })

    it('中斷後的 IDB → SQLite 遷移可在下次啟動自動續傳完成', async () => {
        const fakeIdb = {
            objectStoreNames: { contains: () => true },
            async getAll(storeName) {
                if (storeName === 'records') {
                    return Array.from({ length: 600 }, (_, i) => ({
                        id: i + 1,
                        uuid: `r-${i + 1}`,
                        date: '2026-12-01',
                        ledgerId: 1,
                    }))
                }
                if (storeName === 'accounts') {
                    return [{ id: 1, uuid: 'acc-1', name: '現金', ledgerId: 1 }]
                }
                return []
            },
            close() {},
        }

        // 模擬第 2 批失敗中斷
        const origBatch = plugin.executeBatch.bind(plugin)
        let batchCall = 0
        plugin.executeBatch = async args => {
            batchCall += 1
            if (batchCall === 2) throw new Error('Simulated crash on batch 2')
            return origBatch(args)
        }
        await expect(adapter.migrateFromIndexedDbIfNeeded(async () => fakeIdb)).rejects.toThrow(
            'Simulated crash on batch 2'
        )
        expect(await adapter.getMeta('idb_migration_state')).toBe('in_progress')

        // 下次啟動恢復正常：即使 store_records 已有前 500 筆，仍必須完整續傳 600 筆 + accounts
        plugin.executeBatch = origBatch
        const resumed = await adapter.migrateFromIndexedDbIfNeeded(async () => fakeIdb)
        expect(resumed.migrated).toBe(true)
        expect(await adapter.getAll('records')).toHaveLength(600)
        expect(await adapter.getAll('accounts')).toHaveLength(1)
        expect(await adapter.getMeta('idb_migration_state')).toBe('done')
    })

    it('installCriticalLocalStorageMirror 即時同步 setItem 與 removeItem，避免舊值復活', async () => {
        const store = new Map()
        const mockStorage = {
            getItem: k => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v)),
            removeItem: k => store.delete(k),
        }
        const uninstall = installCriticalLocalStorageMirror(adapter, mockStorage)

        mockStorage.setItem('sync_device_id', 'dev-001')
        mockStorage.setItem('invoice_carrier_code', '/AB12345')
        await new Promise(r => setTimeout(r, 10))

        // 刻意刪除 sync_device_id，下次啟動不應復活
        mockStorage.removeItem('sync_device_id')
        await new Promise(r => setTimeout(r, 10))

        // 模擬 WebView 清空 localStorage
        store.clear()
        const res = await adapter.syncCriticalLocalStorage(mockStorage)
        expect(res.restored).toContain('invoice_carrier_code')
        expect(mockStorage.getItem('invoice_carrier_code')).toBe('/AB12345')
        expect(mockStorage.getItem('sync_device_id')).toBeNull()

        uninstall()
    })

    it('buildKeyRangeClause 正確處理純值與開閉區間', () => {
        expect(buildKeyRangeClause('idx_date', '2026-12-14')).toEqual({
            clause: 'idx_date = ?',
            params: ['2026-12-14'],
        })
        expect(
            buildKeyRangeClause('idx_timestamp', {
                lower: 100,
                upper: 200,
                lowerOpen: true,
                upperOpen: false,
            })
        ).toEqual({
            clause: 'idx_timestamp > ? AND idx_timestamp <= ?',
            params: [100, 200],
        })
        expect(CRITICAL_LOCAL_STORAGE_KEYS).toContain('sync_device_id')
        expect(typeof isNativeAndroidPlatform()).toBe('boolean')
    })

    it('installCriticalLocalStorageMirror 在真實 WebIDL Storage 上正確攔截 setItem/removeItem/clear 且不汙染鍵值', async () => {
        const ls = window.localStorage
        const ss = window.sessionStorage
        ls.clear()
        ss.clear()

        const uninstall = installCriticalLocalStorageMirror(adapter, ls)
        try {
            // 不應把 patched 函式寫進 localStorage 作為資料鍵
            expect(ls.getItem('setItem')).toBeNull()
            expect(ls.getItem('removeItem')).toBeNull()

            ls.setItem('sync_device_id', 'real-dev-99')
            ls.setItem('invoice_carrier_code', '/XYZ9999')
            // sessionStorage 不應被誤攔截
            ss.setItem('sync_device_id', 'session-only')
            await new Promise(r => setTimeout(r, 20))

            // 模擬 WebView 清空後還原，應讀回 real-dev-99 而非 session-only
            const origClear = Storage.prototype.clear
            // 繞過 mirror 模擬系統清快取：先卸載再清
            uninstall()
            ls.clear()
            const restoredRes = await adapter.syncCriticalLocalStorage(ls)
            expect(restoredRes.restored).toContain('sync_device_id')
            expect(ls.getItem('sync_device_id')).toBe('real-dev-99')
            expect(ls.getItem('invoice_carrier_code')).toBe('/XYZ9999')

            // 重新安裝 mirror 後測試 removeItem 與 clear() 同步刪除 _kv_backup
            const uninstall2 = installCriticalLocalStorageMirror(adapter, ls)
            try {
                ls.removeItem('sync_device_id')
                await new Promise(r => setTimeout(r, 20))
                ls.clear()
                await new Promise(r => setTimeout(r, 20))
            } finally {
                uninstall2()
            }

            const afterClear = await adapter.syncCriticalLocalStorage(ls)
            expect(afterClear.restored).toEqual([])
            expect(ls.getItem('sync_device_id')).toBeNull()
            expect(ls.getItem('invoice_carrier_code')).toBeNull()
            expect(typeof origClear).toBe('function')
        } finally {
            uninstall()
            ls.clear()
            ss.clear()
        }
    })

    it('排隊等鎖或 beginTransaction 期間呼叫 tx.abort() 不得死鎖後續操作', async () => {
        let releaseSlowOp
        const origRun = plugin.run.bind(plugin)
        plugin.run = async args => {
            if (args.params && args.params.includes('slow-lock-holder')) {
                await new Promise(r => {
                    releaseSlowOp = r
                })
            }
            return origRun(args)
        }

        const tx1 = adapter.transaction('records', 'readwrite')
        const p1 = tx1.store.add({ uuid: 'slow-lock-holder', amount: 10 })
        await new Promise(r => setTimeout(r, 10))

        // tx2 在排隊等鎖時立刻 abort
        const tx2 = adapter.transaction('records', 'readwrite')
        tx2.abort()

        releaseSlowOp()
        await p1
        await tx1.done
        await expect(tx2.done).rejects.toThrow(/aborted/i)

        // 後續操作必須正常完成（不得死鎖）
        plugin.run = origRun
        const rows = await adapter.getAll('records')
        expect(rows).toHaveLength(1)

        // beginTransaction 進行中呼叫 abort 亦應正確 rollback 且不死鎖
        let releaseBegin
        const origBegin = plugin.beginTransaction.bind(plugin)
        let rollbackCount = 0
        const origRollback = plugin.rollbackTransaction.bind(plugin)
        plugin.beginTransaction = async () => {
            await new Promise(r => {
                releaseBegin = r
            })
            return origBegin()
        }
        plugin.rollbackTransaction = async () => {
            rollbackCount += 1
            return origRollback()
        }

        const tx3 = adapter.transaction('records', 'readwrite')
        await new Promise(r => setTimeout(r, 10))
        tx3.abort()
        releaseBegin()
        await expect(tx3.done).rejects.toThrow(/aborted/i)
        expect(rollbackCount).toBe(1)

        plugin.beginTransaction = origBegin
        plugin.rollbackTransaction = origRollback
        expect(await adapter.count('records')).toBe(1)
    })

    it('外部 Blob 檔案遵守交易原子性：delete 回滾保檔、add 回滾清孤兒檔、put 更新清舊檔', async () => {
        const b1 = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' })
        const b2 = new Blob([new Uint8Array([5, 6, 7, 8])], { type: 'image/png' })

        const fileId = await adapter.add('files', { name: 'first.png', data: b1 })
        expect(plugin.getBlobFileCount()).toBe(1)

        // 1. delete 後 abort：SQLite 列與實體 Blob 檔皆必須保留
        const txDelAbort = adapter.transaction('files', 'readwrite')
        await txDelAbort.store.delete(fileId)
        txDelAbort.abort()
        await expect(txDelAbort.done).rejects.toThrow(/aborted/i)
        expect(plugin.getBlobFileCount()).toBe(1)
        const survived = await adapter.get('files', fileId)
        expect(Array.from(new Uint8Array(await survived.data.arrayBuffer()))).toEqual([1, 2, 3, 4])

        // 2. add 後 abort：新寫的 Blob 檔必須被回收
        const txAddAbort = adapter.transaction('files', 'readwrite')
        await txAddAbort.store.add({ name: 'orphan.png', data: b2 })
        txAddAbort.abort()
        await expect(txAddAbort.done).rejects.toThrow(/aborted/i)
        expect(plugin.getBlobFileCount()).toBe(1)

        // 3. put 覆寫既有檔案：提交後應清理舊 Blob 檔，僅保留新檔（總數仍為 1）
        await adapter.put('files', { id: fileId, name: 'updated.png', data: b2 })
        expect(plugin.getBlobFileCount()).toBe(1)
        const updated = await adapter.get('files', fileId)
        expect(Array.from(new Uint8Array(await updated.data.arrayBuffer()))).toEqual([5, 6, 7, 8])
    })

    it('支援 db.getFromIndex() 與 db.count() / tx.store.count(query)', async () => {
        await adapter.add('records', { uuid: 'idx-u1', date: '2026-12-01', amount: 100 })
        await adapter.add('records', { uuid: 'idx-u2', date: '2026-12-02', amount: 200 })

        const found = await adapter.getFromIndex('records', 'uuid', 'idx-u2')
        expect(found?.amount).toBe(200)
        expect(await adapter.count('records')).toBe(2)

        const tx = adapter.transaction('records', 'readonly')
        const singleCount = await tx.store.count(found.id)
        await tx.done
        expect(singleCount).toBe(1)
    })
})
