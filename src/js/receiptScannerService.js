/**
 * ReceiptScannerService — 離線優先收據與電子發票辨識引擎
 *
 * 三層架構：
 * - Tier 0：台灣電子發票證明聯雙 QR Code 解析（零外部 CDN，毫秒級高準確率，支援左右 QR 合併品項明細）
 * - Tier 1：影像前處理（灰階＋對比拉伸）與可插拔端側 OCR 管線（支援 Capacitor NativeOcr / ML Kit 或自訂 OCR）
 * - Tier 2：收據文字結構化解析（parseReceiptText）並轉換為 Protocol v2.1 Tool Calls（合併總額／拆分多筆明細）
 */

import {
    normalizeFullWidthDigits,
    fuzzyMatchCategory,
    fuzzyMatchAccount,
} from './aiService.js'
import { validateCall } from './toolsSchema.js'
import { roundMoney, formatDateToString } from './utils.js'

/** @type {import('./ocrService.js').OcrService|null} 預設端側 OCR 服務實例（由 main.js 注入） */
let defaultOcrService = null

/**
 * 註冊預設 OCR 服務實例（供 recognizeReceiptImage 自動於 Tier 1 呼叫）
 * @param {import('./ocrService.js').OcrService|null} service
 */
export function setDefaultOcrService(service) {
    defaultOcrService = service || null
}

/**
 * 取得目前註冊的預設 OCR 服務實例
 * @returns {import('./ocrService.js').OcrService|null}
 */
export function getDefaultOcrService() {
    return defaultOcrService
}

/**
 * 解析台灣電子發票證明聯左／右 QR Code（支援單掃左 QR 或同時解出左右雙 QR）
 * 財政部規格：
 * - 左 QR 前 77 碼固定欄位：
 *   [0..10) 發票字軌號碼（2英文+8數字）
 *   [10..17) 民國年月日 YYYMMDD
 *   [17..21) 隨機碼
 *   [21..29) 未稅銷售額（8碼 Hex）
 *   [29..37) 總計含稅金額（8碼 Hex）
 *   [37..45) 買方統編
 *   [45..53) 賣方統編
 *   [53..77) AES 加密驗證資訊
 *   [77..] ":**********:品項數:總品項數:編碼方式:品名1:數量1:單價1:..."
 * - 右 QR 以 "**" 開頭，延續 ":品名N:數量N:單價N:..."
 *
 * @param {string[]} qrTexts
 * @returns {{
 *   invoiceNumber: string,
 *   date: string,
 *   totalAmount: number,
 *   untaxedAmount: number,
 *   sellerBan: string,
 *   buyerBan: string,
 *   items: Array<{ name: string, qty: number, unitPrice: number, subtotal: number }>
 * } | null}
 */
export function parseTaiwanEInvoiceQrPair(qrTexts) {
    if (!Array.isArray(qrTexts) || qrTexts.length === 0) return null

    const cleaned = qrTexts.map(t => String(t || '').trim()).filter(Boolean)
    const leftQr = cleaned.find(t => /^[A-Z]{2}\d{15}.{60}/.test(t) || /^[A-Z]{2}\d{8}\d{7}.{4}[0-9A-Fa-f]{16}/.test(t))
    if (!leftQr || leftQr.length < 53) return null

    const rightQr = cleaned.find(t => t.startsWith('**')) || ''

    const track = leftQr.slice(0, 2)
    const num = leftQr.slice(2, 10)
    const invoiceNumber = `${track}-${num}`

    const rocYear = parseInt(leftQr.slice(10, 13), 10)
    const month = leftQr.slice(13, 15)
    const day = leftQr.slice(15, 17)
    const adYear = Number.isFinite(rocYear) ? rocYear + 1911 : new Date().getFullYear()
    const date =
        /^\d{2}$/.test(month) && /^\d{2}$/.test(day)
            ? `${adYear}-${month}-${day}`
            : formatDateToString(new Date())

    const untaxedAmount = parseInt(leftQr.slice(21, 29), 16)
    const totalAmount = parseInt(leftQr.slice(29, 37), 16)
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) return null

    const buyerBan = leftQr.slice(37, 45)
    const sellerBan = leftQr.slice(45, 53)

    // 解析品項明細（左 QR 第 77 碼後 + 右 QR 去除開頭 "**"）
    const items = []
    let combinedTail = ''
    if (leftQr.length > 77) {
        const afterFixed = leftQr.slice(77)
        // 財政部標準前導欄位：:**********:本碼品項數:總品項數:編碼方式:品名:數量:單價...
        const parts = afterFixed.split(':')
        // 找到編碼欄位後的品項起始位置（跳過開頭空字串、**********、品項數、總數、編碼）
        let startIdx = 0
        if (parts[0] === '') startIdx++
        if (parts[startIdx] && /^\*+$/.test(parts[startIdx])) startIdx++
        // 跳過三個數字欄位（本QR品項數、總品項數、編碼方式）
        if (
            /^\d+$/.test(parts[startIdx] || '') &&
            /^\d+$/.test(parts[startIdx + 1] || '') &&
            /^\d+$/.test(parts[startIdx + 2] || '')
        ) {
            startIdx += 3
        }
        combinedTail = parts.slice(startIdx).join(':')
    }

    if (rightQr) {
        const rightBody = rightQr.replace(/^\*+/, '').replace(/^:/, '')
        if (rightBody) {
            combinedTail = combinedTail ? `${combinedTail}:${rightBody}` : rightBody
        }
    }

    if (combinedTail) {
        const tokens = combinedTail.split(':')
        for (let i = 0; i + 2 < tokens.length; i += 3) {
            const name = tokens[i].trim()
            const qty = parseFloat(tokens[i + 1])
            const unitPrice = parseFloat(tokens[i + 2])
            if (name && Number.isFinite(qty) && qty > 0 && Number.isFinite(unitPrice) && unitPrice > 0) {
                items.push({
                    name,
                    qty,
                    unitPrice: roundMoney(unitPrice),
                    subtotal: roundMoney(qty * unitPrice),
                })
            }
        }
    }

    return {
        invoiceNumber,
        date,
        totalAmount: roundMoney(totalAmount),
        untaxedAmount: Number.isFinite(untaxedAmount) ? roundMoney(untaxedAmount) : 0,
        sellerBan: /^\d{8}$/.test(sellerBan) ? sellerBan : '',
        buyerBan: /^\d{8}$/.test(buyerBan) && buyerBan !== '00000000' ? buyerBan : '',
        items,
    }
}

const RECEIPT_HEADER_SKIP_RE =
    /^(?:電子發票證明聯|統一發票|交易明細|銷貨明細|收據|明細表|顧客聯|存根聯|隨機碼|賣方|買方|統編|統一編號|發票號碼|日期|時間|機台|單號|序號|\d{3}年\d{1,2}[-~]\d{1,2}月|[A-Z]{2}[- ]?\d{8}|[-=*_.\s]+)$/i

const RECEIPT_NON_ITEM_LINE_RE =
    /(?:合計|總計|總金額|應付|實付|總額|小計|稅額|營業稅|未稅|應稅|免稅|找零|收現|付現|實收|信用卡|刷卡|授權碼|卡號|載具|條碼|隨機碼|統編|統一編號|賣方|買方|地址|電話|TEL|FAX|SUBTOTAL|TOTAL|TAX|CHANGE|CASH|VISA|MASTER|JCB|AMOUNT DUE)/i

/**
 * 解析一般收據／發票 OCR 純文字（支援台灣感熱紙發票、餐飲／超商收據與英文收據）
 * @param {string} rawText
 * @param {{ defaultDate?: string }} [options]
 * @returns {{
 *   merchant: string,
 *   date: string,
 *   totalAmount: number | null,
 *   sellerBan: string,
 *   paymentHint: string,
 *   items: Array<{ name: string, qty: number, unitPrice: number, subtotal: number }>
 * }}
 */
export function parseReceiptText(rawText, options = {}) {
    const defaultDate = options.defaultDate || formatDateToString(new Date())
    if (typeof rawText !== 'string' || !rawText.trim()) {
        return {
            merchant: '',
            date: defaultDate,
            totalAmount: null,
            sellerBan: '',
            paymentHint: '',
            items: [],
        }
    }

    const normalized = normalizeFullWidthDigits(rawText).replace(/\r\n/g, '\n')
    const lines = normalized
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean)

    // 1. 擷取店名（取前 5 行中第一個像商家的有效行）
    let merchant = ''
    for (let i = 0; i < Math.min(lines.length, 6); i++) {
        const line = lines[i]
        if (
            line.length >= 2 &&
            line.length <= 40 &&
            !RECEIPT_HEADER_SKIP_RE.test(line) &&
            !/^\d{3,4}[-/年]\d{1,2}[-/月]\d{1,2}/.test(line) &&
            !/^(?:NT\$|\$)?\s*\d+(?:,\d{3})*(?:\.\d+)?$/.test(line)
        ) {
            merchant = line
            break
        }
    }

    // 2. 擷取日期（優先西元年 YYYY-MM-DD，其次民國年 YYY/MM/DD 或 民國YYY年MM月DD日）
    let date = defaultDate
    const westernMatch = normalized.match(/(?<!\d)(20\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})(?!\d)/)
    if (westernMatch) {
        date = `${westernMatch[1]}-${String(westernMatch[2]).padStart(2, '0')}-${String(westernMatch[3]).padStart(2, '0')}`
    } else {
        const rocMatch = normalized.match(/(?:民國\s*)?(?<!\d)(1\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})(?!\d)/)
        if (rocMatch) {
            const adYear = parseInt(rocMatch[1], 10) + 1911
            date = `${adYear}-${String(rocMatch[2]).padStart(2, '0')}-${String(rocMatch[3]).padStart(2, '0')}`
        }
    }

    // 3. 擷取統一編號
    const banMatch = normalized.match(/(?:統一編號|統編|賣方)\s*[:：]?\s*(\d{8})(?!\d)/)
    const sellerBan = banMatch ? banMatch[1] : ''

    // 4. 擷取支付方式提示
    let paymentHint = ''
    if (/(?:LINE\s*Pay)/i.test(normalized)) paymentHint = 'LINE Pay'
    else if (/(?:Apple\s*Pay)/i.test(normalized)) paymentHint = 'Apple Pay'
    else if (/(?:Google\s*Pay)/i.test(normalized)) paymentHint = 'Google Pay'
    else if (/街口/.test(normalized)) paymentHint = '街口支付'
    else if (/悠遊卡/.test(normalized)) paymentHint = '悠遊卡'
    else if (/一卡通/.test(normalized)) paymentHint = '一卡通'
    else if (/(?:信用卡|刷卡|VISA|MasterCard|Master|JCB|CARD)/i.test(normalized)) paymentHint = '信用卡'
    else if (/(?:現金|收現|付現|CASH)/i.test(normalized)) paymentHint = '現金'

    // 5. 擷取總金額（優先「總計／合計／應付／實付／TOTAL」，最後一個匹配優先，避免抓到小計）
    let totalAmount = null
    let subtotalFallback = null
    const totalLineRe =
        /(?:總計|合計|總金額|應付金額?|實付金額?|消費總計|總額|GRAND\s*TOTAL|AMOUNT\s*DUE|(?<!SUB)TOTAL)\s*[:：]?\s*(?:NT\$|TWD|NTD|\$|￥)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*(?:元|TX|T))?/i
    const subtotalLineRe =
        /(?:小計|SUBTOTAL)\s*[:：]?\s*(?:NT\$|\$)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/i

    for (const line of lines) {
        const tm = line.match(totalLineRe)
        if (tm) {
            const val = parseFloat(tm[1].replace(/,/g, '') + (tm[2] ? `.${tm[2]}` : ''))
            if (Number.isFinite(val) && val > 0) totalAmount = roundMoney(val)
            continue
        }
        const sm = line.match(subtotalLineRe)
        if (sm) {
            const val = parseFloat(sm[1].replace(/,/g, '') + (sm[2] ? `.${sm[2]}` : ''))
            if (Number.isFinite(val) && val > 0) subtotalFallback = roundMoney(val)
        }
    }

    // 6. 擷取逐行商品明細（例：「美式咖啡 65」、「茶葉蛋 x2 26」、「拿鐵 $120TX」）
    const items = []
    const itemLineRe =
        /^([^\d$￥\s].{0,28}?)\s+(?:[xX×*]\s*(\d+)\s+)?(?:NT\$|\$)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*(?:元|TX|T)?$/

    for (const line of lines) {
        if (line === merchant) continue
        if (RECEIPT_HEADER_SKIP_RE.test(line) || RECEIPT_NON_ITEM_LINE_RE.test(line)) continue
        if (/^\d{3,4}[-/年]\d{1,2}[-/月]\d{1,2}/.test(line)) continue

        const im = line.match(itemLineRe)
        if (im) {
            const name = im[1].replace(/[*#•·]+$/g, '').trim()
            const qty = im[2] ? parseInt(im[2], 10) : 1
            const priceVal = parseFloat(im[3].replace(/,/g, '') + (im[4] ? `.${im[4]}` : ''))
            if (name.length >= 1 && Number.isFinite(priceVal) && priceVal > 0 && priceVal < 1000000) {
                items.push({
                    name,
                    qty: qty > 0 ? qty : 1,
                    unitPrice: roundMoney(priceVal / (qty > 0 ? qty : 1)),
                    subtotal: roundMoney(priceVal),
                })
            }
        }
    }

    if (totalAmount === null) {
        if (subtotalFallback !== null) {
            totalAmount = subtotalFallback
        } else if (items.length > 0) {
            totalAmount = roundMoney(items.reduce((sum, it) => sum + it.subtotal, 0))
        }
    }

    return {
        merchant,
        date,
        totalAmount,
        sellerBan,
        paymentHint,
        items,
    }
}

/**
 * 根據商家或品項名稱推斷分類名稱
 * @param {string} hintText
 * @param {Array<string|object>} categories
 * @returns {string}
 */
function inferReceiptCategory(hintText, categories = []) {
    const catObjs = categories
        .map(c => (typeof c === 'string' ? { name: c.trim() } : c && c.name ? { ...c, name: c.name.trim() } : null))
        .filter(Boolean)
    if (catObjs.length === 0) return '飲食'

    const text = String(hintText || '')
    const merchantHints = [
        { re: /(?:星巴克|咖啡|便當|拉麵|餐飲|餐廳|麵|飯|早餐|午餐|晚餐|飲料|手搖|50嵐|麥當勞|肯德基|摩斯|壽司|火鍋|燒肉|麵包|蛋糕|茶|蛋|奶)/i, target: '飲食' },
        { re: /(?:中油|加油|台亞|停車|高鐵|台鐵|捷運|Uber|計程車|客運|悠遊卡加值)/i, target: '交通' },
        { re: /(?:7-11|全家|萊爾富|OK超商|全聯|家樂福|大潤發|好市多|Costco|寶雅|屈臣氏|康是美|小北|生活|衛生紙|牙膏|洗髮)/i, target: '日常' },
        { re: /(?:診所|醫院|藥局|掛號|藥品|保健|維他命|牙醫)/i, target: '醫療' },
        { re: /(?:威秀|秀泰|電影|誠品|書店|遊戲|Steam|KTV|展覽|門票)/i, target: '娛樂' },
    ]

    for (const hint of merchantHints) {
        if (hint.re.test(text)) {
            const matched = fuzzyMatchCategory(hint.target, catObjs)
            if (matched) return matched.name
        }
    }

    const fuzzy = fuzzyMatchCategory(text, catObjs)
    if (fuzzy) return fuzzy.name

    return fuzzyMatchCategory('日常', catObjs)?.name || catObjs[0].name
}

/**
 * 將解析後的收據轉換為 Protocol v2.1 Tool Call 清單（支援合併總額或拆分成多筆明細）
 * @param {object} parsedReceipt
 * @param {{ categories?: Array<string|object>, accounts?: Array<string|object> }} [contextData]
 * @param {'summary'|'itemized'} [mode='summary']
 * @returns {Array<object>}
 */
export function receiptToToolCalls(parsedReceipt, contextData = {}, mode = 'summary') {
    if (!parsedReceipt) return []
    const categories = Array.isArray(contextData.categories) ? contextData.categories : []
    const accounts = Array.isArray(contextData.accounts) ? contextData.accounts : []
    const catNames = categories.map(c => (typeof c === 'string' ? c : c?.name)).filter(Boolean)
    const accObjs = accounts
        .map(a => (typeof a === 'string' ? { name: a } : a && a.name ? a : null))
        .filter(Boolean)
    const accNames = accObjs.map(a => a.name)

    const matchedAcc = parsedReceipt.paymentHint
        ? fuzzyMatchAccount(parsedReceipt.paymentHint, accObjs)?.name || parsedReceipt.paymentHint
        : accObjs.find(a => a.type === 'cash' || /現金/.test(a.name))?.name || accNames[0] || '現金'

    const pools = { category: catNames, account: accNames }
    const date = parsedReceipt.date || formatDateToString(new Date())

    if (mode === 'itemized' && Array.isArray(parsedReceipt.items) && parsedReceipt.items.length > 0) {
        return parsedReceipt.items.map(item => {
            const desc = parsedReceipt.merchant
                ? `${parsedReceipt.merchant} - ${item.name}${item.qty > 1 ? ` x${item.qty}` : ''}`
                : `${item.name}${item.qty > 1 ? ` x${item.qty}` : ''}`
            const category = inferReceiptCategory(`${item.name} ${parsedReceipt.merchant || ''}`, categories)
            const args = {
                amount: roundMoney(item.subtotal),
                category,
                account: matchedAcc,
                description: desc,
                type: 'expense',
                date,
            }
            const v = validateCall('add_record', args, { pools })
            return { name: 'add_record', args, ...v }
        })
    }

    if (!parsedReceipt.totalAmount || !(parsedReceipt.totalAmount > 0)) {
        return []
    }

    const itemPreview =
        Array.isArray(parsedReceipt.items) && parsedReceipt.items.length > 0
            ? parsedReceipt.items
                  .slice(0, 3)
                  .map(i => i.name)
                  .join('、')
            : ''
    const merchantPart = parsedReceipt.merchant || (parsedReceipt.invoiceNumber ? `發票 ${parsedReceipt.invoiceNumber}` : '收據消費')
    const description = itemPreview ? `${merchantPart}（${itemPreview}）` : merchantPart
    const category = inferReceiptCategory(`${merchantPart} ${itemPreview}`, categories)

    const args = {
        amount: roundMoney(parsedReceipt.totalAmount),
        category,
        account: matchedAcc,
        description,
        type: 'expense',
        date,
    }
    const v = validateCall('add_record', args, { pools })
    return [{ name: 'add_record', args, ...v }]
}

/**
 * 影像前處理：縮放至最多 1600px、轉灰階並拉高對比度，強化感熱紙發票與收據辨識率
 * @param {HTMLImageElement|HTMLCanvasElement} img
 * @returns {HTMLCanvasElement}
 */
export function preprocessReceiptCanvas(img) {
    const srcW = img.naturalWidth || img.width || 0
    const srcH = img.naturalHeight || img.height || 0
    const maxDim = 1600
    const scale = srcW > maxDim || srcH > maxDim ? Math.min(maxDim / srcW, maxDim / srcH) : 1
    const w = Math.max(1, Math.round(srcW * scale))
    const h = Math.max(1, Math.round(srcH * scale))

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return canvas

    ctx.drawImage(img, 0, 0, w, h)
    try {
        const imgData = ctx.getImageData(0, 0, w, h)
        const data = imgData.data
        let minL = 255
        let maxL = 0
        for (let i = 0; i < data.length; i += 4) {
            const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])
            if (lum < minL) minL = lum
            if (lum > maxL) maxL = lum
        }
        const span = Math.max(1, maxL - minL)
        for (let i = 0; i < data.length; i += 4) {
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
            const stretched = Math.max(0, Math.min(255, Math.round(((lum - minL) / span) * 255)))
            data[i] = stretched
            data[i + 1] = stretched
            data[i + 2] = stretched
        }
        ctx.putImageData(imgData, 0, 0)
    } catch (_) {
        /* 無法讀取像素時維持原圖 */
    }
    return canvas
}

/**
 * 嘗試從影像 Canvas 偵測所有 QR Code（優先瀏覽器原生 BarcodeDetector，其次本地離線 ZXing）
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<string[]>}
 */
export async function scanQrCodesFromCanvas(canvas) {
    const found = new Set()

    // 1. 瀏覽器原生 BarcodeDetector（Android Chrome / WebView 支援一次偵測多顆 QR）
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
        try {
            const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
            const codes = await detector.detect(canvas)
            for (const c of codes || []) {
                if (c?.rawValue) found.add(c.rawValue)
            }
        } catch (_) {
            /* fallback to ZXing */
        }
    }

    // 2. 離線 ZXing 備援（分別掃描整張圖與左／右半部，以同時捕獲台灣電子發票雙 QR）
    if (found.size === 0 && canvas.width > 0 && canvas.height > 0) {
        try {
            const [{ ZXingHtml5QrcodeDecoder }, { Html5QrcodeSupportedFormats }] = await Promise.all([
                import('html5-qrcode/esm/zxing-html5-qrcode-decoder.js'),
                import('html5-qrcode/esm/core.js'),
            ])
            const decoder = new ZXingHtml5QrcodeDecoder(
                [Html5QrcodeSupportedFormats.QR_CODE],
                false,
                { log: () => {}, warn: () => {}, logError: () => {} }
            )
            const tryDecode = c => {
                try {
                    const res = decoder.decode(c)
                    if (res?.text) found.add(res.text)
                } catch (_) {
                    /* not found in region */
                }
            }
            tryDecode(canvas)
            if (found.size < 2) {
                const halfW = Math.floor(canvas.width / 2)
                for (const offsetX of [0, halfW]) {
                    const sub = document.createElement('canvas')
                    sub.width = halfW
                    sub.height = canvas.height
                    const subCtx = sub.getContext('2d')
                    if (subCtx) {
                        subCtx.drawImage(canvas, offsetX, 0, halfW, canvas.height, 0, 0, halfW, canvas.height)
                        tryDecode(sub)
                    }
                }
            }
        } catch (_) {
            /* ZXing 不可用時略過 */
        }
    }

    return Array.from(found)
}

/**
 * 讀取圖片檔案並依序執行 Tier 0（電子發票 QR）→ Tier 1（端側 OCR）→ Tier 2（收據結構化解析）
 * @param {File|Blob} file
 * @param {{
 *   ocrProvider?: (canvas: HTMLCanvasElement, dataUrl: string) => Promise<string|{ text: string, lines?: Array<object>, confidence?: number, backend?: string, durationMs?: number, modelVersion?: string }>,
 *   ocrService?: import('./ocrService.js').OcrService|null,
 *   ocrOptions?: object
 * }} [options]
 * @returns {Promise<{
 *   source: 'einvoice_qr'|'ocr'|'manual_needed',
 *   rawText: string,
 *   parsedReceipt: object|null,
 *   qrData: object|null,
 *   previewDataUrl: string,
 *   ocrMeta: object|null
 * }>}
 */
export async function recognizeReceiptImage(file, options = {}) {
    const previewDataUrl = await new Promise((resolveUrl, rejectUrl) => {
        const reader = new FileReader()
        reader.onload = () => resolveUrl(String(reader.result || ''))
        reader.onerror = () => rejectUrl(new Error('無法讀取收據圖片'))
        reader.readAsDataURL(file)
    })

    const img = await new Promise((resolveImg, rejectImg) => {
        const el = new Image()
        el.onload = () => resolveImg(el)
        el.onerror = () => rejectImg(new Error('圖片格式無法載入'))
        el.src = previewDataUrl
    })

    const processedCanvas = preprocessReceiptCanvas(img)

    // Tier 0：嘗試偵測台灣電子發票 QR Code（先掃原圖再掃前處理圖）
    const origCanvas = document.createElement('canvas')
    origCanvas.width = img.naturalWidth || img.width || 1
    origCanvas.height = img.naturalHeight || img.height || 1
    const origCtx = origCanvas.getContext('2d')
    if (origCtx) origCtx.drawImage(img, 0, 0)

    let qrTexts = await scanQrCodesFromCanvas(origCanvas)
    if (qrTexts.length === 0) {
        qrTexts = await scanQrCodesFromCanvas(processedCanvas)
    }

    const qrData = parseTaiwanEInvoiceQrPair(qrTexts)
    if (qrData) {
        return {
            source: 'einvoice_qr',
            rawText: qrTexts.join('\n'),
            parsedReceipt: {
                merchant: qrData.sellerBan ? `電子發票 (統編 ${qrData.sellerBan})` : `電子發票 ${qrData.invoiceNumber}`,
                invoiceNumber: qrData.invoiceNumber,
                date: qrData.date,
                totalAmount: qrData.totalAmount,
                sellerBan: qrData.sellerBan,
                paymentHint: '',
                items: qrData.items,
            },
            qrData,
            previewDataUrl,
            ocrMeta: null,
        }
    }

    // Tier 1：可插拔 OCR 引擎（自訂 Provider → OcrService CRNN/ONNX/Remote → Capacitor NativeOcr → Tesseract）
    let ocrText = ''
    let ocrMeta = null
    const ocrService = options.ocrService !== undefined ? options.ocrService : defaultOcrService

    try {
        if (typeof options.ocrProvider === 'function') {
            const rawResult = await options.ocrProvider(processedCanvas, previewDataUrl)
            if (rawResult && typeof rawResult === 'object') {
                ocrText = String(rawResult.text || '')
                ocrMeta = {
                    backend: rawResult.backend || 'custom',
                    confidence: rawResult.confidence ?? null,
                    lines: Array.isArray(rawResult.lines) ? rawResult.lines : [],
                    durationMs: rawResult.durationMs ?? null,
                    modelVersion: rawResult.modelVersion || '',
                }
            } else {
                ocrText = String(rawResult || '')
                ocrMeta = { backend: 'custom', confidence: null, lines: [], durationMs: null, modelVersion: '' }
            }
        } else if (ocrService && typeof ocrService.isEnabled === 'function' && ocrService.isEnabled()) {
            const ocrRes = await ocrService.recognizeCanvas(processedCanvas, {
                previewDataUrl,
                ...(options.ocrOptions || {}),
            })
            ocrText = String(ocrRes?.text || '')
            ocrMeta = {
                backend: ocrRes?.backend || 'onnx',
                confidence: ocrRes?.confidence ?? null,
                lines: Array.isArray(ocrRes?.lines) ? ocrRes.lines : [],
                durationMs: ocrRes?.durationMs ?? null,
                modelVersion: ocrRes?.modelVersion || '',
            }
        } else if (typeof window !== 'undefined' && window.Capacitor?.Plugins?.NativeOcr?.recognizeText) {
            const base64 = previewDataUrl.replace(/^data:image\/[^;]+;base64,/, '')
            const res = await window.Capacitor.Plugins.NativeOcr.recognizeText({ base64 })
            ocrText = String(res?.text || '')
            ocrMeta = {
                backend: 'native',
                confidence: res?.confidence ?? null,
                lines: Array.isArray(res?.lines) ? res.lines : [],
                durationMs: null,
                modelVersion: res?.modelVersion || 'native',
            }
        } else if (typeof window !== 'undefined' && typeof window.Tesseract?.recognize === 'function') {
            const res = await window.Tesseract.recognize(processedCanvas, 'chi_tra+eng')
            ocrText = String(res?.data?.text || '')
            ocrMeta = {
                backend: 'tesseract',
                confidence:
                    typeof res?.data?.confidence === 'number'
                        ? Math.round((res.data.confidence / 100) * 10000) / 10000
                        : null,
                lines: [],
                durationMs: null,
                modelVersion: 'tesseract',
            }
        }
    } catch (err) {
        console.warn('[ReceiptScanner] OCR 辨識失敗，改為手動貼上或輸入:', err)
    }

    if (ocrText.trim()) {
        const parsedReceipt = parseReceiptText(ocrText)
        return {
            source: 'ocr',
            rawText: ocrText,
            parsedReceipt,
            qrData: null,
            previewDataUrl,
            ocrMeta,
        }
    }

    return {
        source: 'manual_needed',
        rawText: '',
        parsedReceipt: null,
        qrData: null,
        previewDataUrl,
        ocrMeta,
    }
}
