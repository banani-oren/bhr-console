import { KEY, mgmt } from './_env.mjs'
if (!KEY) { console.log('no key in .env.local'); process.exit(1) }
console.log('key length:', KEY.length)
const set = await mgmt('/secrets', { method: 'POST', body: JSON.stringify([{ name: 'PAPERLESS_API_KEY', value: KEY }]) })
console.log('set status', set.status)
const list = await mgmt('/secrets')
console.log('list status', list.status, 'present:', Array.isArray(list.body) && list.body.some((s) => s.name === 'PAPERLESS_API_KEY'))
