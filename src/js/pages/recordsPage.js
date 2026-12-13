import { RecordsListManager } from '../recordsList.js'
import { attachQuickEntry } from '../compactQuickEntry.js'
import { formatDateToString, showToast, findDebtForRecord, buildDebtLookupMaps, customConfirm } from '../utils.js'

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
            <div class="page active p-4 pb-24 md:pb-8 max-w-3xl mx-auto compact-records-page">
                <div class="compact-records-toolbar">
                <!-- Header -->
                <div class="flex items-center pb-2 justify-between compact-records-date">
                    <button id="prev-period-btn" class="w-10 h-10 flex items-center justify-center text-wabi-text-secondary hover:text-wabi-primary hover:bg-wabi-bg rounded-full transition-colors">
                        <i class="fa-solid fa-chevron-left"></i>
                    </button>
                    <h1 id="records-header-title" class="text-wabi-primary text-lg font-bold text-center flex-1 cursor-pointer hover:bg-wabi-bg py-1 rounded transition-colors mx-2"></h1>
                    <button id="next-period-btn" class="w-10 h-10 flex items-center justify-center text-wabi-text-secondary hover:text-wabi-primary hover:bg-wabi-bg rounded-full transition-colors">
                        <i class="fa-solid fa-chevron-right"></i>
                    </button>
                </div>

                <!-- Search Bar -->
                <div class="mb-4 relative compact-records-search">
                    <i class="fa-solid fa-search absolute left-3 top-1/2 transform -translate-y-1/2 text-wabi-text-secondary"></i>
                    <input type="text" id="records-search-input" class="w-full pl-10 pr-10 py-2 bg-wabi-surface border border-wabi-border rounded-lg outline-none focus:ring-2 focus:ring-wabi-primary transition-all text-wabi-text-primary text-sm placeholder-gray-400" placeholder="搜尋紀錄備註或金額...">
                    <button id="records-clear-search-btn" class="hidden absolute right-3 top-1/2 transform -translate-y-1/2 text-wabi-text-secondary hover:text-wabi-primary p-1 focus:outline-none transition-colors" aria-label="清空搜尋">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>

                <!-- Period Filter (Date Filter) - New Row -->
                <div id="records-period-filter" class="flex h-10 w-full items-center justify-center rounded-lg bg-gray-200/50 p-1 mb-4">
                    <button data-period="week" class="period-btn flex-1 h-full rounded-md px-3 py-1 text-sm font-medium text-wabi-text-secondary">週</button>
                    <button data-period="month" class="period-btn flex-1 h-full rounded-md px-3 py-1 text-sm font-medium bg-wabi-surface text-wabi-primary shadow-sm">月</button>
                    <button data-period="year" class="period-btn flex-1 h-full rounded-md px-3 py-1 text-sm font-medium text-wabi-text-secondary">年</button>
                    <button data-period="custom" class="period-btn flex-1 h-full rounded-md px-3 py-1 text-sm font-medium text-wabi-text-secondary">自訂</button>
                </div>

                <!-- Type & Category Filters -->
                <div class="flex gap-2 py-2 overflow-x-auto compact-records-filters">
                    <div id="records-type-filter" class="flex items-center justify-center rounded-lg bg-gray-200/50 p-1">
                        <button data-type="all" class="type-btn flex-1 h-full rounded-md px-3 py-1 text-sm font-medium bg-wabi-surface text-wabi-primary shadow-sm">全部</button>
                        <button data-type="expense" class="type-btn flex-1 h-full rounded-md px-3 py-1 text-sm font-medium text-wabi-text-secondary">支出</button>
                        <button data-type="income" class="type-btn flex-1 h-full rounded-md px-3 py-1 text-sm font-medium text-wabi-text-secondary">收入</button>
                    </div>
                    <button id="records-category-filter-btn" class="h-9 shrink-0 flex items-center justify-center gap-x-1.5 rounded-full bg-wabi-surface px-4 border border-wabi-border">
                        <p class="text-wabi-text-primary text-sm font-medium leading-normal">類別</p>
                        <i class="fa-solid fa-chevron-down text-xs text-wabi-text-secondary"></i>
                    </button>
                    <button id="records-account-filter-btn" class="h-9 shrink-0 flex items-center justify-center gap-x-1.5 rounded-full bg-wabi-surface px-4 border border-wabi-border hidden">
                        <p class="text-wabi-text-primary text-sm font-medium leading-normal">帳戶</p>
                        <i class="fa-solid fa-chevron-down text-xs text-wabi-text-secondary"></i>
                    </button>
                    <button id="records-fields-btn" class="h-9 shrink-0 flex items-center justify-center gap-x-1.5 rounded-full bg-wabi-surface px-4 border border-wabi-border">
                        <p class="text-wabi-text-primary text-sm font-medium leading-normal">欄位</p>
                        <i class="fa-solid fa-chevron-down text-xs text-wabi-text-secondary"></i>
                    </button>
                </div>

                <a class="compact-records-full-add" href="#add"><i class="fa-solid fa-plus" aria-hidden="true"></i> 完整新增紀錄</a>
                </div>
                <form class="compact-quick-entry" hidden>
                    <input name="date" type="date" aria-label="日期" required>
                    <select name="type" aria-label="收支類型"><option value="expense">支出</option><option value="income">收入</option></select>
                    <select name="accountId" aria-label="帳戶"></select>
                    <select name="category" aria-label="分類" required></select>
                    <input name="description" type="text" aria-label="備註" placeholder="備註">
                    <input name="amount" type="text" inputmode="decimal" aria-label="金額" placeholder="金額" required>
                    <button name="save" type="submit">儲存</button>
                    <span role="status" aria-live="polite"></span>
                </form>
                <!-- Summary Cards -->
                <div class="grid grid-cols-3 gap-3 my-4 compact-records-summary">
                    <div class="bg-wabi-surface p-3 rounded-lg shadow-sm border border-wabi-border text-center">
                        <div class="text-sm text-wabi-text-secondary">筆數</div>
                        <div id="record-count" class="text-lg font-bold text-wabi-primary">0</div>
                    </div>
                    <div class="bg-wabi-surface p-3 rounded-lg shadow-sm border border-wabi-border text-center">
                        <div class="text-sm text-wabi-income">收入</div>
                        <div id="total-income" class="text-lg font-bold text-wabi-income">$0</div>
                    </div>
                    <div class="bg-wabi-surface p-3 rounded-lg shadow-sm border border-wabi-border text-center">
                        <div class="text-sm text-wabi-expense">支出</div>
                        <div id="total-expense" class="text-lg font-bold text-wabi-expense">$0</div>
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
        const initialization = recordsListManager.init()
        attachQuickEntry(this.app, recordsListManager, pageElement, {formatDateToString, showToast, findDebtForRecord, buildDebtLookupMaps, customConfirm}, initialization)
        Promise.resolve(initialization).catch(error => console.error('Records initialization failed', error))
    }
}
