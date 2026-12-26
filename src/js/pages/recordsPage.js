import { RecordsListManager } from '../recordsList.js'

export class RecordsPage {
    constructor(app) {
        this.app = app
    }

    async render(params) {
        // Destroy previous instance to prevent event listener memory leaks
        if (this._recordsListManager) {
            this._recordsListManager.destroy()
        }
        this.app.appContainer.innerHTML = `
            <div class="page active p-4 pb-24 md:pb-8 max-w-3xl mx-auto">
                <!-- Header -->
                <div class="flex items-center pb-2 justify-between">
                    <button id="prev-period-btn" class="w-10 h-10 shrink-0 flex items-center justify-center text-wabi-text-secondary hover:text-wabi-primary hover:bg-wabi-bg rounded-full transition-colors">
                        <i class="fa-solid fa-chevron-left"></i>
                    </button>
                    <h1 id="records-header-title" class="text-wabi-primary text-lg font-bold text-center flex-1 min-w-0 truncate whitespace-nowrap tabular-nums cursor-pointer hover:bg-wabi-bg py-1 rounded-lg transition-colors mx-2"></h1>
                    <button id="next-period-btn" class="w-10 h-10 shrink-0 flex items-center justify-center text-wabi-text-secondary hover:text-wabi-primary hover:bg-wabi-bg rounded-full transition-colors">
                        <i class="fa-solid fa-chevron-right"></i>
                    </button>
                </div>

                <!-- Search Bar -->
                <div class="mb-4 relative">
                    <i class="fa-solid fa-search absolute left-3 top-1/2 transform -translate-y-1/2 text-wabi-text-secondary"></i>
                    <input type="text" id="records-search-input" class="w-full pl-10 pr-10 py-2 bg-wabi-surface border border-wabi-border rounded-lg outline-none focus:ring-2 focus:ring-wabi-primary transition-all text-wabi-text-primary text-sm placeholder-gray-400" placeholder="搜尋紀錄備註或金額...">
                    <button id="records-clear-search-btn" class="hidden absolute right-3 top-1/2 transform -translate-y-1/2 text-wabi-text-secondary hover:text-wabi-primary p-1 focus:outline-none transition-colors" aria-label="清空搜尋">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>

                <!-- Period Filter (Date Filter) - New Row -->
                <div id="records-period-filter" class="wabi-segmented flex h-11 w-full items-center justify-center mb-3">
                    <button data-period="week" class="period-btn flex-1 h-full rounded-full px-3 py-1 text-sm font-medium text-wabi-text-secondary">週</button>
                    <button data-period="month" class="period-btn flex-1 h-full rounded-full px-3 py-1 text-sm font-medium wabi-pill-active">月</button>
                    <button data-period="year" class="period-btn flex-1 h-full rounded-full px-3 py-1 text-sm font-medium text-wabi-text-secondary">年</button>
                    <button data-period="custom" class="period-btn flex-1 h-full rounded-full px-3 py-1 text-sm font-medium text-wabi-text-secondary">自訂</button>
                </div>

                <!-- Type & Category Filters -->
                <div class="flex items-center gap-2 py-1.5 pr-4 overflow-x-auto no-scrollbar scroll-fade-right">
                    <div id="records-type-filter" class="wabi-segmented flex shrink-0 items-center justify-center">
                        <button data-type="all" class="type-btn h-full rounded-full px-3 py-1 text-sm font-medium whitespace-nowrap wabi-pill-active">全部</button>
                        <button data-type="expense" class="type-btn h-full rounded-full px-3 py-1 text-sm font-medium whitespace-nowrap text-wabi-text-secondary">支出</button>
                        <button data-type="income" class="type-btn h-full rounded-full px-3 py-1 text-sm font-medium whitespace-nowrap text-wabi-text-secondary">收入</button>
                    </div>
                    <button id="records-category-filter-btn" class="h-9 shrink-0 flex items-center justify-center gap-x-1.5 rounded-full bg-wabi-surface px-3.5 border border-wabi-border/70 shadow-sm whitespace-nowrap active:scale-95 transition-transform">
                        <p class="text-wabi-text-primary text-sm font-medium leading-normal whitespace-nowrap">類別</p>
                        <i class="fa-solid fa-chevron-down text-xs text-wabi-text-secondary"></i>
                    </button>
                    <button id="records-account-filter-btn" class="h-9 shrink-0 flex items-center justify-center gap-x-1.5 rounded-full bg-wabi-surface px-3.5 border border-wabi-border/70 shadow-sm whitespace-nowrap active:scale-95 transition-transform hidden">
                        <p class="text-wabi-text-primary text-sm font-medium leading-normal whitespace-nowrap">帳戶</p>
                        <i class="fa-solid fa-chevron-down text-xs text-wabi-text-secondary"></i>
                    </button>
                    <button id="records-fields-btn" class="h-9 shrink-0 flex items-center justify-center gap-x-1.5 rounded-full bg-wabi-surface px-3.5 border border-wabi-border/70 shadow-sm whitespace-nowrap active:scale-95 transition-transform">
                        <p class="text-wabi-text-primary text-sm font-medium leading-normal whitespace-nowrap">欄位</p>
                        <i class="fa-solid fa-chevron-down text-xs text-wabi-text-secondary"></i>
                    </button>
                </div>

                <!-- Summary Cards -->
                <div class="grid grid-cols-3 gap-2.5 my-4">
                    <div class="wabi-card p-3 text-center min-w-0">
                        <div class="text-xs text-wabi-text-secondary whitespace-nowrap">筆數</div>
                        <div id="record-count" class="text-base sm:text-lg font-bold text-wabi-primary tabular-nums whitespace-nowrap truncate mt-0.5">0</div>
                    </div>
                    <div class="wabi-tint-income p-3 text-center min-w-0">
                        <div class="text-xs text-wabi-income font-medium whitespace-nowrap">收入</div>
                        <div id="total-income" class="text-base sm:text-lg font-bold text-wabi-text-primary tabular-nums whitespace-nowrap truncate mt-0.5">$0</div>
                    </div>
                    <div class="wabi-tint-expense p-3 text-center min-w-0">
                        <div class="text-xs text-wabi-expense font-medium whitespace-nowrap">支出</div>
                        <div id="total-expense" class="text-base sm:text-lg font-bold text-wabi-text-primary tabular-nums whitespace-nowrap truncate mt-0.5">$0</div>
                    </div>
                </div>

                <!-- Transaction List -->
                <div id="records-list-container" class="flex flex-col space-y-1"></div>

                <!-- Modals -->
                <div id="records-modals-container"></div>
            </div>
        `
        const pageElement = this.app.appContainer.querySelector('.page')
        const recordsListManager = new RecordsListManager(
            this.app.dataService,
            this.app.categoryManager,
            pageElement
        )
        this._recordsListManager = recordsListManager
        if (params) {
            const groupIdParam = params.get('groupId')
            if (groupIdParam) {
                recordsListManager.highlightGroupId = groupIdParam
            }
        }
        recordsListManager.init()
    }

    destroy() {
        if (this._recordsListManager) {
            this._recordsListManager.destroy()
            this._recordsListManager = null
        }
    }
}
