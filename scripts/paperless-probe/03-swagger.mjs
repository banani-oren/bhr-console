import { call } from './_http.mjs'
import { writeFileSync } from 'node:fs'
const r = await call('GET', '/swagger/ui', undefined, { auth: false })
const t = r.text
const urls = [...t.matchAll(/(?:url|urls)\s*[:=]\s*["'`]([^"'`]{3,200})["'`]/g)].map((m) => m[1])
console.log('url hits', [...new Set(urls)].slice(0, 20))
const j = [...t.matchAll(/["'`](\/?[A-Za-z0-9_\/.\-]*swagger[A-Za-z0-9_\/.\-]*\.json|\/?[A-Za-z0-9_\/.\-]*docs[A-Za-z0-9_\/.\-]*)["'`]/g)].map((m) => m[1])
console.log('json-ish', [...new Set(j)].slice(0, 20))
