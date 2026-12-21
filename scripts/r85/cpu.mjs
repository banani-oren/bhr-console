// Repair 85 — CPU of the automatic run on REAL data, locally: real reads, every write swallowed (nothing is stored), a mock
// Microsoft that answers every search with N plausible messages. Prints CPU ms per phase.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc } from './lib.mjs'
const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r85c-entry.ts`, `export { autoSearch, loadRecon, runSearch } from '${root}/supabase/functions/invoice-mail-search/handler.ts'\n`)
execSync(`npx rolldown "${tmp}/r85c-entry.ts" --format esm --platform node -o "${tmp}/r85c.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r85c.bundle.mjs`).href + '?t=' + Date.now())
const WRITES = new Set(['insert', 'upsert', 'update', 'delete'])
const fake = () => { const p = Promise.resolve({ data: { id: '00000000-0000-0000-0000-000000000000' }, error: null }); const o = new Proxy(() => {}, { get: (_, k) => (k === 'then' ? p.then.bind(p) : () => o) }); return o }
const admin = { from: (t) => new Proxy(svc.from(t), { get: (tgt, k) => (WRITES.has(k) ? () => fake() : (typeof tgt[k] === 'function' ? tgt[k].bind(tgt) : tgt[k])) }), rpc: svc.rpc.bind(svc) }
const N = Number(process.argv[2] ?? 10)
let searches = 0
const f = async (url) => {
  const u = String(url)
  if (u.includes('/oauth2/')) return new Response(JSON.stringify({ access_token: 'AT', refresh_token: 'RT' }))
  if (u.includes('/me/messages?') || u.includes('sentitems')) { searches++; return new Response(JSON.stringify({ value: Array.from({ length: N }, (_, i) => ({ id: `m${searches}-${i}`, subject: `Invoice ${i} receipt 123.45`, from: { emailAddress: { address: `billing@x${i}.com`, name: 'X' } }, toRecipients: [], receivedDateTime: '2026-11-10T08:00:00Z', hasAttachments: true, bodyPreview: 'Total 335.47 thank you '.repeat(10), webLink: 'w' })) })) }
  if (u.includes('/attachments')) return new Response(JSON.stringify({ value: [{ name: 'a.pdf', contentType: 'application/pdf', size: 40000, isInline: false }] }))
  return new Response(JSON.stringify({ body: { content: '<p>x</p>' } }))
}
// the connection: reuse the real access() path is not wanted — pass a token by stubbing ms_mail_connections read via deps? use the real decrypt-free path: monkeypatch
const deps = { admin, f, cfg: {}, encKey: '', now: () => new Date(), userId: null, trigger: 'cron', budgetMs: 100000 }
let c = process.cpuUsage(); const t = Date.now()
const recon = await H.loadRecon(svc)
const d = process.cpuUsage(c); console.log('loadRecon CPU ms', Math.round((d.user + d.system) / 1000), 'wall', Date.now() - t, 'missing', recon.movements.filter((x) => x.status === 'missing').length)
for (const month of ['2026-11', '2026-10', '2026-09']) {
  searches = 0
  c = process.cpuUsage()
  const r = await H.runSearch(deps, month, { runId: '00000000-0000-0000-0000-000000000000', t0: Date.now(), recon, token: 'AT', reSearchMs: 0, foundBy: 'auto', only: () => true })
  const d2 = process.cpuUsage(c)
  console.log(month, 'groups', r.searchedGroups, 'graph calls', searches, 'CPU ms', Math.round((d2.user + d2.system) / 1000), 'per group', Math.round((d2.user + d2.system) / 1000 / Math.max(1, r.searchedGroups)))
}
