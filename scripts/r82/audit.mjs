// Repair 82 Part A (READ-ONLY): the old matcher (git HEAD~, before Repair 82) vs the new one on the real data —
// recon totals + "מע"מ בסיכון" before/after, and every judgement that is now only a proposal (count + ₪ per rule).
// Usage: node scripts/r82/audit.mjs [--old-ref <git ref>]   Output → stdout + out/audit.json (git-ignored).
import { load, OLD, NEW } from './audit-load.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
const ils = (ag) => `₪${(ag / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const d = await load()
const before = OLD.reconcileExpenses(d.base)
const after = NEW.reconcileExpenses({ ...d.base, categoryRules: d.categoryRules, approvals: d.approvals })
const months = [...new Set(d.base.movements.filter((m) => m.kind === 'spend' && m.amount > 0 && m.txn_date >= '2026-01-01' && m.txn_date <= '2026-11-30').map((m) => m.txn_date.slice(0, 7)))].sort()
const rows = []
const tot = { b: {}, a: {} }
for (const ym of months) {
  const b = OLD.reconMonth(before, ym, d.vatBp), a = NEW.reconMonth(after, ym, d.vatBp)
  rows.push({ ym, before: { business: b.business, missing: b.missing, vat: b.vatAtRisk, private: b.privateSum, notRequired: b.notRequired, pct: b.pct }, after: { business: a.business, missing: a.missing, vat: a.vatAtRisk, private: a.privateSum, notRequired: a.notRequired, pct: a.pct } })
  for (const k of ['business', 'missing', 'vat', 'private', 'notRequired']) { tot.b[k] = (tot.b[k] ?? 0) + rows.at(-1).before[k]; tot.a[k] = (tot.a[k] ?? 0) + rows.at(-1).after[k] }
}
console.log('== recon totals per month: before → after (business · missing · מע"מ בסיכון · פרטי · לא דורש) ==')
for (const r of rows) console.log(`${r.ym}  עסקי ${ils(r.before.business)} → ${ils(r.after.business)} · חסר ${ils(r.before.missing)} → ${ils(r.after.missing)} · מע"מ בסיכון ${ils(r.before.vat)} → ${ils(r.after.vat)} · פרטי ${ils(r.before.private)} → ${ils(r.after.private)} · לא דורש ${ils(r.before.notRequired)} → ${ils(r.after.notRequired)} · מתועד ${r.before.pct}% → ${r.after.pct}%`)
console.log(`01–11/2026  חסר ${ils(tot.b.missing)} → ${ils(tot.a.missing)} · מע"מ בסיכון ${ils(tot.b.vat)} → ${ils(tot.a.vat)} · פרטי ${ils(tot.b.private)} → ${ils(tot.a.private)} · לא דורש ${ils(tot.b.notRequired)} → ${ils(tot.a.notRequired)}`)
// the audit: every movement whose judgement status came from a rule Oren did not approve (2026 only — the recon window)
const byRule = new Map()
const all = after.movements.filter((x) => x.proposal && x.m.txn_date >= '2026-01-01')
for (const x of all) { const g = byRule.get(x.proposal.ruleLabel) ?? { status: x.proposal.status, n: 0, sum: 0, statusNow: {} }; g.n++; g.sum += x.m.amount; g.statusNow[x.status] = (g.statusNow[x.status] ?? 0) + 1; byRule.set(x.proposal.ruleLabel, g) }
const wasJudged = before.movements.filter((x) => (x.status === 'private' || x.status === 'not_required') && !x.flags.some((f) => f.decision === 'private' || f.decision === 'no_invoice') && x.m.txn_date >= '2026-01-01')
const stillApplied = after.movements.filter((x) => x.auto && x.m.txn_date >= '2026-01-01')
console.log(`\n== Part A audit: judgements set without Oren (2026): before ${wasJudged.length} · ${ils(wasJudged.reduce((s, x) => s + x.m.amount, 0))}; still applied by an approved rule ${stillApplied.length} · ${ils(stillApplied.reduce((s, x) => s + x.m.amount, 0))} (${[...new Set(stillApplied.map((x) => x.ruleKey))].join(', ')}); now proposals ${all.length} · ${ils(all.reduce((s, x) => s + x.m.amount, 0))} ==`)
for (const [label, g] of [...byRule.entries()].sort((a, b) => b[1].sum - a[1].sum)) console.log(`  ${label.padEnd(58)} → הצעה: ${g.status === 'private' ? 'פרטי' : 'לא דורש חשבונית'} · ${g.n} · ${ils(g.sum)}  (now ${JSON.stringify(g.statusNow)})`)
mkdirSync('scripts/r82/out', { recursive: true })
writeFileSync('scripts/r82/out/audit.json', JSON.stringify({ rows, tot, byRule: Object.fromEntries(byRule) }, null, 1))
// --doc <id,…>: which movements now pay these documents (read-only debug)
if (process.argv.includes('--doc')) {
  const ids = process.argv[process.argv.indexOf('--doc') + 1].split(',')
  for (const id of ids) {
    const e = after.expenses.find((x) => x.e.id === id)
    const ms = (e?.movementIds ?? []).map((m) => after.movements.find((x) => x.m.id === m))
    console.log(`DOC ${e?.e.supplier} ${e?.e.amount_total} ${e?.status} ← ${ms.map((x) => `${x.m.description.trim()} ${x.m.amount} ${x.status}/${x.how}`).join(' | ')}`)
  }
}
