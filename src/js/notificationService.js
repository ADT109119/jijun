export class NotificationService {
    constructor(dataService) {
        this.dataService = dataService
        // 修正：Capacitor 8 沒有 isNative 屬性（永遠 undefined），
        // 之前 isNative 恆為 false 導致 Android App 內提醒走 Web/SW 路徑、
        // 而 Android WebView 不支援 SW → 每日提醒在 Android 上靜默失效。
        // 與 main.js 一致改用 isNativePlatform() 方法。
        this.isNative =
            typeof window !== 'undefined' &&
            window.Capacitor &&
            typeof window.Capacitor.isNativePlatform === 'function' &&
            window.Capacitor.isNativePlatform()
        this.hasPermission = false

        // Notification channel ID for Android
        this.channelId = 'easy_accounting_reminders'
    }

    async init() {
        await this.checkPermission()

        if (this.isNative) {
            try {
                const { LocalNotifications } = await import(
                    '@capacitor/local-notifications'
                )
                // Create channel for Android 8.0+
                await LocalNotifications.createChannel({
                    id: this.channelId,
                    name: '記帳提醒',
                    description: '每日定時記帳提醒',
                    importance: 4, // High importance
                    visibility: 1, // Public
                })
            } catch (e) {
                console.warn(
                    '[NotificationService] Failed to initialize native notifications:',
                    e
                )
            }
        } else {
            // Web init (requesting permission if not already granted/denied)
            if (
                'Notification' in window &&
                Notification.permission === 'granted'
            ) {
                this.hasPermission = true
            }
        }

        // Check if we need to reschedule based on current settings
        await this.applyCurrentSettings()
    }

    async checkPermission() {
        if (this.isNative) {
            try {
                const { LocalNotifications } = await import(
                    '@capacitor/local-notifications'
                )
                const permStatus = await LocalNotifications.checkPermissions()
                this.hasPermission = permStatus.display === 'granted'
            } catch (e) {
                console.warn('[NotificationService] checkPermissions error:', e)
                this.hasPermission = false
            }
        } else {
            this.hasPermission =
                'Notification' in window &&
                Notification.permission === 'granted'
        }
        return this.hasPermission
    }

    async requestPermission() {
        if (this.isNative) {
            try {
                const { LocalNotifications } = await import(
                    '@capacitor/local-notifications'
                )
                const permStatus = await LocalNotifications.requestPermissions()
                this.hasPermission = permStatus.display === 'granted'
            } catch (e) {
                console.error(
                    '[NotificationService] requestPermissions error:',
                    e
                )
                this.hasPermission = false
            }
        } else {
            if (!('Notification' in window)) {
                console.warn('此瀏覽器不支援網頁推播通知')
                return false
            }
            const permission = await Notification.requestPermission()
            this.hasPermission = permission === 'granted'
        }
        return this.hasPermission
    }

    async applyCurrentSettings() {
        const enabledSetting =
            await this.dataService.getSetting('reminderEnabled')
        const timeSetting = await this.dataService.getSetting('reminderTime')
        const conditionSetting =
            await this.dataService.getSetting('reminderCondition')

        const enabled = enabledSetting?.value || false
        const timeStr = timeSetting?.value || '20:00' // Default 8 PM
        const condition = conditionSetting?.value || 'no_records' // Default to no records today

        if (!enabled) {
            await this.cancelReminder()
            return
        }

        if (!this.hasPermission) {
            // Cannot schedule if no permission yet.
            return
        }

        await this.scheduleReminder(timeStr, condition)
    }

    /**
     * Schedules a daily reminder.
     * @param {string} timeStr - "HH:mm" format (e.g. "20:30")
     * @param {string} condition - "always" or "no_records"
     * @param {boolean} skipToday - if true, schedule starts tomorrow even if today's time hasn't passed
     */
    async scheduleReminder(timeStr, condition, skipToday = false) {
        if (!this.hasPermission) return

        await this.cancelReminder() // Clear existing

        const [hours, minutes] = timeStr.split(':').map(Number)
        if (isNaN(hours) || isNaN(minutes)) return

        // Calculate next trigger time
        const now = new Date()
        const triggerDate = new Date()
        triggerDate.setHours(hours, minutes, 0, 0)

        // If time has passed today, or skipToday is true, schedule for tomorrow
        if (skipToday || now.getTime() > triggerDate.getTime()) {
            triggerDate.setDate(triggerDate.getDate() + 1)
        }

        const notificationId = 1001
        const title = '記帳提醒'
        const body = '今天還記得記帳嗎？點擊馬上紀錄！'

        if (this.isNative) {
            try {
                const { LocalNotifications } = await import(
                    '@capacitor/local-notifications'
                )
                const todayTrigger = new Date()
                todayTrigger.setHours(hours, minutes, 0, 0)
                // 若 skipToday 且今日提醒時間尚未過，使用單次 at=明日時間避免 on:{hour,minute} 當日仍觸發；
                // 下次開啟 App 時 init() -> applyCurrentSettings() 會恢復每日循環排程
                const shouldSkipToday =
                    skipToday && now.getTime() <= todayTrigger.getTime()
                const scheduleConfig = shouldSkipToday
                    ? {
                          at: triggerDate,
                          allowWhileIdle: true,
                      }
                    : {
                          on: { hour: hours, minute: minutes },
                          // Android 端 LocalNotificationSchedule.isRepeating()
                          // 只認 repeats=true，缺了它每日提醒只會觸發一次
                          repeats: true,
                          allowWhileIdle: true,
                      }
                await LocalNotifications.schedule({
                    notifications: [
                        {
                            id: notificationId,
                            title: title,
                            body: body,
                            channelId: this.channelId,
                            schedule: scheduleConfig,
                            smallIcon: 'ic_stat_icon',
                        },
                    ],
                })
                console.log(
                    '[NotificationService] Native reminder scheduled for',
                    shouldSkipToday ? triggerDate.toLocaleString() : `daily at ${timeStr}`
                )
            } catch (e) {
                console.error(
                    '[NotificationService] Failed to schedule native notification:',
                    e
                )
            }
        } else {
            // Web PWA Scheduling
            // We will pass the scheduling request to the ServiceWorker
            if (
                'serviceWorker' in navigator &&
                navigator.serviceWorker.controller
            ) {
                navigator.serviceWorker.controller.postMessage({
                    type: 'SCHEDULE_REMINDER',
                    payload: {
                        title,
                        body,
                        timestamp: triggerDate.getTime(),
                        timeStr, // Send time string so SW can easily calculate next day
                    },
                })
                console.log(
                    '[NotificationService] Web reminder scheduled via ServiceWorker for',
                    triggerDate.toLocaleString()
                )
            } else {
                console.warn(
                    '[NotificationService] ServiceWorker not active, cannot schedule web notification reliably.'
                )
            }
        }
    }

    async cancelReminder() {
        if (this.isNative) {
            try {
                const { LocalNotifications } = await import(
                    '@capacitor/local-notifications'
                )
                await LocalNotifications.cancel({
                    notifications: [{ id: 1001 }],
                })
            } catch (e) {
                console.warn(
                    '[NotificationService] Failed to cancel native notification:',
                    e
                )
            }
        } else {
            if (
                'serviceWorker' in navigator &&
                navigator.serviceWorker.controller
            ) {
                navigator.serviceWorker.controller.postMessage({
                    type: 'CANCEL_REMINDER',
                })
            }
        }
    }

    /**
     * Called when a record is added.
     * Checks if we need to defer the reminder to tomorrow based on settings.
     */
    async handleRecordAdded() {
        const enabledSetting =
            await this.dataService.getSetting('reminderEnabled')
        const conditionSetting =
            await this.dataService.getSetting('reminderCondition')
        const timeSetting = await this.dataService.getSetting('reminderTime')

        if (enabledSetting?.value && conditionSetting?.value === 'no_records') {
            // User added a record today. Skip today's reminder and schedule for tomorrow.
            const timeStr = timeSetting?.value || '20:00'
            await this.scheduleReminder(timeStr, 'no_records', true)
            console.log(
                '[NotificationService] Record added, reminder deferred to tomorrow due to "no_records" condition.'
            )
        }
    }
}
