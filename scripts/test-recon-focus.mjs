// Repair 85 — unit tests of src/lib/reconFocus.ts ("רק מה שחסר": each status in / out; the portal list + CSV). Synthetic data only.
//   npm run test:recon-focus
import { writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
const entry = resolve('src/lib/__r85f_entry.ts')
writeFileSync(entry, "export * from './reconFocus'\n")
const file = `${(process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')}/r85f.bundle.mjs`
try { await build({ input: entry, resolve: { alias: { '@': resolve('src') } }, platform: 'node', output: { file, format: 'esm' }, logLevel: 'silent' }) } finally { unlinkSync(entry) }
const M = await import(pathToFileURL(file).href + '?t=' + Date.now())
let pass = 0, fail = 0
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (eq(got, want)) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, '\n      got=' + JSON.stringify(got) + '\n     want=' + JSON.stringify(want)) } }

// ── rowDone: each status in / out ──
const D = M.rowDone
check('documented (matched) → hidden', D({ status: 'documented' }), 'documented')
check('documented by an approved one-invoice rule (covered_series) → hidden', D({ status: 'documented', how: 'covered_series' }), 'documented')
check('not_required (Oren / approved rule) → hidden', D({ status: 'not_required' }), 'decided')
check('private (Oren / approved rule) → hidden', D({ status: 'private' }), 'decided')
check('missing → shown', D({ status: 'missing' }), null)
check('missing with a suggestion "הצעה: …?" → shown (a suggestion is not a decision)', D({ status: 'missing', proposal: { status: 'private' } }), null)
check('suggested match → shown', D({ status: 'suggested' }), null)
check('pending_source → shown', D({ status: 'pending_source' }), null)
check('forwarded + ingested → hidden', D({ status: 'missing' }, { kind: 'forwarded', result: 'ingested' }), 'ingested')
check('forwarded + pending (not yet ingested) → shown', D({ status: 'missing' }, { kind: 'forwarded', result: 'pending' }), null)
check('forwarded + no_document (rejected) → shown', D({ status: 'missing' }, { kind: 'forwarded', result: 'no_document' }), null)
check('forwarded + duplicate (rejected) → shown', D({ status: 'missing' }, { kind: 'forwarded', result: 'duplicate' }), null)
check('forwarded + unknown → shown', D({ status: 'missing' }, { kind: 'forwarded', result: 'unknown' }), null)
check('found in the mail, not forwarded → shown', D({ status: 'missing' }, { kind: 'found' }), null)
check('already sent to Paperless by Oren (not yet matched) → shown', D({ status: 'missing' }, { kind: 'already' }), null)
check('portal download pending / request drafted (flags) → shown', D({ status: 'missing', flags: [{ decision: 'portal_downloaded' }, { decision: 'invoice_requested' }] }), null)
check('Paperless doc without payment → shown', M.expenseDone({ status: 'no_payment' }), false)
for (const s of ['matched', 'suggested', 'paid_private', 'cash', 'duplicate']) check(`Paperless doc ${s} → hidden`, M.expenseDone({ status: s }), true)
check('entry check open → shown', M.findingDone({ status: 'open' }), false)
check('entry check dismissed → hidden', M.findingDone({ status: 'dismissed' }), true)
check('entry check fixed → hidden', M.findingDone({ status: 'fixed' }), true)

// ── counts + view ──
const rows = [{ status: 'documented' }, { status: 'missing' }, { status: 'private' }, { status: 'suggested' }, { status: 'not_required' }]
const done = (r) => D(r) != null
check('count in "רק מה שחסר"', M.focusCount(rows, done, 'missing'), { total: 5, shown: 2, hidden: 3 })
check('count in "הכל"', M.focusCount(rows, done, 'all'), { total: 5, shown: 5, hidden: 0 })
check('line', M.focusLine({ total: 5, shown: 2, hidden: 3 }), 'מוצגים 2 מתוך 5 · הוסתרו 3 שטופלו')
check('line without hidden', M.focusLine({ total: 5, shown: 5, hidden: 0 }), 'מוצגים 5 מתוך 5')
check('applyView missing', M.applyView(rows, done, 'missing').map((r) => r.status), ['missing', 'suggested'])
check('applyView all', M.applyView(rows, done, 'all').length, 5)
check('default view = רק מה שחסר', M.DEFAULT_VIEW, 'missing')

// ── portals ──
const mv = (id, d, a, desc, mn, src = 'max', acc = '9001') => ({ id, txn_date: d, amount: a, source: src, account_ref: acc, merchant_norm: mn, description: desc })
const R = (m, status = 'missing', flags = []) => ({ m, status, flags })
const contacts = new Map([
  ['acme portal', { supplier_key: 'acme portal', supplier_name: 'Acme', channel: 'portal', url: 'https://acme.example/billing', steps: ['כניסה', 'חשבוניות'] }],
  ['apple mail', { supplier_key: 'apple mail', channel: 'email', url: null }],
])
check('portalOf: saved portal contact', M.portalOf({ merchant_norm: 'acme portal', description: 'ACME' }, contacts)?.url, 'https://acme.example/billing')
check('portalOf: built-in list (Apple)', M.portalOf({ merchant_norm: 'apple.com/bill', description: 'APPLE.COM/BILL' }, new Map())?.name != null, true)
check('portalOf: a supplier saved as e-mail is not a portal', M.portalOf({ merchant_norm: 'apple mail', description: 'APPLE.COM/BILL' }, contacts), null)
check('portalOf: unknown → null', M.portalOf({ merchant_norm: 'café x', description: 'קפה איקס' }, new Map()), null)
const g = M.portalGroups([
  R(mv('a1', '2026-11-03', 9900, 'ACME', 'acme portal')),
  R(mv('a2', '2026-11-01', 1000, 'ACME', 'acme portal', 'cal', '9002')),
  R(mv('a3', '2026-11-05', 500, 'ACME', 'acme portal'), 'missing', [{ decision: 'portal_downloaded' }]),
  R(mv('a4', '2026-11-06', 700, 'ACME', 'acme portal'), 'documented'),
  R(mv('c1', '2026-11-07', 3000, 'קפה', 'cafe')),
], contacts)
check('portalGroups: one supplier, downloaded + documented left out, by date', g.map((x) => [x.name, x.charges.map((c) => c.id), x.total]), [['Acme', ['a2', 'a1'], 10900]])
check('portalGroups: card last 4 / בנק', g[0].charges.map((c) => c.card), ['9002', '9001'])
const csv = M.portalCsv(g)
check('CSV: BOM + header + 2 lines', [csv.charCodeAt(0) === 0xfeff, csv.trim().split('\r\n').length], [true, 3])
check('CSV line', csv.trim().split('\r\n')[1], 'Acme,https://acme.example/billing,01/11/2026,10.00,9002,ACME')
check('CSV quotes a comma', M.portalCsv([{ name: 'A, B', url: 'https://x', steps: [], total: 1, key: 'k', charges: [{ id: 'z', date: '2026-01-02', amount: 1, card: '9000', description: 'x"y' }] }]).trim().split('\r\n')[1], '"A, B",https://x,02/01/2026,0.01,9000,"x""y"')
check('CSV has no 5+ digit card numbers', /\b\d{5,}\b/.test(csv.replace(/https?:\/\/\S+/g, '')), false)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
