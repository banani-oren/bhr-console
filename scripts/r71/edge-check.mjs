// Repair 71 — READ-ONLY: the invoice-mail-search handler's loadRecon (bundled, real DB) now counts owner withdrawals as
// "not required" exactly like the tab (compare with scripts/r71/report.mjs "after").
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { env, REF } from '../paperless-probe/_env.mjs'
const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r71-edge.ts`, `export { loadRecon } from '${root}/supabase/functions/invoice-mail-search/handler.ts'\nexport { reconMonth } from '${root}/supabase/functions/invoice-mail-search/lib/expenseMatch.ts'\n`)
execSync(`npx rolldown "${tmp}/r71-edge.ts" --format esm --platform node -o "${tmp}/r71-edge.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r71-edge.bundle.mjs`).href + '?t=' + Date.now())
const svc = createClient(`https://${REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const r = await H.loadRecon(svc)
const owners = r.movements.filter((x) => x.auto === 'owner').length
for (const ym of ['2026-01', '2026-10', '2026-11']) { const m = H.reconMonth(r, ym, r.vatBp); console.log(ym, 'missing', m.missing, 'vatAtRisk', m.vatAtRisk) }
console.log('owner rows auto not-required:', owners)
