// Repair 58 — reproduce the Repair 45 harness case "placement לא הושלמה keeps an unknown event" to see whether it is related.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc, signIn, makeDeal, getEvent } from './lib.mjs'
const BS = String.fromCharCode(92), root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r58d.ts`, `export { handle } from '${root}/supabase/functions/paperless-invoice/handler.ts'\nexport { PaperlessError } from '${root}/supabase/functions/paperless-invoice/lib/paperless.ts'\n`)
execSync(`npx rolldown "${tmp}/r58d.ts" --format esm --platform node -o "${tmp}/r58d.mjs"`, { stdio: 'pipe' })
const { handle, PaperlessError } = await import(pathToFileURL(`${tmp}/r58d.mjs`).href)
const adm = await signIn('admin')
const d2 = await makeDeal({ fake: true }); const [, x2] = d2.events
await svc.from('billing_events').update({ billing_date: '2027-03-01' }).eq('transaction_id', d2.dealId)
const r = await handle({ action: 'issue', event_id: x2.id }, adm.id, { userClient: adm.client, admin: svc, put: async () => { throw new PaperlessError(null, 'timeout') }, download: async () => new Uint8Array(), now: () => new Date() })
console.log('issue result', JSON.stringify(r.json))
console.log('x2 after issue', JSON.stringify((({ status, paperless_issue_status, billing_date }) => ({ status, paperless_issue_status, billing_date }))(await getEvent(x2.id))))
const pr = await adm.client.rpc('set_placement_status', { p_transaction_id: d2.dealId, p_status: 'not_completed', p_date: '2026-12-02', p_dry_run: false })
console.log('placement', JSON.stringify(pr.error ?? pr.data).slice(0, 600))
console.log('x2 final', (await getEvent(x2.id)).status)
