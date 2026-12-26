import { StatisticsManager } from '../statistics.js'
import { CalendarCashFlow } from '../calendarCashFlow.js'
import { extractCalendarWidgetData } from '../widgetHelper.js'

export class StatsPage {
    constructor(app) {
        this.app = app
        this.calendarInstance = null
        this.statisticsManager = null
        this._renderSeq = 0
    }

    async render() {
        const renderSeq = ++this._renderSeq
        this.destroy()
        this._renderSeq = renderSeq

        this.app.appContainer.innerHTML = `
            <div class="page active max-w-3xl mx-auto">
                <header class="sticky top-0 z-10 flex shrink-0 items-center justify-between p-4 bg-wabi-bg/85 backdrop-blur-md border-b border-wabi-border/60">
                    <h1 class="text-lg font-bold text-wabi-primary flex-1 text-center">收支分析</h1>
                </header>
                <main class="flex-1 p-4 pb-24">
                    <div id="stats-container"></div>
                    <div id="stats-calendar-container" class="mt-6"></div>
                    <section class="mt-6">
                        <h2 class="text-sm font-semibold text-wabi-text-secondary mb-3 px-1">進階分析</h2>
                        <div class="grid grid-cols-1 gap-3">
                            <a href="#comparison" class="wabi-card flex items-center gap-3.5 p-3.5 hover:bg-wabi-primary/[0.02] active:scale-[0.99] transition-all">
                                <div class="size-10 rounded-xl bg-wabi-accent/15 text-wabi-accent flex items-center justify-center shrink-0">
                                    <i class="fa-solid fa-chart-column text-base"></i>
                                </div>
                                <div class="flex-1 min-w-0">
                                    <p class="text-sm font-bold text-wabi-text-primary truncate">跨月比較報表</p>
                                    <p class="text-xs text-wabi-text-secondary truncate">選擇 2–4 個月/年度，對比收支與分類變化</p>
                                </div>
                                <i class="fa-solid fa-chevron-right text-xs text-wabi-text-secondary/70 shrink-0"></i>
                            </a>
                            <a href="#retirement" class="wabi-card flex items-center gap-3.5 p-3.5 hover:bg-wabi-primary/[0.02] active:scale-[0.99] transition-all">
                                <div class="size-10 rounded-xl bg-wabi-primary/10 text-wabi-primary flex items-center justify-center shrink-0">
                                    <i class="fa-solid fa-umbrella-beach text-base"></i>
                                </div>
                                <div class="flex-1 min-w-0">
                                    <p class="text-sm font-bold text-wabi-text-primary flex items-center gap-1.5 flex-wrap"><span>退休分析</span><span class="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 font-medium whitespace-nowrap">實驗性</span></p>
                                    <p class="text-xs text-wabi-text-secondary truncate">Monte Carlo 模擬估算儲蓄支撐機率</p>
                                </div>
                                <i class="fa-solid fa-chevron-right text-xs text-wabi-text-secondary/70 shrink-0"></i>
                            </a>
                        </div>
                    </section>
                </main>
            </div>
        `

        const calendarContainer = this.app.appContainer.querySelector('#stats-calendar-container')
        this.calendarInstance = new CalendarCashFlow(
            this.app.dataService,
            this.app.categoryManager,
            calendarContainer,
            this.app.debtManager
        )
        await this.calendarInstance.render()
        if (renderSeq !== this._renderSeq) return

        // Sync calendar widget data
        const calendarData = extractCalendarWidgetData(this.calendarInstance)
        if (calendarData && typeof window !== 'undefined' && window.Capacitor && window.Capacitor.isNativePlatform()) {
            try {
                const { updateAndroidWidget } = await import('../widgetHelper.js')
                await updateAndroidWidget(this.app.dataService, this.app.budgetManager, calendarData)
            } catch (e) {
                console.warn('[Stats] Widget sync failed:', e)
            }
        }
        if (renderSeq !== this._renderSeq) return

        const statsContainer = document.getElementById('stats-container')
        if (!statsContainer) return
        this.statisticsManager = new StatisticsManager(
            this.app.dataService,
            this.app.categoryManager
        )
        await this.statisticsManager.renderStatisticsPage(statsContainer)
    }

    destroy() {
        this._renderSeq++
        if (this.calendarInstance && typeof this.calendarInstance.destroy === 'function') {
            this.calendarInstance.destroy()
            this.calendarInstance = null
        }
        if (this.statisticsManager && typeof this.statisticsManager.destroy === 'function') {
            this.statisticsManager.destroy()
            this.statisticsManager = null
        }
    }
}
