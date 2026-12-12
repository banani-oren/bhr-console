// Repair 72 — live UI QA of "הערה שלי" + "בדוק" + "אשר והחל" in "התאמת הוצאות" (app.banani-hr.com or R72_BASE), [TEST-R72] users +
// the synthetic 07–11/2025 rows of seed-data.mjs. Guarded browser (cdp.mjs): writes only to recon_notes / movement_document_links /
// recon_series_rules (+ the Repair 69–71 recon tables); recon-note-check is answered by the guard and NEVER reached — the check
// itself (interpret + verify + store) is run in node by the REAL handler with a MOCK Claude on the same TEST note (as harness.mjs),
// so the UI shows a result written exactly as the deployed function writes it. Needs: seed.mjs create + seed-data.mjs create.
import { execSync, execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { launch, sleep, OUT } from './cdp.mjs'
import { check, summary, svc, state } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r72-entry.ts`, `export { handle, loadSources } from '${root}/supabase/functions/recon-note-check/handler.ts'\n`)
execSync(`npx rolldown "${tmp}/r72-entry.ts" --format esm --platform node -o "${tmp}/r72-h.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r72-h.bundle.mjs`).href + '?t=' + Date.now())
const adminId = state().users.admin.id
const answer = (intent, extra = {}) => ({ ok: true, stop_reason: 'end_turn', model: 'mock-model', json: { intent, supplier: null, doc_number: null, amount: null, date_from: null, date_to: null, whole_amount: false, other_party: null, mail_hint: null, reason: null, ...extra } })
const serverCheck = (noteId, ans) => H.handle({ action: 'check', note_id: noteId }, { admin: svc, now: () => new Date('2025-12-15T10:00:00Z'), userId: adminId, model: 'mock-model', claude: async () => ans, mailSearch: async () => ({ ok: true, status: 'not_found' }) })

const id = async (k) => (await svc.from('finance_movements').select('id').eq('dedupe_key', `TEST-R72|${k}`).single()).data.id
const ids = {}
for (const k of ['s1', 's2', 's3', 's4', 'priv', 'other', 'mail']) ids[k] = await id(k)
const row = (k) => `document.querySelector('[data-testid="recon-row"][data-id="${ids[k]}"]')`
const det = (k) => `document.querySelector('[data-testid="recon-details-row"][data-id="${ids[k]}"]')`
const openAll = (p) => p.ev(`(()=>{for(const id of ['documented','not_required','private']){const b=document.querySelector('[data-testid="recon-toggle-'+id+'"]');if(b&&b.getAttribute('aria-expanded')==='false')b.click()}return true})()`)
const expand = (p, k) => p.ev(`(()=>{const b=${row(k)}?.querySelector('[data-testid="recon-row-expand"]');if(!b)return false;b.click();return true})()`)
const inDet = (p, k, sel) => `${det(k)}?.querySelector('${sel}')`
const click = (p, expr) => p.ev(`(()=>{const b=${expr};if(!b)return false;b.click();return true})()`)
const month = async (p, ym) => { await p.nav(`/cashflow?tab=recon&rm=${ym}`, 5000); await p.closePopups(); await p.wait(`!!document.querySelector('[data-testid="recon-numbers"]')`, 20000); await openAll(p); await sleep(400) }

{ // ── 1440: the full flow ──
  const p = await launch('admin', 1440)
  await month(p, '2025-09')
  const head = await p.ev(`[...document.querySelectorAll('[data-testid="recon-table-missing"] thead th, [data-testid="recon-table-suggested"] thead th')].map(t=>t.innerText.trim()).slice(0,7)`)
  check('[1440] row columns unchanged', JSON.stringify(head) === JSON.stringify(['תאריך', 'בית עסק', 'כרטיס / בנק', 'סכום', 'קטגוריה', 'סטטוס', 'פעולות']), JSON.stringify(head))
  const order = await p.ev(`[...document.querySelectorAll('[data-testid^="recon-section-"]')].map(e=>e.dataset.testid.replace('recon-section-',''))`)
  check('[1440] section order unchanged', JSON.stringify(order) === JSON.stringify(['missing', 'suggested', 'nopay', 'documented', 'not_required', 'private']), JSON.stringify(order))
  check('s3: series suggestion (matcher, 12 months) — status suggested + "סדרת תשלומים"', (await p.ev(`${row('s3')}?.dataset.status`)) === 'suggested' && /סדרת תשלומים/.test(await p.ev(`${row('s3')}.innerText`)), await p.ev(`${row('s3')}?.innerText`))
  check('filter control present with 3 options', JSON.stringify(await p.ev(`[...document.querySelectorAll('[data-testid="recon-note-filter"] option')].map(o=>o.textContent)`)) === JSON.stringify(['כל השורות', 'עם הערה', 'בדיקה נכשלה']))
  await expand(p, 's3'); await sleep(400)
  const panelOrder = await p.ev(`(()=>{const d=${det('s3')};const a=d.querySelector('[data-testid="recon-evidence"]'),n=d.querySelector('[data-testid="recon-notes"]'),x=[...d.querySelectorAll('span')].find(s=>s.innerText.trim()==='החלטה:');return !!(a&&n&&x&&(a.compareDocumentPosition(n)&4)&&(n.compareDocumentPosition(x)&4))})()`)
  check('panel order: evidence → my notes → actions', panelOrder === true)
  check('notes panel RTL', (await p.ev(`${inDet(p, 's3', '[data-testid="recon-notes"]')}?.getAttribute('dir')`)) === 'rtl')
  check('empty state "אין עדיין הערות לשורה הזו"', !!(await p.ev(`!!${inDet(p, 's3', '[data-testid="recon-notes-empty"]')}`)))
  check('scope toggle: "רק לשורה הזו" + "לכל החיובים של …"', /רק לשורה הזו/.test(await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-scope"]')}.innerText`)) && /לכל החיובים של "\[TEST-R72\] ספק ניסוי"/.test(await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-scope"]')}.innerText`)))
  check('save buttons disabled while empty', await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-save"]')}.disabled && ${inDet(p, 's3', '[data-testid="recon-note-save-check"]')}.disabled`))
  const TXT = '[TEST-R72] יש חשבונית מס אחת מרוכזת על כל התשלומים לספק הזה'
  await p.ev(`(()=>{const el=${inDet(p, 's3', '[data-testid="recon-note-input"]')};Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(TXT)});el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
  check('counter shows length/1000', (await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-new"]')}.innerText`)).includes(`${[...TXT].length}/1000`) || (await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-new"]')}.innerText`)).includes(`${TXT.length}/1000`))
  await click(p, inDet(p, 's3', '[data-testid="recon-note-scope-supplier"]'))
  await click(p, inDet(p, 's3', '[data-testid="recon-note-save"]'))
  check('note saved → appears in history', await p.wait(`!!${inDet(p, 's3', '[data-testid="recon-note"]')}`, 8000))
  const n1 = (await svc.from('recon_notes').select('*').eq('movement_id', ids.s3).single()).data
  check('DB: note row — scope supplier, author = TEST admin, status new', n1?.scope === 'supplier' && n1.author === adminId && n1.status === 'new' && n1.supplier_key === '[test-r72] ספק ניסוי')
  check('note icon on the row', await p.wait(`!!${row('s3')}?.querySelector('[data-testid="recon-note-icon"]')`, 4000))
  // the server-side check (real handler, mock Claude), then "בדוק" in the UI
  const sc = await serverCheck(n1.id, answer('covered_by_one_invoice', { supplier: 'ספק ניסוי' }))
  check('server check confirmed', sc.json.ok && sc.json.result.verdict === 'confirmed', sc.json.result?.answer)
  await p.ev(`localStorage.setItem('r72_check_delay','2500');1`)
  await click(p, inDet(p, 's3', '[data-testid="recon-note-check"]'))
  await sleep(600)
  check('loading state: "בודק…" while the check runs', /בודק…/.test(await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-check"]')}?.innerText ?? ''`)))
  check('result shown above the buttons (answer + searched)', await p.wait(`!!${inDet(p, 's3', '[data-testid="recon-note-answer"]')}`, 10000))
  const ans = await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-answer"]')}.innerText`)
  check('answer text: T721 · 4 × ₪1,080.44 · נותר ₪0 · ✅', /T721/.test(ans) && /4 תשלומים של ₪1,080\.44/.test(ans) && /נותר ₪0/.test(ans) && /✅/.test(ans), ans)
  check('"נבדק:" line shows the sources + period', /^נבדק: .*פייפרלס.*12\/2025/.test(await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-searched"]')}.innerText`)))
  const g = await p.guard()
  check('"בדוק" called recon-note-check once with the note id (guard; never reached)', (g.checks ?? []).length === 1 && g.checks[0].includes(n1.id) && g.checks[0].includes('"check"'))
  const applyTxt = await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-apply"]')}?.innerText ?? ''`)
  check('apply button "אשר והחל — 4 חיובים מכוסים בחשבונית T721"', /אשר והחל — 4 חיובים מכוסים בחשבונית T721/.test(applyTxt), applyTxt)
  await p.shot('1440-note-result')
  check('nothing applied yet (no links)', ((await svc.from('movement_document_links').select('id').in('movement_id', [ids.s1, ids.s2, ids.s3, ids.s4])).data ?? []).length === 0)
  await click(p, inDet(p, 's3', '[data-testid="recon-note-apply"]'))
  check('after "אשר והחל": s3 → documented', await p.wait(`${row('s3')}?.dataset.status === 'documented'`, 10000))
  check('chip "✅ מכוסה בחשבונית מרוכזת T721" + how "חשבונית מס מרוכזת"', /✅ מכוסה בחשבונית מרוכזת T721/.test(await p.ev(`${row('s3')}.innerText`)) && /חשבונית מס מרוכזת/.test(await p.ev(`${row('s3')}.innerText`)), await p.ev(`${row('s3')}.innerText`))
  const links = (await svc.from('movement_document_links').select('movement_id, created_by, note_id').in('movement_id', [ids.s1, ids.s2, ids.s3, ids.s4]).is('revoked_at', null)).data
  check('DB: 4 links under the TEST admin, tied to the note', links.length === 4 && links.every((l) => l.created_by === adminId && l.note_id === n1.id))
  const rule = (await svc.from('recon_series_rules').select('*').eq('note_id', n1.id)).data
  check('DB: supplier rule (₪1,080.44, merchant_norm)', rule.length === 1 && Number(rule[0].payment_amount) === 1080.44 && rule[0].merchant_norms.includes('[test-r72] ספק ניסוי'))
  check('note → "הוחל"', (await svc.from('recon_notes').select('status').eq('id', n1.id).single()).data.status === 'applied')
  const nums = await p.tidText('recon-numbers')
  check('header: s3 counts as documented (missing ₪0 in 09 for the series)', /מתועדים/.test(nums))
  await p.shot('1440-applied')
  // filters
  await p.ev(`(()=>{const s=document.querySelector('[data-testid="recon-note-filter"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'with');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await sleep(500)
  await openAll(p); await sleep(300)
  const withIds = await p.ev(`[...document.querySelectorAll('[data-testid="recon-row"]')].map(r=>r.dataset.id)`)
  check('filter "עם הערה" → only the noted row', withIds.length === 1 && withIds[0] === ids.s3, JSON.stringify(withIds))
  await p.ev(`(()=>{const s=document.querySelector('[data-testid="recon-note-filter"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'failed');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await sleep(500)
  check('filter "בדיקה נכשלה" → no rows yet', (await p.count('[data-testid="recon-row"]')) === 0)
  // a failed check: guard answers the Hebrew error; the server-side failure marks the note "error"
  await p.ev(`(()=>{const s=document.querySelector('[data-testid="recon-note-filter"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'all');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await sleep(500); await openAll(p)
  await p.ev(`localStorage.setItem('r72_check','fail');localStorage.setItem('r72_check_delay','300');1`)
  await expand(p, 'priv'); await sleep(400)
  await p.ev(`(()=>{const el=${inDet(p, 'priv', '[data-testid="recon-note-input"]')};Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'[TEST-R72] זה פרטי');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
  await click(p, inDet(p, 'priv', '[data-testid="recon-note-save-check"]'))
  check('failed check → Hebrew error shown', await p.wait(`/לא הצלחתי לפענח את ההערה/.test(document.querySelector('[data-testid="recon-error-msg"]')?.innerText ?? '')`, 8000))
  const n2 = (await svc.from('recon_notes').select('id').eq('movement_id', ids.priv).single()).data
  await serverCheck(n2.id, { ok: false, status: 529, error: 'anthropic 529: overloaded' })
  await p.ev(`localStorage.removeItem('r72_check');1`)
  await month(p, '2025-09')
  await p.ev(`(()=>{const s=document.querySelector('[data-testid="recon-note-filter"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'failed');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await sleep(500); await openAll(p)
  const failIds = await p.ev(`[...document.querySelectorAll('[data-testid="recon-row"]')].map(r=>r.dataset.id)`)
  check('filter "בדיקה נכשלה" → the failed row', failIds.length === 1 && failIds[0] === ids.priv, JSON.stringify(failIds))
  check('failed row icon is red-marked', /בדיקה נכשלה/.test(await p.ev(`${row('priv')}.querySelector('[data-testid="recon-note-icon"]')?.title ?? ''`)))
  await expand(p, 'priv'); await sleep(400)
  check('failed note chip "שגיאה"/error state', (await p.ev(`${inDet(p, 'priv', '[data-testid="recon-note"]')}?.dataset.status`)) === 'error')
  // edit resets the check (filter back to "all" first — an edited note is no longer "failed", so it leaves that filter)
  await p.ev(`(()=>{const s=document.querySelector('[data-testid="recon-note-filter"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'all');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await sleep(500)
  await click(p, inDet(p, 'priv', '[data-testid="recon-note-edit"]')); await sleep(300)
  await p.ev(`(()=>{const el=${inDet(p, 'priv', '[data-testid="recon-note-edit-input"]')};Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'[TEST-R72] זה פרטי — ארוחה משפחתית');el.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`)
  await click(p, inDet(p, 'priv', '[data-testid="recon-note-edit-save"]'))
  check('edit saved → text updated, status back to new', await p.wait(`(${inDet(p, 'priv', '[data-testid="recon-note"]')}?.dataset.status === 'new') && /ארוחה משפחתית/.test(${inDet(p, 'priv', '[data-testid="recon-note-text"]')}?.innerText ?? '')`, 8000))
  // PDF "הערות שלי"
  await p.ev(`(()=>{const s=document.querySelector('[data-testid="recon-note-filter"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'all');s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()`); await sleep(400)
  await p.clickTid('recon-pdf'); await sleep(3000)
  const dl = await p.ev(`(async()=>{const st=window.__r62;if(!st.lastBlob)return null;const b=new Uint8Array(await st.lastBlob.arrayBuffer());let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return {name:st.lastDownload,b64:btoa(s)}})()`)
  check('PDF downloaded', !!dl?.b64, dl?.name)
  if (dl?.b64) { writeFileSync(`${OUT}/recon-2025-09.pdf`, Buffer.from(dl.b64, 'base64')); execFileSync('node', ['scripts/r46/raster.mjs', `${OUT}/recon-2025-09.pdf`, `${OUT}/recon-2025-09-pdf.png`], { stdio: 'inherit' }) }
  check('[1440] no horizontal page scroll', await p.hscroll())
  // the rule: undo s4's link → s4 still covered BY THE RULE; the 5th payment (11/2025) → missing + exhausted line
  await month(p, '2025-10')
  await click(p, `${row('s4')}?.querySelector('[data-testid="recon-undo-cover"]')`)
  check('"בטל כיסוי" on s4 → still covered, now "לפי כלל הספק"', await p.wait(`/לפי כלל הספק/.test(${row('s4')}?.innerText ?? '')`, 8000), await p.ev(`${row('s4')}?.innerText`))
  execSync('node scripts/r72/seed-data.mjs add-late', { stdio: 'pipe' })
  const s5 = (await svc.from('finance_movements').select('id').eq('dedupe_key', 'TEST-R72|s5').single()).data.id
  await month(p, '2025-11')
  const r5 = `document.querySelector('[data-testid="recon-row"][data-id="${s5}"]')`
  check('5th payment → "חסרה חשבונית" + "התשלומים עברו את סכום חשבונית T721"', (await p.ev(`${r5}?.dataset.status`)) === 'missing' && /התשלומים עברו את סכום חשבונית T721/.test(await p.ev(`${r5}?.innerText ?? ''`)), await p.ev(`${r5}?.innerText`))
  await p.shot('1440-exhausted')
  await month(p, '2025-10')
  await click(p, `${row('s4')}?.querySelector('[data-testid="recon-undo-rule"]')`)
  check('"בטל כלל הספק" → s4 no longer covered', await p.wait(`${row('s4')}?.dataset.status !== 'documented'`, 8000), await p.ev(`${row('s4')}?.dataset.status`))
  const gg = await p.guard()
  check('guard: no blocked write, no other edge function reached', (gg.blocked ?? []).filter((b) => !b.url.includes('recon-note-check')).length === 0, JSON.stringify(gg.blocked?.slice(0, 3)))
  p.close()
}
{ // ── 1024 ──
  const p = await launch('admin', 1024)
  await month(p, '2025-09')
  await expand(p, 's3'); await sleep(500)
  check('[1024] notes panel + applied note visible', !!(await p.ev(`!!${inDet(p, 's3', '[data-testid="recon-notes"]')}`)) && (await p.ev(`${inDet(p, 's3', '[data-testid="recon-note"]')}?.dataset.status`)) === 'applied')
  check('[1024] applied note keeps its answer + "הוחל"', /T721/.test(await p.ev(`${inDet(p, 's3', '[data-testid="recon-note-answer"]')}?.innerText ?? ''`)) && !!(await p.ev(`!!${inDet(p, 's3', '[data-testid="recon-note-applied"]')}`)))
  check('[1024] no horizontal page scroll', await p.hscroll())
  const w = await p.ev(`(()=>{const d=${inDet(p, 's3', '[data-testid="recon-notes"]')};const r=d.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=-1})()`)
  check('[1024] notes panel inside the viewport', w === true)
  await p.shot('1024-notes')
  p.close()
}
{ // ── מנהלה: no /cashflow ──
  const p = await launch('administration', 1440)
  await p.nav('/cashflow?tab=recon&rm=2025-09', 5000)
  check('מנהלה: no recon tab / notes', (await p.count('[data-testid="recon-notes"]')) === 0 && (await p.count('[data-testid="recon-tab"]')) === 0)
  p.close()
}
summary()
