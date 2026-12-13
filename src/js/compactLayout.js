/* Optional desktop layout; no accounting data or dependencies. */
export const LAYOUT_KEY = 'jijun.local.layout.v1'
const MODES = ['auto', 'compact', 'original']
let sessionPreference = null
export function resolveLayout(mode, {native = false, mobile = false, desktop = false} = {}) {
    if (mode === 'compact' || mode === 'original') return mode
    return !native && !mobile && desktop ? 'compact' : 'original'
}
export function getLayoutPreference() {
    if (sessionPreference !== null) return sessionPreference
    try {
        const value = localStorage.getItem(LAYOUT_KEY)
        return MODES.includes(value) ? value : 'auto'
    } catch { return 'auto' }
}
export function setLayoutPreference(value) {
    if (!MODES.includes(value)) return
    try {
        localStorage.setItem(LAYOUT_KEY, value)
        sessionPreference = null
    } catch { sessionPreference = value }
    window.dispatchEvent(new CustomEvent('jijun-layout-change', {detail: value}))
}
const menus = [
    ['\u9996\u9801', 'home'],
    ['\u6536\u652f\u660e\u7d30', 'records'],
    ['\u5e33\u52d9\u7ba1\u7406', [
        ['\u5e33\u6236\u7ba1\u7406', 'accounts', 'advancedAccountModeEnabled'],
        ['\u9031\u671f\u6027\u4ea4\u6613', 'recurring'],
        ['\u6524\u63d0\uff0f\u5206\u671f\u7ba1\u7406', 'amortizations', 'amortizationEnabled'],
        ['\u6b20\u6b3e\u8207\u9084\u6b3e\u7ba1\u7406', 'debts', 'debtManagementEnabled'],
        ['\u7fa4\u7d44\u8207\u5c08\u6848\u7ba1\u7406', 'groups', 'groupManagementEnabled'],
    ]],
    ['\u7d71\u8a08\u5831\u8868', [['\u6536\u652f\u7d71\u8a08','stats'], ['\u8de8\u6708\u6bd4\u8f03\u5831\u8868','comparison'], ['\u9000\u4f11\u5206\u6790','retirement']]],
    ['\u500b\u4eba\u5316\u8a2d\u5b9a', [['\u8a18\u5e33\u8207\u64cd\u4f5c\u504f\u597d','preferences'], ['\u5916\u89c0\u8207\u4e3b\u984c','themes'], ['\u64f4\u5145\u529f\u80fd\u7ba1\u7406','plugins'], ['\u5176\u4ed6\u8a2d\u5b9a','settings?section=personal']]],
    ['\u5099\u4efd\uff0f\u9084\u539f', [['\u5e33\u672c\u7ba1\u7406','ledgers'], ['\u96f2\u7aef\u5099\u4efd\u8207\u540c\u6b65','sync-settings'], ['\u8cc7\u6599\u532f\u5165\uff0f\u532f\u51fa','settings?section=backup']]],
    ['\u95dc\u65bc', [['\u5be6\u9a57\u5ba4 Lab','settings?section=lab'], ['\u5ee3\u544a\u8207\u8d0a\u52a9','settings?section=sponsor'], ['\u95dc\u65bc\u8edf\u9ad4\u8207\u4f5c\u8005','settings?section=about']]],
]
export function initCompactLayout(app) {
    const oldNav = document.getElementById('bottom-nav')
    if (!oldNav || document.getElementById('compact-nav')) return
    const mq = window.matchMedia('(min-width: 900px) and (pointer: fine)')
    const nav = document.createElement('nav')
    nav.id = 'compact-nav'
    nav.hidden = true
    nav.setAttribute('aria-label', '\u4e3b\u529f\u80fd')
    const header = document.createElement('div')
    header.className = 'compact-brand'
    const title = document.createElement('strong')
    title.textContent = '\u8f15\u9b06\u8a18\u5e33'
    header.append(title)
    const ledger = document.getElementById('sidebar-ledger-switcher')
    const ledgerParent = ledger?.parentElement
    if (ledger) header.append(ledger)
    nav.append(header)
    const bar = document.createElement('div')
    bar.className = 'compact-menu-bar'
    let navigationIntent = 0
    const makeLink = (label, route, flag) => {
        const a = document.createElement('a')
        a.href = '#' + route
        a.textContent = label
        a.dataset.route = route
        if (flag) a.addEventListener('click', async e => {
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
            e.preventDefault()
            const intent = ++navigationIntent
            const startingHash = location.hash
            let enabled = false
            try {
                const setting = await app.dataService.getSetting(flag)
                enabled = !!setting?.value
            } catch { /* retain existing safe fallback */ }
            if (intent !== navigationIntent || location.hash !== startingHash || nav.hidden) return
            location.hash = enabled ? route : 'settings?section=accounts'
        })
        return a
    }
    const closeMenus = () => bar.querySelectorAll('details[open]').forEach(d => d.open = false)
    for (const [label, target] of menus) {
        if (typeof target === 'string') { bar.append(makeLink(label, target)); continue }
        const details = document.createElement('details')
        const summary = document.createElement('summary')
        summary.textContent = label
        details.append(summary)
        const drop = document.createElement('div')
        drop.className = 'compact-drop'
        for (const args of target) drop.append(makeLink(...args))
        details.append(drop)
        details.addEventListener('toggle', () => {
            if (details.open) bar.querySelectorAll('details[open]').forEach(d => { if (d !== details) d.open = false })
        })
        bar.append(details)
    }
    nav.append(bar)
    oldNav.after(nav)
    const refreshActive = () => {
        const hash = (location.hash.slice(1) || 'home')
        const route = hash.split('?')[0]
        for (const a of bar.querySelectorAll('a')) {
            const active = a.dataset.route === hash || (a.dataset.route === route && !a.dataset.route.includes('?')) || (route === 'add' && a.dataset.route === 'records')
            if (active) a.setAttribute('aria-current', 'page')
            else a.removeAttribute('aria-current')
        }
        for (const d of bar.querySelectorAll('details')) d.classList.toggle('active', !!d.querySelector('[aria-current]'))
    }
    let mode = getLayoutPreference()
    const measure = () => {
        if (!nav.hidden) document.body.style.setProperty('--compact-nav-height', `${nav.offsetHeight}px`)
    }
    const apply = () => {
        const native = !!window.Capacitor?.isNativePlatform?.()
        const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
        const compact = resolveLayout(mode, {native, mobile, desktop: mq.matches}) === 'compact'
        if (!compact) ++navigationIntent
        document.body.classList.toggle('compact-layout', compact)
        nav.hidden = !compact
        if (ledger && ledgerParent) (compact ? header : ledgerParent).append(ledger)
        closeMenus()
        measure()
    }
    bar.addEventListener('click', e => { if (e.target.closest('a')) closeMenus() })
    // Capture runs before link handlers. A later click must win over an earlier async lookup.
    nav.addEventListener('click', () => { ++navigationIntent }, true)
    document.addEventListener('click', e => { if (!nav.contains(e.target)) closeMenus() })
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !nav.hidden) { ++navigationIntent; closeMenus() }
    })
    window.addEventListener('hashchange', () => { ++navigationIntent; closeMenus(); refreshActive() })
    window.addEventListener('jijun-layout-change', e => { mode = MODES.includes(e.detail) ? e.detail : getLayoutPreference(); apply() })
    mq.addEventListener('change', apply)
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(nav)
    refreshActive()
    apply()
}
