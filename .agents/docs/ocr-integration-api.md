# 收據 CRNN OCR 模型對接規格（Agent / 開發參考）

> 本文件供開發與訓練 Agent 讀取，定義 `tools/receipt-ocr` 訓練之 **CRNN（CNN + BiLSTM/GRU + CTC）** 模型與主專案 [`src/js/ocrService.js`](../../src/js/ocrService.js)、[`src/js/receiptScannerService.js`](../../src/js/receiptScannerService.js) 之間的資料契約、匯出格式與推論 API。

---

## 1. 整體架構與執行順序

使用者在 AI 助理拍照／選擇收據圖片時，`recognizeReceiptImage()` 依序執行三層辨識：

1. **Tier 0（電子發票雙 QR Code）**：若圖中含台灣電子發票證明聯 QR，毫秒級直接解碼（不需走 OCR）。
2. **Tier 1（端側／可插拔 OCR）**：當 `app.ocrService.isEnabled() === true` 時，自動呼叫 `OcrService.recognizeCanvas()`：
   - **`onnx` 後端（推薦，PWA 與 Android 離線通用）**：
     `segmentReceiptLines`（或自訂 LineDetector）→ `prepareCrnnInputTensor` → `onnxruntime-web` 推論 → `ctcGreedyDecode`
   - **`remote` 後端（訓練期本機除錯用）**：直接將圖片 Base64 POST 給本機 Python FastAPI／Flask CRNN 服務，免先轉 ONNX 即可實測整體記帳流程。
   - **`native` 後端**：呼叫 Android `window.Capacitor.Plugins.NativeOcr.recognizeText({ base64 })`。
   - **自訂後端**：透過 `ocrService.registerBackend(name, adapter)` 註冊張量層（`runCrnn`）或整圖層（`recognizeCanvas`）推論器。
3. **Tier 2（結構化收據解析）**：將 OCR 純文字交給 `parseReceiptText()` → `receiptToToolCalls()`，產生可勾選／單獨執行的待記帳動作清單。

---

## 2. 模型發布檔案規格（`tools/receipt-ocr` 匯出產物）

訓練完畢後，請輸出以下三個檔案（可放至 Hugging Face / GitHub Release / 自架靜態目錄）：

| 檔案 | 說明 |
| :--- | :--- |
| `ocr_manifest.json` | 模型規格、前處理參數、CTC 解碼參數與校驗值 |
| `crnn_receipt.onnx` | 匯出的 ONNX 模型（支援動態寬度 `width` 維度） |
| `charset.txt` | UTF-8 純文字字表，**每行一個字元**（空白字元 `' '` 可單獨占一行，請勿 `.strip()` 空白行） |

### 2.1 `ocr_manifest.json` 範例

```json
{
  "schemaVersion": "1.0",
  "modelName": "jijun-receipt-crnn",
  "version": "1.0.0",
  "format": "onnx",
  "modelUrl": "./crnn_receipt.onnx",
  "charsetUrl": "./charset.txt",
  "sha256": "<crnn_receipt.onnx 的 64 碼小寫 SHA-256（可選，填了會強制校驗）>",
  "inputName": "input",
  "outputName": "logits",
  "preprocess": {
    "imgHeight": 32,
    "minWidth": 32,
    "maxWidth": 320,
    "widthMultiple": 4,
    "channels": 1,
    "layout": "NCHW",
    "mean": [0.5],
    "std": [0.5],
    "padValue": 255,
    "invert": false,
    "keepAspectRatio": true
  },
  "decode": {
    "type": "ctc_greedy",
    "outputLayout": "TBC",
    "blankIndex": 0,
    "charsetIncludesBlank": false
  },
  "detector": {
    "type": "projection",
    "minLineHeight": 10,
    "minRowInkRatio": 0.008,
    "mergeGapPx": 3,
    "padX": 6,
    "padY": 3,
    "maxLines": 80
  }
}
```

#### 關鍵欄位對齊檢查表
- **`preprocess.mean` / `std`**：前端計算公式為 `(pixel / 255.0 - mean) / std`。PyTorch 常見 `Normalize(0.5, 0.5)` 對應 `mean: [0.5], std: [0.5]`（映射到 `[-1, 1]`）；若訓練時僅除以 255（`[0, 1]`），設為 `mean: [0.0], std: [1.0]`。
- **`preprocess.widthMultiple`**：CRNN CNN 下採樣倍率（多為 `4` 或 `8`），前端會將等比縮放後的寬度向上對齊至此倍數，右側以 `padValue`（白紙為 `255`，黑底為 `0`）補齊。
- **`decode.outputLayout`**：
  - PyTorch `nn.LSTM(batch_first=False)` 預設輸出 `[T, B, C]` → 填 `"TBC"`。
  - 若使用 `batch_first=True` 輸出 `[B, T, C]` → 填 `"BTC"`。
- **`decode.blankIndex` 與 `charsetIncludesBlank`**：
  - PyTorch `nn.CTCLoss(blank=0)` 且 `charset.txt` **不含** `<blank>`（`idx=0` 為 blank、`idx=1` 對應 `charset[0]`）→ `blankIndex: 0, charsetIncludesBlank: false`。
  - 若 `charset.txt` 第 0 行已明確放 `<blank>` → `blankIndex: 0, charsetIncludesBlank: true`。
  - 若 blank 在最後一類（`num_classes - 1`）→ `blankIndex: <len(charset)>, charsetIncludesBlank: false`。

---

## 3. PyTorch CRNN 匯出 ONNX 參考片段

```python
import hashlib
import torch

model.eval()
dummy_input = torch.randn(1, 1, 32, 160)  # [B, C, H, W]

onnx_path = "export/crnn_receipt.onnx"
torch.onnx.export(
    model,
    dummy_input,
    onnx_path,
    input_names=["input"],
    output_names=["logits"],
    dynamic_axes={
        "input": {0: "batch", 3: "width"},
        "logits": {0: "time", 1: "batch"},  # 若為 BTC 請改為 {0: "batch", 1: "time"}
    },
    opset_version=17,
)

sha256 = hashlib.sha256(open(onnx_path, "rb").read()).hexdigest()
print("ONNX exported, sha256 =", sha256)
```

---

## 4. 訓練階段：本機 Python FastAPI 實測對接（`remote` 後端）

還沒匯出 ONNX 之前，可以直接起一個本機 HTTP 端點，讓 App 直接呼叫 PyTorch CRNN 權重做端到端驗證：

### 請求格式 (`POST /ocr`)
```json
{
  "imageBase64": "<PNG Base64 字串，不含 data:image/png;base64, 前綴>",
  "mimeType": "image/png",
  "mode": "receipt"
}
```
> 呼叫 `recognizeLine()` 時 `mode` 會是 `"line"`；整張收據辨識時為 `"receipt"`。

### 回應格式 (`200 OK`)
```json
{
  "text": "全聯福利中心\n115/12/26\n鮮奶 89\n吐司 45\n總計 134",
  "confidence": 0.94,
  "modelVersion": "crnn-dev-epoch12",
  "lines": [
    { "text": "全聯福利中心", "confidence": 0.96, "box": { "x": 12, "y": 8, "width": 180, "height": 28 } },
    { "text": "總計 134", "confidence": 0.92, "box": { "x": 12, "y": 140, "width": 140, "height": 26 } }
  ]
}
```

### 在瀏覽器 DevTools 立即開啟本機對接
```js
window.app.ocrService.setConfig({
    enabled: true,
    backend: 'remote',
    remoteEndpoint: 'http://localhost:8000/ocr',
})
```

---

## 5. 前端 JS API 一覽（`window.app.ocrService`）

### 5.1 下載並使用 ONNX 模型
```js
await window.app.ocrService.downloadModel(
    'https://your-host/models/ocr_manifest.json',
    ({ stage, percent }) => console.log(`[${stage}] ${percent}%`)
)
window.app.ocrService.setConfig({ enabled: true, backend: 'onnx' })
await window.app.ocrService.loadModel()

// 辨識整張收據 Canvas / ImageData
const result = await window.app.ocrService.recognizeCanvas(canvas)
// => { text, lines, confidence, backend, durationMs, modelVersion }

// 辨識單行已裁切文字圖
const lineResult = await window.app.ocrService.recognizeLine(lineCanvas)
// => { text, confidence, tokenIds, timesteps, backend, durationMs }
```

### 5.2 自訂推論後端與自訂切行偵測器
```js
// 抽換文字行偵測器（例如後續加上 DBNet 偵測模型）
window.app.ocrService.registerLineDetector(async (imageData, manifest) => {
    return [{ x: 10, y: 20, width: 240, height: 32 }]
})

// 註冊張量層自訂後端（OcrService 自動處理切行、前處理與 CTC 解碼）
window.app.ocrService.registerBackend('my-crnn', {
    async runCrnn(tensor, manifest) {
        // tensor = { data: Float32Array, dims: [1, C, H, W], width, height, resizedWidth }
        return { logits: float32Logits, dims: [T, 1, numClasses] }
    },
})
```
