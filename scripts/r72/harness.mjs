// Repair 72 QA — recon-note-check: the REAL handler (bundled) + the REAL database ([TEST-R72] rows, 07–11/2025) + a MOCK Claude
// and a MOCK mail search. The mocks exist only in this wiring; the deployed function can never reach them. Real data is only READ
// (loadSources pages every table, like the tab). "אשר והחל" is replayed with the TEST admin's own JWT (RLS + audit under his name).
//   needs: seed.mjs create + seed-data.mjs create
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc, sql, signIn, check, summary } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
const F = (f) => `${root}/supabase/functions/recon-note-check/${f}`
writeFileSync(`${tmp}/r72-entry.ts`, `export { handle, loadSources } from '${F('handler.ts')}'\nexport { seriesExhaustedText } from '${F('lib/expenseMatch.ts')}'\n`)
execSync(`npx rolldown "${tmp}/r72-entry.ts" --format esm --platform node -o "${tmp}/r72-h.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r72-h.bundle.mjs`).href + '?t=' + Date.now())

const admin = await signIn('admin')
const movs = Object.fromEntries(((await svc.from('finance_movements').select('id, dedupe_key, merchant_norm').like('dedupe_key', 'TEST-R72|%')).data).map((m) => [m.dedupe_key.split('|')[1], m]))
const exps = Object.fromEntries(((await svc.from('paperless_expenses').select('id, doc_number').like('dedupe_key', 'api|TEST-R72-%')).data).map((e) => [e.doc_number, e.id]))
check('seed present', Object.keys(movs).length === 7 && Object.keys(exps).length === 2)

const NOW = new Date('2025-12-15T10:00:00Z')
const calls = []
let nextAnswer = null
const mockClaude = async (req) => { calls.push(req); return typeof nextAnswer === 'function' ? nextAnswer(req) : nextAnswer }
const mailCalls = []
let mailAnswer = { ok: true, status: 'not_found', searched: true }
const deps = { admin: svc, now: () => NOW, userId: admin.id, model: 'mock-model', claude: mockClaude, mailSearch: async (id, hint) => { mailCalls.push({ id, hint }); return mailAnswer } }
const answer = (intent, extra = {}) => ({ ok: true, stop_reason: 'end_turn', model: 'mock-model', usage: { input_tokens: 1, output_tokens: 1 },
  json: { intent, supplier: null, doc_number: null, amount: null, date_from: null, date_to: null, whole_amount: false, other_party: null, mail_hint: null, reason: null, ...extra } })
const note = async (key, text, scope = 'row') => {
  const r = await admin.client.from('recon_notes').insert({ movement_id: movs[key].id, supplier_key: movs[key].merchant_norm, scope, text }).select('*').single()
  if (r.error) throw new Error(r.error.message)
  return r.data
}
const run = (id) => H.handle({ action: 'check', note_id: id }, deps)
const reread = async (id) => (await svc.from('recon_notes').select('*').eq('id', id).single()).data

// ── A: the consolidated invoice (the שקנאי pattern, synthetic) ──
const n1 = await note('s3', `${'[TEST-R72]'} יש חשבונית מס אחת מרוכזת על כל התשלומים לספק הזה`, 'supplier')
check('A note author = the admin (default auth.uid())', n1.author === admin.id && n1.status === 'new')
nextAnswer = answer('covered_by_one_invoice', { supplier: 'ספק ניסוי' })
const r1 = await run(n1.id)
check('A check ok', r1.json.ok === true, JSON.stringify(r1.json).slice(0, 200))
const res1 = r1.json.result
check('A verdict confirmed', res1?.verdict === 'confirmed', res1?.answer)
check('A answer names the doc, 4 payments, remaining ₪0', /T721/.test(res1.answer) && /שולמו 4 תשלומים של ₪1,080\.44/.test(res1.answer) && /נותר ₪0/.test(res1.answer) && /✅/.test(res1.answer), res1.answer)
check('A apply = cover of the 4 payments', res1.apply?.kind === 'cover' && res1.apply.movementIds.length === 4 && ['s1', 's2', 's3', 's4'].every((k) => res1.apply.movementIds.includes(movs[k].id)) && res1.apply.expenseId === exps.T721)
check('A searched line', /^נבדק: /.test(res1.searched) && /12\/2025/.test(res1.searched), res1.searched)
const s1 = await reread(n1.id)
check('A note stored: status confirmed + intent + checked_at + result', s1.status === 'confirmed' && s1.intent === 'covered_by_one_invoice' && s1.checked_at && s1.last_check_result?.answer === res1.answer)
check('A ONE Claude call', calls.length === 1)
check('A Claude got the note + row facts (card = last 4 only)', calls[0].user.includes('מרוכזת') && calls[0].user.includes('1080.44') && /9072/.test(calls[0].user) && calls[0].schema?.type === 'object')
const log1 = (await svc.from('recon_note_checks').select('*').eq('note_id', n1.id)).data
check('A check logged (request + response, model, ok)', log1.length === 1 && log1[0].ok === true && log1[0].intent === 'covered_by_one_invoice' && log1[0].model === 'mock-model' && log1[0].request?.user && log1[0].response?.json)
check('A log holds no secret', !/sk-ant|x-api-key|service_role|eyJhbGci/.test(JSON.stringify(log1[0])))
// nothing applied by the check
check('A nothing applied by "בדוק"', ((await svc.from('movement_document_links').select('id').eq('paperless_expense_id', exps.T721)).data ?? []).length === 0 && ((await svc.from('recon_series_rules').select('id').eq('paperless_expense_id', exps.T721)).data ?? []).length === 0)
let src = await H.loadSources(svc)
check('A before apply: s1..s4 are not documented as covered', ['s1', 's2', 's3', 's4'].every((k) => src.statusOf.get(movs[k].id) !== 'documented'), ['s1', 's2', 's3', 's4'].map((k) => src.statusOf.get(movs[k].id)).join(','))

// "אשר והחל" — the same writes as applyNotePlan, under the TEST admin's JWT
const plan = res1.apply
const li = await admin.client.from('movement_document_links').insert(plan.movementIds.map((movement_id) => ({ movement_id, paperless_expense_id: plan.expenseId, note_id: n1.id }))).select('id, created_by')
check('A apply: links inserted under admin JWT (created_by = admin)', !li.error && li.data.length === 4 && li.data.every((x) => x.created_by === admin.id), li.error?.message)
const ru = await admin.client.from('recon_series_rules').insert({ supplier_key: plan.supplierKey, merchant_norms: plan.merchantNorms, paperless_expense_id: plan.expenseId, payment_amount: (plan.paymentAmount / 100).toFixed(2), note_id: n1.id }).select('id')
check('A apply: supplier rule inserted', !ru.error && ru.data.length === 1, ru.error?.message)
const ap = await admin.client.from('recon_notes').update({ status: 'applied', applied_at: new Date().toISOString() }).eq('id', n1.id).select('id')
check('A apply: note → applied', !ap.error && ap.data.length === 1)
src = await H.loadSources(svc)
check('A after apply: s1..s4 documented', ['s1', 's2', 's3', 's4'].every((k) => src.statusOf.get(movs[k].id) === 'documented'))
const dup = await admin.client.from('movement_document_links').insert({ movement_id: movs.s1.id, paperless_expense_id: plan.expenseId }).select('id')
check('A a 2nd active link on the same movement is refused', !!dup.error)
const reapply = await run(n1.id)
check('A an applied note is not re-checked', reapply.json.ok === false && reapply.json.code === 'applied')
const audit = await sql(`select table_name, actor_id, row_label from audit_log where table_name in ('movement_document_links','recon_series_rules','recon_notes') and actor_id = '${admin.id}' order by id desc limit 20`)
check('A audited under the admin (links + rule + note)', ['movement_document_links', 'recon_series_rules', 'recon_notes'].every((t) => audit.body.some((x) => x.table_name === t)), JSON.stringify(audit.body.slice(0, 3)))

// the 5th payment: the rule covers nothing (remaining 0) → missing + the exhausted line
execSync('node scripts/r72/seed-data.mjs add-late', { stdio: 'pipe' })
const s5 = (await svc.from('finance_movements').select('id').eq('dedupe_key', 'TEST-R72|s5').single()).data.id
src = await H.loadSources(svc)
check('A 5th payment (11/2025) is back to missing', src.statusOf.get(s5) === 'missing', src.statusOf.get(s5))
// the line comes from the matcher's seriesNote
const { reconcileFor } = { reconcileFor: null }
check('A seriesExhaustedText', H.seriesExhaustedText('T721') === 'התשלומים עברו את סכום חשבונית T721')

// ── B: other name ──
const n2 = await note('other', `[TEST-R72] יש חשבונית בפייפרלס בשם אחר`)
nextAnswer = answer('invoice_in_paperless_other_name')
const r2 = (await run(n2.id)).json
check('B other name → confirmed, match plan with T722', r2.ok && r2.result.verdict === 'confirmed' && r2.result.apply?.kind === 'match' && r2.result.apply.candidates.some((c) => c.expenseId === exps.T722), r2.result?.answer)

// ── C: private ──
const n3 = await note('priv', `[TEST-R72] זה פרטי`)
nextAnswer = answer('private')
const r3 = (await run(n3.id)).json
check('C private → decision plan for the row only', r3.ok && r3.result.apply?.kind === 'decision' && r3.result.apply.decision === 'private' && r3.result.apply.movementIds.length === 1 && r3.result.apply.movementIds[0] === movs.priv.id, r3.result?.answer)

// ── D: mail ──
const n4 = await note('mail', `[TEST-R72] החשבונית במייל מהספק`)
nextAnswer = answer('invoice_in_mail', { mail_hint: 'ספק מייל' })
mailAnswer = { ok: true, status: 'found', subject: 'חשבונית 512.34', sender: 'billing@example.com', received_at: '2025-10-21T08:00:00Z', web_link: 'https://outlook.example/x', attachment_names: ['invoice.pdf'] }
const r4 = (await run(n4.id)).json
check('D mail found → one fresh search with the hint, confirmed', r4.ok && mailCalls.length === 1 && mailCalls[0].id === movs.mail.id && mailCalls[0].hint === 'ספק מייל' && r4.result.verdict === 'confirmed', r4.result?.answer)
mailAnswer = { ok: false, code: 'reconnect', error: 'החיבור לאאוטלוק פג' }
const r4b = (await run(n4.id)).json
check('D mail unavailable → not confirmed, says so', r4b.ok && r4b.result.verdict !== 'confirmed', r4b.result?.answer)

// ── E: unknown / off-list / Claude failure ──
const n5 = await note('priv', `[TEST-R72] משהו`)
nextAnswer = answer('totally_made_up')
const r5 = (await run(n5.id)).json
check('E off-list intent → unknown + examples, no apply', r5.ok && r5.result.verdict === 'unknown' && r5.result.apply == null && /לא הבנתי מה לבדוק/.test(r5.result.answer), r5.result?.answer)
nextAnswer = { ok: false, status: 529, error: 'anthropic 529: overloaded' }
const r6 = (await run(n5.id)).json
const logs5 = (await svc.from('recon_note_checks').select('ok, error').eq('note_id', n5.id)).data
check('E Claude failure → Hebrew error, status error, logged ok=false', r6.ok === false && r6.code === 'interpret_failed' && (await reread(n5.id)).status === 'error' && logs5.length === 2 && logs5.some((x) => x.ok === false && /529/.test(x.error)), JSON.stringify(r6) + JSON.stringify(logs5))
nextAnswer = async () => { throw new Error('boom') }
const r7 = (await run(n5.id)).json
check('E Claude throws → same safe error', r7.ok === false && r7.code === 'interpret_failed')

// ── F: edit resets the check (trigger) ──
const ed = await admin.client.from('recon_notes').update({ text: '[TEST-R72] זה פרטי בעצם' }).eq('id', n3.id).select('status, last_check_result, intent, checked_at').single()
check('F edit resets status/result (trigger)', ed.data?.status === 'new' && ed.data.last_check_result == null && ed.data.intent == null && ed.data.checked_at == null, JSON.stringify(ed.data))
// ── G: gates ──
check('G bad note id', (await H.handle({ action: 'check', note_id: 'x' }, deps)).json.code === 'bad_request')
check('G unknown action', (await H.handle({ action: 'nope' }, deps)).json.code === 'bad_request')
const rec = await signIn('recruiter')
const rr = await rec.client.from('recon_notes').select('id')
const ri = await rec.client.from('recon_notes').insert({ movement_id: movs.priv.id, supplier_key: 'x', scope: 'row', text: 'x' }).select('id')
check('G recruiter: reads 0 notes, cannot insert', (rr.data ?? []).length === 0 && !!ri.error)
const adm = await signIn('administration')
check('G מנהלה: reads 0 notes / links / rules / checks', ((await adm.client.from('recon_notes').select('id')).data ?? []).length === 0 && ((await adm.client.from('movement_document_links').select('id')).data ?? []).length === 0 && ((await adm.client.from('recon_series_rules').select('id')).data ?? []).length === 0 && ((await adm.client.from('recon_note_checks').select('id')).data ?? []).length === 0)
const ci = await admin.client.from('recon_note_checks').insert({ note_id: n1.id, ok: true }).select('id')
check('G admin cannot write recon_note_checks (service role only)', !!ci.error)
check('G note text > 1000 refused', !!(await admin.client.from('recon_notes').insert({ movement_id: movs.priv.id, supplier_key: 'x', scope: 'row', text: 'א'.repeat(1001) }).select('id')).error)
summary()
