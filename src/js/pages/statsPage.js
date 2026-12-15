import { StatisticsManager } from '../statistics.js'
import { CalendarCashFlow } from '../calendarCashFlow.js'
import { extractCalendarWidgetData } from '../widgetHelper.js'

export class StatsPage {
    constructor(app) {
        this.app = app
        this.calendarInstance = null
        this.statisticsManager = null
    }

    async render() {
        this.destroy()

        this.app.appContainer.innerHTML = `
            <div class="page active max-w-3xl mx-auto">
                <header class="sticky top-0 z-10 flex shrink-0 items-center justify-between p-4 bg-wabi-bg/80 backdrop-blur-sm border-b border-wabi-border">
                    <h1 class="text-lg font-bold text-wabi-primary flex-1 text-center">收支分析</h1>
                </header>
                <main class="flex-1 p-4 pb-24">
                    <a href="#comparison" class="flex items-center gap-3 p-4 rounded-xl bg-wabi-accent/10 border border-wabi-accent/30 mb-6 hover:bg-wabi-accent/20 transition-colors">
                        <i class="fa-solid fa-chart-column text-wabi-accent text-lg"></i>
                        <div class="flex-1">
                            <p class="text-sm font-bold text-wabi-accent">跨月比較報表</p>
                            <p class="text-xs text-wabi-text-secondary">選擇 2-4 個月/年度，對比收支與分類支出變化</p>
                        </div>
                        <i class="fa-solid fa-chevron-right text-wabi-text-secondary"></i>
                    </a>
                    <a href="#retirement" class="flex items-center gap-3 p-4 rounded-xl bg-wabi-surface border border-wabi-border mb-6 hover:bg-wabi-bg transition-colors">
                        <i class="fa-solid fa-umbrella-beach text-wabi-primary text-lg"></i>
                        <div class="flex-1">
                            <p class="text-sm font-bold text-wabi-text-primary">退休分析 <span class="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-500 align-middle">實驗性</span></p>
                            <p class="text-xs text-wabi-text-secondary">Monte Carlo 模擬：估算現有儲蓄能撐到目標年數的機率</p>
                        </div>
                        <i class="fa-solid fa-chevron-right text-wabi-text-secondary"></i>
                    </a>
                    <div id="stats-container"></div>
                    <div id="stats-calendar-container" class="mt-6"></div>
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

        this.statisticsManager = new StatisticsManager(
            this.app.dataService,
            this.app.categoryManager
        )
        this.statisticsManager.renderStatisticsPage(
            document.getElementById('stats-container')
        )
    }

    destroy() {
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
