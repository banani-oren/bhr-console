#!/usr/bin/env node
// Repair 68 — finance-sync handler QA: the REAL handler (bundled) against a MOCK Microsoft (token + Graph) and an
// in-memory store. Synthetic files only. Asserts: consent paths, mail refresh scope unchanged, GET-only, folder
// confinement, eTag skip, private skip, dedupe, balance row, rotation of the refresh token.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import XLSX from 'xlsx'
const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r68-sync-entry.ts`, `export * from '${root}/supabase/functions/finance-sync/handler.ts'\nexport * as G from '${root}/supabase/functions/_shared/msGraph.ts'\nexport * as T from '${root}/supabase/functions/_shared/tokenCrypto.ts'\n`)
execSync(`npx rolldown "${tmp}/r68-sync-entry.ts" --format esm --platform node -o "${tmp}/r68-sync.bundle.mjs"`, { stdio: 'pipe' })
const H = await import(pathToFileURL(`${tmp}/r68-sync.bundle.mjs`).href + '?t=' + Date.now())
let fails = 0, passes = 0
const check = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) passes++; else fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got=${JSON.stringify(got)}\n     want=${JSON.stringify(want)}`}`) }

// ── synthetic files ──
const tr = (...c) => `<tr>${c.map((x) => `<td>${x}</td>`).join('')}</tr>`
const bank = (acct, bal) => '<html><table>' + tr('מספר חשבון:', `${acct} ישראל`) + '</table><table>' + tr('יתרה בחשבון: ', bal, ' לתאריך -', '12/12/26 10:00') +
  tr('תאריך', 'תאריך ערך', 'סוג תנועה', 'זכות', 'חובה', 'יתרה', 'אסמכתא') + tr('01/12/26', '', 'ריבית', '', '10.00', '', '1') + tr('02/12/26', '', 'הרשאה מקס איט פיננס(י)', '', '200.00', '', '2') + '</table></html>'
const xlsxOf = (rows, name = 'עסקאות במועד החיוב') => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name); return new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })) }
const MH = ['תאריך עסקה', 'שם בית העסק', 'קטגוריה', '4 ספרות אחרונות של כרטיס האשראי', 'סוג עסקה', 'סכום חיוב', 'מטבע חיוב', 'סכום עסקה מקורי', 'מטבע עסקה מקורי', 'תאריך חיוב', 'הערות']
const maxFile = xlsxOf([['x'], ['x'], ['12/2026'], MH, ['01-11-2026', 'מסעדה', 'מסעדות', '9111', 'רגילה', 100, '₪', 100, '₪', '15-12-2026', ''], ['02-11-2026', 'פרטי', 'מזון', '9333', 'רגילה', 5, '₪', 5, '₪', '15-12-2026', '']])
const enc = (s) => new TextEncoder().encode(s)
const DRIVE = 'drv1', ROOTP = '/drives/drv1/root:/BANANI HR/BHR OFFICE'
const items = {
  root: { id: 'root', name: 'FINANCE', folder: {}, parentReference: { driveId: DRIVE, path: ROOTP } },
  children: {
    root: [{ id: 'fBank', name: 'דפי חשבון', folder: {}, parentReference: { driveId: DRIVE, path: ROOTP + '/FINANCE' } },
      { id: 'fCards', name: 'כרטיסי אשראי 2026', folder: {}, parentReference: { driveId: DRIVE, path: ROOTP + '/FINANCE' } },
      { id: 'evil', name: 'evil.xls', file: {}, eTag: 'e0', parentReference: { driveId: 'otherDrive', path: '/drives/otherDrive/root:/x' } }],
    fBank: [{ id: 'b1', name: 'AccountActivity.xls', file: {}, eTag: 'b1v1', parentReference: { driveId: DRIVE, path: ROOTP + '/FINANCE/דפי חשבון' } },
      { id: 'b2', name: 'AccountActivity (1).xls', file: {}, eTag: 'b2v1', parentReference: { driveId: DRIVE, path: ROOTP + '/FINANCE/דפי חשבון' } }],
    fCards: [{ id: 'fMax', name: 'MAX', folder: {}, parentReference: { driveId: DRIVE, path: ROOTP + '/FINANCE/כרטיסי אשראי 2026' } }],
    fMax: [{ id: 'm1', name: 'transaction-details_export_1.xlsx', file: {}, eTag: 'm1v1', parentReference: { driveId: DRIVE, path: ROOTP + '/FINANCE/כרטיסי אשראי 2026/MAX' } },
      { id: 'p1', name: 'statement.pdf', file: {}, eTag: 'p1v1', parentReference: { driveId: DRIVE, path: ROOTP + '/FINANCE/כרטיסי אשראי 2026/MAX' } }],
  },
  content: { b1: enc(bank('999-000769', '-1,000.00')), b2: enc(bank('999-000390', '5.00')), m1: maxFile, evil: enc('x'), p1: enc('%PDF') },
}
function mockMs(o = {}) {
  const log = []
  const f = async (url, init = {}) => {
    const method = init.method ?? 'GET'
    log.push({ method, url: String(url), body: init.body ? String(init.body) : '' })
    if (String(url).includes('/oauth2/v2.0/token')) {
      const scope = new URLSearchParams(String(init.body)).get('scope')
      if (o.token === 'consent') return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented' }), { status: 400 })
      if (o.token === 'grant') return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'AADSTS70008: expired' }), { status: 400 })
      return Response.json({ access_token: 'AT', refresh_token: 'RT2', scope: o.token === 'noscope' ? 'Mail.Send User.Read' : (scope.includes('Files') ? 'Files.Read.All' : 'Mail.Send User.Read') })
    }
    if (method !== 'GET') return new Response('no', { status: 405 })
    const u = new URL(url)
    if (u.pathname.includes('/shares/')) return o.folderMissing ? new Response('{}', { status: 404 }) : Response.json(items.root)
    let m = u.pathname.match(/\/items\/([^/]+)\/children$/)
    if (m) return Response.json({ value: items.children[decodeURIComponent(m[1])] ?? [] })
    m = u.pathname.match(/\/items\/([^/]+)\/content$/)
    if (m) return new Response(items.content[decodeURIComponent(m[1])])
    m = u.pathname.match(/\/items\/([^/]+)$/)
    if (m) return decodeURIComponent(m[1]) === 'root' ? Response.json(items.root) : new Response('{}', { status: 404 })
    return new Response('{}', { status: 404 })
  }
  return { f, log }
}
const encKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')
function memStore(conn) {
  const db = { conn: { ...conn }, settings: { business_account_suffix: '769', private_cards: ['9333'], folder_path: 'BANANI HR/BHR OFFICE/FINANCE', folder_url: 'https://example.sharepoint.com/sites/x/Shared Documents/BANANI HR/BHR OFFICE/FINANCE', drive_id: null, folder_item_id: null },
    movements: new Map(), files: new Map(), runs: [], balances: ['2026-12-10'], fingerprints: new Map() }
  return { db, store: {
    settings: async () => db.settings, connection: async () => db.conn, saveConnection: async (_p, patch) => { Object.assign(db.conn, patch) },
    saveFolderIds: async (d, i) => { db.settings.drive_id = d; db.settings.folder_item_id = i },
    rules: async () => ({ rules: [{ pattern: 'מסעדות', match_field: 'provider_category', source: null, from_date: null, category_id: 'FOOD', priority: 5 }], unassignedId: 'U' }),
    knownFiles: async () => [...db.files.values()].map((x) => ({ path: x.path, etag: x.etag })),
    startRun: async () => { db.runs.push({ id: 'run' + db.runs.length }); return 'run' + (db.runs.length - 1) },
    insertMovements: async (rows) => { let n = 0; for (const r of rows) if (!db.movements.has(r.dedupe_key)) { db.movements.set(r.dedupe_key, r); n++ } return n },
    insertFingerprints: async (rows) => { let n = 0; for (const r of rows) if (!db.fingerprints.has(r.dedupe_key)) { db.fingerprints.set(r.dedupe_key, r); n++ } return n },
    saveFiles: async (rows) => { for (const r of rows) db.files.set(r.path, r) },
    latestBalanceDate: async () => db.balances.sort().at(-1) ?? null, insertBalance: async (a) => { db.balances.push(a) },
    finishRun: async (id, patch) => { Object.assign(db.runs.find((r) => r.id === id), patch) },
  } }
}
const sheetsOf = (bytes) => { const wb = XLSX.read(bytes, { type: 'array', raw: true }); return wb.SheetNames.map((name) => ({ name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null }) })) }
const cfg = { tenant: 't', clientId: 'c', clientSecret: 's', redirectUri: 'r' }
const deps = (store, f) => ({ store, f, cfg, encKey, userId: 'admin1', now: () => new Date('2026-12-12T10:00:00Z'), sheetsOf })
const rt = await H.T.encryptText(encKey, 'RT1')

// consent / connection states
{ const { store } = memStore({ refresh_token_enc: null, last_error: null, granted_scopes: null }); const r = await H.handle({}, deps(store, mockMs().f)); check('not connected → needs_consent + the reconnect message', [r.json.code, r.json.error], ['needs_consent', H.MSG_NEEDS_CONSENT]) }
{ const { store } = memStore({ refresh_token_enc: rt, last_error: 'invalid_grant', granted_scopes: null }); const r = await H.handle({}, deps(store, mockMs().f)); check('expired connection → needs_consent, no Microsoft call', [r.json.code, r.json.expired], ['needs_consent', true]) }
{ const { store, db } = memStore({ refresh_token_enc: rt, last_error: null, granted_scopes: 'Mail.Send User.Read' }); const ms = mockMs({ token: 'consent' }); const r = await H.handle({}, deps(store, ms.f))
  check('no file consent yet (AADSTS65001) → needs_consent; last_error NOT set (mail keeps working)', [r.json.code, db.conn.last_error], ['needs_consent', null])
  check('the sync refresh asks for Files.Read.All only', new URLSearchParams(ms.log[0].body).get('scope'), 'offline_access Files.Read.All') }
{ const { store } = memStore({ refresh_token_enc: rt, last_error: null, granted_scopes: null }); const r = await H.handle({}, deps(store, mockMs({ token: 'noscope' }).f)); check('token granted without Files scope → needs_consent', r.json.code, 'needs_consent') }
{ const { store, db } = memStore({ refresh_token_enc: rt, last_error: null, granted_scopes: null }); const r = await H.handle({}, deps(store, mockMs({ token: 'grant' }).f)); check('invalid_grant → needs_consent + last_error set', [r.json.code, db.conn.last_error], ['needs_consent', 'invalid_grant']) }
// mail refresh scope is unchanged (Repair 46)
{ const ms = mockMs(); await H.G.refreshTokens(ms.f, cfg, 'RT'); check('mail refresh scope = exactly the Repair 46 scopes', new URLSearchParams(ms.log[0].body).get('scope'), 'offline_access Mail.Send User.Read') }
check('consent (authorize) scope = mail + Mail.ReadWrite + Files.Read.All', H.G.SCOPE, 'offline_access Mail.Send Mail.ReadWrite Files.Read.All User.Read')
check('hasFilesScope', [H.G.hasFilesScope('Files.Read.All Mail.Send'), H.G.hasFilesScope('https://graph.microsoft.com/Files.Read.All'), H.G.hasFilesScope('Mail.Send'), H.G.hasFilesScope(null)], [true, true, false, false])

// full sync
{ const { store, db } = memStore({ refresh_token_enc: rt, last_error: null, granted_scopes: null }); const ms = mockMs()
  const r = await H.handle({}, deps(store, ms.f))
  check('sync ok', [r.json.ok, r.json.files_seen, r.json.files_changed], [true, 4, 3])
  check('only GET requests to Graph (no write call)', ms.log.filter((l) => l.url.startsWith('https://graph.microsoft.com') && l.method !== 'GET').length, 0)
  check('an item outside the folder is rejected and never downloaded', [r.json.errors, ms.log.some((l) => l.url.includes('/items/evil/content'))], [['outside_folder:1'], false])
  check('PDF never downloaded', ms.log.some((l) => l.url.includes('/items/p1/content')), false)
  check('rows: business bank (2) + MAX business card (1); private account file + private card row dropped', [r.json.rows_inserted, [...db.movements.values()].map((m) => m.source).sort()], [3, ['bank', 'bank', 'max']])
  check('no private account data stored', [...db.movements.values()].some((m) => /390/.test(JSON.stringify(m))), false)
  check('balance 12/12 inserted (newer than 10/12)', [r.json.balance_inserted, db.balances.includes('2026-12-12')], ['2026-12-12', true])
  check('folder ids stored after the share lookup', [db.settings.drive_id, db.settings.folder_item_id], [DRIVE, 'root'])
  check('refresh token rotated + granted scopes stored', [await H.T.decryptText(encKey, db.conn.refresh_token_enc), db.conn.granted_scopes], ['RT2', 'Files.Read.All'])
  check('file rows with eTag + status', [...db.files.values()].map((x) => [x.path, x.etag, x.status]).sort(), [['דפי חשבון/AccountActivity (1).xls', 'b2v1', 'private'], ['דפי חשבון/AccountActivity.xls', 'b1v1', 'ok'], ['כרטיסי אשראי 2026/MAX/transaction-details_export_1.xlsx', 'm1v1', 'ok']])
  check('run row finished with counts', [db.runs[0].rows_inserted, db.runs[0].files_skipped.private, !!db.runs[0].finished_at], [3, 1, true])
  check('categorised by the rules', [...db.movements.values()].find((m) => m.source === 'max').category_id, 'FOOD')
  // second run: nothing changed → nothing downloaded
  const ms2 = mockMs(); const r2 = await H.handle({}, deps(store, ms2.f))
  check('second run: unchanged eTags → 0 downloads, 0 rows; stored ids used (no share lookup)', [r2.json.files_changed, r2.json.rows_inserted, ms2.log.filter((l) => l.url.includes('/content')).length, ms2.log.some((l) => l.url.includes('/shares/'))], [0, 0, 0, false])
  // a re-exported file (new eTag, same rows) → downloaded, deduped
  items.children.fBank[0].eTag = 'b1v2'
  const r3 = await H.handle({}, deps(store, mockMs().f))
  check('changed eTag, same content → downloaded once, 0 new rows (dedupe)', [r3.json.files_changed, r3.json.rows_inserted], [1, 0])
}
{ const { store } = memStore({ refresh_token_enc: rt, last_error: null, granted_scopes: null }); store.settings = async () => ({ business_account_suffix: '769', private_cards: [], folder_path: 'BANANI HR/BHR OFFICE/OTHER', folder_url: 'https://x', drive_id: null, folder_item_id: null })
  const r = await H.handle({}, deps(store, mockMs().f)); check('a folder that is not the configured path → refused, nothing read', [r.json.code], ['no_folder']) }
{ const { store } = memStore({ refresh_token_enc: rt, last_error: null, granted_scopes: null }); const r = await H.handle({}, deps(store, mockMs({ folderMissing: true }).f)); check('folder not found → Hebrew error', r.json.code, 'sync_failed') }
{ const { store } = memStore({ refresh_token_enc: rt, last_error: null, granted_scopes: null }); store.settings = async () => ({ business_account_suffix: '', private_cards: [], folder_path: 'x', folder_url: null, drive_id: null, folder_item_id: null })
  const r = await H.handle({}, deps(store, mockMs().f)); check('no business account configured → refused before reading', r.json.code, 'not_configured') }

// ── Repair 71: the private statement as a real .xlsx → credit fingerprints ONLY; a business .xlsx → movements with details ──
{
  const privX = xlsxOf([['יתרה ותנועות בחשבון'], [''], ['מספר חשבון:', '999-000390 ישראל'], [''], ['יתרה בחשבון:', -50, 'לתאריך -', 46368.5], [''], ['תאריך', 'תאריך ערך', 'סוג תנועה', 'זכות', 'חובה', 'יתרה בש"ח', 'אסמכתא'],
    [46023, '', 'יומן זכות', 7000, '', -10, '824'], [46023, '', 'משיכה פרטית', '', 300, -20, '5'], [''], ['תנועות היום'], [46368, '', 'יומן זכות', 1, '', '', '9']], 'Sheet 1')
  const busX = xlsxOf([['מספר חשבון:', '999-000769 ישראל'], ['יתרה בחשבון:', -900, 'לתאריך -', 46368.5], ['תאריך', 'תאריך ערך', 'סוג תנועה', 'זכות', 'חובה', 'יתרה בש"ח', 'אסמכתא'],
    [46023, '', 'העברה באינטרנט (י)', '', 7000, -77, '824']], 'Sheet 1')
  items.children.fBank.push({ id: 'b3', name: 'AccountActivity (9).xlsx', file: {}, eTag: 'b3v1', parentReference: { driveId: DRIVE, path: ROOTP + '/FINANCE/דפי חשבון' } },
    { id: 'b4', name: 'AccountActivity (10).xlsx', file: {}, eTag: 'b4v1', parentReference: { driveId: DRIVE, path: ROOTP + '/FINANCE/דפי חשבון' } })
  items.content.b3 = privX; items.content.b4 = busX
  const { store, db } = memStore({ refresh_token_enc: rt, last_error: null, granted_scopes: null })
  const noSuffix = await H.handle({}, deps(store, mockMs().f))
  check('R71: without private_account_suffix the private .xlsx is skipped whole (no fingerprints)', [noSuffix.json.fingerprints_inserted, db.fingerprints.size], [0, 0])
  const { store: s2, db: d2 } = memStore({ refresh_token_enc: rt, last_error: null, granted_scopes: null })
  d2.settings.private_account_suffix = '390'
  const r = await H.handle({}, deps(s2, mockMs().f))
  check('R71: private .xlsx → credit fingerprints only (date, amount, אסמכתא), "תנועות היום" ignored', [r.json.fingerprints_inserted, [...d2.fingerprints.values()].map((f) => [f.txn_date, f.amount, f.reference])], [1, [['2026-01-01', '7000.00', '824']]])
  check('R71: fingerprints carry no description / balance / account', Object.keys([...d2.fingerprints.values()][0]).sort(), ['amount', 'dedupe_key', 'reference', 'txn_date'])
  check('R71: nothing of the private account in movements or balances', [[...d2.movements.values()].some((m) => /משיכה פרטית|יומן זכות|390/.test(JSON.stringify(m))), d2.balances.length], [false, 2])
  const bx = [...d2.movements.values()].find((m) => m.description.startsWith('העברה באינטרנט'))
  check('R71: business .xlsx parsed with details (אסמכתא, balance after)', bx && [bx.amount, bx.reference, bx.balance_after], ['7000.00', '824', '-77.00'])
  check('R71: the run records the fingerprint count', d2.runs[0].files_skipped.private_credit_fingerprints, 1)
}
console.log(`\n${passes} passed, ${fails} failed`)
if (fails) process.exit(1)
