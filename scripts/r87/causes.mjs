// Repair 87: proof of the five causes on the code BEFORE the repair (git ref 40cab10): real functions + a capturing mock, and the DEPLOYED cache.
import { execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { sql } from './lib.mjs'
const REF = process.argv[2] ?? '40cab10', tmp = process.env.TEMP.replaceAll('\\', '/') + '/r87-old'
mkdirSync(tmp + '/lib', { recursive: true })
const base = 'supabase/functions/invoice-mail-search'
for (const f of execSync(`git ls-tree -r --name-only ${REF} ${base}`, { encoding: 'utf8' }).trim().split('\n')) writeFileSync(tmp + f.replace(base, ''), execSync(`git show ${REF}:"${f}"`, { encoding: 'utf8', maxBuffer: 1 << 24 }))
writeFileSync(tmp + '/e.ts', "export * from './lib/supplierContact.ts'\nexport { termsFor } from './lib/invoiceMail.ts'\nexport { searchContacts } from './lib/msMail.ts'\n")
execSync(`npx rolldown "${tmp}/e.ts" --format esm --platform node -o "${tmp}/e.mjs"`, { stdio: 'pipe' })
const M = await import(pathToFileURL(tmp + '/e.mjs').href)
const t = M.termsFor({ description: 'תמי 4', merchant_norm: 'תמי' }); console.log('1 termsFor("תמי 4"):', JSON.stringify(t))
const kql = M.contactKql(t, '2026-12-26'); console.log('2 contactKql:', kql)
let url = ''; await M.searchContacts(async (u) => { url = u; return new Response('{"value":[]}') }, 'x', '("תמי 4") AND received>=2024-01-01')
console.log('5 what Graph receives for the phrase "תמי 4":', decodeURIComponent(url.split('$search=')[1].split('&')[0]))
console.log('3 no mail hit → domains:', JSON.stringify(t.domains), '→ the site loop runs over 0 domains')
console.log('4 cached none rows:', JSON.stringify((await sql("select supplier_key, channel, last_verified, last_verified + interval '30 days' as reused_until from supplier_contacts where supplier_key='תמי'")).body))
console.log('  senderMatches("תמיר כהן"):', M.senderMatches({ fromAddress: 'tamir@x.com', fromName: 'תמיר כהן' }, t), '← also a wrong match today')
