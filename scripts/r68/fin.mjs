// Repair 68 — bundles src/lib/financeImport.ts (the SAME parser the edge function runs) + local-folder reader. Read-only on the folder.
import { execSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
export const XLSX = require('xlsx')
const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r68-entry.ts`, `export * from '${root}/src/lib/financeImport.ts'\n`)
execSync(`npx rolldown "${tmp}/r68-entry.ts" --format esm --platform node -o "${tmp}/r68-fin.bundle.mjs"`, { stdio: 'pipe' })
export const F = await import(pathToFileURL(`${tmp}/r68-fin.bundle.mjs`).href + '?t=' + Date.now())
export const FOLDER = process.env.R68_FOLDER ?? 'C:/Users/Oren/Banani HR/Shared Folders - מסמכים/BANANI HR/BHR OFFICE/FINANCE'
const walk = (d) => readdirSync(d).flatMap((n) => { const p = d + '/' + n; return statSync(p).isDirectory() ? walk(p) : [p] })
export const sheetsOf = (buf) => { const wb = XLSX.read(buf, { type: 'buffer', raw: true }); return wb.SheetNames.map((name) => ({ name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null }) })) }
export function parseBuffer(rel, buf, opts) {
  const kind = F.fileKind(rel)
  if (kind === 'ignore') return { status: 'ignored', source: null, movements: [] }
  if (kind === 'bank') return F.parseBankBytes(new Uint8Array(buf), opts, sheetsOf) // Repair 71: HTML .xls or real .xlsx
  const sheets = sheetsOf(buf)
  if (kind === 'max') return F.parseMax(sheets, opts)
  if (kind === 'cal') return F.parseCal(sheets, opts)
  return F.parseAmex(sheets, rel.split('/').pop())
}
/** every file under the folder → { rel, parsed } (never writes) */
export function parseFolder(opts, folder = FOLDER) {
  return walk(folder).map((p) => { const rel = p.slice(folder.length + 1); return { rel, parsed: parseBuffer(rel, readFileSync(p), opts) } })
}
