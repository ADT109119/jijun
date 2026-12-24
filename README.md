<div align="center">

# 輕鬆記帳 Easy Accounting

**隱私優先、100% 離線可用、支援純自架與 Android 桌面小工具的現代化個人與家庭記帳本**

[繁體中文](README.md) · [English](README_en.md)

[![立即體驗 Web App](https://img.shields.io/badge/Web%20App-立即免費使用-2f6f4e?style=for-the-badge&logo=googlechrome&logoColor=white)](https://jijun.the-walking-fish.com/)
[![GitHub Release](https://img.shields.io/github/v/release/ADT109119/jijun?style=for-the-badge&logo=github)](https://github.com/ADT109119/jijun/releases)
[![Docker Hub](https://img.shields.io/docker/v/adt109119/jijun?sort=semver&style=for-the-badge&logo=docker&label=Docker%20Hub)](https://hub.docker.com/r/adt109119/jijun)

[![Docker Pulls](https://img.shields.io/docker/pulls/adt109119/jijun?logo=docker&color=blue)](https://hub.docker.com/r/adt109119/jijun)
[![Docker Image Size](https://img.shields.io/docker/image-size/adt109119/jijun/latest?logo=docker)](https://hub.docker.com/r/adt109119/jijun)
[![Docker Image CI](https://github.com/ADT109119/jijun/actions/workflows/docker-image.yml/badge.svg)](https://github.com/ADT109119/jijun/actions/workflows/docker-image.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

<br />

![](banner.png)

🌐 **[線上立即使用（免註冊）](https://jijun.the-walking-fish.com/)** ｜ 🐳 **[純自架部署手冊](SELF_HOST.md)** ｜ 📋 **[完整更新日誌](CHANGE_LOG.md)**

</div>

---

## ✨ 為什麼選擇「輕鬆記帳」？

市面上多數記帳 App 不是強制註冊登入、把消費紀錄上傳到別人的伺服器，就是充斥訂閱付費牆與卡頓的廣告。**輕鬆記帳**想做一個真正屬於你自己的記帳工具：

| 亮點 | 說明 |
| :--- | :--- |
| 🔒 **隱私自主・免註冊即用** | 打開就能直接記帳，資料 100% 儲存在你的裝置（Web IndexedDB／Android 原生 SQLite），首屏零外部 CDN、無追蹤，完全離線也能順暢運作。 |
| ⚡ **貼近原生 App 的順暢手感** | 內建計算機小鍵盤、單鍵快速分類預算、彈窗式欠款與群組標記；Android 版提供免開 App 的**桌面計算機記帳小工具**，在桌面就能完成一筆紀錄。 |
| ☁️ **同步方式由你決定** | 支援 **Google Drive** 個人備份同步與家庭共用帳本，也提供 **Docker 一鍵純自架伺服器**（不綁 Google、無廣告、支援僅限 CLI 管理帳號）。 |
| 🧩 **平常極簡・進階隨開即用** | 預設只保留最純粹的日常記帳；需要時再開啟多帳本、信用卡分期、欠款分帳、退休試算、端側離線 AI 語音記帳與外掛商店，不把介面塞成一團。 |

---

## 📸 畫面預覽

| 首頁總覽與預算追蹤 | 快速記帳與分類選擇 | 統計報表與收支分析 |
| :---: | :---: | :---: |
| ![](https://github.com/user-attachments/assets/a1c3ddab-6004-433d-bcdd-6b7d5cb1c59f) | ![](https://github.com/user-attachments/assets/f0e268d0-abec-4e5c-8384-38e0194dffb2) | ![](https://github.com/user-attachments/assets/07156d1d-3fef-4ac4-950d-46f61746e026) |

---

## 🚀 核心功能一覽

### 💰 日常記帳與預算控管
- **順手記帳輸入**：內建四則運算計算機鍵盤、常用項目快速帶入、記帳前餘額不足與信用卡超額警示。
- **單鍵分類預算**：點選分類標籤即可直接填入金額並即時顯示合計與超支水位圖；支援排除特定分類、連動月份回顧與未來月預覽。
- **多維度統計與行事曆金流**：支出分類圓餅圖、跨月／跨年結構比較（支援 CSV 匯出），以及顯示每日收支與信用卡繳款日的行事曆檢視。
- **多帳本與獨立分類**：個人、家庭、旅遊帳本自由切換，每本帳本可獨立自訂分類、圖示與排序。

### 📊 進階財務工具（可於設定自由開關）
- **多帳戶與信用卡管理**：即時計算可用額度、區分已出帳／未出帳消費，支援真實信用卡分期、自動扣繳平帳與手動餘額校正。
- **欠款借貸與群組分帳**：在記帳頁透過彈窗快速標記「別人欠我／我欠別人」或歸入旅遊・聚餐群組，支援部分還款、一鍵結清與聯絡人明細匯出。
- **週期交易與分期攤提**：房租、訂閱費、大額分期到期自動入帳，並支援首付與利率試算。
- **退休資產模擬**：內建 Monte Carlo 模擬與歷史報酬重演（支援台灣加權報酬指數、0050、美股 S&P 500），協助評估長期資產與提領策略。

### 📱 跨平台原生體驗與擴充生態
- **Android 桌面小工具**：5 款會自動跟隨系統深淺色與自訂主題配色的桌面小工具（計算機直接記帳、行事曆金流、快速分類捷徑等）。
- **端側離線 AI 語音記帳**：在瀏覽器本機運行輕量語言模型（WASM），不需連網即可口述消費並自動填入金額、分類、日期與帳戶。
- **深淺色模式與主題商店**：支援跟隨系統自動切換深淺色，內建櫻花粉、深海湛藍、賽博龐克等多款主題，並支援 JSON 自訂配色與圖示。
- **沙箱化外掛系統與新手導覽**：可自由安裝外掛擴充首頁小工具與功能，並內建互動式新手導覽，第一次使用也能快速上手。

---

## 🐳 Docker 一鍵純自架（Self-Hosted）

不想依賴任何雲端大廠？使用官方 Docker 映像檔 [`adt109119/jijun`](https://hub.docker.com/r/adt109119/jijun)，單一容器、單一連接埠即可同時提供**無廣告前端 PWA ＋ 同步與備份伺服器**（採用 Node.js 原生 SQLite，零外部資料庫依賴，支援跨帳號家庭共用帳本）。

### Docker Compose（推薦）

```yaml
services:
  easy-accounting:
    image: adt109119/jijun:latest
    container_name: easy-accounting
    restart: unless-stopped
    ports:
      - "8080:8080"
    environment:
      # 管理員初始 PIN 碼（必填，建議用 openssl rand -hex 32 產生）
      - SELF_HOST_ADMIN_TOKEN=your_secure_admin_token_here_at_least_16_chars
      # 純自架模式（不需 Google OAuth 憑證）
      - DISABLE_GOOGLE_OAUTH=1
      # 阻擋搜尋引擎爬蟲收錄（預設 1）
      - NO_INDEX=1
      # 進階安全：設為 1 可關閉網頁註冊與管理員面板，僅允許伺服器 CLI 管理帳號
      # - SELF_HOST_DISABLE_WEB_ADMIN=1
      # 若置於 Nginx / Caddy / Cloudflare Tunnel 反代後方，請設為 1
      - TRUST_PROXY=0
    volumes:
      - ./data:/app/data
```

```bash
docker compose up -d
```

啟動後瀏覽 `http://<你的伺服器IP>:8080/`，前往「設定 → 雲端備份&同步 → 自架伺服器」，以帳號 `admin` 與 `SELF_HOST_ADMIN_TOKEN` 登入即可開始多裝置自動同步。

> 完整環境變數、反向代理 HTTPS、SQLite 熱備份與 `admin-cli.js` 指令說明，請參閱 **[純自架部署完整手冊（SELF_HOST.md）](SELF_HOST.md)**。

---

## 🛠️ 本機開發與建置

採用原生 HTML / CSS / JavaScript 搭配 **Vite**、**Tailwind CSS**、**Chart.js**、**Capacitor（Android）** 與 **Node.js `node:sqlite`**，零前端框架負擔。

```bash
# 安裝依賴
npm install

# 啟動開發伺服器 (http://localhost:3000)
npm run dev

# 執行單元測試（Vitest）與程式碼檢查
npm test
npm run lint

# 建置正式版（自動注入版號與 Service Worker 離線快取清單）
npm run build
```

### Android 建置（Capacitor）

```bash
# 1. 先建置前端產物（必做）
npm run build

# 2. 同步至 Android 原生專案
npx cap sync android

# 3. 開啟 Android Studio 進行簽署打包或實機測試
npx cap open android
```

<details>
<summary>📂 檢視專案目錄結構</summary>

```text
jijun/
├── src/
│   ├── js/
│   │   ├── main.js                # 主應用程式與路由控制
│   │   ├── dataService.js         # IndexedDB / Android SQLite 資料存取層
│   │   ├── syncService.js         # Google Drive 與自架伺服器雙通道同步
│   │   ├── aiService.js           # 端側離線 AI 語音記帳（WASM/wllama）
│   │   ├── budgetManager.js       # 全局與分類預算管理
│   │   ├── debtManager.js         # 欠款與群組分帳邏輯
│   │   ├── retirementReport.js    # 退休 Monte Carlo 與歷史重演引擎
│   │   ├── themeManager.js        # 深淺色與自訂主題系統
│   │   ├── pluginManager.js       # 沙箱化外掛系統
│   │   ├── tourManager.js         # 互動式新手與功能導覽
│   │   └── pages/                 # 各功能頁面模組
│   └── css/main.css               # 主樣式表
├── server/                        # Docker 自架同步伺服器（Node.js + SQLite WAL + Admin CLI）
├── android/                       # Capacitor Android 原生專案與桌面小工具
├── public/                        # PWA manifest、圖示、內建主題與外掛
└── tests/                         # Vitest 單元測試套件
```

</details>

---

## 📚 相關文件

- **[English Documentation](README_en.md)** — Complete documentation in English
- **[完整更新日誌（CHANGE_LOG.md）](CHANGE_LOG.md)** — 歷代版本功能與修復紀錄
- **[純自架部署完整手冊（SELF_HOST.md）](SELF_HOST.md)** — Docker 部署、環境變數、HTTPS 反代與 CLI 維運
- **[主題開發指南（THEME_DEV_GUIDE.md）](THEME_DEV_GUIDE.md)** — 自訂配色、SVG 圖示與主題商店規格
- **[擴充功能開發指南（PLUGIN_DEV_GUIDE.md）](PLUGIN_DEV_GUIDE.md)** — 外掛沙箱 API 與首頁小工具開發
- **[Per-Device 同步架構規格（English）](docs/PER_DEVICE_SYNC_en.md)** — 多人共用帳本同步協定設計

---

## 🤝 貢獻與授權

歡迎提交 Issue 回報建議或發起 Pull Request 一起改善「輕鬆記帳」！

<a href="https://github.com/ADT109119/jijun/graphs/contributors" target="_blank">
  <img src="https://contrib.rocks/image?repo=ADT109119/jijun" alt="Contributors" />
</a>

本專案採用 **[MIT License](LICENSE)** 開源授權。
