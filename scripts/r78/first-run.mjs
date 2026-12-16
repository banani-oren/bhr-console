// Repair 78 D — the first run on REAL data (READ-ONLY): 01–11/<year> console vs עידית per month + YTD, and the top 10
// differences with their likely reason. Writes scripts/r78/out/first-run.json (git-ignored). Nothing is written anywhere else.
import { writeFileSync } from 'node:fs'
import { loadLibs } from './bundle.mjs'
import { loadReal } from './data.mjs'
const year = Number(process.argv[2] ?? 2026), upto = 10 // 0-based month index of November
const L = await loadLibs(['pnlIncome', 'iditPnl', 'pnl', 'expenseMatch', 'movementEvidence'])
const D = await loadReal(year)
const iditAccounts = (D.idit ?? []).filter((l) => l.kind === 'line').map((l) => l.account)
const pnl = L.buildConsolePnl({ year, income: D.income, expenses: D.expenses, movements: D.movements, map: D.map, iditAccounts })
const cmp = L.compareWithIdit(pnl, D.idit)
const owner = L.ownerTransfers(D.movements, D.fingerprints)
const recon = L.reconcileExpenses({ movements: D.movements, expenses: D.reconExpenses, decisions: D.decisions, aliases: D.aliases, coveredMonths: L.coveredMonths(D.syncs), ownerTransferIds: new Set(owner.keys()), links: D.links, seriesRules: D.rules })
const movDate = new Map(D.movements.map((m) => [m.id, m.txn_date]))
const ctx = {
  year, vatBp: 1800,
  missing: recon.movements.filter((x) => x.status === 'missing').map((x) => ({ id: x.m.id, date: x.m.txn_date, merchant: x.m.description, amount: x.m.amount })),
  pending: D.forwards.filter((f) => f.result === 'ingested').map((f) => ({ date: movDate.get(f.movement_id) ?? f.created_at.slice(0, 10), subject: f.subject ?? '' })),
}
const sh = (a) => (a / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })
const MN = ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יוני', 'יולי', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ']
const rows = []
for (let m = 0; m <= upto; m++) rows.push({ month: MN[m], 'הכנסות קונסול': sh(cmp.income[m].console), 'הכנסות עידית': sh(cmp.income[m].idit), 'הוצאות קונסול': sh(cmp.expenses[m].console), 'הוצאות עידית': sh(cmp.expenses[m].idit), 'רווח קונסול': sh(cmp.net[m].console), 'רווח עידית': sh(cmp.net[m].idit), 'פער רווח': sh(cmp.net[m].diff) })
const y = { i: L.ytd(cmp.income, upto), e: L.ytd(cmp.expenses, upto), n: L.ytd(cmp.net, upto) }
rows.push({ month: 'YTD 01–11', 'הכנסות קונסול': sh(y.i.console), 'הכנסות עידית': sh(y.i.idit), 'הוצאות קונסול': sh(y.e.console), 'הוצאות עידית': sh(y.e.idit), 'רווח קונסול': sh(y.n.console), 'רווח עידית': sh(y.n.idit), 'פער רווח': sh(y.n.diff) })
console.log(`report ${D.rep?.as_of} · income docs ${D.income.length} · expense docs ${D.expenses.length}`)
console.table(rows)
const diffs = []
for (const s of cmp.sections) for (const r of s.rows) for (let m = 0; m <= upto; m++) if (r.cells[m].flagged) diffs.push({ section: s.name, account: r.account, month: MN[m], console: sh(r.cells[m].console), idit: sh(r.cells[m].idit), diff: r.cells[m].diff, reason: L.diffReasons(cmp, r, m, ctx).map((x) => x.text).join(' | ') })
diffs.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
console.log('flagged cells', diffs.length)
for (const d of diffs.slice(0, 10)) console.log(`${d.month} · ${d.section} · ${d.account} · קונסול ₪${d.console} · עידית ₪${d.idit} · פער ₪${sh(d.diff)} → ${d.reason}`)
const sect = cmp.sections.map((s) => ({ section: s.name, console: sh(L.ytd(s.cells, upto).console), idit: sh(L.ytd(s.cells, upto).idit), diff: sh(L.ytd(s.cells, upto).diff) }))
console.table(sect)
writeFileSync('scripts/r78/out/first-run.json', JSON.stringify({ rows, sect, top: diffs.slice(0, 10) }, null, 1))
