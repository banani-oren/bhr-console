import { KEY, mask } from './_env.mjs'
export const BASE = 'https://api.paperless.tax'
export async function call(method, path, body, { auth = true, headers = {} } = {}) {
  const h = { Accept: 'application/json', ...headers }
  if (auth) h['X-API-KEY'] = KEY
  let payload
  if (body !== undefined) { h['Content-Type'] = 'application/json; charset=utf-8'; payload = Buffer.from(JSON.stringify(body), 'utf8') }
  const t0 = Date.now()
  let r, text = ''
  try { r = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual', signal: AbortSignal.timeout(30000) }); text = await r.text() }
  catch (e) { return { method, path, status: 'ERR', err: String(e.message || e), ms: Date.now() - t0 } }
  let json; try { json = JSON.parse(text) } catch {}
  return { method, path, status: r.status, ct: r.headers.get('content-type'), loc: r.headers.get('location'), len: text.length, json, text: mask(text), ms: Date.now() - t0 }
}
export const brief = (r, n = 200) => `${r.method} ${r.path} -> ${r.status} ${r.ct ?? ''} len=${r.len ?? ''} ${r.err ?? ''} ${r.loc ? 'loc=' + r.loc : ''} ${(r.text ?? '').slice(0, n).replace(/\s+/g, ' ')}`
