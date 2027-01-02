/**
 * OcrService — 可插拔端側 CRNN 收據 OCR 推論與模型管理服務
 *
 * 專為搭配 `tools/receipt-ocr` 訓練之 CRNN（CNN + BiLSTM/GRU + CTC）模型設計，
 * 提供 Web PWA 與 Capacitor Android 統一對接介面：
 * 1. 純前端影像切行（Otsu 二值化＋水平投影切行，並支援 registerLineDetector 抽換為 DBNet 等偵測器）
 * 2. CRNN 輸入張量前處理（等比縮放、寬度倍數對齊、白底補邊、NCHW/NHWC 與 mean/std 標準化）
 * 3. CTC Greedy 解碼器（支援 TBC / BTC 輸出張量、可設定 blankIndex 與字表對齊模式、逐字信心度計算）
 * 4. 多後端推論抽象（ONNX Runtime Web / 本機 Python 開發伺服器 remote / Capacitor NativeOcr / 自訂 Adapter）
 * 5. 模型離線快取（Cache Storage + SHA-256 校驗 + 遠端 ETag 更新偵測）
 */

export const OCR_SCHEMA_VERSION = '1.0'
export const OCR_STORAGE_KEY = 'ocr_service_config_v1'
export const OCR_CACHE_NAME = 'jijun-ocr-models-v1'

/**
 * 預設 CRNN 模型規格（供 `ocr_manifest.json` 缺省欄位補齊）
 */
export const DEFAULT_OCR_MANIFEST = Object.freeze({
    schemaVersion: OCR_SCHEMA_VERSION,
    modelName: 'jijun-receipt-crnn',
    version: '0.0.0',
    format: 'onnx',
    modelUrl: '',
    charsetUrl: '',
    charset: null,
    sha256: '',
    inputName: 'input',
    outputName: 'logits',
    preprocess: {
        imgHeight: 32,
        minWidth: 32,
        maxWidth: 320,
        widthMultiple: 4,
        channels: 1,
        layout: 'NCHW',
        mean: [0.5],
        std: [0.5],
        padValue: 255,
        invert: false,
        keepAspectRatio: true,
    },
    decode: {
        type: 'ctc_greedy',
        outputLayout: 'TBC',
        blankIndex: 0,
        charsetIncludesBlank: false,
    },
    detector: {
        type: 'projection',
        minLineHeight: 10,
        minRowInkRatio: 0.008,
        mergeGapPx: 3,
        padX: 6,
        padY: 3,
        maxLines: 80,
    },
})

/**
 * 檢驗 URL 僅允許 http / https 或同源相對路徑
 * @param {string} url
 * @returns {string}
 */
function assertSafeModelUrl(url) {
    const trimmed = String(url || '').trim()
    if (!trimmed) return ''
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
        return trimmed
    }
    let parsed
    try {
        parsed = new URL(trimmed)
    } catch (_) {
        throw new Error(`無效的模型或端點網址：${trimmed}`)
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error(`不支援的通訊協定：${parsed.protocol}`)
    }
    return parsed.href
}

/**
 * 將相對檔案路徑依 manifestUrl 解析為完整 URL
 * @param {string} assetUrl
 * @param {string} baseManifestUrl
 * @returns {string}
 */
function resolveAssetUrl(assetUrl, baseManifestUrl = '') {
    const raw = String(assetUrl || '').trim()
    if (!raw) return ''
    if (/^https?:\/\//i.test(raw) || (raw.startsWith('/') && !raw.startsWith('//'))) {
        return assertSafeModelUrl(raw)
    }
    if (baseManifestUrl) {
        try {
            const base = /^https?:\/\//i.test(baseManifestUrl)
                ? baseManifestUrl
                : typeof window !== 'undefined' && window.location?.origin
                  ? new URL(baseManifestUrl, window.location.origin).href
                  : ''
            if (base) {
                return assertSafeModelUrl(new URL(raw, base).href)
            }
        } catch (_) {
            /* fall through */
        }
    }
    return assertSafeModelUrl(raw)
}

/**
 * 正規化並驗證 `ocr_manifest.json`
 * @param {object} raw
 * @param {string} [baseManifestUrl='']
 * @returns {object}
 */
export function normalizeOcrManifest(raw = {}, baseManifestUrl = '') {
    const src = raw && typeof raw === 'object' ? raw : {}
    const rawPre = src.preprocess && typeof src.preprocess === 'object' ? src.preprocess : {}
    const rawDec = src.decode && typeof src.decode === 'object' ? src.decode : {}
    const rawDet = src.detector && typeof src.detector === 'object' ? src.detector : {}

    const channels = rawPre.channels === 3 ? 3 : 1
    const defaultMean = channels === 3 ? [0.5, 0.5, 0.5] : [0.5]
    const defaultStd = channels === 3 ? [0.5, 0.5, 0.5] : [0.5]

    const normalizeChannelArray = (val, fallback) => {
        if (typeof val === 'number' && Number.isFinite(val)) {
            return Array(channels).fill(val)
        }
        if (Array.isArray(val) && val.length > 0) {
            const nums = val.map(Number).filter(Number.isFinite)
            if (nums.length === channels) return nums
            if (nums.length === 1) return Array(channels).fill(nums[0])
        }
        return fallback
    }

    const layout = String(rawPre.layout || DEFAULT_OCR_MANIFEST.preprocess.layout).toUpperCase()
    const outputLayout = String(rawDec.outputLayout || DEFAULT_OCR_MANIFEST.decode.outputLayout).toUpperCase()

    const imgHeight = Math.max(8, Math.round(Number(rawPre.imgHeight) || DEFAULT_OCR_MANIFEST.preprocess.imgHeight))
    const minWidth = Math.max(8, Math.round(Number(rawPre.minWidth) || DEFAULT_OCR_MANIFEST.preprocess.minWidth))
    const maxWidth = Math.max(minWidth, Math.round(Number(rawPre.maxWidth) || DEFAULT_OCR_MANIFEST.preprocess.maxWidth))
    const widthMultiple = Math.max(1, Math.round(Number(rawPre.widthMultiple) || DEFAULT_OCR_MANIFEST.preprocess.widthMultiple))

    const std = normalizeChannelArray(rawPre.std, defaultStd).map(v => (v === 0 ? 1 : v))

    return {
        schemaVersion: String(src.schemaVersion || OCR_SCHEMA_VERSION),
        modelName: String(src.modelName || DEFAULT_OCR_MANIFEST.modelName),
        version: String(src.version || DEFAULT_OCR_MANIFEST.version),
        format: String(src.format || DEFAULT_OCR_MANIFEST.format).toLowerCase(),
        modelUrl: resolveAssetUrl(src.modelUrl || '', baseManifestUrl),
        charsetUrl: resolveAssetUrl(src.charsetUrl || '', baseManifestUrl),
        charset: Array.isArray(src.charset) ? src.charset.map(String) : null,
        sha256: String(src.sha256 || '').trim().toLowerCase(),
        inputName: String(src.inputName || DEFAULT_OCR_MANIFEST.inputName),
        outputName: String(src.outputName || DEFAULT_OCR_MANIFEST.outputName),
        preprocess: {
            imgHeight,
            minWidth,
            maxWidth,
            widthMultiple,
            channels,
            layout: layout === 'NHWC' ? 'NHWC' : 'NCHW',
            mean: normalizeChannelArray(rawPre.mean, defaultMean),
            std,
            padValue: Number.isFinite(Number(rawPre.padValue))
                ? Math.max(0, Math.min(255, Number(rawPre.padValue)))
                : DEFAULT_OCR_MANIFEST.preprocess.padValue,
            invert: Boolean(rawPre.invert),
            keepAspectRatio: rawPre.keepAspectRatio !== false,
        },
        decode: {
            type: String(rawDec.type || DEFAULT_OCR_MANIFEST.decode.type),
            outputLayout: outputLayout === 'BTC' ? 'BTC' : 'TBC',
            blankIndex: Number.isInteger(Number(rawDec.blankIndex)) ? Number(rawDec.blankIndex) : 0,
            charsetIncludesBlank: Boolean(rawDec.charsetIncludesBlank),
        },
        detector: {
            type: String(rawDet.type || DEFAULT_OCR_MANIFEST.detector.type),
            minLineHeight: Math.max(4, Math.round(Number(rawDet.minLineHeight) || DEFAULT_OCR_MANIFEST.detector.minLineHeight)),
            minRowInkRatio: Number.isFinite(Number(rawDet.minRowInkRatio))
                ? Math.max(0.0005, Number(rawDet.minRowInkRatio))
                : DEFAULT_OCR_MANIFEST.detector.minRowInkRatio,
            mergeGapPx: Math.max(0, Math.round(Number(rawDet.mergeGapPx ?? DEFAULT_OCR_MANIFEST.detector.mergeGapPx))),
            padX: Math.max(0, Math.round(Number(rawDet.padX ?? DEFAULT_OCR_MANIFEST.detector.padX))),
            padY: Math.max(0, Math.round(Number(rawDet.padY ?? DEFAULT_OCR_MANIFEST.detector.padY))),
            maxLines: Math.max(1, Math.round(Number(rawDet.maxLines) || DEFAULT_OCR_MANIFEST.detector.maxLines)),
        },
    }
}

/**
 * 解析標準換行分隔字表檔案（`charset.txt` / `dict.txt`）
 * 保留空白字元 `' '` 行不被誤刪，僅去除空行與 `\r`。
 * @param {string} rawText
 * @returns {string[]}
 */
export function parseCharsetText(rawText) {
    if (typeof rawText !== 'string' || rawText.length === 0) return []
    const cleaned = rawText.replace(/^\uFEFF/, '')
    const lines = cleaned.split(/\r?\n/)
    const chars = []
    for (const line of lines) {
        if (line.length === 0) continue
        chars.push(line)
    }
    return chars
}

/**
 * 從 Canvas 或 ImageData 統一取出 `{ data, width, height }`
 * @param {HTMLCanvasElement|{ data: Uint8ClampedArray|Uint8Array, width: number, height: number }} source
 * @returns {{ data: Uint8ClampedArray|Uint8Array, width: number, height: number }}
 */
export function extractImageData(source) {
    if (!source) {
        throw new Error('缺少有效的影像輸入')
    }
    if (source.data && Number.isFinite(source.width) && Number.isFinite(source.height)) {
        return {
            data: source.data,
            width: Math.round(source.width),
            height: Math.round(source.height),
        }
    }
    if (typeof source.getContext === 'function') {
        const w = Math.max(1, Math.round(source.width || 0))
        const h = Math.max(1, Math.round(source.height || 0))
        const ctx = source.getContext('2d')
        if (!ctx) throw new Error('無法取得 Canvas 2D Context')
        const imgData = ctx.getImageData(0, 0, w, h)
        return { data: imgData.data, width: w, height: h }
    }
    throw new Error('不支援的影像格式，請傳入 HTMLCanvasElement 或 ImageData')
}

/**
 * 計算灰階影像的 Otsu 自動二值化門檻值
 * @param {Uint8Array} gray
 * @returns {number}
 */
export function computeOtsuThreshold(gray) {
    const total = gray.length
    if (total === 0) return 128

    const hist = new Uint32Array(256)
    for (let i = 0; i < total; i++) {
        hist[gray[i]]++
    }

    let sumAll = 0
    for (let i = 0; i < 256; i++) sumAll += i * hist[i]

    let sumB = 0
    let wB = 0
    let maxVar = -1
    let threshold = 128

    for (let t = 0; t < 256; t++) {
        wB += hist[t]
        if (wB === 0) continue
        const wF = total - wB
        if (wF === 0) break
        sumB += t * hist[t]
        const mB = sumB / wB
        const mF = (sumAll - sumB) / wF
        const diff = mB - mF
        const betweenVar = wB * wF * diff * diff
        if (betweenVar > maxVar) {
            maxVar = betweenVar
            threshold = t
        }
    }
    return threshold
}

/**
 * 輕量級收據文字行切分器（Otsu 二值化 + 水平投影切行 + 垂直緊縮邊界）
 * 適合規則排版的台灣電子發票／感熱紙收據；若後續訓練 DBNet 等文字偵測模型，
 * 可透過 `ocrService.registerLineDetector(fn)` 無縫替換。
 *
 * @param {HTMLCanvasElement|{ data: Uint8ClampedArray|Uint8Array, width: number, height: number }} imageSource
 * @param {object} [options]
 * @returns {Array<{ x: number, y: number, width: number, height: number }>}
 */
export function segmentReceiptLines(imageSource, options = {}) {
    const { data, width, height } = extractImageData(imageSource)
    if (width <= 0 || height <= 0) return []

    const det = { ...DEFAULT_OCR_MANIFEST.detector, ...(options || {}) }
    const totalPixels = width * height
    const gray = new Uint8Array(totalPixels)

    let minL = 255
    let maxL = 0
    for (let i = 0, p = 0; p < totalPixels; i += 4, p++) {
        const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])
        gray[p] = lum
        if (lum < minL) minL = lum
        if (lum > maxL) maxL = lum
    }

    // 近乎純色畫面不含可辨識文字
    if (maxL - minL < 12) return []

    const threshold = computeOtsuThreshold(gray)
    const rowInk = new Uint32Array(height)
    for (let y = 0; y < height; y++) {
        let count = 0
        const rowOffset = y * width
        for (let x = 0; x < width; x++) {
            if (gray[rowOffset + x] <= threshold) count++
        }
        rowInk[y] = count
    }

    // 輕度平滑抑制單列雜訊斷裂
    const smoothed = new Float32Array(height)
    for (let y = 0; y < height; y++) {
        const prev = y > 0 ? rowInk[y - 1] : rowInk[y]
        const next = y + 1 < height ? rowInk[y + 1] : rowInk[y]
        smoothed[y] = (prev + rowInk[y] * 2 + next) / 4
    }

    const rowThreshold = Math.max(2, width * det.minRowInkRatio)
    const rawBands = []
    let inBand = false
    let bandStart = 0

    for (let y = 0; y < height; y++) {
        const active = smoothed[y] >= rowThreshold
        if (active && !inBand) {
            inBand = true
            bandStart = y
        } else if (!active && inBand) {
            inBand = false
            rawBands.push([bandStart, y - 1])
        }
    }
    if (inBand) {
        rawBands.push([bandStart, height - 1])
    }

    // 合併極小垂直縫隙（例如注音／聲調或感熱紙斷墨）
    const mergedBands = []
    for (const band of rawBands) {
        if (mergedBands.length > 0 && band[0] - mergedBands[mergedBands.length - 1][1] - 1 <= det.mergeGapPx) {
            mergedBands[mergedBands.length - 1][1] = band[1]
        } else {
            mergedBands.push([band[0], band[1]])
        }
    }

    const boxes = []
    for (const [y0, y1] of mergedBands) {
        const bandH = y1 - y0 + 1
        if (bandH < det.minLineHeight) continue

        // 沿 X 軸收縮左右空白邊界
        let xMin = width
        let xMax = -1
        for (let y = y0; y <= y1; y++) {
            const rowOffset = y * width
            for (let x = 0; x < width; x++) {
                if (gray[rowOffset + x] <= threshold) {
                    if (x < xMin) xMin = x
                    if (x > xMax) xMax = x
                }
            }
        }
        if (xMax < xMin) continue

        const bx = Math.max(0, xMin - det.padX)
        const by = Math.max(0, y0 - det.padY)
        const bx2 = Math.min(width, xMax + 1 + det.padX)
        const by2 = Math.min(height, y1 + 1 + det.padY)
        const bw = bx2 - bx
        const bh = by2 - by

        if (bw >= det.minLineHeight && bh >= det.minLineHeight) {
            boxes.push({ x: bx, y: by, width: bw, height: bh })
            if (boxes.length >= det.maxLines) break
        }
    }

    return boxes
}

/**
 * 從完整 ImageData 裁切出指定矩形區域
 * @param {{ data: Uint8ClampedArray|Uint8Array, width: number, height: number }} imageData
 * @param {{ x: number, y: number, width: number, height: number }} box
 * @returns {{ data: Uint8ClampedArray, width: number, height: number }}
 */
export function cropImageData(imageData, box) {
    const x0 = Math.max(0, Math.min(imageData.width - 1, Math.floor(box.x)))
    const y0 = Math.max(0, Math.min(imageData.height - 1, Math.floor(box.y)))
    const w = Math.max(1, Math.min(imageData.width - x0, Math.ceil(box.width)))
    const h = Math.max(1, Math.min(imageData.height - y0, Math.ceil(box.height)))

    const out = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) {
        const srcRow = ((y0 + y) * imageData.width + x0) * 4
        const dstRow = y * w * 4
        out.set(imageData.data.subarray(srcRow, srcRow + w * 4), dstRow)
    }
    return { data: out, width: w, height: h }
}

/**
 * 將單行影像轉為標準 CRNN 輸入張量（Float32Array + dims）
 * - 等比縮放至 `imgHeight`，寬度夾於 `[minWidth, maxWidth]` 並向上對齊 `widthMultiple`
 * - 右側以 `padValue`（預設 255 白底）補齊
 * - 支援灰階 (1ch) / RGB (3ch)、NCHW / NHWC、反相與 `(px / 255 - mean) / std` 標準化
 *
 * @param {HTMLCanvasElement|{ data: Uint8ClampedArray|Uint8Array, width: number, height: number }} lineSource
 * @param {object} [preprocessSpec]
 * @returns {{
 *   data: Float32Array,
 *   dims: number[],
 *   width: number,
 *   height: number,
 *   resizedWidth: number
 * }}
 */
export function prepareCrnnInputTensor(lineSource, preprocessSpec = {}) {
    const src = extractImageData(lineSource)
    const spec = { ...DEFAULT_OCR_MANIFEST.preprocess, ...(preprocessSpec || {}) }

    const targetH = Math.max(8, Math.round(spec.imgHeight))
    const minW = Math.max(8, Math.round(spec.minWidth))
    const maxW = Math.max(minW, Math.round(spec.maxWidth))
    const mult = Math.max(1, Math.round(spec.widthMultiple))
    const channels = spec.channels === 3 ? 3 : 1
    const layout = String(spec.layout || 'NCHW').toUpperCase() === 'NHWC' ? 'NHWC' : 'NCHW'
    const padValue = Number.isFinite(Number(spec.padValue)) ? Number(spec.padValue) : 255
    const invert = Boolean(spec.invert)

    const mean = Array.isArray(spec.mean)
        ? spec.mean
        : Array(channels).fill(Number.isFinite(Number(spec.mean)) ? Number(spec.mean) : 0.5)
    const std = Array.isArray(spec.std)
        ? spec.std
        : Array(channels).fill(Number.isFinite(Number(spec.std)) ? Number(spec.std) : 0.5)

    let resizedW
    if (spec.keepAspectRatio === false) {
        resizedW = maxW
    } else {
        const aspect = src.width / Math.max(1, src.height)
        resizedW = Math.max(1, Math.min(maxW, Math.round(targetH * aspect)))
    }

    const alignedW = Math.min(
        maxW,
        Math.max(minW, Math.ceil(resizedW / mult) * mult)
    )
    const effectiveW = Math.min(resizedW, alignedW)

    const tensor = new Float32Array(channels * targetH * alignedW)
    const hw = targetH * alignedW

    // 雙線性取樣單一像素（src 空間）
    const samplePixel = (sx, sy, chOffset) => {
        const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(sx)))
        const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(sy)))
        const x1 = Math.min(src.width - 1, x0 + 1)
        const y1 = Math.min(src.height - 1, y0 + 1)
        const dx = sx - x0
        const dy = sy - y0

        const i00 = (y0 * src.width + x0) * 4 + chOffset
        const i10 = (y0 * src.width + x1) * 4 + chOffset
        const i01 = (y1 * src.width + x0) * 4 + chOffset
        const i11 = (y1 * src.width + x1) * 4 + chOffset

        const top = src.data[i00] * (1 - dx) + src.data[i10] * dx
        const bot = src.data[i01] * (1 - dx) + src.data[i11] * dx
        return top * (1 - dy) + bot * dy
    }

    const scaleX = src.width / Math.max(1, effectiveW)
    const scaleY = src.height / Math.max(1, targetH)

    for (let y = 0; y < targetH; y++) {
        const sy = Math.max(0, Math.min(src.height - 1, (y + 0.5) * scaleY - 0.5))
        for (let x = 0; x < alignedW; x++) {
            const isPad = x >= effectiveW
            const sx = isPad ? 0 : Math.max(0, Math.min(src.width - 1, (x + 0.5) * scaleX - 0.5))

            if (channels === 1) {
                let rawVal
                if (isPad) {
                    rawVal = padValue
                } else {
                    const r = samplePixel(sx, sy, 0)
                    const g = samplePixel(sx, sy, 1)
                    const b = samplePixel(sx, sy, 2)
                    rawVal = 0.299 * r + 0.587 * g + 0.114 * b
                }
                if (invert) rawVal = 255 - rawVal
                const normVal = (rawVal / 255 - mean[0]) / (std[0] || 1)
                const dstIdx = layout === 'NHWC' ? y * alignedW + x : y * alignedW + x
                tensor[dstIdx] = normVal
            } else {
                for (let c = 0; c < 3; c++) {
                    let rawVal = isPad ? padValue : samplePixel(sx, sy, c)
                    if (invert) rawVal = 255 - rawVal
                    const m = mean[c] ?? mean[0] ?? 0.5
                    const s = std[c] ?? std[0] ?? 0.5
                    const normVal = (rawVal / 255 - m) / (s || 1)
                    const dstIdx =
                        layout === 'NHWC'
                            ? (y * alignedW + x) * 3 + c
                            : c * hw + y * alignedW + x
                    tensor[dstIdx] = normVal
                }
            }
        }
    }

    const dims =
        layout === 'NHWC'
            ? [1, targetH, alignedW, channels]
            : [1, channels, targetH, alignedW]

    return {
        data: tensor,
        dims,
        width: alignedW,
        height: targetH,
        resizedWidth: effectiveW,
    }
}

/**
 * CTC Greedy 解碼器（相容 PyTorch `[T, B, C]` 與 Batch-First `[B, T, C]` 或 `[T, C]`）
 *
 * @param {Float32Array|number[]} logits
 * @param {number[]} dims
 * @param {string[]} charset
 * @param {{
 *   outputLayout?: 'TBC'|'BTC',
 *   blankIndex?: number,
 *   charsetIncludesBlank?: boolean,
 *   batchIndex?: number
 * }} [options]
 * @returns {{ text: string, confidence: number, tokenIds: number[], timesteps: number }}
 */
export function ctcGreedyDecode(logits, dims, charset = [], options = {}) {
    if (!logits || !Array.isArray(dims) || dims.length < 2) {
        return { text: '', confidence: 0, tokenIds: [], timesteps: 0 }
    }

    const outputLayout = String(options.outputLayout || 'TBC').toUpperCase() === 'BTC' ? 'BTC' : 'TBC'
    const blankIndex = Number.isInteger(options.blankIndex) ? options.blankIndex : 0
    const charsetIncludesBlank = Boolean(options.charsetIncludesBlank)
    const batchIndex = Math.max(0, Math.round(options.batchIndex || 0))

    let T = 0
    let B = 1
    let C = 0
    if (dims.length === 2) {
        ;[T, C] = dims
    } else if (outputLayout === 'BTC') {
        ;[B, T, C] = dims
    } else {
        ;[T, B, C] = dims
    }

    if (T <= 0 || C <= 0 || batchIndex >= B) {
        return { text: '', confidence: 0, tokenIds: [], timesteps: 0 }
    }

    const getOffset = t => {
        if (dims.length === 2) return t * C
        if (outputLayout === 'BTC') return (batchIndex * T + t) * C
        return (t * B + batchIndex) * C
    }

    const chars = []
    const tokenIds = []
    const probs = []
    let prevIdx = -1

    for (let t = 0; t < T; t++) {
        const base = getOffset(t)
        let bestIdx = 0
        let maxVal = -Infinity
        for (let c = 0; c < C; c++) {
            const v = logits[base + c]
            if (v > maxVal) {
                maxVal = v
                bestIdx = c
            }
        }

        if (bestIdx !== blankIndex && bestIdx !== prevIdx) {
            // 計算數值穩定 softmax 該類別機率作為信心度
            let sumExp = 0
            for (let c = 0; c < C; c++) {
                sumExp += Math.exp(logits[base + c] - maxVal)
            }
            const prob = sumExp > 0 ? 1 / sumExp : 0

            const ch = charsetIncludesBlank
                ? (charset[bestIdx] ?? '')
                : (charset[bestIdx > blankIndex ? bestIdx - 1 : bestIdx] ?? '')

            if (ch !== '') {
                chars.push(ch)
                tokenIds.push(bestIdx)
                probs.push(prob)
            }
        }
        prevIdx = bestIdx
    }

    const confidence =
        probs.length > 0
            ? Math.round((probs.reduce((acc, p) => acc + p, 0) / probs.length) * 10000) / 10000
            : 0

    return {
        text: chars.join(''),
        confidence,
        tokenIds,
        timesteps: T,
    }
}

/**
 * 計算 ArrayBuffer 的 SHA-256 十六進位字串（用於模型下載完整性校驗）
 * @param {ArrayBuffer} buffer
 * @returns {Promise<string>}
 */
async function computeSha256Hex(buffer) {
    if (typeof crypto === 'undefined' || !crypto.subtle?.digest) return ''
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer)
    const bytes = new Uint8Array(hashBuffer)
    let hex = ''
    for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, '0')
    }
    return hex
}

/**
 * 帶進度回報的串流下載工具
 * @param {string} url
 * @param {function} [onProgress]
 * @param {string} [stage='model']
 * @returns {Promise<{ buffer: ArrayBuffer, etag: string }>}
 */
async function fetchArrayBufferWithProgress(url, onProgress, stage = 'model') {
    const res = await fetch(url, { cache: 'no-cache' })
    if (!res.ok) {
        throw new Error(`下載失敗 (${res.status})：${url}`)
    }
    const etag = (res.headers.get('etag') || res.headers.get('x-linked-etag') || '')
        .replace(/^W\//, '')
        .replace(/"/g, '')
        .trim()

    const totalBytes = parseInt(res.headers.get('content-length') || '0', 10) || 0
    if (!res.body || typeof res.body.getReader !== 'function') {
        const buffer = await res.arrayBuffer()
        if (typeof onProgress === 'function') {
            onProgress({
                stage,
                loadedBytes: buffer.byteLength,
                totalBytes: buffer.byteLength,
                percent: 100,
            })
        }
        return { buffer, etag }
    }

    const reader = res.body.getReader()
    const chunks = []
    let loadedBytes = 0
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
            chunks.push(value)
            loadedBytes += value.byteLength
            if (typeof onProgress === 'function') {
                onProgress({
                    stage,
                    loadedBytes,
                    totalBytes,
                    percent: totalBytes > 0 ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : 0,
                })
            }
        }
    }

    const merged = new Uint8Array(loadedBytes)
    let offset = 0
    for (const chunk of chunks) {
        merged.set(chunk, offset)
        offset += chunk.byteLength
    }

    if (typeof onProgress === 'function') {
        onProgress({
            stage,
            loadedBytes,
            totalBytes: totalBytes || loadedBytes,
            percent: 100,
        })
    }

    return { buffer: merged.buffer, etag }
}

/**
 * 端側 CRNN OCR 服務主類別
 */
export class OcrService {
    /**
     * @param {{
     *   ortLoader?: () => Promise<any>,
     *   storageKey?: string,
     *   cacheName?: string
     * }} [options]
     */
    constructor(options = {}) {
        this._storageKey = options.storageKey || OCR_STORAGE_KEY
        this._cacheName = options.cacheName || OCR_CACHE_NAME
        this._ortLoader = typeof options.ortLoader === 'function' ? options.ortLoader : null

        /** @type {Map<string, object>} 已註冊推論後端 */
        this._backends = new Map()
        /** @type {function|null} 自訂文字行偵測器 (imageData, manifest) => Promise<Box[]>|Box[] */
        this._lineDetector = null

        /** @type {object|null} 目前載入的 normalized manifest */
        this._manifest = null
        /** @type {string[]} 目前載入的字表 */
        this._charset = []
        /** @type {any|null} ONNX Runtime InferenceSession */
        this._onnxSession = null
        /** @type {Map<string, ArrayBuffer>} 無 CacheStorage 環境時的記憶體快取備援 */
        this._memoryCache = new Map()

        this.isLoaded = false
        this.lastError = ''

        this._registerDefaultBackends()
    }

    /** 註冊預設內建後端（onnx / remote / native） */
    _registerDefaultBackends() {
        // 1. ONNX Runtime Web（端側離線 CRNN 推論）
        this.registerBackend('onnx', {
            load: async ({ modelBuffer, sessionOptions }) => {
                const ort = await this._resolveOrt()
                const bytes = modelBuffer instanceof Uint8Array ? modelBuffer : new Uint8Array(modelBuffer)
                const opts = {
                    executionProviders: ['wasm'],
                    ...(sessionOptions || {}),
                }
                this._onnxSession = await ort.InferenceSession.create(bytes, opts)
                return true
            },
            unload: async () => {
                if (this._onnxSession && typeof this._onnxSession.release === 'function') {
                    await this._onnxSession.release()
                }
                this._onnxSession = null
            },
            runCrnn: async (tensor, manifest) => {
                if (!this._onnxSession) {
                    throw new Error('ONNX OCR 模型尚未載入')
                }
                const ort = await this._resolveOrt()
                const inputName =
                    manifest.inputName ||
                    (Array.isArray(this._onnxSession.inputNames) ? this._onnxSession.inputNames[0] : 'input')
                const outputName =
                    manifest.outputName ||
                    (Array.isArray(this._onnxSession.outputNames) ? this._onnxSession.outputNames[0] : 'logits')

                const ortTensor = new ort.Tensor('float32', tensor.data, tensor.dims)
                const outputs = await this._onnxSession.run({ [inputName]: ortTensor })
                const out = outputs[outputName] || outputs[Object.keys(outputs)[0]]
                if (!out || !out.data || !out.dims) {
                    throw new Error('ONNX OCR 推論未回傳有效的輸出張量')
                }
                return { logits: out.data, dims: Array.from(out.dims) }
            },
        })

        // 2. 本機／遠端 Python 開發伺服器後端（方便訓練階段先接 FastAPI/Flask 實測）
        this.registerBackend('remote', {
            recognizeCanvas: async (canvas, options = {}) => {
                const cfg = this.getConfig()
                const endpoint = assertSafeModelUrl(options.remoteEndpoint || cfg.remoteEndpoint)
                if (!endpoint) {
                    throw new Error('尚未設定 remote OCR 推論端點 (remoteEndpoint)')
                }
                const dataUrl =
                    options.previewDataUrl ||
                    (typeof canvas?.toDataURL === 'function' ? canvas.toDataURL('image/png') : '')
                const imageBase64 = dataUrl.replace(/^data:image\/[^;]+;base64,/, '')
                if (!imageBase64) {
                    throw new Error('無法將影像轉為 Base64 送往 remote OCR 端點')
                }

                const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 15000)
                const controller = typeof AbortController === 'function' ? new AbortController() : null
                const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
                try {
                    const res = await fetch(endpoint, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            imageBase64,
                            mimeType: 'image/png',
                            mode: options.mode || 'receipt',
                        }),
                        ...(controller ? { signal: controller.signal } : {}),
                    })
                    if (!res.ok) {
                        throw new Error(`Remote OCR 伺服器回應失敗 (${res.status})`)
                    }
                    const payload = await res.json()
                    const lines = Array.isArray(payload.lines)
                        ? payload.lines.map(l => ({
                              text: String(l?.text || ''),
                              confidence: Number.isFinite(Number(l?.confidence)) ? Number(l.confidence) : 1,
                              box: l?.box || null,
                          }))
                        : []
                    const text =
                        typeof payload.text === 'string'
                            ? payload.text
                            : lines
                                  .map(l => l.text)
                                  .filter(Boolean)
                                  .join('\n')
                    const confidence = Number.isFinite(Number(payload.confidence))
                        ? Number(payload.confidence)
                        : lines.length > 0
                          ? lines.reduce((s, l) => s + l.confidence, 0) / lines.length
                          : text
                            ? 1
                            : 0
                    return {
                        text,
                        lines,
                        confidence: Math.round(confidence * 10000) / 10000,
                        modelVersion: String(payload.modelVersion || cfg.modelVersion || 'remote'),
                    }
                } finally {
                    if (timer) clearTimeout(timer)
                }
            },
        })

        // 3. Capacitor Android NativeOcr 原生外掛（可對接 ONNX Runtime Android / ML Kit）
        this.registerBackend('native', {
            recognizeCanvas: async (canvas, options = {}) => {
                const plugin =
                    typeof window !== 'undefined' ? window.Capacitor?.Plugins?.NativeOcr : null
                if (!plugin || typeof plugin.recognizeText !== 'function') {
                    throw new Error('目前環境未安裝 Capacitor NativeOcr 原生插件')
                }
                const dataUrl =
                    options.previewDataUrl ||
                    (typeof canvas?.toDataURL === 'function' ? canvas.toDataURL('image/png') : '')
                const base64 = dataUrl.replace(/^data:image\/[^;]+;base64,/, '')
                const res = await plugin.recognizeText({ base64 })
                const text = String(res?.text || '')
                const lines = Array.isArray(res?.lines) ? res.lines : []
                return {
                    text,
                    lines,
                    confidence: Number.isFinite(Number(res?.confidence)) ? Number(res.confidence) : text ? 1 : 0,
                    modelVersion: String(res?.modelVersion || 'native'),
                }
            },
        })
    }

    /** 動態解析 onnxruntime-web 實例（支援外部注入、全域 window.ort 或動態匯入） */
    async _resolveOrt() {
        if (this._ortLoader) {
            const loaded = await this._ortLoader()
            if (loaded?.InferenceSession && loaded?.Tensor) return loaded
        }
        if (typeof window !== 'undefined' && window.ort?.InferenceSession && window.ort?.Tensor) {
            return window.ort
        }
        // 使用動態計算字串避免 Vite 在未安裝 onnxruntime-web 時於編譯期強制解析失敗
        const pkgName = 'onnxruntime' + '-web'
        try {
            const mod = await import(/* @vite-ignore */ pkgName)
            const ort = mod?.default?.InferenceSession ? mod.default : mod
            if (ort?.InferenceSession && ort?.Tensor) return ort
        } catch (_) {
            /* not installed yet */
        }
        throw new Error(
            '找不到 onnxruntime-web 執行環境：請安裝 onnxruntime-web、掛載 window.ort，或透過 OcrService({ ortLoader }) 注入'
        )
    }

    /**
     * 註冊自訂 OCR 推論後端
     * 支援兩種對接層級：
     * - 張量層級：`{ load?, unload?, runCrnn(tensor, manifest) => Promise<{ logits, dims }> }`
     *   （由 OcrService 自動負責切行、CRNN 前處理與 CTC 解碼）
     * - 整圖層級：`{ load?, unload?, recognizeCanvas(canvas, options) => Promise<{ text, lines?, confidence? }> }`
     *
     * @param {string} name
     * @param {object} adapter
     */
    registerBackend(name, adapter) {
        if (!name || typeof name !== 'string') {
            throw new Error('後端名稱必須為非空字串')
        }
        if (!adapter || (typeof adapter.runCrnn !== 'function' && typeof adapter.recognizeCanvas !== 'function')) {
            throw new Error('OCR 後端必須實作 runCrnn 或 recognizeCanvas 方法')
        }
        this._backends.set(name, adapter)
    }

    /**
     * 註冊自訂文字行偵測器（例如後續接入 DBNet / CRAFT）
     * @param {((imageData: { data: Uint8ClampedArray|Uint8Array, width: number, height: number }, manifest: object) => Promise<Array<{x:number,y:number,width:number,height:number}>>|Array<{x:number,y:number,width:number,height:number}>) | null} detectorFn
     */
    registerLineDetector(detectorFn) {
        if (detectorFn !== null && typeof detectorFn !== 'function') {
            throw new Error('LineDetector 必須為函數或 null')
        }
        this._lineDetector = detectorFn
    }

    /** 讀取持久化設定 */
    getConfig() {
        const defaults = {
            enabled: false,
            backend: 'onnx',
            manifestUrl: '',
            remoteEndpoint: '',
            downloaded: false,
            modelVersion: '',
            etag: '',
            manifest: null,
        }
        if (typeof localStorage === 'undefined') return defaults
        try {
            const raw = localStorage.getItem(this._storageKey)
            if (!raw) return defaults
            const parsed = JSON.parse(raw)
            return { ...defaults, ...(parsed && typeof parsed === 'object' ? parsed : {}) }
        } catch (_) {
            return defaults
        }
    }

    /** 更新持久化設定 */
    setConfig(partial = {}) {
        const prev = this.getConfig()
        const next = { ...prev, ...(partial && typeof partial === 'object' ? partial : {}) }
        if (next.manifestUrl) next.manifestUrl = assertSafeModelUrl(next.manifestUrl)
        if (next.remoteEndpoint) next.remoteEndpoint = assertSafeModelUrl(next.remoteEndpoint)
        if (next.manifest) {
            next.manifest = normalizeOcrManifest(next.manifest, next.manifestUrl)
            this._manifest = next.manifest
        }
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(this._storageKey, JSON.stringify(next))
        }
        return next
    }

    /** 重設設定 */
    resetConfig() {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(this._storageKey)
        }
        this._manifest = null
        this._charset = []
        this.isLoaded = false
        this.lastError = ''
    }

    /** 是否已啟用自訂 CRNN OCR 服務（預設 false，不影響既有使用者） */
    isEnabled() {
        return Boolean(this.getConfig().enabled)
    }

    /** 開關 CRNN OCR 服務 */
    setEnabled(enabled) {
        this.setConfig({ enabled: Boolean(enabled) })
    }

    /** 是否已完成離線模型下載 */
    isModelDownloaded() {
        const cfg = this.getConfig()
        return Boolean(cfg.downloaded && cfg.manifest?.modelUrl)
    }

    /** 取得目前服務狀態快照（供設定頁與診斷用） */
    getStatus() {
        const cfg = this.getConfig()
        return {
            enabled: Boolean(cfg.enabled),
            backend: cfg.backend,
            downloaded: Boolean(cfg.downloaded),
            loaded: Boolean(this.isLoaded),
            modelVersion: cfg.modelVersion || cfg.manifest?.version || '',
            manifestUrl: cfg.manifestUrl || '',
            remoteEndpoint: cfg.remoteEndpoint || '',
            charsetSize: this._charset.length,
            availableBackends: Array.from(this._backends.keys()),
            lastError: this.lastError,
        }
    }

    /** 私有：寫入離線快取（Cache Storage 優先，否則記憶體備援） */
    async _cachePut(key, data, contentType = 'application/octet-stream') {
        const buffer =
            typeof data === 'string'
                ? new TextEncoder().encode(data).buffer
                : data instanceof ArrayBuffer
                  ? data
                  : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
        this._memoryCache.set(key, buffer)

        if (typeof caches !== 'undefined' && typeof Response !== 'undefined') {
            try {
                const cache = await caches.open(this._cacheName)
                await cache.put(
                    key,
                    new Response(buffer.slice(0), {
                        headers: { 'Content-Type': contentType },
                    })
                )
            } catch (err) {
                console.warn('[OcrService] 寫入 Cache Storage 失敗，改用記憶體快取:', err)
            }
        }
    }

    /** 私有：自離線快取讀取 ArrayBuffer */
    async _cacheGet(key) {
        if (this._memoryCache.has(key)) {
            return this._memoryCache.get(key)
        }
        if (typeof caches !== 'undefined') {
            try {
                const cache = await caches.open(this._cacheName)
                const match = await cache.match(key)
                if (match) {
                    const buf = await match.arrayBuffer()
                    this._memoryCache.set(key, buf)
                    return buf
                }
            } catch (err) {
                console.warn('[OcrService] 讀取 Cache Storage 失敗:', err)
            }
        }
        return null
    }

    /** 私有：清除離線快取 */
    async _cacheClear() {
        this._memoryCache.clear()
        if (typeof caches !== 'undefined') {
            try {
                await caches.delete(this._cacheName)
            } catch (err) {
                console.warn('[OcrService] 清除 Cache Storage 失敗:', err)
            }
        }
    }

    /**
     * 下載 CRNN 模型與字表並離線快取
     * @param {string|object} manifestOrUrl - `ocr_manifest.json` 網址或 Manifest 物件
     * @param {function} [onProgress] - 進度回呼 ({ stage, loadedBytes, totalBytes, percent })
     * @returns {Promise<{ manifest: object, charsetSize: number, sizeBytes: number }>}
     */
    async downloadModel(manifestOrUrl, onProgress) {
        this.lastError = ''
        let manifestUrl
        let rawManifest

        if (typeof manifestOrUrl === 'string') {
            manifestUrl = assertSafeModelUrl(manifestOrUrl)
            const res = await fetch(manifestUrl, { cache: 'no-cache' })
            if (!res.ok) {
                throw new Error(`無法下載 OCR Manifest (${res.status})`)
            }
            rawManifest = await res.json()
        } else if (manifestOrUrl && typeof manifestOrUrl === 'object') {
            rawManifest = manifestOrUrl
            manifestUrl = this.getConfig().manifestUrl || ''
        } else {
            throw new Error('請提供 ocr_manifest.json 網址或設定物件')
        }

        const manifest = normalizeOcrManifest(rawManifest, manifestUrl)
        if (!manifest.modelUrl) {
            throw new Error('OCR Manifest 缺少 modelUrl')
        }

        // 1. 下載或讀取字表
        let charset = Array.isArray(manifest.charset) ? manifest.charset : []
        if (charset.length === 0 && manifest.charsetUrl) {
            const { buffer: charsetBuf } = await fetchArrayBufferWithProgress(
                manifest.charsetUrl,
                onProgress,
                'charset'
            )
            const text = new TextDecoder('utf-8').decode(charsetBuf)
            charset = parseCharsetText(text)
            await this._cachePut(manifest.charsetUrl, charsetBuf, 'text/plain; charset=utf-8')
        }
        if (charset.length === 0) {
            throw new Error('OCR 模型缺少有效字表（charsetUrl 或內嵌 charset）')
        }

        // 2. 下載 CRNN 模型二進位檔並做可選 SHA-256 校驗
        const { buffer: modelBuffer, etag } = await fetchArrayBufferWithProgress(
            manifest.modelUrl,
            onProgress,
            'model'
        )
        if (modelBuffer.byteLength === 0) {
            throw new Error('下載到的 OCR 模型檔案為空')
        }
        if (manifest.sha256) {
            const actualHex = await computeSha256Hex(modelBuffer)
            if (actualHex && actualHex !== manifest.sha256) {
                throw new Error(`OCR 模型 SHA-256 校驗失敗（預期 ${manifest.sha256}，實際 ${actualHex}）`)
            }
        }

        await this._cachePut(manifest.modelUrl, modelBuffer, 'application/octet-stream')
        await this.unloadModel()

        this._manifest = manifest
        this._charset = charset

        this.setConfig({
            manifestUrl,
            manifest,
            downloaded: true,
            modelVersion: manifest.version,
            etag,
        })

        return {
            manifest,
            charsetSize: charset.length,
            sizeBytes: modelBuffer.byteLength,
        }
    }

    /**
     * 檢查遠端 OCR 模型是否有新版本（透過 manifest version 或 HEAD ETag）
     * @returns {Promise<{ hasUpdate: boolean, remoteVersion?: string, localVersion?: string }>}
     */
    async checkForModelUpdate() {
        const cfg = this.getConfig()
        if (!cfg.downloaded || !cfg.manifestUrl) {
            return { hasUpdate: false }
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            return { hasUpdate: false }
        }
        try {
            const res = await fetch(cfg.manifestUrl, { cache: 'no-cache' })
            if (!res.ok) return { hasUpdate: false }
            const remote = normalizeOcrManifest(await res.json(), cfg.manifestUrl)
            const hasUpdate = Boolean(
                (remote.version && remote.version !== cfg.modelVersion) ||
                    (remote.sha256 && cfg.manifest?.sha256 && remote.sha256 !== cfg.manifest.sha256)
            )
            return {
                hasUpdate,
                remoteVersion: remote.version,
                localVersion: cfg.modelVersion,
            }
        } catch (_) {
            return { hasUpdate: false }
        }
    }

    /**
     * 將已快取（或直接注入）的模型與字表載入至指定推論後端
     * @param {{
     *   backend?: string,
     *   manifest?: object,
     *   modelBuffer?: ArrayBuffer|Uint8Array,
     *   charset?: string[],
     *   sessionOptions?: object
     * }} [options]
     * @returns {Promise<boolean>}
     */
    async loadModel(options = {}) {
        const cfg = this.getConfig()
        const backendName = options.backend || cfg.backend || 'onnx'
        const adapter = this._backends.get(backendName)
        if (!adapter) {
            throw new Error(`未註冊的 OCR 後端：${backendName}`)
        }

        const manifest = options.manifest
            ? normalizeOcrManifest(options.manifest, cfg.manifestUrl)
            : this._manifest || (cfg.manifest ? normalizeOcrManifest(cfg.manifest, cfg.manifestUrl) : normalizeOcrManifest())

        let charset = Array.isArray(options.charset)
            ? options.charset
            : this._charset.length > 0
              ? this._charset
              : Array.isArray(manifest.charset)
                ? manifest.charset
                : []

        if (charset.length === 0 && manifest.charsetUrl) {
            const charsetBuf = await this._cacheGet(manifest.charsetUrl)
            if (charsetBuf) {
                charset = parseCharsetText(new TextDecoder('utf-8').decode(charsetBuf))
            }
        }

        // 若後端需要 modelBuffer（如 onnx），自參數或離線快取取得
        let modelBuffer = options.modelBuffer || null
        if (!modelBuffer && manifest.modelUrl) {
            modelBuffer = await this._cacheGet(manifest.modelUrl)
        }

        if (typeof adapter.load === 'function') {
            if (backendName === 'onnx' && !modelBuffer) {
                throw new Error('找不到已下載的 ONNX OCR 模型快取，請先執行 downloadModel()')
            }
            await adapter.load({
                modelBuffer,
                manifest,
                charset,
                sessionOptions: options.sessionOptions,
            })
        }

        this._manifest = manifest
        this._charset = charset
        this.isLoaded = true
        this.lastError = ''
        return true
    }

    /** 釋放推論後端記憶體資源 */
    async unloadModel() {
        for (const adapter of this._backends.values()) {
            if (typeof adapter.unload === 'function') {
                try {
                    await adapter.unload()
                } catch (_) {
                    /* ignore */
                }
            }
        }
        this.isLoaded = false
    }

    /** 刪除所有離線快取的 OCR 模型並重設下載狀態 */
    async deleteModel() {
        await this.unloadModel()
        await this._cacheClear()
        this._manifest = null
        this._charset = []
        this.setConfig({
            downloaded: false,
            modelVersion: '',
            etag: '',
            manifest: null,
        })
    }

    /**
     * 辨識單行已裁切文字影像（直接走 CRNN 前處理 → 推論 → CTC 解碼）
     * @param {HTMLCanvasElement|{ data: Uint8ClampedArray|Uint8Array, width: number, height: number }} lineSource
     * @param {{ backend?: string, manifest?: object, charset?: string[] }} [options]
     * @returns {Promise<{ text: string, confidence: number, tokenIds: number[], timesteps: number, backend: string, durationMs: number }>}
     */
    async recognizeLine(lineSource, options = {}) {
        const started = Date.now()
        const cfg = this.getConfig()
        const backendName = options.backend || cfg.backend || 'onnx'
        const adapter = this._backends.get(backendName)
        if (!adapter) {
            throw new Error(`未註冊的 OCR 後端：${backendName}`)
        }

        if (!this.isLoaded && typeof adapter.load === 'function') {
            await this.loadModel({ backend: backendName, manifest: options.manifest, charset: options.charset })
        }

        const manifest = options.manifest
            ? normalizeOcrManifest(options.manifest, cfg.manifestUrl)
            : this._manifest || normalizeOcrManifest(cfg.manifest || {}, cfg.manifestUrl)
        const charset = Array.isArray(options.charset) && options.charset.length > 0 ? options.charset : this._charset

        if (typeof adapter.runCrnn === 'function') {
            const tensor = prepareCrnnInputTensor(lineSource, manifest.preprocess)
            const { logits, dims } = await adapter.runCrnn(tensor, manifest)
            const decoded = ctcGreedyDecode(logits, dims, charset, manifest.decode)
            return {
                ...decoded,
                backend: backendName,
                durationMs: Date.now() - started,
            }
        }

        // 若後端僅實作整圖辨識（如 remote / native），直接以 line 模式轉送
        const fullRes = await adapter.recognizeCanvas(lineSource, { ...options, mode: 'line' })
        return {
            text: String(fullRes?.text || '').trim(),
            confidence: Number.isFinite(Number(fullRes?.confidence)) ? Number(fullRes.confidence) : 0,
            tokenIds: [],
            timesteps: 0,
            backend: backendName,
            durationMs: Date.now() - started,
        }
    }

    /**
     * 辨識整張收據影像（Canvas 或 ImageData）
     * - 若後端提供 `recognizeCanvas`（remote / native / 端到端模型），直接呼叫
     * - 若後端提供 `runCrnn`（ONNX / 自訂 CRNN），依序執行切行 → 逐行前處理 → CRNN 推論 → CTC 解碼
     *
     * @param {HTMLCanvasElement|{ data: Uint8ClampedArray|Uint8Array, width: number, height: number }} canvasOrImageData
     * @param {{
     *   backend?: string,
     *   previewDataUrl?: string,
     *   lineBoxes?: Array<{ x: number, y: number, width: number, height: number }>,
     *   minConfidence?: number
     * }} [options]
     * @returns {Promise<{
     *   text: string,
     *   lines: Array<{ text: string, confidence: number, box: object|null }>,
     *   confidence: number,
     *   backend: string,
     *   durationMs: number,
     *   modelVersion: string
     * }>}
     */
    async recognizeCanvas(canvasOrImageData, options = {}) {
        const started = Date.now()
        const cfg = this.getConfig()
        const backendName = options.backend || cfg.backend || 'onnx'
        const adapter = this._backends.get(backendName)
        if (!adapter) {
            throw new Error(`未註冊的 OCR 後端：${backendName}`)
        }

        try {
            // 1. 整圖後端（remote / native / 端到端自訂後端）
            if (typeof adapter.recognizeCanvas === 'function' && typeof adapter.runCrnn !== 'function') {
                const res = await adapter.recognizeCanvas(canvasOrImageData, options)
                return {
                    text: String(res?.text || '').trim(),
                    lines: Array.isArray(res?.lines) ? res.lines : [],
                    confidence: Number.isFinite(Number(res?.confidence)) ? Number(res.confidence) : 0,
                    backend: backendName,
                    durationMs: Date.now() - started,
                    modelVersion: String(res?.modelVersion || cfg.modelVersion || ''),
                }
            }

            // 2. CRNN 張量後端（切行 → 逐行推論 → CTC 解碼）
            if (!this.isLoaded) {
                await this.loadModel({ backend: backendName })
            }

            const manifest = this._manifest || normalizeOcrManifest(cfg.manifest || {}, cfg.manifestUrl)
            const fullImg = extractImageData(canvasOrImageData)
            const boxes = Array.isArray(options.lineBoxes)
                ? options.lineBoxes
                : this._lineDetector
                  ? await this._lineDetector(fullImg, manifest)
                  : segmentReceiptLines(fullImg, manifest.detector)

            const effectiveBoxes =
                boxes.length > 0
                    ? boxes
                    : [{ x: 0, y: 0, width: fullImg.width, height: fullImg.height }]

            const minConfidence = Number.isFinite(Number(options.minConfidence)) ? Number(options.minConfidence) : 0
            const lines = []

            for (const box of effectiveBoxes) {
                const cropped = cropImageData(fullImg, box)
                const lineRes = await this.recognizeLine(cropped, { backend: backendName, manifest })
                const trimmed = lineRes.text.trim()
                if (trimmed && lineRes.confidence >= minConfidence) {
                    lines.push({
                        text: trimmed,
                        confidence: lineRes.confidence,
                        box,
                    })
                }
            }

            const avgConfidence =
                lines.length > 0
                    ? Math.round((lines.reduce((s, l) => s + l.confidence, 0) / lines.length) * 10000) / 10000
                    : 0

            return {
                text: lines.map(l => l.text).join('\n'),
                lines,
                confidence: avgConfidence,
                backend: backendName,
                durationMs: Date.now() - started,
                modelVersion: manifest.version || cfg.modelVersion || '',
            }
        } catch (err) {
            this.lastError = err?.message || String(err)
            throw err
        }
    }

    /**
     * 建立可直接傳給 `recognizeReceiptImage(file, { ocrProvider })` 的 Provider 回呼
     * @param {object} [defaultOptions]
     * @returns {(canvas: HTMLCanvasElement, dataUrl: string) => Promise<object>}
     */
    createReceiptOcrProvider(defaultOptions = {}) {
        return async (canvas, previewDataUrl) => {
            return this.recognizeCanvas(canvas, { ...defaultOptions, previewDataUrl })
        }
    }
}
