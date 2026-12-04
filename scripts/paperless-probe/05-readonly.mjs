import { call, brief, BASE } from './_http.mjs'
import { writeFileSync } from 'node:fs'
const log = []
const t = async (m, p, b, o) => { const r = await call(m, p, b, o); log.push({ m, p, status: r.status, ct: r.ct, len: r.len }); console.log(brief(r, 300)); return r }
await t('GET', '/api/invoices/test-connection')
await t('GET', '/api/invoices/test-connection', undefined, { auth: false })
await t('PUT', '/api/clients/search', { sName: 'קסטרו' }, { auth: false })
const c = await t('PUT', '/api/clients/search', { sName: 'קסטרו' })
if (c.json) writeFileSync('scripts/paperless-probe/out/clients-castro.json', JSON.stringify(c.json, null, 1))
await t('PUT', '/api/products/search', { sName: 'TEST-R42' })
await t('GET', '/api/clients/search')            // wrong verb check
await t('POST', '/api/clients/search', { sName: 'קסטרו' }) // wrong verb check
writeFileSync('scripts/paperless-probe/out/attempts-05.json', JSON.stringify(log, null, 1))
