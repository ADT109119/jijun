/**
 * NativeSqliteIdbAdapter — 與 idb 介面完全相容的 Android 原生 SQLite 轉接層
 *
 * 設計目標：
 * 1. 讓 DataService（8,000+ 行業務邏輯）在 Capacitor Android 原生環境無痛切換至
 *    Android SQLiteOpenHelper (WAL 模式)，Web PWA 繼續維持 IndexedDB 不受影響。
 * 2. 所有資料表採用「主鍵 + 索引欄位 + JSON 文件」混合結構，100% 相容 Android API 23+
 *    （不依賴 SQLite JSON1、Generated Columns 或 SQLite 3.24+ Upsert），保留原生 B-Tree 索引效能。
 * 3. 提供真正的 SQLite ACID 交易原子性（BEGIN / COMMIT / ROLLBACK）、交易級互斥鎖、
 *    單一穩定 tx.done Promise、openCursor 方向參數（next/prev/nextunique/prevunique）。
 * 4. 自動處理 files store 大附件（透過原生 filesDir/jijun_files 避開 2 MB CursorWindow 上限）、
 *    可中斷續傳的 IDB → SQLite 遷移，以及關鍵 localStorage 鍵值的即時雙向鏡像與刪除同步。
 */

/**
 * EasyAccountingDB Schema v15 的完整 14 張表定義
 * 每張表的索引與 keyPath 一一對應 DataService._runUpgrade (v1 ~ v15)
 */
export const STORE_SCHEMAS = {
    records: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [
            { name: 'date', keyPath: 'date', sqlType: 'TEXT', unique: false },
            { name: 'type', keyPath: 'type', sqlType: 'TEXT', unique: false },
            { name: 'category', keyPath: 'category', sqlType: 'TEXT', unique: false },
            { name: 'accountId', keyPath: 'accountId', sqlType: 'INTEGER', unique: false },
            { name: 'uuid', keyPath: 'uuid', sqlType: 'TEXT', unique: true },
            { name: 'ledgerId', keyPath: 'ledgerId', sqlType: 'INTEGER', unique: false },
            { name: 'amortizationId', keyPath: 'amortizationId', sqlType: 'INTEGER', unique: false },
        ],
    },
    settings: {
        keyPath: 'key',
        autoIncrement: false,
        pkType: 'TEXT',
        indexes: [],
    },
    accounts: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [
            { name: 'name', keyPath: 'name', sqlType: 'TEXT', unique: false },
            { name: 'uuid', keyPath: 'uuid', sqlType: 'TEXT', unique: true },
            { name: 'ledgerId', keyPath: 'ledgerId', sqlType: 'INTEGER', unique: false },
            { name: 'type', keyPath: 'type', sqlType: 'TEXT', unique: false },
        ],
    },
    recurring_transactions: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [
            { name: 'nextDueDate', keyPath: 'nextDueDate', sqlType: 'TEXT', unique: false },
            { name: 'uuid', keyPath: 'uuid', sqlType: 'TEXT', unique: true },
            { name: 'ledgerId', keyPath: 'ledgerId', sqlType: 'INTEGER', unique: false },
        ],
    },
    files: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [],
    },
    contacts: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [
            { name: 'name', keyPath: 'name', sqlType: 'TEXT', unique: false },
            { name: 'uuid', keyPath: 'uuid', sqlType: 'TEXT', unique: true },
            { name: 'ledgerId', keyPath: 'ledgerId', sqlType: 'INTEGER', unique: false },
        ],
    },
    debts: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [
            { name: 'contactId', keyPath: 'contactId', sqlType: 'INTEGER', unique: false },
            { name: 'type', keyPath: 'type', sqlType: 'TEXT', unique: false },
            { name: 'settled', keyPath: 'settled', sqlType: 'INTEGER', unique: false },
            { name: 'uuid', keyPath: 'uuid', sqlType: 'TEXT', unique: true },
            { name: 'ledgerId', keyPath: 'ledgerId', sqlType: 'INTEGER', unique: false },
        ],
    },
    plugins: {
        keyPath: 'id',
        autoIncrement: false,
        pkType: 'TEXT',
        indexes: [],
    },
    sync_log: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [
            { name: 'timestamp', keyPath: 'timestamp', sqlType: 'INTEGER', unique: false },
        ],
    },
    ledgers: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [
            { name: 'uuid', keyPath: 'uuid', sqlType: 'TEXT', unique: true },
        ],
    },
    themes: {
        keyPath: 'id',
        autoIncrement: false,
        pkType: 'TEXT',
        indexes: [],
    },
    amortizations: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [
            { name: 'uuid', keyPath: 'uuid', sqlType: 'TEXT', unique: true },
            { name: 'ledgerId', keyPath: 'ledgerId', sqlType: 'INTEGER', unique: false },
            { name: 'status', keyPath: 'status', sqlType: 'TEXT', unique: false },
        ],
    },
    credit_statements: {
        keyPath: 'id',
        autoIncrement: true,
        pkType: 'INTEGER',
        indexes: [
            { name: 'uuid', keyPath: 'uuid', sqlType: 'TEXT', unique: true },
            { name: 'accountId', keyPath: 'accountId', sqlType: 'INTEGER', unique: false },
            { name: 'ledgerId', keyPath: 'ledgerId', sqlType: 'INTEGER', unique: false },
            { name: 'period', keyPath: 'period', sqlType: 'TEXT', unique: false },
            { name: 'status', keyPath: 'status', sqlType: 'TEXT', unique: false },
        ],
    },
    groupMeta: {
        keyPath: 'id',
        autoIncrement: false,
        pkType: 'TEXT',
        indexes: [
            { name: 'uuid', keyPath: 'uuid', sqlType: 'TEXT', unique: true },
            { name: 'ledgerId', keyPath: 'ledgerId', sqlType: 'INTEGER', unique: false },
        ],
    },
}

/** 需要在 WebView 清除快取時也能從 SQLite 自動還原的關鍵 localStorage 鍵值 */
export const CRITICAL_LOCAL_STORAGE_KEYS = [
    'activeLedgerId',
    'sync_device_id',
    'sync_max_monotonic_timestamp',
    'sync_auto_enabled',
    'invoice_carrier_code',
    'customCategories',
    'app-current-version',
    'app-last-seen-version',
]

const CRITICAL_KEY_SET = new Set(CRITICAL_LOCAL_STORAGE_KEYS)
const BLOB_INLINE_MARKER = '__jijunBlob'
const BLOB_FILE_MARKER = '__jijunBlobFile'
const LS_MIRROR_SYMBOL = Symbol.for('jijun.nativeSqlite.lsMirror')
const LS_PROTO_MIRROR_SYMBOL = Symbol.for('jijun.nativeSqlite.lsProtoMirror')

let blobFileCounter = 0

function createAbortError(message = 'The transaction was aborted') {
    if (typeof DOMException !== 'undefined') {
        return new DOMException(message, 'AbortError')
    }
    const err = new Error(message)
    err.name = 'AbortError'
    return err
}

function tableNameFor(storeName) {
    if (!STORE_SCHEMAS[storeName]) {
        throw new Error(`Unknown object store: ${storeName}`)
    }
    return `store_${storeName}`
}

function indexColFor(indexName) {
    return `idx_${indexName}`
}

function makeNameList(names) {
    const arr = [...names]
    arr.contains = name => arr.includes(name)
    return arr
}

function normalizeSqlParam(val) {
    if (val === undefined || val === null) return null
    if (typeof val === 'boolean') return val ? 1 : 0
    return val
}

function normalizeIndexParam(idxDef, rawVal) {
    if (rawVal === undefined || rawVal === null) return null
    // UNIQUE uuid 索引將空字串正規化為 NULL，避免多筆無 UUID 舊資料觸發 UNIQUE 衝突
    if (idxDef.unique && typeof rawVal === 'string' && rawVal.trim() === '') {
        return null
    }
    return normalizeSqlParam(rawVal)
}

function isBlobLike(value) {
    return (
        value &&
        typeof value === 'object' &&
        ((typeof Blob !== 'undefined' && value instanceof Blob) ||
            (typeof value.arrayBuffer === 'function' && typeof value.size === 'number'))
    )
}

function uint8ToBase64(bytes) {
    let binary = ''
    const chunkSize = 0x8000
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, i + chunkSize)
        binary += String.fromCharCode.apply(null, sub)
    }
    return btoa(binary)
}

function base64ToUint8(base64) {
    const binary = atob(base64)
    const len = binary.length
    const bytes = new Uint8Array(len)
    for (let i = 0; i < len; i++) {
        bytes[i] = binary.charCodeAt(i)
    }
    return bytes
}

async function blobToBase64Payload(blob) {
    let buffer
    if (typeof blob.arrayBuffer === 'function') {
        buffer = await blob.arrayBuffer()
    } else if (typeof FileReader !== 'undefined') {
        buffer = await new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result)
            reader.onerror = () => reject(reader.error || new Error('FileReader failed'))
            reader.readAsArrayBuffer(blob)
        })
    } else {
        throw new Error('Cannot serialize Blob in this environment')
    }
    return {
        type: blob.type || 'application/octet-stream',
        base64: uint8ToBase64(new Uint8Array(buffer)),
    }
}

function bytesToBlob(base64, type) {
    const bytes = base64ToUint8(base64 || '')
    if (typeof Blob !== 'undefined') {
        return new Blob([bytes], { type: type || 'application/octet-stream' })
    }
    return bytes
}

function generateBlobFileName() {
    blobFileCounter += 1
    const rand = Math.random().toString(36).slice(2, 10)
    return `blob_${Date.now()}_${blobFileCounter}_${rand}.bin`
}

/**
 * 將紀錄序列化為 JSON 字串。
 * 若提供支援 writeFileBlob 的原生插件，會將 Blob 存為 App 內部檔案（避開 Android 2 MB CursorWindow 上限）；
 * 否則退回內嵌 Base64 標記物件。
 */
export async function serializeRecord(record, plugin = null, createdBlobFiles = null) {
    if (!record || typeof record !== 'object') {
        return JSON.stringify(record)
    }
    let hasBlob = false
    for (const val of Object.values(record)) {
        if (isBlobLike(val)) {
            hasBlob = true
            break
        }
    }
    if (!hasBlob) {
        return JSON.stringify(record)
    }
    const useExternalFiles = plugin && typeof plugin.writeFileBlob === 'function'
    const clone = {}
    for (const [k, v] of Object.entries(record)) {
        if (isBlobLike(v)) {
            const { type, base64 } = await blobToBase64Payload(v)
            if (useExternalFiles) {
                const fileName = generateBlobFileName()
                await plugin.writeFileBlob({ fileName, base64 })
                if (Array.isArray(createdBlobFiles)) {
                    createdBlobFiles.push(fileName)
                }
                clone[k] = {
                    [BLOB_FILE_MARKER]: true,
                    type,
                    fileName,
                }
            } else {
                clone[k] = {
                    [BLOB_INLINE_MARKER]: true,
                    type,
                    base64,
                }
            }
        } else {
            clone[k] = v
        }
    }
    return JSON.stringify(clone)
}

/**
 * 將資料庫列反序列化為 JS 物件（同步版本，適用內嵌 Base64 Blob 或無 Blob 之資料列）
 */
export function deserializeRow(storeName, row) {
    if (!row) return undefined
    const schema = STORE_SCHEMAS[storeName]
    const parsed = JSON.parse(row.json)
    if (parsed && typeof parsed === 'object') {
        if (row.pk !== undefined && row.pk !== null) {
            parsed[schema.keyPath] = schema.pkType === 'INTEGER' ? Number(row.pk) : row.pk
        }
        for (const [k, v] of Object.entries(parsed)) {
            if (v && typeof v === 'object' && v[BLOB_INLINE_MARKER] === true) {
                parsed[k] = bytesToBlob(v.base64, v.type)
            }
        }
    }
    return parsed
}

/**
 * 非同步反序列化資料列（支援從原生檔案目錄讀回超過 2 MB 的大 Blob）
 */
async function deserializeRowAsync(storeName, row, plugin) {
    const parsed = deserializeRow(storeName, row)
    if (!parsed || typeof parsed !== 'object') return parsed
    if (plugin && typeof plugin.readFileBlob === 'function') {
        for (const [k, v] of Object.entries(parsed)) {
            if (v && typeof v === 'object' && v[BLOB_FILE_MARKER] === true) {
                const res = await plugin.readFileBlob({ fileName: v.fileName })
                parsed[k] = bytesToBlob(res && res.exists ? res.base64 : '', v.type)
            }
        }
    }
    return parsed
}

function collectBlobFileNames(jsonStr) {
    const names = []
    if (!jsonStr || jsonStr.indexOf(BLOB_FILE_MARKER) === -1) return names
    try {
        const parsed = JSON.parse(jsonStr)
        if (parsed && typeof parsed === 'object') {
            for (const v of Object.values(parsed)) {
                if (v && typeof v === 'object' && v[BLOB_FILE_MARKER] === true && v.fileName) {
                    names.push(v.fileName)
                }
            }
        }
    } catch {
        // ignore malformed json
    }
    return names
}

/**
 * 將 IDBKeyRange 或純值轉為 SQL WHERE 子句與綁定參數
 */
export function buildKeyRangeClause(columnName, query) {
    if (query === undefined || query === null) {
        return { clause: '', params: [] }
    }
    const isRange =
        (typeof IDBKeyRange === 'function' && query instanceof IDBKeyRange) ||
        (typeof query === 'object' &&
            ('lower' in query || 'upper' in query || 'lowerOpen' in query || 'upperOpen' in query))

    if (!isRange) {
        return {
            clause: `${columnName} = ?`,
            params: [normalizeSqlParam(query)],
        }
    }

    const parts = []
    const params = []
    if (query.lower !== undefined && query.lower !== null) {
        parts.push(`${columnName} ${query.lowerOpen ? '>' : '>='} ?`)
        params.push(normalizeSqlParam(query.lower))
    }
    if (query.upper !== undefined && query.upper !== null) {
        parts.push(`${columnName} ${query.upperOpen ? '<' : '<='} ?`)
        params.push(normalizeSqlParam(query.upper))
    }
    return {
        clause: parts.join(' AND '),
        params,
    }
}

/**
 * 產生全部 14 張表與索引的建表 DDL（相容 SQLite 3.8+ / Android API 23+）
 */
export function buildSchemaStatements() {
    const statements = []
    for (const [storeName, schema] of Object.entries(STORE_SCHEMAS)) {
        const tbl = tableNameFor(storeName)
        const pkDef = schema.autoIncrement
            ? 'pk INTEGER PRIMARY KEY AUTOINCREMENT'
            : `pk ${schema.pkType} PRIMARY KEY`
        const idxCols = schema.indexes.map(idx => `${indexColFor(idx.name)} ${idx.sqlType}`)
        const allCols = [pkDef, ...idxCols, 'json TEXT NOT NULL']
        statements.push({
            sql: `CREATE TABLE IF NOT EXISTS "${tbl}" (${allCols.join(', ')})`,
            params: [],
        })
        for (const idx of schema.indexes) {
            const col = indexColFor(idx.name)
            const idxName = `ix_${storeName}_${idx.name}`
            const uniqueKw = idx.unique ? 'UNIQUE ' : ''
            statements.push({
                sql: `CREATE ${uniqueKw}INDEX IF NOT EXISTS "${idxName}" ON "${tbl}" ("${col}")`,
                params: [],
            })
        }
    }
    return statements
}

/**
 * 攔截關鍵 localStorage 鍵值的 setItem / removeItem / clear，即時同步寫入或刪除 SQLite _kv_backup。
 * 注意：真實瀏覽器與 Android WebView 的 window.localStorage 是 WebIDL Storage 實例，
 * 直接對實例賦值 `storage.setItem = fn` 會觸發 named property setter 汙染 localStorage 而無法攔截；
 * 必須改為 patch Storage.prototype 並以 `this === storage` 限定目標實例。
 */
export function installCriticalLocalStorageMirror(
    adapter,
    storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
    if (!storage || !adapter) return () => {}

    const proto = Object.getPrototypeOf(storage)
    const isWebStorage =
        (typeof Storage !== 'undefined' && storage instanceof Storage) ||
        (proto &&
            proto !== Object.prototype &&
            typeof proto.setItem === 'function' &&
            typeof proto.removeItem === 'function')

    if (isWebStorage) {
        let registry = proto[LS_PROTO_MIRROR_SYMBOL]
        if (!registry) {
            const origSetItem = proto.setItem
            const origRemoveItem = proto.removeItem
            const origClear = typeof proto.clear === 'function' ? proto.clear : null
            const instances = new Map()

            proto.setItem = function patchedStorageSetItem(key, value) {
                origSetItem.call(this, key, value)
                const entry = instances.get(this)
                if (entry && entry.adapter && CRITICAL_KEY_SET.has(String(key))) {
                    entry.adapter
                        .backupLocalStorageKey(String(key), String(value))
                        .catch(() => {})
                }
            }

            proto.removeItem = function patchedStorageRemoveItem(key) {
                origRemoveItem.call(this, key)
                const entry = instances.get(this)
                if (entry && entry.adapter && CRITICAL_KEY_SET.has(String(key))) {
                    entry.adapter
                        .backupLocalStorageKey(String(key), null)
                        .catch(() => {})
                }
            }

            if (origClear) {
                proto.clear = function patchedStorageClear() {
                    origClear.call(this)
                    const entry = instances.get(this)
                    if (entry && entry.adapter) {
                        for (const k of CRITICAL_LOCAL_STORAGE_KEYS) {
                            entry.adapter.backupLocalStorageKey(k, null).catch(() => {})
                        }
                    }
                }
            }

            registry = {
                origSetItem,
                origRemoveItem,
                origClear,
                instances,
            }
            Object.defineProperty(proto, LS_PROTO_MIRROR_SYMBOL, {
                value: registry,
                configurable: true,
                enumerable: false,
            })
        }

        const existing = registry.instances.get(storage)
        if (existing) {
            existing.adapter = adapter
            return existing.uninstall
        }

        const entry = { adapter }
        const uninstall = () => {
            registry.instances.delete(storage)
            if (registry.instances.size === 0 && proto[LS_PROTO_MIRROR_SYMBOL] === registry) {
                proto.setItem = registry.origSetItem
                proto.removeItem = registry.origRemoveItem
                if (registry.origClear) {
                    proto.clear = registry.origClear
                }
                delete proto[LS_PROTO_MIRROR_SYMBOL]
            }
        }
        entry.uninstall = uninstall
        registry.instances.set(storage, entry)
        return uninstall
    }

    // 純 JS 物件替身（單元測試 mockStorage）
    if (storage[LS_MIRROR_SYMBOL]) {
        storage[LS_MIRROR_SYMBOL].adapter = adapter
        return storage[LS_MIRROR_SYMBOL].uninstall
    }

    const origSetItem = storage.setItem.bind(storage)
    const origRemoveItem = storage.removeItem.bind(storage)
    const origClear = typeof storage.clear === 'function' ? storage.clear.bind(storage) : null
    const state = { adapter }

    storage.setItem = function patchedSetItem(key, value) {
        origSetItem(key, value)
        if (CRITICAL_KEY_SET.has(String(key)) && state.adapter) {
            state.adapter.backupLocalStorageKey(String(key), String(value)).catch(() => {})
        }
    }

    storage.removeItem = function patchedRemoveItem(key) {
        origRemoveItem(key)
        if (CRITICAL_KEY_SET.has(String(key)) && state.adapter) {
            state.adapter.backupLocalStorageKey(String(key), null).catch(() => {})
        }
    }

    if (origClear) {
        storage.clear = function patchedClear() {
            origClear()
            if (state.adapter) {
                for (const k of CRITICAL_LOCAL_STORAGE_KEYS) {
                    state.adapter.backupLocalStorageKey(k, null).catch(() => {})
                }
            }
        }
    }

    const uninstall = () => {
        storage.setItem = origSetItem
        storage.removeItem = origRemoveItem
        if (origClear) {
            storage.clear = origClear
        }
        delete storage[LS_MIRROR_SYMBOL]
    }
    state.uninstall = uninstall
    Object.defineProperty(storage, LS_MIRROR_SYMBOL, {
        value: state,
        configurable: true,
        enumerable: false,
    })
    return uninstall
}

/**
 * 核心轉接類別：提供與 idb 相同之非同步 API 與 ACID 交易語意
 */
export class NativeSqliteIdbAdapter {
    /**
     * @param {Object} plugin - Capacitor NativeSqlite 插件（open/close/run/query/executeBatch + 選配 begin/commit/rollbackTransaction、write/read/deleteFileBlob）
     * @param {Object} [options]
     * @param {string} [options.name='EasyAccountingDB']
     * @param {number} [options.version=15]
     */
    constructor(plugin, options = {}) {
        this._plugin = plugin
        this.name = options.name || 'EasyAccountingDB'
        this.version = options.version || 15
        this.objectStoreNames = makeNameList(Object.keys(STORE_SCHEMAS))
        this._closed = false
        // 統一交易／讀寫互斥佇列：確保跨交易不交錯、讀寫依序看到前序非同步寫入（含 Blob）
        this._txQueue = Promise.resolve()
    }

    async init() {
        await this._plugin.open({ dbName: this.name })
        const ddl = buildSchemaStatements()
        await this._plugin.executeBatch({ statements: ddl })
        await this.setMeta('schema_version', String(this.version))
        return this
    }

    async close() {
        if (this._closed) return
        this._closed = true
        await this._txQueue.catch(() => undefined)
        if (typeof this._plugin.close === 'function') {
            await this._plugin.close()
        }
    }

    /** 取得獨佔存取權，呼叫端必須在 finally 呼叫回傳的 release() */
    _acquireLock() {
        let release
        const nextGate = new Promise(resolve => {
            release = resolve
        })
        const prev = this._txQueue
        this._txQueue = prev.then(() => nextGate)
        return prev.then(() => release)
    }

    /** 以獨佔鎖執行單一操作 */
    async _withLock(fn) {
        const release = await this._acquireLock()
        try {
            return await fn()
        } finally {
            release()
        }
    }

    async getMeta(key) {
        return this._withLock(async () => {
            const { rows } = await this._plugin.query({
                sql: 'SELECT value FROM _meta WHERE key = ?',
                params: [String(key)],
            })
            return rows && rows.length > 0 ? rows[0].value : null
        })
    }

    async setMeta(key, value) {
        return this._withLock(async () => {
            await this._plugin.run({
                sql: 'INSERT OR REPLACE INTO _meta (key, value) VALUES (?, ?)',
                params: [String(key), String(value)],
            })
        })
    }

    // ─────────────────────── Internal Unlocked Primitives ───────────────────────

    async _getRaw(storeName, key) {
        if (key === undefined || key === null) return undefined
        const tbl = tableNameFor(storeName)
        const { rows } = await this._plugin.query({
            sql: `SELECT pk, json FROM "${tbl}" WHERE pk = ? LIMIT 1`,
            params: [normalizeSqlParam(key)],
        })
        if (!rows || rows.length === 0) return undefined
        return await deserializeRowAsync(storeName, rows[0], this._plugin)
    }

    async _getAllRaw(storeName, query) {
        const tbl = tableNameFor(storeName)
        const { clause, params } = buildKeyRangeClause('pk', query)
        const whereSql = clause ? `WHERE ${clause}` : ''
        const { rows } = await this._plugin.query({
            sql: `SELECT pk, json FROM "${tbl}" ${whereSql} ORDER BY pk ASC`,
            params,
        })
        const out = []
        for (const row of rows || []) {
            out.push(await deserializeRowAsync(storeName, row, this._plugin))
        }
        return out
    }

    async _getAllFromIndexRaw(storeName, indexName, query) {
        const schema = STORE_SCHEMAS[storeName]
        if (!schema) throw new Error(`Unknown object store: ${storeName}`)
        const idxDef = schema.indexes.find(i => i.name === indexName)
        if (!idxDef) throw new Error(`Unknown index "${indexName}" on store "${storeName}"`)

        const tbl = tableNameFor(storeName)
        const col = indexColFor(indexName)
        const { clause, params } = buildKeyRangeClause(`"${col}"`, query)
        const whereSql = clause ? `WHERE ${clause}` : `WHERE "${col}" IS NOT NULL`
        const { rows } = await this._plugin.query({
            sql: `SELECT pk, json FROM "${tbl}" ${whereSql} ORDER BY "${col}" ASC, pk ASC`,
            params,
        })
        const out = []
        for (const row of rows || []) {
            out.push(await deserializeRowAsync(storeName, row, this._plugin))
        }
        return out
    }

    async _getFromIndexRaw(storeName, indexName, query) {
        if (query === undefined || query === null) return undefined
        const schema = STORE_SCHEMAS[storeName]
        if (!schema) throw new Error(`Unknown object store: ${storeName}`)
        const idxDef = schema.indexes.find(i => i.name === indexName)
        if (!idxDef) throw new Error(`Unknown index "${indexName}" on store "${storeName}"`)

        const tbl = tableNameFor(storeName)
        const col = indexColFor(indexName)
        const { clause, params } = buildKeyRangeClause(`"${col}"`, query)
        const whereSql = clause ? `WHERE ${clause}` : `WHERE "${col}" IS NOT NULL`
        const { rows } = await this._plugin.query({
            sql: `SELECT pk, json FROM "${tbl}" ${whereSql} ORDER BY "${col}" ASC, pk ASC LIMIT 1`,
            params,
        })
        if (!rows || rows.length === 0) return undefined
        return await deserializeRowAsync(storeName, rows[0], this._plugin)
    }

    async _countRaw(storeName, query) {
        const tbl = tableNameFor(storeName)
        const { clause, params } = buildKeyRangeClause('pk', query)
        const whereSql = clause ? `WHERE ${clause}` : ''
        const { rows } = await this._plugin.query({
            sql: `SELECT COUNT(*) AS cnt FROM "${tbl}" ${whereSql}`,
            params,
        })
        return rows && rows[0] ? Number(rows[0].cnt) : 0
    }

    async _collectBlobFilesForQuery(tbl, whereSql, params) {
        if (!this._plugin || typeof this._plugin.deleteFileBlob !== 'function') return []
        const { rows } = await this._plugin.query({
            sql: `SELECT json FROM "${tbl}" ${whereSql}`,
            params,
        })
        const names = []
        for (const row of rows || []) {
            names.push(...collectBlobFileNames(row.json))
        }
        return names
    }

    async _deleteBlobFilesBestEffort(fileNames) {
        if (
            !this._plugin ||
            typeof this._plugin.deleteFileBlob !== 'function' ||
            !Array.isArray(fileNames) ||
            fileNames.length === 0
        ) {
            return
        }
        const unique = new Set(fileNames.filter(Boolean))
        for (const fn of unique) {
            await this._plugin.deleteFileBlob({ fileName: fn }).catch(() => {})
        }
    }

    async _writeRecordRaw(storeName, value, mode, txCtx = null) {
        const schema = STORE_SCHEMAS[storeName]
        const tbl = tableNameFor(storeName)
        const pkVal = value && typeof value === 'object' ? value[schema.keyPath] : undefined
        const hasExplicitPk = pkVal !== undefined && pkVal !== null

        if (!schema.autoIncrement && !hasExplicitPk) {
            throw new Error(`Missing keyPath "${schema.keyPath}" for store "${storeName}"`)
        }

        // 先查既有列（若為 put 且具主鍵），同時取得既有外部附件檔名以便提交後回收
        let existingRow = null
        let normPk = null
        if (mode === 'put' && hasExplicitPk) {
            normPk = normalizeSqlParam(pkVal)
            const { rows: existing } = await this._plugin.query({
                sql: `SELECT json FROM "${tbl}" WHERE pk = ? LIMIT 1`,
                params: [normPk],
            })
            if (existing && existing.length > 0) {
                existingRow = existing[0]
            }
        }

        const newlyCreatedBlobs = []
        let json
        try {
            json = await serializeRecord(value, this._plugin, newlyCreatedBlobs)
        } catch (serErr) {
            await this._deleteBlobFilesBestEffort(newlyCreatedBlobs)
            throw serErr
        }

        const oldBlobFiles = existingRow ? collectBlobFileNames(existingRow.json) : []

        // put() 絕不使用 INSERT OR REPLACE，避免因 UNIQUE idx_uuid 衝突而靜默刪除其他主鍵的舊列；
        // 改以「先查 pk 是否存在 → UPDATE 或 INSERT」，100% 相容 Android API 23 (SQLite 3.8+)
        try {
            if (existingRow) {
                const setClauses = []
                const params = []
                for (const idx of schema.indexes) {
                    setClauses.push(`"${indexColFor(idx.name)}" = ?`)
                    params.push(normalizeIndexParam(idx, value ? value[idx.keyPath] : null))
                }
                setClauses.push('json = ?')
                params.push(json)
                params.push(normPk)
                await this._plugin.run({
                    sql: `UPDATE "${tbl}" SET ${setClauses.join(', ')} WHERE pk = ?`,
                    params,
                })
                if (txCtx) {
                    txCtx.createdBlobFiles.push(...newlyCreatedBlobs)
                    txCtx.pendingBlobDeletes.push(...oldBlobFiles)
                } else {
                    await this._deleteBlobFilesBestEffort(oldBlobFiles)
                }
                return schema.pkType === 'INTEGER' ? Number(pkVal) : pkVal
            }

            const cols = []
            const placeholders = []
            const params = []

            if (hasExplicitPk) {
                cols.push('pk')
                placeholders.push('?')
                params.push(normalizeSqlParam(pkVal))
            }

            for (const idx of schema.indexes) {
                cols.push(`"${indexColFor(idx.name)}"`)
                placeholders.push('?')
                params.push(normalizeIndexParam(idx, value ? value[idx.keyPath] : null))
            }

            cols.push('json')
            placeholders.push('?')
            params.push(json)

            const sql = `INSERT INTO "${tbl}" (${cols.join(', ')}) VALUES (${placeholders.join(', ')})`
            const res = await this._plugin.run({ sql, params })

            if (txCtx) {
                txCtx.createdBlobFiles.push(...newlyCreatedBlobs)
            }

            if (hasExplicitPk) {
                return schema.pkType === 'INTEGER' ? Number(pkVal) : pkVal
            }
            return Number(res.lastInsertRowId)
        } catch (sqlErr) {
            await this._deleteBlobFilesBestEffort(newlyCreatedBlobs)
            throw sqlErr
        }
    }

    async _deleteRaw(storeName, key, txCtx = null) {
        if (key === undefined || key === null) return
        const tbl = tableNameFor(storeName)
        const normKey = normalizeSqlParam(key)
        const blobFiles =
            storeName === 'files'
                ? await this._collectBlobFilesForQuery(tbl, 'WHERE pk = ?', [normKey])
                : []
        await this._plugin.run({
            sql: `DELETE FROM "${tbl}" WHERE pk = ?`,
            params: [normKey],
        })
        if (blobFiles.length > 0) {
            if (txCtx) {
                txCtx.pendingBlobDeletes.push(...blobFiles)
            } else {
                await this._deleteBlobFilesBestEffort(blobFiles)
            }
        }
    }

    async _clearRaw(storeName, txCtx = null) {
        const tbl = tableNameFor(storeName)
        const blobFiles =
            storeName === 'files'
                ? await this._collectBlobFilesForQuery(tbl, '', [])
                : []
        await this._plugin.run({
            sql: `DELETE FROM "${tbl}"`,
            params: [],
        })
        if (blobFiles.length > 0) {
            if (txCtx) {
                txCtx.pendingBlobDeletes.push(...blobFiles)
            } else {
                await this._deleteBlobFilesBestEffort(blobFiles)
            }
        }
    }

    // ─────────────────────── Direct DB Methods (idb parity) ───────────────────────

    async get(storeName, key) {
        return this._withLock(() => this._getRaw(storeName, key))
    }

    async getAll(storeName, query) {
        return this._withLock(() => this._getAllRaw(storeName, query))
    }

    async getFromIndex(storeName, indexName, query) {
        return this._withLock(() => this._getFromIndexRaw(storeName, indexName, query))
    }

    async getAllFromIndex(storeName, indexName, query) {
        return this._withLock(() => this._getAllFromIndexRaw(storeName, indexName, query))
    }

    async count(storeName, query) {
        return this._withLock(() => this._countRaw(storeName, query))
    }

    async put(storeName, value) {
        return this._withLock(() => this._writeRecordRaw(storeName, value, 'put'))
    }

    async add(storeName, value) {
        return this._withLock(() => this._writeRecordRaw(storeName, value, 'add'))
    }

    async delete(storeName, key) {
        return this._withLock(() => this._deleteRaw(storeName, key))
    }

    async clear(storeName) {
        return this._withLock(() => this._clearRaw(storeName))
    }

    // ─────────────────────── ACID Transaction & Cursor Emulation ───────────────────────

    transaction(storeNames, mode = 'readonly') {
        const allowedStores = Array.isArray(storeNames) ? storeNames : [storeNames]
        for (const name of allowedStores) {
            if (!STORE_SCHEMAS[name]) {
                throw new Error(`Unknown object store in transaction: ${name}`)
            }
        }

        const isReadWrite = mode === 'readwrite'
        const hasNativeTx =
            isReadWrite &&
            typeof this._plugin.beginTransaction === 'function' &&
            typeof this._plugin.commitTransaction === 'function' &&
            typeof this._plugin.rollbackTransaction === 'function'

        let txError = null
        let aborted = false
        let ready = false
        let finalized = false
        let activeOps = 0
        let drainToken = 0
        let releaseLock = null
        let nativeTxStarted = false
        const txCtx = {
            createdBlobFiles: [],
            pendingBlobDeletes: [],
        }

        let resolveDone
        let rejectDone
        const donePromise = new Promise((resolve, reject) => {
            resolveDone = resolve
            rejectDone = reject
        })
        // 避免呼叫端只 catch 單一 store 操作而未 await tx.done 時產生 UnhandledRejection
        donePromise.catch(() => undefined)

        const finishTx = async () => {
            if (finalized) return
            finalized = true
            let committed = false
            try {
                if (nativeTxStarted) {
                    if (txError || aborted) {
                        await this._plugin.rollbackTransaction()
                    } else {
                        await this._plugin.commitTransaction()
                        committed = true
                    }
                    nativeTxStarted = false
                } else if (!txError && !aborted) {
                    committed = true
                }
            } catch (commitErr) {
                if (!txError) txError = commitErr
                committed = false
            } finally {
                try {
                    if (committed) {
                        await this._deleteBlobFilesBestEffort(txCtx.pendingBlobDeletes)
                    } else {
                        await this._deleteBlobFilesBestEffort(txCtx.createdBlobFiles)
                    }
                } catch {
                    // ignore blob cleanup failure
                }
                if (releaseLock) {
                    const r = releaseLock
                    releaseLock = null
                    r()
                }
            }
            if (txError) {
                rejectDone(txError)
            } else {
                resolveDone(undefined)
            }
        }

        const scheduleDrainCheck = () => {
            if (!ready || finalized) return
            const token = ++drainToken
            // 6 個微任務跳躍：保留足夠時間讓多層 async helper（如 cursor.continue()、get→put）
            // 排入下一個操作；搭配單調遞增 drainToken，確保新操作會作廢舊的排程檢查
            Promise.resolve()
                .then(() => Promise.resolve())
                .then(() => Promise.resolve())
                .then(() => Promise.resolve())
                .then(() => Promise.resolve())
                .then(() => Promise.resolve())
                .then(() => {
                    if (ready && !finalized && activeOps === 0 && token === drainToken) {
                        finishTx()
                    }
                })
        }

        // 取得交易級互斥鎖，並針對 readwrite 啟動原生 SQLite BEGIN TRANSACTION；
        // 在 ready 之前絕不允許 finishTx() 搶跑，避免排隊中呼叫 tx.abort() 導致鎖永久洩漏或殘留交易
        const readyPromise = (async () => {
            releaseLock = await this._acquireLock()
            if (aborted) {
                ready = true
                await finishTx()
                return
            }
            if (hasNativeTx) {
                await this._plugin.beginTransaction()
                nativeTxStarted = true
                if (aborted) {
                    ready = true
                    await finishTx()
                    return
                }
            }
            ready = true
            if (activeOps === 0) {
                scheduleDrainCheck()
            }
        })().catch(err => {
            if (!txError) txError = err
            ready = true
            finishTx()
            throw err
        })

        // 序列化同一交易內部的每一筆操作，避免交錯與游標競態
        let opChain = readyPromise

        const runInTx = (fn, { requireWrite = false } = {}) => {
            if (finalized) {
                return Promise.reject(new Error('Transaction has already finished'))
            }
            if (aborted) {
                return Promise.reject(txError || createAbortError())
            }
            if (requireWrite && !isReadWrite) {
                const err = new Error('Cannot write in a readonly transaction')
                if (!txError) txError = err
                aborted = true
                if (ready && activeOps === 0) {
                    scheduleDrainCheck()
                }
                return Promise.reject(err)
            }

            activeOps += 1
            drainToken += 1
            const opPromise = opChain
                .then(async () => {
                    if (aborted) {
                        throw txError || createAbortError()
                    }
                    return await fn()
                })
                .catch(err => {
                    if (!txError) txError = err
                    aborted = true
                    throw err
                })
                .finally(() => {
                    activeOps -= 1
                    if (activeOps === 0) {
                        scheduleDrainCheck()
                    }
                })

            opChain = opPromise.catch(() => undefined)
            return opPromise
        }

        const buildCursorQueryOrder = direction => {
            const isPrev = direction === 'prev' || direction === 'prevunique'
            const isUnique = direction === 'nextunique' || direction === 'prevunique'
            const dirSql = isPrev ? 'DESC' : 'ASC'
            return { dirSql, isUnique }
        }

        const createCursorFromRows = (storeName, rows, keyExtractor, isUnique) => {
            const filteredRows = []
            const seenKeys = new Set()
            const schema = STORE_SCHEMAS[storeName]

            for (const row of rows) {
                const primaryKey = schema.pkType === 'INTEGER' ? Number(row.pk) : row.pk
                const value = row._decoded
                const key = keyExtractor ? keyExtractor(value, primaryKey) : primaryKey
                if (isUnique) {
                    const uniqKey = typeof key === 'object' ? JSON.stringify(key) : `${typeof key}:${key}`
                    if (seenKeys.has(uniqKey)) continue
                    seenKeys.add(uniqKey)
                }
                filteredRows.push({ primaryKey, value, key })
            }

            const buildCursorAt = pos => {
                if (pos >= filteredRows.length) return null
                const entry = filteredRows[pos]
                return {
                    key: entry.key,
                    primaryKey: entry.primaryKey,
                    value: entry.value,
                    continue: () => runInTx(async () => buildCursorAt(pos + 1)),
                    delete: () =>
                        runInTx(() => this._deleteRaw(storeName, entry.primaryKey, txCtx), {
                            requireWrite: true,
                        }),
                    update: newValue =>
                        runInTx(
                            () => {
                                const merged =
                                    newValue && typeof newValue === 'object'
                                        ? { ...newValue, [schema.keyPath]: entry.primaryKey }
                                        : newValue
                                return this._writeRecordRaw(storeName, merged, 'put', txCtx)
                            },
                            { requireWrite: true }
                        ),
                }
            }
            return buildCursorAt(0)
        }

        const createStoreHandle = storeName => {
            if (!allowedStores.includes(storeName)) {
                throw new Error(`Store "${storeName}" is not part of this transaction`)
            }
            const schema = STORE_SCHEMAS[storeName]
            const indexNames = makeNameList(schema.indexes.map(i => i.name))

            return {
                name: storeName,
                keyPath: schema.keyPath,
                autoIncrement: schema.autoIncrement,
                indexNames,
                get: key => runInTx(() => this._getRaw(storeName, key)),
                getAll: query => runInTx(() => this._getAllRaw(storeName, query)),
                put: value =>
                    runInTx(() => this._writeRecordRaw(storeName, value, 'put', txCtx), {
                        requireWrite: true,
                    }),
                add: value =>
                    runInTx(() => this._writeRecordRaw(storeName, value, 'add', txCtx), {
                        requireWrite: true,
                    }),
                delete: key =>
                    runInTx(() => this._deleteRaw(storeName, key, txCtx), {
                        requireWrite: true,
                    }),
                clear: () =>
                    runInTx(() => this._clearRaw(storeName, txCtx), {
                        requireWrite: true,
                    }),
                count: query => runInTx(() => this._countRaw(storeName, query)),
                openCursor: (query, direction = 'next') =>
                    runInTx(async () => {
                        const tbl = tableNameFor(storeName)
                        const { clause, params } = buildKeyRangeClause('pk', query)
                        const whereSql = clause ? `WHERE ${clause}` : ''
                        const { dirSql, isUnique } = buildCursorQueryOrder(direction)
                        const { rows } = await this._plugin.query({
                            sql: `SELECT pk, json FROM "${tbl}" ${whereSql} ORDER BY pk ${dirSql}`,
                            params,
                        })
                        const decoded = []
                        for (const row of rows || []) {
                            decoded.push({
                                ...row,
                                _decoded: await deserializeRowAsync(storeName, row, this._plugin),
                            })
                        }
                        return createCursorFromRows(storeName, decoded, null, isUnique)
                    }),
                index: indexName => {
                    const idxDef = schema.indexes.find(i => i.name === indexName)
                    if (!idxDef) {
                        throw new Error(`Unknown index "${indexName}" on store "${storeName}"`)
                    }
                    return {
                        name: indexName,
                        keyPath: idxDef.keyPath,
                        get: query => runInTx(() => this._getFromIndexRaw(storeName, indexName, query)),
                        getAll: query =>
                            runInTx(() => this._getAllFromIndexRaw(storeName, indexName, query)),
                        openCursor: (query, direction = 'next') =>
                            runInTx(async () => {
                                const tbl = tableNameFor(storeName)
                                const col = indexColFor(indexName)
                                const { clause, params } = buildKeyRangeClause(`"${col}"`, query)
                                const whereSql = clause ? `WHERE ${clause}` : `WHERE "${col}" IS NOT NULL`
                                const { dirSql, isUnique } = buildCursorQueryOrder(direction)
                                const { rows } = await this._plugin.query({
                                    sql: `SELECT pk, json FROM "${tbl}" ${whereSql} ORDER BY "${col}" ${dirSql}, pk ${dirSql}`,
                                    params,
                                })
                                const decoded = []
                                for (const row of rows || []) {
                                    decoded.push({
                                        ...row,
                                        _decoded: await deserializeRowAsync(storeName, row, this._plugin),
                                    })
                                }
                                return createCursorFromRows(
                                    storeName,
                                    decoded,
                                    val => (val ? val[idxDef.keyPath] : undefined),
                                    isUnique
                                )
                            }),
                    }
                },
            }
        }

        const storeCache = new Map()
        const getStoreHandle = name => {
            if (!storeCache.has(name)) {
                storeCache.set(name, createStoreHandle(name))
            }
            return storeCache.get(name)
        }

        const tx = {
            mode,
            objectStoreNames: makeNameList(allowedStores),
            objectStore: name => getStoreHandle(name),
            abort: () => {
                if (aborted) return
                aborted = true
                if (!txError) txError = createAbortError()
                if (ready && activeOps === 0) {
                    scheduleDrainCheck()
                }
            },
            done: donePromise,
        }

        if (allowedStores.length === 1) {
            tx.store = getStoreHandle(allowedStores[0])
        }

        return tx
    }

    // ─────────────────────── Critical localStorage Backup / Restore ───────────────────────

    /**
     * 啟動時若 Android WebView 清除過 localStorage，從 SQLite _kv_backup 自動還原關鍵設定；
     * 若 localStorage 已有值，則同步鏡像進 SQLite 作為備份。
     */
    async syncCriticalLocalStorage(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
        if (!storage) return { restored: [], backedUp: [] }
        return this._withLock(async () => {
            const restored = []
            const backedUp = []

            const { rows } = await this._plugin.query({
                sql: 'SELECT key, value FROM _kv_backup',
                params: [],
            })
            const backupMap = new Map((rows || []).map(r => [r.key, r.value]))
            const statements = []
            const now = Date.now()

            for (const key of CRITICAL_LOCAL_STORAGE_KEYS) {
                const currentVal = storage.getItem(key)
                if (currentVal !== null && currentVal !== undefined) {
                    if (backupMap.get(key) !== currentVal) {
                        statements.push({
                            sql: 'INSERT OR REPLACE INTO _kv_backup (key, value, updated_at) VALUES (?, ?, ?)',
                            params: [key, currentVal, now],
                        })
                        backedUp.push(key)
                    }
                } else if (backupMap.has(key)) {
                    storage.setItem(key, backupMap.get(key))
                    restored.push(key)
                }
            }

            if (statements.length > 0) {
                await this._plugin.executeBatch({ statements })
            }
            return { restored, backedUp }
        })
    }

    async backupLocalStorageKey(key, value) {
        return this._withLock(async () => {
            if (value === null || value === undefined) {
                await this._plugin.run({
                    sql: 'DELETE FROM _kv_backup WHERE key = ?',
                    params: [String(key)],
                })
                return
            }
            await this._plugin.run({
                sql: 'INSERT OR REPLACE INTO _kv_backup (key, value, updated_at) VALUES (?, ?, ?)',
                params: [String(key), String(value), Date.now()],
            })
        })
    }

    /**
     * 清除 SQLite _kv_backup 備份（供 clearAllLocalData 等待落盤，避免非同步刪除尚未完成即重整復活舊鍵）
     * @param {string[]|null} [keys=null] - 欲清除的鍵；null 表示全表清空
     */
    async clearKvBackup(keys = null) {
        return this._withLock(async () => {
            if (Array.isArray(keys) && keys.length > 0) {
                const statements = keys.map(k => ({
                    sql: 'DELETE FROM _kv_backup WHERE key = ?',
                    params: [String(k)],
                }))
                await this._plugin.executeBatch({ statements })
                return
            }
            await this._plugin.run({
                sql: 'DELETE FROM _kv_backup',
                params: [],
            })
        })
    }

    // ─────────────────────── Crash-Safe Resumable IndexedDB -> SQLite Migration ───────────────────────

    /**
     * 既有 Android 測試版無痛遷移：
     * - 寫入前先標記 _meta.idb_migration_state = 'in_progress'，若中途閃退下次啟動會自動續傳重跑，
     *   不會被 _hasAnyStoreData() 誤判為已完成而放棄剩餘資料。
     * - 處理舊資料中重複或空字串 uuid，確保不因 UNIQUE 索引而靜默刪列。
     * - 遷移完成後保留原 IndexedDB 不刪除，作為安全回退備援。
     */
    async migrateFromIndexedDbIfNeeded(openIdbFn) {
        const state = await this.getMeta('idb_migration_state')
        const doneFlag = await this.getMeta('idb_migration_done')
        const needsRetry = state === 'in_progress' || state === 'retry_pending'
        if (state === 'done' || (doneFlag === '1' && !needsRetry)) {
            return { migrated: false, reason: 'already_done', counts: {} }
        }

        // 僅在「非中斷續傳／重試狀態」下檢查 SQLite 是否已有資料
        if (!needsRetry) {
            const hasSqliteData = await this._hasAnyStoreData()
            if (hasSqliteData) {
                await this.setMeta('idb_migration_state', 'done')
                await this.setMeta('idb_migration_done', '1')
                return { migrated: false, reason: 'sqlite_not_empty', counts: {} }
            }
        }

        if (typeof openIdbFn !== 'function') {
            await this.setMeta('idb_migration_state', 'done')
            await this.setMeta('idb_migration_done', '1')
            return { migrated: false, reason: 'no_idb_opener', counts: {} }
        }

        let idb
        try {
            idb = await openIdbFn()
        } catch (err) {
            console.warn('[NativeSqliteAdapter] 無法開啟舊 IndexedDB，保留下次啟動重試:', err)
            await this.setMeta('idb_migration_state', 'retry_pending')
            return { migrated: false, reason: 'idb_open_failed', counts: {} }
        }

        if (!idb) {
            await this.setMeta('idb_migration_state', 'done')
            await this.setMeta('idb_migration_done', '1')
            return { migrated: false, reason: 'no_idb_found', counts: {} }
        }

        try {
            // 在第一批寫入前先標記 in_progress，防止中途閃退後下次啟動誤跳過
            await this.setMeta('idb_migration_state', 'in_progress')

            const counts = {}
            let totalRows = 0
            const BATCH_SIZE = 500
            let batchStatements = []
            let batchCreatedBlobs = []

            const flushBatch = async () => {
                if (batchStatements.length === 0) return
                const chunk = batchStatements
                const created = batchCreatedBlobs
                batchStatements = []
                batchCreatedBlobs = []
                try {
                    await this._withLock(() => this._plugin.executeBatch({ statements: chunk }))
                } catch (batchErr) {
                    await this._deleteBlobFilesBestEffort(created)
                    throw batchErr
                }
            }

            // 若屬中斷後續傳，先記下先前尚未清理的舊 files 附件檔名，待 files 重寫成功後回收避免孤兒檔洩漏
            const staleFileBlobs = needsRetry
                ? await this._withLock(() =>
                      this._collectBlobFilesForQuery(tableNameFor('files'), '', [])
                  )
                : []
            let migratedFilesStore = false

            for (const [storeName, schema] of Object.entries(STORE_SCHEMAS)) {
                if (
                    idb.objectStoreNames &&
                    typeof idb.objectStoreNames.contains === 'function' &&
                    !idb.objectStoreNames.contains(storeName)
                ) {
                    continue
                }
                const items = await idb.getAll(storeName)
                if (!items || items.length === 0) continue

                const tbl = tableNameFor(storeName)
                counts[storeName] = items.length
                totalRows += items.length
                if (storeName === 'files') {
                    migratedFilesStore = true
                }

                // 追蹤各 UNIQUE 索引在本次遷移已見過的值，避免舊資料有髒重複 uuid 時被靜默刪列
                const seenUniqueByIndex = new Map()
                for (const idx of schema.indexes) {
                    if (idx.unique) seenUniqueByIndex.set(idx.name, new Set())
                }

                for (const item of items) {
                    const itemBlobs = []
                    let json
                    try {
                        json = await serializeRecord(item, this._plugin, itemBlobs)
                    } catch (serErr) {
                        await this._deleteBlobFilesBestEffort([...batchCreatedBlobs, ...itemBlobs])
                        throw serErr
                    }
                    batchCreatedBlobs.push(...itemBlobs)
                    const pkVal = item && typeof item === 'object' ? item[schema.keyPath] : undefined
                    const hasPk = pkVal !== undefined && pkVal !== null

                    const cols = []
                    const placeholders = []
                    const params = []

                    if (hasPk) {
                        cols.push('pk')
                        placeholders.push('?')
                        params.push(normalizeSqlParam(pkVal))
                    }
                    for (const idx of schema.indexes) {
                        cols.push(`"${indexColFor(idx.name)}"`)
                        placeholders.push('?')
                        let val = normalizeIndexParam(idx, item ? item[idx.keyPath] : null)
                        if (idx.unique && val !== null) {
                            const seen = seenUniqueByIndex.get(idx.name)
                            if (seen.has(val)) {
                                // 舊 IDB 含重複 UNIQUE 值時，保留完整 JSON 資料列、將重複列的索引欄置 NULL 避免互刪
                                val = null
                            } else {
                                seen.add(val)
                            }
                        }
                        params.push(val)
                    }
                    cols.push('json')
                    placeholders.push('?')
                    params.push(json)

                    batchStatements.push({
                        sql: `INSERT OR REPLACE INTO "${tbl}" (${cols.join(', ')}) VALUES (${placeholders.join(', ')})`,
                        params,
                    })

                    if (batchStatements.length >= BATCH_SIZE) {
                        await flushBatch()
                    }
                }
            }

            await flushBatch()

            if (migratedFilesStore && staleFileBlobs.length > 0) {
                await this._deleteBlobFilesBestEffort(staleFileBlobs)
            }

            await this.setMeta('idb_migration_state', 'done')
            await this.setMeta('idb_migration_done', '1')
            await this.setMeta('idb_migration_at', String(Date.now()))
            await this.setMeta('idb_migration_rows', String(totalRows))
            return {
                migrated: totalRows > 0,
                reason: totalRows > 0 ? 'migrated' : 'idb_empty',
                counts,
            }
        } finally {
            if (typeof idb.close === 'function') {
                try {
                    idb.close()
                } catch {
                    // ignore close error
                }
            }
        }
    }

    async _hasAnyStoreData() {
        return this._withLock(async () => {
            const coreStores = ['records', 'accounts', 'ledgers', 'settings']
            for (const storeName of coreStores) {
                const tbl = tableNameFor(storeName)
                const { rows } = await this._plugin.query({
                    sql: `SELECT 1 FROM "${tbl}" LIMIT 1`,
                    params: [],
                })
                if (rows && rows.length > 0) return true
            }
            return false
        })
    }
}

/**
 * 偵測目前是否為 Capacitor Android 原生環境
 */
export function isNativeAndroidPlatform() {
    return (
        typeof window !== 'undefined' &&
        Boolean(window.Capacitor) &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform() === true &&
        typeof window.Capacitor.getPlatform === 'function' &&
        window.Capacitor.getPlatform() === 'android'
    )
}

/**
 * 在 Capacitor Android 環境開啟原生 SQLite 轉接器
 */
export async function openNativeSqliteAdapter(dbName, dbVersion, options = {}) {
    let plugin = options.plugin
    if (!plugin) {
        const { registerPlugin } = await import('@capacitor/core')
        plugin = registerPlugin('NativeSqlite')
    }
    const adapter = new NativeSqliteIdbAdapter(plugin, {
        name: dbName,
        version: dbVersion,
    })
    await adapter.init()
    await adapter.syncCriticalLocalStorage()
    installCriticalLocalStorageMirror(adapter)
    if (options.openIdbForMigration) {
        adapter.lastMigrationResult = await adapter.migrateFromIndexedDbIfNeeded(
            options.openIdbForMigration
        )
    }
    return adapter
}
