import { call } from './_http.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
mkdirSync('scripts/paperless-probe/out', { recursive: true })
for (const p of ['/swagger.json', '/swagger/swagger.json']) {
  const r = await call('GET', p, undefined, { auth: false }); console.log(p, r.status, r.len)
  if (r.status === 200 && r.json) { writeFileSync('scripts/paperless-probe/out/swagger-public.json', JSON.stringify(r.json, null, 1)); console.log('paths:', Object.keys(r.json.paths || {}).length); break }
}
// also the azurewebsites host named in the UI (no key sent)
const r2 = await fetch('https://pl-apis-prod-il.azurewebsites.net/swagger.json').then(async (x) => ({ s: x.status, t: await x.text() })).catch((e) => ({ s: 'ERR', t: String(e) }))
console.log('azure host', r2.s, r2.t.length)
if (r2.s === 200) { writeFileSync('scripts/paperless-probe/out/swagger-azure.json', r2.t) }
