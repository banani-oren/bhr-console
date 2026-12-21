// Repair 85 — first-run report on REAL data, READ-ONLY: "רק מה שחסר" shown vs hidden per month (same rule as the tab: rowDone),
// what the automatic mailbox search found so far, and every Paperless answer stored. Prints counts and amounts only.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc, sql } from './lib.mjs'
const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r85f-entry.ts`, `export { loadRecon } from '${root}/supabase/functions/invoice-mail-search/handler.ts'\nexport { rowDone } from '${root}/src/lib/reconFocus.ts'\n`)
execSync(`npx rolldown "${tmp}/r85f-entry.ts" --format esm --platform node -o "${tmp}/r85f.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r85f.bundle.mjs`).href + '?t=' + Date.now())
const recon = await H.loadRecon(svc)
const ing = new Set(((await svc.from('invoice_forwards').select('movement_id, result, graph_status')).data ?? []).filter((f) => f.graph_status === 'sent' && f.result === 'ingested').map((f) => f.movement_id))
const by = new Map()
for (const x of recon.movements) {
  const ym = x.m.txn_date.slice(0, 7), done = H.rowDone(x, ing.has(x.m.id) ? { kind: 'forwarded', result: 'ingested' } : null)
  const o = by.get(ym) ?? { total: 0, shown: 0, hidden: 0, why: {} }
  o.total++; if (done) { o.hidden++; o.why[done] = (o.why[done] ?? 0) + 1 } else o.shown++
  by.set(ym, o)
}
console.log('month    shown / total  (hidden: documented · decided · ingested)')
for (const [ym, o] of [...by].sort()) console.log(`${ym}  ${String(o.shown).padStart(4)} / ${String(o.total).padEnd(4)}  (${o.why.documented ?? 0} · ${o.why.decided ?? 0} · ${o.why.ingested ?? 0})`)
console.log('\nmail:', JSON.stringify((await sql(`select found_by, status, count(*)::int n, sum(case when 'exact_amount' = any(match_reasons) then 1 else 0 end)::int exact from invoice_candidates group by 1,2 order by 1,2`)).body))
console.log('auto runs:', JSON.stringify((await sql(`select status, count(*)::int n, sum((summary->>'searchedGroups')::int)::int groups from invoice_mail_runs where kind='auto' group by 1`)).body))
console.log('paperless answers:', JSON.stringify((await sql(`select result, fix_kind, count(*)::int n, min(received_at)::date since from paperless_inbox_events group by 1,2 order by 1,2`)).body))
console.log('auto-forward rules:', JSON.stringify((await sql(`select count(*)::int n from recon_rule_approvals where kind='auto_forward' and revoked_at is null`)).body))
