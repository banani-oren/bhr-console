import { mgmt } from './_env.mjs'
const d = await mgmt('/functions/paperless-probe', { method: 'DELETE' })
console.log('delete', d.status)
const g = await mgmt('/functions/paperless-probe'); console.log('get after delete', g.status)
const l = await mgmt('/functions'); console.log('listed:', Array.isArray(l.body) && l.body.some((f) => f.slug === 'paperless-probe'))
