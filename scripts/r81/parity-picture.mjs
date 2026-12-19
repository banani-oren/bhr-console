// Repair 81 parity: the dashboard "תמונת מצב" of the working tree (row 7 now through hoursByClient) vs HEAD's statusPicture.ts,
// on the SAME real inputs (read-only) — must be byte-identical. Also: the /m hours money line uses the same groups.
import { writeFileSync, unlinkSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { svc } from '../r66/lib.mjs'
const root = resolve('.'), tmp = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
const stub = `${tmp}/r81-supabase-stub.ts`; writeFileSync(stub, 'export const supabase = null as unknown as never\n')
const base = resolve(root, 'src/lib/__r81_base_statusPicture.ts'), entry = resolve(root, 'src/lib/__r81_parity_entry.ts')
writeFileSync(base, execSync('git show HEAD:src/lib/statusPicture.ts', { encoding: 'utf8' }))
writeFileSync(entry, "export { buildPicture as NEW } from './statusPicture'\nexport { buildPicture as OLD } from './__r81_base_statusPicture'\nexport * as H from './hoursAmount'\n")
const plug = { name: 'stub', resolveId: (id) => (id === '@/lib/supabase' || /[\\/]lib[\\/]supabase(\.ts)?$/.test(id) ? stub : null) }
try { await build({ input: entry, resolve: { alias: { '@': resolve(root, 'src') } }, plugins: [plug], platform: 'node', output: { file: `${tmp}/r81-parity.mjs`, format: 'esm' }, logLevel: 'silent' }) }
finally { unlinkSync(base); unlinkSync(entry) }
const P = await import(pathToFileURL(`${tmp}/r81-parity.mjs`).href + '?t=' + Date.now())
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))]
const [ev, tx, st, cl] = await Promise.all([svc.from('billing_events').select('*'), svc.from('transactions').select('*'), svc.from('service_types').select('id, name'), svc.from('clients').select('id, name, hourly_rate')])
let pass = 0, fail = 0
for (const [yy, mm] of [[y, m], [y, m - 1 || 12], [2026, 9]]) {
  const hr = (await svc.from('hours_log').select('client_id, client_name, hours').eq('month', mm).eq('year', yy).is('billed_transaction_id', null)).data
  const ph = (await svc.from('hours_log').select('client_id, client_name, hours, month, year').is('billed_transaction_id', null)).data
  const inp = { events: ev.data, deals: tx.data, serviceNameById: new Map(st.data.map((s) => [s.id, s.name])), clients: cl.data, hours: hr, today, pendingHoursRows: ph }
  const a = JSON.stringify(P.NEW(inp)), b = JSON.stringify(P.OLD(inp))
  if (a === b) pass++; else fail++
  const g = P.H.hoursByClient(hr, cl.data), t = P.H.hoursAmountTotal(g)
  console.log(`${yy}-${String(mm).padStart(2, '0')}: buildPicture identical=${a === b} · hours rows ${hr.length} · priced clients ${t.priced} · amount ${P.H.formatIls(t.amount)} · unpriced hours ${t.unpricedHours}`)
}
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1)
