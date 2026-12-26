export class PrivacyPage {
    constructor(app) {
        this.app = app
    }

    async render() {
        this.app.appContainer.innerHTML = `
            <div class="page active p-4 pb-24 md:pb-8 max-w-3xl mx-auto">
                <div class="flex items-center justify-between mb-6">
                    <a href="#settings" class="text-wabi-text-secondary hover:text-wabi-primary">
                        <i class="fa-solid fa-chevron-left text-xl"></i>
                    </a>
                    <h1 class="text-xl font-bold text-wabi-primary">隱私權政策</h1>
                    <div class="w-6"></div>
                </div>
                <div class="bg-wabi-surface rounded-xl shadow-sm border border-wabi-border p-6 mb-8 text-wabi-text-primary space-y-4 leading-relaxed">
                    <p>感謝您使用「輕鬆記帳 2.0」（以下簡稱本應用程式）。我們非常重視您的隱私權，請閱讀以下政策以了解我們如何處理您的資料：</p>
                    
                    <h2 class="text-lg font-bold text-wabi-primary mt-6">1. 本機資料儲存</h2>
                    <p>本應用程式支援漸進式網頁應用程式 (PWA) 與 Android 原生版本，您的所有記帳與帳戶資料皆優先儲存於您個人裝置的本機資料庫（瀏覽器 IndexedDB 或裝置本機儲存空間）中。開發者與任何第三方伺服器均無法主動獲取、查看或收集您的個人記帳資料。</p>
                    
                    <h2 class="text-lg font-bold text-wabi-primary mt-6">2. 雲端備份&同步功能</h2>
                    <p>若您選擇啟用「雲端備份&同步」功能，本應用程式將透過 Google 登入要求授權，將資料備份至您個人的 Google Drive 應用程式資料夾，或您自行架設的同步伺服器。備份資料僅供您跨裝置同步與還原使用，開發者伺服器不經手亦無法存取您的資料。</p>

                    <h2 class="text-lg font-bold text-wabi-primary mt-6">3. 裝置權限說明</h2>
                    <ul class="list-disc pl-5 space-y-1.5">
                        <li><strong>相機權限</strong>：僅於您主動使用「掃描 QR Code 加入共用帳本」時向系統請求，影像僅在裝置本機端即時解碼，不會儲存或上傳至任何伺服器。</li>
                        <li><strong>麥克風／語音辨識</strong>：僅於您主動開啟實驗室「AI 離線記帳語音助手」並點擊語音輸入時使用，語音轉文字透過系統／瀏覽器語音辨識處理，記帳語意解析於裝置本機端離線模型完成。</li>
                        <li><strong>通知權限</strong>：僅於您主動開啟「每日記帳提醒」時用於在裝置本機排程提醒通知。</li>
                        <li><strong>網路連線</strong>：用於選用的雲端同步（Google Drive 或自架伺服器）、選用的離線 AI 模型檔下載（Hugging Face）、官方外掛／主題商店清單與版本檢查（GitHub），以及廣告載入。</li>
                    </ul>
                    
                    <h2 class="text-lg font-bold text-wabi-primary mt-6">4. 廣告與第三方服務</h2>
                    <p>為了維持應用程式的營運與開發，本應用程式於 Android 版本使用 Google AdMob、於網頁版本使用 Google AdSense 提供廣告內容。這些第三方服務可能會收集關於您的設備、廣告 ID（AD_ID）、IP 地址與應用程式互動的匿名數據，以提供個人化或非個人化的廣告（於歐盟／英國等地區並透過 Google UMP 提供同意管理）。關於其資料收集與使用方式，請參閱 <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer" class="text-wabi-accent underline">Google 隱私權政策</a>。</p>

                    <h2 class="text-lg font-bold text-wabi-primary mt-6">5. 資料刪除</h2>
                    <p>您隨時可自主完整刪除個人資料：<br>
                    (1) 前往「設定 → 資料管理 → 清除與刪除資料」，選擇「清空目前帳本資料」或「清除所有本機資料（恢復原廠設定）」；亦可直接解除安裝應用程式或透過瀏覽器清除網站資料。<br>
                    (2) 若曾啟用雲端備份&同步，可於「設定 → 清除與刪除資料」或「雲端備份&同步」頁面一鍵刪除 Google Drive 或自架伺服器上的所有個人備份與同步日誌，並可於 Google 帳號的「安全性 > 管理第三方應用程式存取權」移除本應用程式授權。</p>

                    <h2 class="text-lg font-bold text-wabi-primary mt-6">6. 政策更新與聯絡方式</h2>
                    <p>我們可能會因應功能調整或法規要求更新本隱私權政策。如對本政策或個人資料處理有任何疑問，請透過 Google Play 商店開發者聯絡資訊或 <a href="https://github.com/ADT109119/jijun/issues" target="_blank" rel="noopener noreferrer" class="text-wabi-accent underline">GitHub 專案頁面</a> 與我們聯繫。</p>
                </div>
            </div>
        `
    }
}
