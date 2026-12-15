/* Desktop-only ordinary transactions. Existing DataService and AddPage warning are authoritative. */
const SPECIAL = new Set(['transfer', 'balance_adjustment', 'debt_repayment', 'debt_collection'])
const ORDINARY_FIELDS = new Set(['id','uuid','ledgerId','ledgerUuid','timestamp','type','category','amount','description','date','accountId','accountUuid','groupId','groupStatus','groupUuid','debtId','debtUuid','contactId','contactUuid','amortizationId','amortizationUuid'])
const RELATION = ['groupId','groupStatus','groupUuid','debtId','debtUuid','contactId','contactUuid','amortizationId','amortizationUuid']
const cardNote = note => /^\[(?:卡費扣繳|自動扣款)\]/.test(note || '')
export function ordinaryRecord(record, ledgerId, linkedDebt = false) {
    return !!record && record.ledgerId === ledgerId && Number.isSafeInteger(record.id) &&
        ['income','expense'].includes(record.type) && !SPECIAL.has(record.category) &&
        !cardNote(record.description) && !linkedDebt && RELATION.every(k => record[k] == null || record[k] === '') &&
        Object.keys(record).every(k => ORDINARY_FIELDS.has(k))
}
const validDate = date => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
    const d = new Date(date + 'T00:00:00Z')
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === date
}
export function validateDraft(draft, categories, accounts, advanced) {
    if (!['income','expense'].includes(draft.type)) throw Error('請選擇收入或支出')
    if (!validDate(draft.date)) throw Error('請輸入有效日期')
    const raw = String(draft.amount).trim()
    const amount = Number(raw)
    if (!/^\d+(?:\.\d+)?$/.test(raw) || raw.replace('.','').length > 9 || !Number.isFinite(amount) || amount <= 0) throw Error('請輸入有效金額（最多九位數）')
    if (!categories.some(c => c.id === draft.category) || SPECIAL.has(draft.category)) throw Error('請選擇普通收支分類')
    if (cardNote(draft.description)) throw Error('特殊帳務請使用完整新增紀錄')
    const account = accounts.find(a => String(a.id) === String(draft.accountId))
    if (advanced && !account) throw Error('請選擇帳戶')
    return {type:draft.type, category:draft.category, amount, date:draft.date, description:String(draft.description || ''), accountId:advanced ? account.id : null}
}
const gates = new WeakMap()
export function createQuickWriter({dataService: ds, categoryManager, checkWarning, recent, linkedDebt, active}) {
    let gate = gates.get(ds)
    if (!gate) { gate = {busy:false, uncertain:false}; gates.set(ds,gate) }
    const assertActive = ledger => { if (!active() || ds.activeLedgerId !== ledger) throw Error('帳本或頁面已切換，未儲存') }
    return {
        get blocked() {return gate.busy || gate.uncertain},
        get uncertain() {return gate.uncertain},
        async save(draft, ledger, original = null, expectedAdvanced = undefined) {
            if (gate.busy || gate.uncertain) return {status:'blocked'}
            gate.busy = true
            let invoked = false
            try {
                assertActive(ledger)
                // Original fallback storage does not fully enforce ledger isolation; use full entry instead.
                if (ds.useLocalStorage) throw Error('目前儲存模式請使用完整新增紀錄')
                const advanced = !!(await ds.getSetting('advancedAccountModeEnabled'))?.value
                if (expectedAdvanced !== undefined && advanced !== expectedAdvanced) throw Error('帳戶模式已變動，請重新整理')
                const accounts = advanced ? await ds.getAccounts({ledgerId:ledger}) : []
                const data = validateDraft(draft, categoryManager.getAllCategories(draft.type), accounts, advanced)
                let old = null
                if (original) {
                    old = await ds.getRecord(original.id)
                    if (!ordinaryRecord(old,ledger,await linkedDebt(old,ledger)) || JSON.stringify(old) !== JSON.stringify(original)) throw Error('紀錄已變動或包含特殊帳務，請使用完整修改紀錄')
                    // Preserve original account when it is not editable in single-account mode.
                    if ((!advanced && old.accountId != null) || (advanced && old.accountId == null)) throw Error('此紀錄有帳戶關聯，請使用完整修改紀錄')
                }
                const warning = await checkWarning(data.type,data.accountId,data.amount,old ? {record:old} : null)
                // Warning calculation awaits several upstream reads. Recheck current settings,
                // account, category and record immediately before invoking the native write.
                // This narrows, but cannot eliminate, the cross-tab/sync race without atomic CAS.
                assertActive(ledger)
                const currentAdvanced = !!(await ds.getSetting('advancedAccountModeEnabled'))?.value
                if (currentAdvanced !== advanced) throw Error('帳戶模式已變動，請重新整理')
                const currentAccounts = advanced ? await ds.getAccounts({ledgerId:ledger}) : []
                validateDraft(draft, categoryManager.getAllCategories(draft.type), currentAccounts, advanced)
                if (old) {
                    const latest = await ds.getRecord(old.id)
                    if (!ordinaryRecord(latest,ledger,await linkedDebt(latest,ledger)) || JSON.stringify(latest) !== JSON.stringify(old)) throw Error('紀錄已變動或包含特殊帳務，請重新整理')
                }
                assertActive(ledger)
                invoked = true
                const result = old ? await ds.updateRecord(old.id,data) : await ds.addRecord({...data,ledgerId:ledger,groupId:null,groupStatus:null})
                if (result === null && !old) return {status:'cancelled'} // upstream explicitly returns null for plugin cancellation
                if (old ? (!result || result.id !== old.id || result.ledgerId !== ledger || result.uuid !== old.uuid) : (!Number.isSafeInteger(result) || result <= 0)) throw Error('無法確認寫入結果')
                // A cache failure after confirmed persistence is not a failed transaction.
                if (!old && ds.activeLedgerId === ledger) {
                    try {recent(data.type,data.category,data.description,data.accountId)} catch(e) {console.warn('Quick select cache update failed',e)}
                }
                return {status:'saved',warning}
            } catch(e) {
                if (invoked) {
                    // DataService can throw after commit. Do not invite a second save.
                    gate.uncertain = true
                    return {status:'uncertain',message:'寫入結果未能確認。請先重新整理並檢查明細，不要重複記帳。',error:e}
                }
                return {status:'invalid',message:typeof e?.message === 'string' && e.message ? e.message : '無法完成儲存前檢查，已保留輸入'}
            } finally { gate.busy = false }
        }
    }
}
export function attachQuickEntry(app, manager, page, helpers, ready = null) {
    const ds = app.dataService, ledger = ds.activeLedgerId
    const form = page.querySelector('.compact-quick-entry')
    const full = page.querySelector('.compact-records-full-add')
    if (!form || !full || ds.useLocalStorage || !app.router?.routes?.add?._checkLowBalanceWarning) return
    const field = name => form.elements.namedItem(name)
    const save = field('save'), status = form.querySelector('[role=status]')
    const active = () => page.isConnected && document.body.classList.contains('compact-layout') && ds.activeLedgerId === ledger && (location.hash || '').split('?')[0] === '#records'
    const addPage = app.router.routes.add
    const linkedDebt = async (record,ledgerId) => record && (helpers.findDebtForRecord(record,manager.debtMaps) || helpers.findDebtForRecord(record,helpers.buildDebtLookupMaps(await ds.getDebts({ledgerId}))))
    const writer = createQuickWriter({dataService:ds,categoryManager:app.categoryManager,checkWarning:(...args)=>addPage._checkLowBalanceWarning(...args),recent:(...args)=>app.quickSelectManager.addRecord(...args),linkedDebt,active})
    let editing = null, busy = false, intent = 0, accounts = [], advanced = false
    const dirty = () => editing ? (['date','type','category','description','amount','accountId'].some(k => String(field(k).value) !== String(editing[k] ?? ''))) : !!(field('description').value || field('amount').value)
    const confirmDiscard = () => helpers.customConfirm('快速輸入有尚未儲存的內容，確定要捨棄嗎？')
    // Any user input invalidates an in-flight record lookup or discard prompt.
    form.addEventListener('input', () => { ++intent })
    form.addEventListener('change', () => { ++intent })
    const setOptions = (select, values, desired) => {
        select.replaceChildren(...values.map(v=>new Option(v.name,String(v.id))))
        if (values.some(v=>String(v.id)===String(desired))) select.value=String(desired)
    }
    const categories = desired => setOptions(field('category'),app.categoryManager.getAllCategories(field('type').value).filter(c=>!SPECIAL.has(c.id)),desired)
    const setEdit = record => {
        editing = record
        save.textContent=record ? '儲存修改' : '儲存'
        full.textContent=record ? '完整修改紀錄' : '完整新增紀錄'
        full.href=record ? '#add?id='+record.id : '#add'
    }
    field('date').value=helpers.formatDateToString(new Date())
    categories()
    field('type').addEventListener('change',()=>categories())
    const init = async () => {
        if (ready) await ready
        advanced = !!(await ds.getSetting('advancedAccountModeEnabled'))?.value
        accounts=advanced ? await ds.getAccounts({ledgerId:ledger}) : []
        if (!page.isConnected || ds.activeLedgerId!==ledger) return
        setOptions(field('accountId'),advanced ? accounts : [{id:'',name:'現金'}])
        field('accountId').disabled=!advanced
        form.hidden=false
        if (writer.uncertain) {save.disabled=true;status.textContent='儲存暫停，請重新整理並確認明細'}
        else if (writer.blocked) status.textContent='前一筆仍在儲存，請稍後再試'
    }
    init().catch(e=>{console.warn('Quick entry initialization failed',e)})
    const notifyBlocked = () => {
        status.textContent='請先確認目前儲存結果'
        if (form.hidden) {
            try {helpers.showToast(status.textContent,'warning')} catch(e) {console.warn('Quick entry notification failed',e)}
        }
    }
    full.addEventListener('click',async e=>{
        if (!active() || e.button!==0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.defaultPrevented) return
        if (busy || writer.blocked) {e.preventDefault();notifyBlocked();return}
        if (!dirty()) return
        e.preventDefault()
        const request=++intent, destination=full.getAttribute('href')
        try {
            if (await confirmDiscard() && request===intent && active() && !busy && !writer.blocked) location.hash=destination
        } catch(e) {
            if (request===intent && active() && !busy && !writer.blocked) status.textContent='無法確認操作，已保留輸入'
        }
    })
    page.addEventListener('click',async e=>{
        if (!active() || e.button!==0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.defaultPrevented || e.target.closest('.debt-link-btn,.amort-link-icon')) return
        const link=e.target.closest('.record-item[href]')
        const match=link?.getAttribute('href')?.match(/^#add\?id=(\d+)$/)
        if (!match) return
        if (busy || writer.blocked) {e.preventDefault();notifyBlocked();return}
        if (form.hidden) return // No quick editor yet; preserve the ordinary native route.
        e.preventDefault()
        const request=++intent
        try {
            if (dirty() && !(await confirmDiscard())) return
            if (request!==intent || busy || writer.blocked || !active()) return
            const record=await ds.getRecord(Number(match[1]))
            const debt=await linkedDebt(record,ledger)
            if (request!==intent || busy || writer.blocked || !active()) return
            if (!record || record.id!==Number(match[1]) || record.ledgerId!==ledger) {status.textContent='紀錄已變動，請重新整理';return}
            if (!ordinaryRecord(record,ledger,debt) || !app.categoryManager.getAllCategories(record.type).some(c=>c.id===record.category) || (advanced && record.accountId==null) || (record.accountId!=null && !accounts.some(a=>a.id===record.accountId))) {location.hash=link.getAttribute('href');return}
            field('date').value=record.date;field('type').value=record.type;categories(record.category)
            if(record.accountId!=null) field('accountId').value=String(record.accountId)
            field('description').value=record.description||'';field('amount').value=record.amount
            setEdit(record);status.textContent='';field('amount').focus();field('amount').select()
        } catch(e) {
            if (request===intent && active() && !busy && !writer.blocked) status.textContent='無法載入紀錄，請重新整理'
        }
    })
    form.addEventListener('submit',async e=>{
        e.preventDefault()
        if (!active() || busy || form.hidden) return
        if (writer.blocked) {
            if (writer.uncertain) save.disabled=true
            status.textContent=writer.uncertain ? '儲存暫停，請重新整理並確認明細' : '前一筆仍在儲存，請稍後再試'
            return
        }
        ++intent;busy=true
        const draft=Object.fromEntries(['type','date','category','accountId','description','amount'].map(k=>[k,field(k).value]))
        const disabled=Array.from(form.elements).map(el=>[el,el.disabled]);disabled.forEach(([el])=>el.disabled=true)
        status.textContent='儲存中…'
        try {
            const result=await writer.save(draft,ledger,editing,advanced)
            if(result.status==='saved') {
                // Clear only after persistence; refresh failure must never imply save failure.
                field('description').value='';field('amount').value='';setEdit(null)
                status.textContent='已儲存'
                if(active()) {
                    try {
                        helpers.showToast('儲存成功！')
                        if(result.warning) helpers.showToast(result.warning,'warning',4000)
                    } catch(e) {console.warn('Quick entry notification failed',e)}
                    try {await manager.loadAndRenderRecords()} catch(e) {status.textContent='已儲存；明細更新失敗，請重新整理'}
                }
            } else status.textContent=result.message || (result.status==='cancelled'?'外掛取消儲存':'儲存暫停，請確認明細')
        } finally {
            busy=false;disabled.forEach(([el,was])=>el.disabled=was)
            if(writer.uncertain) save.disabled=true
            else if(active()) field('amount').focus()
        }
    })
}
