import { call, brief } from './_http.mjs'
for (const p of ['/', '/swagger/ui', '/swagger/v1/swagger.json', '/swagger/docs/v1', '/swagger', '/api', '/invoices/api', '/api/clients/search', '/clients/api/search', '/clients/api/Search']) {
  console.log(brief(await call('GET', p), 160))
}
