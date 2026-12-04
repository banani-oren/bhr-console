import { call, brief } from './_http.mjs'
import { writeFileSync } from 'node:fs'
for (const [label, body] of [['empty sName', { sName: '' }], ['empty object', {}], ['sName single space', { sName: ' ' }], ['sName "בע"', { sName: 'בע' }]]) {
  const r = await call('PUT', '/api/clients/search', body)
  const n = r.json?.clients?.length
  console.log(label, r.status, r.json?.iCode ?? '', 'n=' + n, (r.text || '').slice(0, 100).replace(/\s+/g, ' '))
  if (n > 5) writeFileSync('scripts/paperless-probe/out/clients-list-try.json', JSON.stringify(r.json))
  await new Promise((s) => setTimeout(s, 3000))
}
