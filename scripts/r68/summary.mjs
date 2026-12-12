// Repair 68 — read-only: reconciliation per card provider + charge date, and the category picture of 11/2026 + 12/2026.
import { C, loadMovements } from './engine.mjs'
import { svc } from '../r66/lib.mjs'
const movs = await loadMovements()
const cats = (await svc.from('finance_categories').select('id, name, savable, sort, hint')).data
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const sh = (ag) => (ag / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
console.log('── reconciliation (Σ card rows vs bank card debit) ──')
for (const ym of ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']) {
  for (const l of C.reconcile(movs, ym, today)) console.log(ym, l.provider.padEnd(5), l.charge_date, 'cards', sh(l.cards).padStart(11), 'bank', (l.bank == null ? '—' : sh(l.bank)).padStart(11), l.status)
}
for (const ym of ['2026-11', '2026-12']) {
  const m = C.monthSpending(movs, cats, ym)
  console.log(`\n── ${ym}: total ${sh(m.total)} · savable ${sh(m.savableTotal)} (${m.savablePct}%) ──`)
  for (const r of [...m.savable, ...m.fixed, ...(m.unassigned ? [m.unassigned] : [])].sort((a, b) => b.amount - a.amount).slice(0, 10))
    console.log(`${r.savable ? '*' : ' '} ${r.name.padEnd(36)} ${sh(r.amount).padStart(11)}  avg6 ${r.avg6 == null ? '—' : sh(r.avg6)}  top: ${r.top.map((t) => t.merchant).join(' | ')}`)
}
console.log('\nschedules', JSON.stringify(C.cardSchedules(movs, today)))
console.log('upcoming', JSON.stringify(C.upcomingSettlements(movs, today).map((s) => [s.card, s.charge_date, sh(s.total), s.rows.length])))
