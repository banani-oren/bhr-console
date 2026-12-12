// Repair 73 — READ-ONLY: the deployed invoice-mail-search 'feedback' with preview:true → Paperless's real answers, parsed (writes nothing).
import { mkdirSync, writeFileSync } from 'node:fs'
import { signIn, URL_ } from './lib.mjs'
const A = await signIn('admin')
const r = await fetch(`${URL_}/functions/v1/invoice-mail-search`, { method: 'POST', headers: { Authorization: `Bearer ${A.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'feedback', preview: true }) })
const j = await r.json()
mkdirSync('scripts/r73/out', { recursive: true })
writeFileSync('scripts/r73/out/preview.json', JSON.stringify(j, null, 1))
console.log(r.status, j.ok, j.code ?? '', 'pending', j.pending, 'notifications', j.notifications?.length)
for (const n of j.notifications ?? []) console.log('---', n.received_at, n.subject, JSON.stringify(n.parsed), '\n', n.text.slice(0, 700))
console.log(JSON.stringify(j.correlation))
