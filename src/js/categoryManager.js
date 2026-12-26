// 自定義分類管理模組
import { CATEGORIES } from './categories.js'
import { FONT_AWESOME_ICONS } from './fontAwesomeIcons.js'
import Sortable from 'sortablejs'
import {
    escapeHTML,
    customAlert,
    generateId,
    isSafeIconClass,
    isSafeHexColor,
    isSafeBgClass,
} from './utils.js'

// ── 安全白名單驗證（分類外觀欄位嵌入 DOM 前的防呆）──────────────────────
// H01: 圖示 class 白名單 — 白名單正則與判斷已提升至 utils.js（#SEC04 全站
//      渲染面統一真相源），此處 re-export 維持既有 import 路徑相容。
export { isSafeIconClass }

// M02: 顏色白名單 — hex/bg-class 判斷已提升至 utils.js（#SEC05 全站渲染面
//      統一真相源），此處 re-export 維持既有 import 路徑相容。
export { isSafeHexColor }

export class CategoryManager {
    constructor(dataService = null) {
        this.dataService = dataService
        this.customCategories = { expense: [], income: [] }
        this.categoryOrder = { expense: [], income: [] }
        this.hiddenCategories = { expense: [], income: [] }
    }

    async init() {
        if (!this.dataService) {
            console.warn(
                'CategoryManager: DataService not provided, falling back to empty categories'
            )
            this.customCategories = { expense: [], income: [] }
            this.categoryOrder = { expense: [], income: [] }
            this.hiddenCategories = { expense: [], income: [] }
            return
        }

        try {
            this.customCategories = { expense: [], income: [] }
            this.categoryOrder = { expense: [], income: [] }
            this.hiddenCategories = { expense: [], income: [] }

            let saved =
                await this.dataService.getCategorySetting('custom_categories')

            // Migration from localStorage if IndexedDB is empty but localStorage has data（僅限主帳本 #1，避免新帳本繼承舊全域分類）
            const isPrimaryLedger =
                Number(this.dataService.activeLedgerId ?? 1) === 1
            if ((!saved || !saved.value) && isPrimaryLedger) {
                const localSaved = localStorage.getItem('customCategories')
                if (localSaved) {
                    try {
                        saved = { value: JSON.parse(localSaved) }
                        await this.dataService.saveCategorySetting(
                            'custom_categories',
                            saved.value
                        )
                    } catch (e) {
                        console.warn('Failed to parse localStorage customCategories:', e)
                    }
                }
            }

            if (saved && saved.value) {
                this.customCategories = saved.value
            }

            const order =
                await this.dataService.getCategorySetting('category_order')
            if (order && order.value) this.categoryOrder = order.value

            const hidden =
                await this.dataService.getCategorySetting('hidden_categories')
            if (hidden && hidden.value) this.hiddenCategories = hidden.value
        } catch (error) {
            console.error('載入分類設定失敗:', error)
        }
    }

    async saveCategorySettings(skipLog = false) {
        try {
            if (this.dataService) {
                await this.dataService.saveCategorySetting(
                    'category_order',
                    this.categoryOrder
                )
                await this.dataService.saveCategorySetting(
                    'hidden_categories',
                    this.hiddenCategories
                )

                if (!skipLog) {
                    const ledgerId = this.dataService.activeLedgerId
                    this.dataService.logChange(
                        'update',
                        `category_order_${ledgerId}`,
                        'all',
                        this.categoryOrder
                    )
                    this.dataService.logChange(
                        'update',
                        `hidden_categories_${ledgerId}`,
                        'all',
                        this.hiddenCategories
                    )
                }
                this._scheduleWidgetSync()
            }
            return true
        } catch (error) {
            console.error('儲存分類設定失敗:', error)
            return false
        }
    }

    _scheduleWidgetSync() {
        if (
            !this.dataService ||
            typeof window === 'undefined' ||
            !window.Capacitor?.isNativePlatform?.()
        ) {
            return
        }
        if (this._widgetSyncTimer) {
            clearTimeout(this._widgetSyncTimer)
        }
        this._widgetSyncTimer = setTimeout(() => {
            this._widgetSyncTimer = null
            import('./widgetHelper.js')
                .then(({ updateAndroidWidget }) => {
                    if (typeof updateAndroidWidget === 'function') {
                        return updateAndroidWidget(
                            this.dataService,
                            window.app?.budgetManager
                        )
                    }
                })
                .catch(() => {})
        }, 300)
    }

    async saveCustomCategories(skipLog = false) {
        try {
            if (this.dataService) {
                await this.dataService.saveCategorySetting(
                    'custom_categories',
                    this.customCategories
                )
                if (!skipLog) {
                    const ledgerId = this.dataService.activeLedgerId
                    this.dataService.logChange(
                        'update',
                        `custom_categories_${ledgerId}`,
                        'all',
                        this.customCategories
                    )
                }
                this._scheduleWidgetSync()
            }
            return true
        } catch (error) {
            console.error('儲存自定義分類失敗:', error)
            return false
        }
    }

    getAllCategories(type, includeHidden = false) {
        if (!type || type === 'all') {
            return [
                ...this.getAllCategories('expense', includeHidden),
                ...this.getAllCategories('income', includeHidden)
            ]
        }
        const defaultCategories = CATEGORIES[type] || []
        const customCategories = this.customCategories[type] || []
        let merged = [...defaultCategories, ...customCategories]

        // Sort by categoryOrder
        const order = this.categoryOrder[type] || []
        merged.sort((a, b) => {
            const indexA = order.indexOf(a.id)
            const indexB = order.indexOf(b.id)
            if (indexA !== -1 && indexB !== -1) return indexA - indexB
            if (indexA !== -1) return -1
            if (indexB !== -1) return 1
            return 0 // Maintain original order for new/unordered items
        })

        if (!includeHidden) {
            const hidden = this.hiddenCategories[type] || []
            merged = merged.filter(cat => !hidden.includes(cat.id))
        }

        return merged
    }

    async addCustomCategory(type, category) {
        if (!this.customCategories[type]) {
            this.customCategories[type] = []
        }

        // 檢查是否已存在
        const exists = this.customCategories[type].some(
            cat => cat.id === category.id
        )
        if (exists) {
            return false
        }

        this.customCategories[type].push(category)
        return await this.saveCustomCategories()
    }

    async removeCustomCategory(type, categoryId) {
        if (!this.customCategories[type]) {
            return false
        }

        const index = this.customCategories[type].findIndex(
            cat => cat.id === categoryId
        )
        if (index === -1) {
            return false
        }

        this.customCategories[type].splice(index, 1)
        return await this.saveCustomCategories()
    }

    async updateCustomCategory(type, updatedCategory) {
        if (!this.customCategories[type]) {
            return false
        }
        const index = this.customCategories[type].findIndex(
            cat => cat.id === updatedCategory.id
        )
        if (index === -1) {
            return false
        }
        this.customCategories[type][index] = updatedCategory
        return await this.saveCustomCategories()
    }

    getCustomCategoryById(type, categoryId) {
        return (
            this.customCategories[type]?.find(cat => cat.id === categoryId) ||
            null
        )
    }

    getCategoryById(type, categoryId) {
        const defaultCategory = CATEGORIES[type]?.find(
            cat => cat.id === categoryId
        )
        if (defaultCategory) return defaultCategory

        const customCategory = this.getCustomCategoryById(type, categoryId)
        if (customCategory) return customCategory

        // If not found in the specified type, check the other type as a fallback
        const otherType = type === 'expense' ? 'income' : 'expense'
        const fallbackDefault = CATEGORIES[otherType]?.find(
            cat => cat.id === categoryId
        )
        if (fallbackDefault) return fallbackDefault

        const fallbackCustom = this.getCustomCategoryById(otherType, categoryId)
        if (fallbackCustom) return fallbackCustom

        return null
    }

    isCustomCategory(type, categoryId) {
        return (
            this.customCategories[type]?.some(cat => cat.id === categoryId) ||
            false
        )
    }

    showAddCategoryModal(type, categoryToEdit = null, onUpdateCallback = null) {
        const modal = document.createElement('div')
        modal.id = 'add-category-modal'
        modal.className =
            'fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4'

        const typeText = type === 'expense' ? '支出' : '收入'

        modal.innerHTML = `
      <div class="bg-wabi-bg rounded-lg max-w-md w-full max-h-[90vh] flex flex-col">
        <div class="p-6 border-b border-wabi-border">
          <h3 class="text-lg font-semibold text-wabi-primary">${categoryToEdit ? '編輯' : '新增'}${typeText}分類</h3>
        </div>
        
        <div class="flex-1 overflow-y-auto p-6 space-y-4">
          <div>
            <label class="block text-sm font-medium text-wabi-text-primary mb-2">分類名稱</label>
            <input type="text" id="category-name" maxlength="10" 
                   placeholder="輸入分類名稱..."
                   value="${categoryToEdit ? escapeHTML(categoryToEdit.name) : ''}"
                   class="w-full p-3 bg-transparent border border-wabi-border rounded-lg focus:ring-2 focus:ring-wabi-accent focus:border-transparent text-wabi-text-primary">
          </div>
          
          <div>
            <label class="block text-sm font-medium text-wabi-text-primary mb-2">選擇圖示</label>
            <div class="mb-3">
              <div class="flex items-center space-x-2 mb-2">
                <input type="text" id="custom-icon-input" 
                       placeholder="輸入 Font Awesome class (如: fas fa-heart)"
                       value="${categoryToEdit ? escapeHTML(categoryToEdit.icon) : ''}"
                       class="flex-1 p-2 text-sm bg-transparent border border-wabi-border rounded-lg focus:ring-2 focus:ring-wabi-accent focus:border-transparent text-wabi-text-primary">
                <button type="button" id="preview-icon-btn" class="px-3 py-2 bg-wabi-bg border border-wabi-border rounded-lg hover:bg-wabi-border transition-colors">
                  <span id="icon-preview" class="text-lg text-wabi-primary">
                    <i class="${escapeHTML(categoryToEdit ? categoryToEdit.icon : 'fas fa-eye')}"></i>
                  </span>
                </button>
              </div>
              <input type="text" id="icon-search-input" 
                     placeholder="搜尋內建圖示... (例: heart)"
                     class="w-full p-2 text-sm bg-transparent border border-wabi-border rounded-lg focus:ring-2 focus:ring-wabi-accent focus:border-transparent text-wabi-text-primary mb-2">
            </div>
            <div class="grid grid-cols-6 gap-2 max-h-48 overflow-y-auto border border-wabi-border rounded-lg p-3" id="icon-selector">
              <!-- 圖標將從 JavaScript 動態渲染 -->
            </div>
          </div>
          
          <div>
            <label class="block text-sm font-medium text-wabi-text-primary mb-2">選擇顏色</label>
            <div class="grid grid-cols-6 gap-3" id="color-selector">
              ${this.getAvailableColors()
                  .map(
                      color => `
                <button type="button" class="color-option w-10 h-10 rounded-lg border-2 border-transparent hover:border-wabi-primary transition-colors ${color}" data-color="${color}">
                </button>
              `
                  )
                  .join('')}
              <label for="custom-color-picker-input" id="custom-color-picker-label" class="w-10 h-10 rounded-lg border-2 border-dashed border-wabi-border flex items-center justify-center cursor-pointer hover:border-wabi-primary">
                <i class="fas fa-palette text-wabi-text-secondary text-xl"></i>
                <input type="color" id="custom-color-picker-input" class="absolute w-0 h-0 opacity-0" value="#888888">
              </label>
            </div>
          </div>
        </div>
        
        <div class="p-6 border-t border-wabi-border bg-wabi-bg/80 backdrop-blur-sm">
          <div class="flex space-x-3">
            <button id="save-category-btn" class="flex-1 bg-wabi-accent hover:bg-wabi-accent/90 text-wabi-primary font-bold py-3 rounded-lg transition-colors">
              ${categoryToEdit ? '儲存變更' : '新增分類'}
            </button>
            <button id="cancel-category-btn" class="px-6 bg-wabi-border hover:bg-wabi-border text-wabi-text-primary py-3 rounded-lg transition-colors">
              取消
            </button>
          </div>
        </div>
      </div>
    `

        document.body.appendChild(modal)

        let selectedIcon = categoryToEdit ? categoryToEdit.icon : ''
        let selectedColor = categoryToEdit ? categoryToEdit.color : ''

        // 自訂圖標輸入
        const customIconInput = document.getElementById('custom-icon-input')
        const previewIconBtn = document.getElementById('preview-icon-btn')
        const iconPreview = document.getElementById('icon-preview')

        // 圖標預覽功能
        // H01 修復：白名單外的輸入不寫入 innerHTML，改顯示純文字警示，
        // 防止 `"><img src=x onerror=...>` 之類的值逃脫 class 屬性注入 DOM。
        const updateIconPreview = () => {
            const iconClass = customIconInput.value.trim()
            if (iconClass && isSafeIconClass(iconClass)) {
                iconPreview.innerHTML = `<i class="${iconClass}"></i>`
                selectedIcon = iconClass
                // 清除預設圖標選擇
                modal.querySelectorAll('.icon-option').forEach(b => {
                    b.classList.remove('border-primary', 'bg-blue-50')
                    b.classList.add('border-gray-300')
                })
            } else if (iconClass) {
                // 非法格式：不渲染、不採用為 selectedIcon，僅提示
                selectedIcon = ''
                iconPreview.textContent = '格式不正確'
                iconPreview.setAttribute(
                    'title',
                    '請輸入 FontAwesome class（如 fas fa-heart）'
                )
            } else {
                iconPreview.innerHTML = `<i class="fas fa-eye"></i>`
            }
        }

        // 自訂圖標輸入事件
        customIconInput.addEventListener('input', updateIconPreview)
        customIconInput.addEventListener('keyup', updateIconPreview)

        // 預覽按鈕點擊
        previewIconBtn.addEventListener('click', updateIconPreview)

        // 圖示渲染邏輯
        const iconSelector = document.getElementById('icon-selector')

        const bindIconSelection = () => {
            modal.querySelectorAll('.icon-option').forEach(btn => {
                btn.addEventListener('click', () => {
                    modal.querySelectorAll('.icon-option').forEach(b => {
                        b.classList.remove(
                            'border-wabi-primary',
                            'bg-wabi-primary/10'
                        )
                        b.classList.add('border-wabi-border')
                    })
                    btn.classList.remove('border-wabi-border')
                    btn.classList.add(
                        'border-wabi-primary',
                        'bg-wabi-primary/10'
                    )
                    selectedIcon = btn.dataset.icon
                    // 更新自訂輸入框
                    customIconInput.value = selectedIcon
                    updateIconPreview()
                })
            })
        }

        const renderIcons = icons => {
            iconSelector.innerHTML = icons
                .map(
                    icon => `
        <button type="button" class="icon-option p-2 border border-wabi-border rounded-lg hover:border-wabi-primary hover:bg-wabi-primary/10 transition-colors text-lg text-wabi-text-secondary flex justify-center items-center" data-icon="${icon}" title="${icon}">
          <i class="${icon}"></i>
        </button>
      `
                )
                .join('')

            // 反白已選擇的圖標
            // 防呆：selectedIcon 編輯模式下來自歷史資料，可能帶有引號等非法
            // 字元，直接組入 [data-icon="..."] 選擇器會拋 SyntaxError 導致
            // 整個編輯彈窗初始化中斷；白名單外一律跳過反白。
            if (selectedIcon && isSafeIconClass(selectedIcon)) {
                const btn = iconSelector.querySelector(
                    `[data-icon="${selectedIcon}"]`
                )
                if (btn) {
                    btn.classList.remove('border-wabi-border')
                    btn.classList.add(
                        'border-wabi-primary',
                        'bg-wabi-primary/10'
                    )
                }
            }

            bindIconSelection()
        }

        // 初始化顯示精選圖標
        renderIcons(this.getAvailableIcons())

        // 搜尋功能
        const iconSearchInput = document.getElementById('icon-search-input')
        iconSearchInput.addEventListener('input', e => {
            const query = e.target.value.trim().toLowerCase()
            if (!query) {
                renderIcons(this.getAvailableIcons())
                return
            }

            const filteredIcons = FONT_AWESOME_ICONS.filter(icon =>
                icon.toLowerCase().includes(query)
            ).slice(0, 100) // 限制結果數量

            if (filteredIcons.length === 0) {
                iconSelector.innerHTML =
                    '<div class="col-span-6 text-center text-sm text-gray-500 py-4">找不到相關圖示</div>'
            } else {
                renderIcons(filteredIcons)
            }
        })

        // 顏色選擇
        const colorOptions = modal.querySelectorAll('.color-option')
        const customColorPickerInput = document.getElementById(
            'custom-color-picker-input'
        )
        const customColorPickerLabel = document.getElementById(
            'custom-color-picker-label'
        )

        const clearColorSelection = () => {
            colorOptions.forEach(b => {
                b.classList.remove(
                    'border-wabi-primary',
                    'ring-2',
                    'ring-wabi-accent'
                )
                b.classList.add('border-transparent')
            })
            customColorPickerLabel.classList.remove(
                'border-wabi-primary',
                'ring-2',
                'ring-wabi-accent',
                'border-solid'
            )
            customColorPickerLabel.classList.add(
                'border-dashed',
                'border-wabi-border'
            )
            customColorPickerLabel.style.backgroundColor = 'transparent'
        }

        colorOptions.forEach(btn => {
            btn.addEventListener('click', () => {
                clearColorSelection()
                btn.classList.add(
                    'border-wabi-primary',
                    'ring-2',
                    'ring-wabi-accent'
                )
                selectedColor = btn.dataset.color
            })
        })

        customColorPickerInput.addEventListener('input', e => {
            clearColorSelection()
            customColorPickerLabel.classList.add(
                'border-wabi-primary',
                'ring-2',
                'ring-wabi-accent',
                'border-solid'
            )
            customColorPickerLabel.classList.remove(
                'border-dashed',
                'border-wabi-border'
            )
            customColorPickerLabel.style.backgroundColor = e.target.value
            selectedColor = e.target.value
        })

        // 初始狀態
        if (selectedColor) {
            if (isSafeHexColor(selectedColor)) {
                customColorPickerInput.value = selectedColor
                customColorPickerLabel.classList.add(
                    'border-wabi-primary',
                    'ring-2',
                    'ring-wabi-accent',
                    'border-solid'
                )
                customColorPickerLabel.classList.remove(
                    'border-dashed',
                    'border-wabi-border'
                )
                customColorPickerLabel.style.backgroundColor = selectedColor
            } else if (isSafeBgClass(selectedColor)) {
                const selectedBtn = document.querySelector(
                    `.color-option[data-color="${selectedColor}"]`
                )
                if (selectedBtn) {
                    selectedBtn.classList.add(
                        'border-wabi-primary',
                        'ring-2',
                        'ring-wabi-accent'
                    )
                }
            } else {
                selectedColor = ''
            }
        }

        // 儲存分類
        document
            .getElementById('save-category-btn')
            .addEventListener('click', async () => {
                const name = document
                    .getElementById('category-name')
                    .value.trim()

                if (!name) {
                    customAlert('請輸入分類名稱')
                    return
                }

                if (!selectedIcon) {
                    customAlert('請選擇圖示')
                    return
                }

                // H01 防禦深度：編輯模式下 selectedIcon 初始值取自歷史資料，
                // 可能帶有白名單外的舊值；存檔前統一驗證，拒絕非法圖示入庫。
                if (!isSafeIconClass(selectedIcon)) {
                    customAlert('圖示格式不正確，請重新選擇圖示')
                    return
                }

                if (
                    !selectedColor ||
                    (!isSafeHexColor(selectedColor) &&
                        !isSafeBgClass(selectedColor))
                ) {
                    customAlert('請選擇有效的顏色')
                    return
                }

                const category = {
                    id: categoryToEdit
                        ? categoryToEdit.id
                        : // M03 修復：Date.now() 毫秒級可能碰撞，改用全域
                          // generateId()（UUID，含舊瀏覽器 fallback）
                          'custom_' + generateId(),
                    name: name,
                    icon: selectedIcon,
                    color: selectedColor,
                    isCustom: true,
                }

                let success
                if (categoryToEdit) {
                    success = await this.updateCustomCategory(type, category)
                } else {
                    success = await this.addCustomCategory(type, category)
                }

                if (success) {
                    this.closeAddCategoryModal()
                    if (onUpdateCallback) onUpdateCallback()
                } else {
                    customAlert(
                        categoryToEdit ? '更新分類失敗' : '新增分類失敗'
                    )
                }
            })

        // 取消按鈕
        document
            .getElementById('cancel-category-btn')
            .addEventListener('click', () => {
                this.closeAddCategoryModal()
            })

        // 點擊背景關閉
        modal.addEventListener('click', e => {
            if (e.target === modal) {
                this.closeAddCategoryModal()
            }
        })

        // 自動聚焦（可選鏈防呆：100ms 內彈窗已被關閉時元素為 null，直接
        // .focus() 會拋 TypeError 成為未捕獲異常）
        setTimeout(() => {
            document.getElementById('category-name')?.focus()
        }, 100)
    }

    closeAddCategoryModal() {
        const modal = document.getElementById('add-category-modal')
        if (modal) {
            modal.remove()
        }
    }

    getAvailableIcons() {
        return [
            'fas fa-pizza-slice',
            'fas fa-coffee',
            'fas fa-shopping-cart',
            'fas fa-car',
            'fas fa-gas-pump',
            'fas fa-film',
            'fas fa-gamepad',
            'fas fa-mobile-alt',
            'fas fa-pills',
            'fas fa-hospital',
            'fas fa-book',
            'fas fa-pen',
            'fas fa-tshirt',
            'fas fa-shoe-prints',
            'fas fa-home',
            'fas fa-lightbulb',
            'fas fa-tools',
            'fas fa-bullseye',
            'fas fa-palette',
            'fas fa-music',
            'fas fa-camera',
            'fas fa-plane',
            'fas fa-umbrella-beach',
            'fas fa-gift',
            'fas fa-money-bill-wave',
            'fas fa-chart-line',
            'fas fa-trophy',
            'fas fa-star',
            'fas fa-heart',
            'fas fa-fire',
            'fas fa-bolt',
            'fas fa-gem',
        ]
    }

    getAvailableColors() {
        return [
            'bg-slate-400',
            'bg-stone-400',
            'bg-red-400',
            'bg-orange-400',
            'bg-amber-400',
            'bg-yellow-400',
            'bg-lime-400',
            'bg-green-400',
            'bg-emerald-400',
            'bg-teal-400',
            'bg-cyan-400',
            'bg-sky-400',
            'bg-blue-400',
            'bg-indigo-400',
            'bg-violet-400',
            'bg-purple-400',
        ]
    }

    async deleteCategoryWithFallback(type, categoryId, onUpdateCallback) {
        const modal = document.createElement('div')
        modal.id = 'delete-category-confirm-modal'
        modal.className =
            'fixed inset-0 bg-black bg-opacity-50 z-[60] flex items-center justify-center p-4'
        modal.innerHTML = `
        <div class="bg-wabi-bg rounded-lg max-w-sm w-full p-6 text-center shadow-xl">
            <div class="size-12 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <i class="fa-solid fa-triangle-exclamation text-2xl text-wabi-expense"></i>
            </div>
            <h3 class="text-xl font-bold text-wabi-expense mb-2">確定要刪除嗎？</h3>
            <p class="text-wabi-text-primary font-medium mb-1">分類刪除後，相關記帳無法直接復原。</p>
            <p class="text-wabi-text-secondary text-sm mb-6">系統將會把它們自動轉移至「其他」分類中保留。</p>
            <div class="flex space-x-3">
               <button id="confirm-delete-btn" class="flex-1 bg-wabi-expense hover:bg-red-600 text-wabi-surface font-bold py-3 rounded-lg transition-colors shadow-sm">
                  確認刪除
               </button>
               <button id="cancel-delete-btn" class="px-6 bg-wabi-surface border border-wabi-border hover:bg-wabi-bg text-wabi-text-primary py-3 rounded-lg transition-colors">
                  取消
               </button>
            </div>
        </div>
     `
        document.body.appendChild(modal)

        return new Promise(resolve => {
            const cleanup = () => {
                if (modal) modal.remove()
            }

            document
                .getElementById('cancel-delete-btn')
                .addEventListener('click', () => {
                    cleanup()
                    resolve(false)
                })

            document
                .getElementById('confirm-delete-btn')
                .addEventListener('click', async () => {
                    if (!this.dataService) {
                        cleanup()
                        resolve(false)
                        return
                    }

                    const proceedFallback = async () => {
                        const records = await this.dataService.getRecords({
                            type: type,
                            category: categoryId,
                        })
                        for (const record of records) {
                            await this.dataService.updateRecord(record.id, {
                                category: 'another',
                            })
                        }

                        await this.removeCustomCategory(type, categoryId)

                        if (this.categoryOrder[type]) {
                            this.categoryOrder[type] = this.categoryOrder[
                                type
                            ].filter(id => id !== categoryId)
                        }
                        if (this.hiddenCategories[type]) {
                            this.hiddenCategories[type] = this.hiddenCategories[
                                type
                            ].filter(id => id !== categoryId)
                        }
                        await this.saveCategorySettings()
                    }

                    // Show loading maybe? We'll just await it
                    document.getElementById('confirm-delete-btn').innerHTML =
                        '<i class="fa-solid fa-spinner fa-spin"></i>'
                    try {
                        await proceedFallback()
                        cleanup()
                        if (onUpdateCallback) onUpdateCallback()
                        resolve(true)
                    } catch (e) {
                        console.error('刪除與轉移失敗', e)
                        customAlert('刪除與轉移過程發生錯誤。')
                        cleanup()
                        resolve(false)
                    }
                })
        })
    }

    showManageCategoriesModal(type, onUpdateCallback = null) {
        const modal = document.createElement('div')
        modal.id = 'manage-categories-modal'
        modal.className =
            'fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4'

        const typeText = type === 'expense' ? '支出' : '收入'
        const allCategories = this.getAllCategories(type, true) // Include hidden
        const hiddenSet = new Set(this.hiddenCategories[type] || [])

        modal.innerHTML = `
      <div class="bg-wabi-bg rounded-lg max-w-md w-full p-6 max-h-[80vh] flex flex-col">
        <div class="flex items-center justify-between mb-4">
            <h3 class="text-lg font-semibold text-wabi-primary">管理${typeText}分類</h3>
            <span class="text-xs text-wabi-text-secondary bg-wabi-bg border border-wabi-border px-2 py-1 rounded shadow-sm">
              <i class="fa-solid fa-grip-vertical mr-1"></i>按住左側拖曳排序
            </span>
        </div>
        
        <div id="category-sortable-list" class="flex-1 overflow-y-auto space-y-3 mb-6 pr-2">
        ${allCategories
            .map(category => {
                const isHidden = hiddenSet.has(category.id)
                const isCustom = category.isCustom
                // M02 修復：顏色欄位白名單驗證——hex 才進 inline style（且必須
                // 是合法 hex，防止 `#fff; background-image:url(...)` 之類逃脫），
                // 非 hex 值只接受 bg-* Tailwind class；其餘一律不套用顏色。
                const safeColor = isSafeHexColor(category.color)
                    ? category.color
                    : null
                const safeColorClass =
                    !safeColor && isSafeBgClass(category.color)
                        ? category.color
                        : ''
                const colorStyle = safeColor
                    ? `style="background-color: ${safeColor}"`
                    : ''
                // H01 修復（清單渲染面）：歷史資料的 icon 不一定經過表單驗證，
                // 白名單外一律退回中性眼睛圖示，不直接嵌入 class 屬性。
                const safeIcon = isSafeIconClass(category.icon)
                    ? category.icon.trim()
                    : 'fas fa-eye'

                const safeCatId = escapeHTML(String(category.id))

                return `
            <div class="sortable-item flex items-center justify-between p-2 bg-wabi-surface rounded-lg border border-wabi-border shadow-sm transition-opacity duration-200 ${isHidden ? 'opacity-40' : ''}" data-id="${safeCatId}">
              <div class="flex items-center space-x-2 flex-1 min-w-0">
                <div class="drag-handle cursor-grab text-wabi-text-secondary px-1 touch-none shrink-0">
                    <i class="fa-solid fa-grip-vertical text-sm"></i>
                </div>
                <div class="size-9 shrink-0 flex items-center justify-center rounded-full ${safeColorClass} text-white" ${colorStyle}>
                    <i class="${safeIcon} text-base"></i>
                </div>
                <span class="font-medium text-wabi-text-primary truncate text-sm">${escapeHTML(category.name)}</span>
              </div>
              <div class="flex items-center shrink-0 ml-1">
                <button class="toggle-hide-btn size-7 flex items-center justify-center rounded-full text-wabi-text-secondary hover:bg-wabi-bg transition-colors" data-category-id="${safeCatId}" title="${isHidden ? '取消隱藏' : '隱藏'}">
                  <i class="fa-solid ${isHidden ? 'fa-eye-slash' : 'fa-eye'} text-xs"></i>
                </button>
                ${
                    isCustom
                        ? `
                  <button class="edit-category-btn size-7 flex items-center justify-center rounded-full text-wabi-accent hover:bg-wabi-bg transition-colors" data-category-id="${safeCatId}">
                    <i class="fa-solid fa-pen text-xs"></i>
                  </button>
                  <button class="delete-category-btn size-7 flex items-center justify-center rounded-full text-wabi-expense hover:bg-red-50 transition-colors" data-category-id="${safeCatId}">
                    <i class="fa-solid fa-trash-can text-xs"></i>
                  </button>
                `
                        : ''
                }
              </div>
            </div>
            `
            })
            .join('')}
        </div>
        
        <div class="flex space-x-3 mt-auto pt-4 border-t border-wabi-border bg-wabi-bg">
          <button id="add-new-category-btn" class="flex-1 bg-wabi-accent hover:bg-wabi-accent/90 text-wabi-primary font-bold py-3 rounded-lg transition-colors">
            新增分類
          </button>
          <button id="close-manage-btn" class="px-6 bg-wabi-surface border border-wabi-border hover:bg-wabi-bg text-wabi-text-primary py-3 rounded-lg transition-colors">
            關閉
          </button>
        </div>
      </div>
    `

        document.body.appendChild(modal)

        // Init SortableJS
        // M01 修復：實例存於 this，關閉彈窗時統一 destroy()，避免頻繁開關
        // 管理彈窗時 Sortable 在元素上註冊的事件監聽器累積洩漏。
        const listEl = document.getElementById('category-sortable-list')
        if (this._manageSortable) {
            this._manageSortable.destroy()
            this._manageSortable = null
        }
        this._manageSortable = new Sortable(listEl, {
            animation: 150,
            handle: '.drag-handle',
            ghostClass: 'opacity-50',
            onEnd: async _evt => {
                const items = listEl.querySelectorAll('.sortable-item')
                const newOrder = Array.from(items).map(item => item.dataset.id)
                this.categoryOrder[type] = newOrder
                await this.saveCategorySettings()
                if (onUpdateCallback) onUpdateCallback()
            },
        })

        // Toggle Hide
        modal.querySelectorAll('.toggle-hide-btn').forEach(btn => {
            btn.addEventListener('click', async e => {
                e.stopPropagation()
                const categoryId = btn.dataset.categoryId
                if (!this.hiddenCategories[type])
                    this.hiddenCategories[type] = []

                const index = this.hiddenCategories[type].indexOf(categoryId)
                if (index > -1) {
                    this.hiddenCategories[type].splice(index, 1)
                } else {
                    this.hiddenCategories[type].push(categoryId)
                }
                await this.saveCategorySettings()

                this.closeManageCategoriesModal()
                this.showManageCategoriesModal(type, onUpdateCallback)
                if (onUpdateCallback) onUpdateCallback()
            })
        })

        // 刪除分類
        modal.querySelectorAll('.delete-category-btn').forEach(btn => {
            btn.addEventListener('click', async e => {
                e.stopPropagation()
                const categoryId = btn.dataset.categoryId
                const res = await this.deleteCategoryWithFallback(
                    type,
                    categoryId,
                    onUpdateCallback
                )
                if (res) {
                    this.closeManageCategoriesModal()
                    this.showManageCategoriesModal(type, onUpdateCallback)
                }
            })
        })

        // 編輯分類
        modal.querySelectorAll('.edit-category-btn').forEach(btn => {
            btn.addEventListener('click', e => {
                e.stopPropagation()
                const categoryId = btn.dataset.categoryId
                const categoryToEdit = this.getCustomCategoryById(
                    type,
                    categoryId
                )
                if (categoryToEdit) {
                    this.closeManageCategoriesModal()
                    this.showAddCategoryModal(
                        type,
                        categoryToEdit,
                        onUpdateCallback
                    ) // Pass callback
                }
            })
        })

        // 新增分類
        document
            .getElementById('add-new-category-btn')
            .addEventListener('click', () => {
                this.closeManageCategoriesModal()
                this.showAddCategoryModal(type, null, onUpdateCallback) // Pass callback
            })

        // 關閉按鈕
        document
            .getElementById('close-manage-btn')
            .addEventListener('click', () => {
                this.closeManageCategoriesModal()
            })

        // 點擊背景關閉
        modal.addEventListener('click', e => {
            if (e.target === modal) {
                this.closeManageCategoriesModal()
            }
        })
    }

    closeManageCategoriesModal() {
        // M01 修復：先銷毀 Sortable 實例再移除 DOM，防止監聽器洩漏殘留
        if (this._manageSortable) {
            this._manageSortable.destroy()
            this._manageSortable = null
        }
        const modal = document.getElementById('manage-categories-modal')
        if (modal) {
            modal.remove()
        }
    }

    /**
     * 釋放資源：清理長生命週期狀態（目前為管理彈窗的 Sortable 實例）。
     * 與專案其他管理類別（themeManager.destroy 等）生命週期慣例一致。
     */
    destroy() {
        if (this._widgetSyncTimer) {
            clearTimeout(this._widgetSyncTimer)
            this._widgetSyncTimer = null
        }
        this.closeManageCategoriesModal()
    }
}
