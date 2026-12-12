// Repair 72 QA — a note edit in the live UI (guarded browser, [TEST-R72] rows): the edited text + status "new" are shown after save.
import { launch, sleep } from './cdp.mjs'
import { check, summary, svc } from './lib.mjs'
const pid = (await svc.from('finance_movements').select('id').eq('dedupe_key', 'TEST-R72|priv').single()).data.id
const det = `document.querySelector('[data-testid="recon-details-row"][data-id="${pid}"]')`
const p = await launch('admin', 1440)
await p.nav('/cashflow?tab=recon&rm=2025-09', 5000); await p.closePopups(); await p.wait(`!!document.querySelector('[data-testid="recon-numbers"]')`, 20000)
await p.ev(`document.querySelector('[data-testid="recon-row"][data-id="${pid}"] [data-testid="recon-row-expand"]').click();1`); await sleep(500)
console.log('before:', await p.ev(`[...${det}.querySelectorAll('[data-testid="recon-note"]')].map(n=>n.dataset.status+' | '+n.querySelector('[data-testid="recon-note-text"]')?.innerText).join(' ;; ')`))
const T2 = '[TEST-R72] זה פרטי — ארוחה משפחתית ב-09'
await p.ev(`${det}.querySelector('[data-testid="recon-note-edit"]').click();1`); await sleep(300)
await p.ev(`(()=>{const el=${det}.querySelector('[data-testid="recon-note-edit-input"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(T2)});el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
await sleep(200)
console.log('save disabled?', await p.ev(`${det}.querySelector('[data-testid="recon-note-edit-save"]').disabled`))
await p.ev(`${det}.querySelector('[data-testid="recon-note-edit-save"]').click();1`)
const ok = await p.wait(`(()=>{const n=${det}?.querySelector('[data-testid="recon-note"]');return !!n && n.dataset.status==='new' && (n.querySelector('[data-testid="recon-note-text"]')?.innerText ?? '').includes('ב-09')})()`, 10000)
console.log('after:', await p.ev(`[...${det}.querySelectorAll('[data-testid="recon-note"]')].map(n=>n.dataset.status+' | '+n.querySelector('[data-testid="recon-note-text"]')?.innerText).join(' ;; ')`))
check('edit saved → new text shown, status new', ok)
check('DB text', (await svc.from('recon_notes').select('text').eq('movement_id', pid).single()).data.text === T2)
p.close(); summary()
