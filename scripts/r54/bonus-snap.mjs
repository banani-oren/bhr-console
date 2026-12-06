// Bonus no-regression: bonus.ts output for EVERY profile × the last 6 months (+ current + 2 ahead). node bonus-snap.mjs <out.json>
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'rolldown'
import { svc, todayJ } from './lib.mjs'
const T = (process.env.TEMP ?? '.').split(String.fromCharCode(92)).join('/')
writeFileSync(`${T}/r54-entry.ts`, `export * from '${resolve('src/lib/bonus.ts').split(String.fromCharCode(92)).join('/')}'\n`)
writeFileSync(`${T}/r54-supabase-stub.ts`, 'export const supabase = undefined as never\n')
await build({ input: `${T}/r54-entry.ts`, resolve: { alias: { '@/lib/supabase': `${T}/r54-supabase-stub.ts`, './supabase': `${T}/r54-supabase-stub.ts`, '@': resolve('src') } }, platform: 'node', transform: { define: { 'import.meta.env.VITE_SUPABASE_URL': '"http://localhost"', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '"x"' } }, output: { file: `${T}/r54-bonus.mjs`, format: 'esm' }, logLevel: 'silent' })
const B = await import(pathToFileURL(`${T}/r54-bonus.mjs`).href + '?t=' + Date.now())
const todayKey = todayJ().slice(0, 7)
const months = []; { let [y, m] = todayKey.split('-').map(Number); m -= 6; for (let i = 0; i < 9; i++) { let mm = m + i, yy = y; while (mm < 1) { mm += 12; yy-- } while (mm > 12) { mm -= 12; yy++ } months.push(`${yy}-${String(mm).padStart(2, '0')}`) } }
const events = await B.fetchBonusEvents(svc)
const { data: profs } = await svc.from('profiles').select('id, full_name, bonus_model').not('full_name', 'like', '[TEST-%')
const out = {}
for (const p of profs) {
  const mine = events.filter((e) => B.normalizeLead(e.service_lead) === B.normalizeLead(p.full_name))
  const ledger = B.buildLedgerFromDeals(B.buildBonusDeals(mine, todayKey), p.bonus_model?.tiers ?? [], todayKey)
  out[p.full_name] = Object.fromEntries(months.map((mk) => { const m = ledger.get(mk); return [mk, m ? { a: m.actualRevenue, ab: m.actualBonus, f: m.forecastRevenue, fb: m.forecastBonus, d: m.deals.map((d) => d.transaction_id).sort() } : null] }))
}
writeFileSync(process.argv[2], JSON.stringify(out, null, 1))
console.log('leads', Object.keys(out).length, 'months', months.join(','), 'events', events.length)
