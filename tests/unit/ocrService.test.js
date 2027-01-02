/**
 * ocrService.test.js — CRNN OCR 服務 API 與收據掃描整合單元測試
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
    OcrService,
    DEFAULT_OCR_MANIFEST,
    normalizeOcrManifest,
    parseCharsetText,
    computeOtsuThreshold,
    segmentReceiptLines,
    cropImageData,
    prepareCrnnInputTensor,
    ctcGreedyDecode,
} from '../../src/js/ocrService.js'
import {
    recognizeReceiptImage,
    setDefaultOcrService,
} from '../../src/js/receiptScannerService.js'

/** 建立合成白底黑條（模擬收據多行文字）的 RGBA ImageData */
function createSyntheticReceiptImage(width, height, darkBands = []) {
    const data = new Uint8ClampedArray(width * height * 4)
    // 填滿白紙背景
    for (let i = 0; i < data.length; i += 4) {
        data[i] = 250
        data[i + 1] = 250
        data[i + 2] = 250
        data[i + 3] = 255
    }
    // 畫出黑色文字區塊
    for (const band of darkBands) {
        for (let y = band.y; y < band.y + band.height; y++) {
            for (let x = band.x; x < band.x + band.width; x++) {
                if (x < 0 || x >= width || y < 0 || y >= height) continue
                const idx = (y * width + x) * 4
                data[idx] = 20
                data[idx + 1] = 20
                data[idx + 2] = 20
                data[idx + 3] = 255
            }
        }
    }
    return { data, width, height }
}

/** 依預期 token 序列建立單批次 logits（支援 TBC / BTC） */
function makeLogitsFromSequence(seq, numClasses, layout = 'TBC', high = 8.0, low = -2.0) {
    const T = seq.length
    const logits = new Float32Array(T * numClasses).fill(low)
    for (let t = 0; t < T; t++) {
        logits[t * numClasses + seq[t]] = high
    }
    const dims = layout === 'BTC' ? [1, T, numClasses] : [T, 1, numClasses]
    return { logits, dims }
}

describe('OcrService 純演算法工具函數', () => {
    it('parseCharsetText 保留空白字元行並清除 BOM 與空行', () => {
        const chars = parseCharsetText('\uFEFF0\r\n1\n \n元\n\n')
        expect(chars).toEqual(['0', '1', ' ', '元'])
    })

    it('normalizeOcrManifest 正確補齊預設值、解析相對 URL 並阻擋不安全協定', () => {
        const norm = normalizeOcrManifest(
            {
                version: '1.2.0',
                modelUrl: './crnn.onnx',
                charsetUrl: './charset.txt',
                preprocess: { imgHeight: 48, channels: 3, mean: 0.5, std: [0.5, 0.25, 0.5], layout: 'nhwc' },
                decode: { outputLayout: 'btc', blankIndex: 0 },
            },
            'https://cdn.example.com/ocr/ocr_manifest.json'
        )
        expect(norm.modelUrl).toBe('https://cdn.example.com/ocr/crnn.onnx')
        expect(norm.charsetUrl).toBe('https://cdn.example.com/ocr/charset.txt')
        expect(norm.preprocess.imgHeight).toBe(48)
        expect(norm.preprocess.channels).toBe(3)
        expect(norm.preprocess.mean).toEqual([0.5, 0.5, 0.5])
        expect(norm.preprocess.std).toEqual([0.5, 0.25, 0.5])
        expect(norm.preprocess.layout).toBe('NHWC')
        expect(norm.decode.outputLayout).toBe('BTC')

        expect(() =>
            normalizeOcrManifest({ modelUrl: 'javascript:alert(1)' })
        ).toThrow(/不支援的通訊協定/)
    })

    it('computeOtsuThreshold 與 segmentReceiptLines 正確切分多行文字並濾除純白影像', () => {
        const blank = createSyntheticReceiptImage(120, 80, [])
        expect(segmentReceiptLines(blank)).toEqual([])

        const gray = new Uint8Array([15, 20, 25, 240, 245, 250])
        const th = computeOtsuThreshold(gray)
        expect(th).toBeGreaterThanOrEqual(25)
        expect(th).toBeLessThan(240)

        const img = createSyntheticReceiptImage(200, 120, [
            { x: 20, y: 12, width: 120, height: 16 },
            { x: 16, y: 50, width: 150, height: 18 },
            { x: 30, y: 88, width: 100, height: 14 },
        ])
        const boxes = segmentReceiptLines(img)
        expect(boxes).toHaveLength(3)
        expect(boxes[0].y).toBeLessThan(boxes[1].y)
        expect(boxes[1].y).toBeLessThan(boxes[2].y)
        expect(boxes[0].width).toBeGreaterThanOrEqual(120)
        expect(boxes[1].width).toBeGreaterThanOrEqual(150)

        const cropped = cropImageData(img, boxes[0])
        expect(cropped.width).toBe(boxes[0].width)
        expect(cropped.height).toBe(boxes[0].height)
    })

    it('prepareCrnnInputTensor 等比縮放、寬度對齊、白底補邊並正確標準化', () => {
        // 建立 40x20 影像（寬高比 2:1），目標高 32 → 等比寬 64，對齊倍數 8 → 64
        // 再測試較窄 10x20（寬高比 0.5）→ 等比寬 16，被 minWidth=32 右側補白
        const narrow = createSyntheticReceiptImage(10, 20, [{ x: 0, y: 0, width: 10, height: 20 }])
        const out = prepareCrnnInputTensor(narrow, {
            imgHeight: 32,
            minWidth: 32,
            maxWidth: 320,
            widthMultiple: 4,
            channels: 1,
            layout: 'NCHW',
            mean: [0.5],
            std: [0.5],
            padValue: 255,
        })

        expect(out.dims).toEqual([1, 1, 32, 32])
        expect(out.resizedWidth).toBe(16)
        expect(out.data.length).toBe(32 * 32)
        // 左側深色像素 (20/255 - 0.5)/0.5 ≈ -0.843
        expect(out.data[0]).toBeLessThan(-0.7)
        // 右側補白區域 (255/255 - 0.5)/0.5 = 1.0
        expect(out.data[31]).toBeCloseTo(1.0, 4)

        // 驗證 RGB + NHWC + invert 模式
        const rgbOut = prepareCrnnInputTensor(narrow, {
            imgHeight: 16,
            minWidth: 16,
            maxWidth: 64,
            widthMultiple: 4,
            channels: 3,
            layout: 'NHWC',
            mean: [0, 0, 0],
            std: [1, 1, 1],
            padValue: 255,
            invert: true,
        })
        expect(rgbOut.dims).toEqual([1, 16, 16, 3])
        // 右側補白 255 反相後變 0 → 0.0
        expect(rgbOut.data[(0 * 16 + 15) * 3]).toBeCloseTo(0.0, 4)
    })

    it('ctcGreedyDecode 支援 TBC / BTC、重複折疊、blank 分隔重複字元與信心度計算', () => {
        const charset = ['總', '計', '1', '0', '5'] // blankIndex=0, charsetIncludesBlank=false → 1:'總', 2:'計', 3:'1', 4:'0', 5:'5'
        // 序列 [0, 1, 1, 2, 0, 3, 0, 3, 5, 5, 0] → "總計115"
        const { logits: tbcLogits, dims: tbcDims } = makeLogitsFromSequence(
            [0, 1, 1, 2, 0, 3, 0, 3, 5, 5, 0],
            6,
            'TBC'
        )
        const resTbc = ctcGreedyDecode(tbcLogits, tbcDims, charset, {
            outputLayout: 'TBC',
            blankIndex: 0,
            charsetIncludesBlank: false,
        })
        expect(resTbc.text).toBe('總計115')
        expect(resTbc.tokenIds).toEqual([1, 2, 3, 3, 5])
        expect(resTbc.confidence).toBeGreaterThan(0.95)

        // BTC + charsetIncludesBlank=true
        const charsetWithBlank = ['<blank>', 'A', 'B']
        const { logits: btcLogits, dims: btcDims } = makeLogitsFromSequence([1, 1, 0, 1, 2], 3, 'BTC')
        const resBtc = ctcGreedyDecode(btcLogits, btcDims, charsetWithBlank, {
            outputLayout: 'BTC',
            blankIndex: 0,
            charsetIncludesBlank: true,
        })
        expect(resBtc.text).toBe('AAB')
        expect(resBtc.timesteps).toBe(5)
    })
})

describe('OcrService 生命週期、ONNX/Remote/Custom 後端與 ReceiptScanner 整合', () => {
    const origFetch = globalThis.fetch

    beforeEach(() => {
        localStorage.clear()
        setDefaultOcrService(null)
    })

    afterEach(() => {
        globalThis.fetch = origFetch
        setDefaultOcrService(null)
    })

    it('downloadModel → loadModel → recognizeCanvas 完整串通 ONNX Runtime Web 管線', async () => {
        const fakeModelBytes = new Uint8Array([0x08, 0x07, 0x12, 0x04, 0x63, 0x72, 0x6e, 0x6e])
        const charsetText = '全\n聯\n總\n計\n1\n3\n4\n'

        globalThis.fetch = vi.fn(async url => {
            const s = String(url)
            if (s.endsWith('ocr_manifest.json')) {
                return new Response(
                    JSON.stringify({
                        version: '1.0.0',
                        modelUrl: './crnn.onnx',
                        charsetUrl: './charset.txt',
                        preprocess: DEFAULT_OCR_MANIFEST.preprocess,
                        decode: { outputLayout: 'TBC', blankIndex: 0, charsetIncludesBlank: false },
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            }
            if (s.endsWith('charset.txt')) {
                return new Response(charsetText, { status: 200 })
            }
            if (s.endsWith('crnn.onnx')) {
                return new Response(fakeModelBytes, {
                    status: 200,
                    headers: { etag: '"etag-v1"' },
                })
            }
            return new Response('not found', { status: 404 })
        })

        // 模擬兩行文字分別辨識為「全聯」與「總計134」
        const lineOutputs = [
            makeLogitsFromSequence([1, 2], 8, 'TBC'), // 全聯
            makeLogitsFromSequence([3, 4, 5, 6, 7], 8, 'TBC'), // 總計134
        ]
        let callIdx = 0
        const mockSession = {
            inputNames: ['input'],
            outputNames: ['logits'],
            run: vi.fn(async feeds => {
                expect(feeds.input).toBeDefined()
                expect(feeds.input.dims[0]).toBe(1)
                expect(feeds.input.dims[1]).toBe(1)
                expect(feeds.input.dims[2]).toBe(32)
                const out = lineOutputs[callIdx++] || lineOutputs[lineOutputs.length - 1]
                return { logits: { data: out.logits, dims: out.dims } }
            }),
            release: vi.fn(async () => {}),
        }
        const mockOrt = {
            InferenceSession: { create: vi.fn(async () => mockSession) },
            Tensor: class MockTensor {
                constructor(type, data, dims) {
                    this.type = type
                    this.data = data
                    this.dims = dims
                }
            },
        }

        const svc = new OcrService({ ortLoader: async () => mockOrt })
        const progressEvents = []
        const dl = await svc.downloadModel('https://models.example.com/ocr_manifest.json', ev =>
            progressEvents.push(ev)
        )

        expect(dl.charsetSize).toBe(7)
        expect(dl.sizeBytes).toBe(fakeModelBytes.byteLength)
        expect(progressEvents.some(e => e.stage === 'model' && e.percent === 100)).toBe(true)
        expect(svc.isModelDownloaded()).toBe(true)

        await svc.loadModel()
        expect(svc.isLoaded).toBe(true)

        const receiptImg = createSyntheticReceiptImage(200, 90, [
            { x: 20, y: 12, width: 120, height: 16 },
            { x: 20, y: 52, width: 140, height: 16 },
        ])
        const ocrRes = await svc.recognizeCanvas(receiptImg)
        expect(ocrRes.backend).toBe('onnx')
        expect(ocrRes.text).toBe('全聯\n總計134')
        expect(ocrRes.lines).toHaveLength(2)
        expect(ocrRes.confidence).toBeGreaterThan(0.95)
        expect(ocrRes.modelVersion).toBe('1.0.0')

        // 檢查更新（模擬遠端升級為 1.1.0）
        globalThis.fetch = vi.fn(async () =>
            new Response(JSON.stringify({ version: '1.1.0', modelUrl: './crnn.onnx' }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            })
        )
        const upd = await svc.checkForModelUpdate()
        expect(upd).toEqual({ hasUpdate: true, remoteVersion: '1.1.0', localVersion: '1.0.0' })

        // 刪除快取並釋放 session
        await svc.deleteModel()
        expect(mockSession.release).toHaveBeenCalledTimes(1)
        expect(svc.isModelDownloaded()).toBe(false)
        expect(svc.isLoaded).toBe(false)
    })

    it('downloadModel 在 SHA-256 不符時拒絕寫入快取', async () => {
        globalThis.fetch = vi.fn(async url => {
            if (String(url).endsWith('.onnx')) {
                return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })
            }
            return new Response('a\nb\n', { status: 200 })
        })

        const svc = new OcrService()
        await expect(
            svc.downloadModel({
                version: '1.0.0',
                modelUrl: 'https://models.example.com/bad.onnx',
                charset: ['a', 'b'],
                sha256: '0'.repeat(64),
            })
        ).rejects.toThrow(/SHA-256 校驗失敗/)
        expect(svc.isModelDownloaded()).toBe(false)
    })

    it('支援 remote 本機 Python 開發伺服器後端與自訂 LineDetector / Backend 註冊', async () => {
        globalThis.fetch = vi.fn(async (url, init) => {
            expect(url).toBe('http://localhost:8000/ocr')
            const body = JSON.parse(init.body)
            expect(body.imageBase64).toBe('QUJD')
            expect(body.mode).toBe('receipt')
            return new Response(
                JSON.stringify({
                    text: '星巴克\n美式咖啡 110\n總計 110',
                    confidence: 0.93,
                    modelVersion: 'crnn-dev-e10',
                    lines: [
                        { text: '星巴克', confidence: 0.95 },
                        { text: '美式咖啡 110', confidence: 0.92 },
                        { text: '總計 110', confidence: 0.92 },
                    ],
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
        })

        const svc = new OcrService()
        svc.setConfig({ enabled: true, backend: 'remote', remoteEndpoint: 'http://localhost:8000/ocr' })
        const remoteRes = await svc.recognizeCanvas(
            { toDataURL: () => 'data:image/png;base64,QUJD' }
        )
        expect(remoteRes.backend).toBe('remote')
        expect(remoteRes.text).toContain('星巴克')
        expect(remoteRes.confidence).toBe(0.93)
        expect(remoteRes.modelVersion).toBe('crnn-dev-e10')

        // 註冊自訂 LineDetector + 張量層自訂 CRNN Backend
        const customDetector = vi.fn(() => [{ x: 0, y: 0, width: 40, height: 20 }])
        svc.registerLineDetector(customDetector)
        svc.registerBackend('mock-crnn', {
            runCrnn: vi.fn(async () => makeLogitsFromSequence([1, 2, 3], 4, 'TBC')),
        })
        await svc.loadModel({ backend: 'mock-crnn', charset: ['9', '5', '元'] })
        const customRes = await svc.recognizeCanvas(
            createSyntheticReceiptImage(40, 20, [{ x: 2, y: 2, width: 30, height: 12 }]),
            { backend: 'mock-crnn' }
        )
        expect(customDetector).toHaveBeenCalledTimes(1)
        expect(customRes.text).toBe('95元')
    })

    it('recognizeReceiptImage 在 OcrService 啟用時自動執行 Tier 1 並產出 parsedReceipt 與 ocrMeta', async () => {
        // Mock FileReader 與 Image 以便於 jsdom 環境走完 recognizeReceiptImage 全流程
        const OrigFileReader = globalThis.FileReader
        const OrigImage = globalThis.Image

        class MockFileReader {
            readAsDataURL() {
                this.result = 'data:image/png;base64,iVBORw0KGgo='
                if (typeof this.onload === 'function') this.onload()
            }
        }
        class MockImage {
            set src(val) {
                this._src = val
                this.naturalWidth = 100
                this.naturalHeight = 60
                this.width = 100
                this.height = 60
                if (typeof this.onload === 'function') this.onload()
            }
        }

        globalThis.FileReader = MockFileReader
        globalThis.Image = MockImage

        try {
            const svc = new OcrService()
            svc.registerBackend('stub-ocr', {
                recognizeCanvas: vi.fn(async () => ({
                    text: '全聯福利中心\n115/12/26\n鮮奶 89\n吐司 45\n總計 134',
                    lines: [
                        { text: '全聯福利中心', confidence: 0.96, box: null },
                        { text: '總計 134', confidence: 0.94, box: null },
                    ],
                    confidence: 0.95,
                    modelVersion: 'crnn-1.0',
                })),
            })

            // 1. 停用狀態不呼叫 OcrService（保持既有行為完全不變）
            svc.setConfig({ enabled: false, backend: 'stub-ocr' })
            setDefaultOcrService(svc)
            const disabledRes = await recognizeReceiptImage(new Blob(['fake'], { type: 'image/png' }))
            expect(disabledRes.source).toBe('manual_needed')
            expect(disabledRes.parsedReceipt).toBeNull()

            // 2. 啟用狀態自動透過 OcrService 辨識並解析金額與品項
            svc.setEnabled(true)
            const enabledRes = await recognizeReceiptImage(new Blob(['fake'], { type: 'image/png' }))
            expect(enabledRes.source).toBe('ocr')
            expect(enabledRes.parsedReceipt.merchant).toBe('全聯福利中心')
            expect(enabledRes.parsedReceipt.totalAmount).toBe(134)
            expect(enabledRes.parsedReceipt.items).toHaveLength(2)
            expect(enabledRes.ocrMeta).toMatchObject({
                backend: 'stub-ocr',
                confidence: 0.95,
                modelVersion: 'crnn-1.0',
            })
        } finally {
            globalThis.FileReader = OrigFileReader
            globalThis.Image = OrigImage
        }
    })
})
