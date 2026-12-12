// Repair 68 — finance-sync: reads the bank + card exports from the SharePoint FINANCE folder (Microsoft Graph, delegated,
// Oren's own consent) and imports them with the SAME parser as the local import (lib/financeImport.ts, generated).
// READ-ONLY on Microsoft: only GET requests exist in this file (no Graph write call). Every item must sit under the
// configured folder (drive + path checked on the server); anything else is rejected and never downloaded.
// Dependency-injected (store, fetch, xlsx reader) so scripts/r68/qa-sync.mjs runs it against a mock Graph + an in-memory store.
import { buildImport, fileKind, parseAmex, parseBankBytes, parseCal, parseMax, type FingerprintRow, type FinRule, type ImportFile, type ImportRow, type ParsedFile, type ParseOpts, type Sheet } from './lib/financeImport.ts'
import { decryptText, encryptText, toB64Url } from './lib/tokenCrypto.ts'
import { MsError, hasFilesScope, refreshFilesTokens, type Fetch, type MsCfg } from './lib/msGraph.ts'

export const GRAPH = 'https://graph.microsoft.com/v1.0'
export const MSG_NEEDS_CONSENT = 'כדי לסנכרן דפי בנק ואשראי — חבר מחדש את חשבון מיקרוסופט (הרשאת קריאת קבצים)'

export type SyncSettings = {
  business_account_suffix: string; private_cards: string[]; folder_path: string; folder_url: string | null
  drive_id: string | null; folder_item_id: string | null
  /** Repair 71: last digits of the owner's private account (credits → fingerprints only); null → that file is skipped whole */
  private_account_suffix?: string | null
}
export type SyncConn = { refresh_token_enc: string | null; last_error: string | null; granted_scopes: string | null }
export type KnownFile = { path: string; etag: string | null }
/** The DB side, narrow on purpose (real: supabaseStore; QA: an in-memory store). */
export interface SyncStore {
  settings(): Promise<SyncSettings>
  connection(profileId: string): Promise<SyncConn | null>
  saveConnection(profileId: string, patch: Record<string, unknown>): Promise<void>
  saveFolderIds(driveId: string, itemId: string): Promise<void>
  rules(): Promise<{ rules: FinRule[]; unassignedId: string }>
  knownFiles(): Promise<KnownFile[]>
  startRun(profileId: string): Promise<string>
  insertMovements(rows: (ImportRow & { sync_run_id: string })[]): Promise<number>
  /** Repair 71: private-account credit fingerprints (date, amount, אסמכתא) — insert-only, deduped */
  insertFingerprints(rows: FingerprintRow[]): Promise<number>
  saveFiles(rows: { path: string; etag: string | null; status: string; rows: number; last_run_id: string }[]): Promise<void>
  latestBalanceDate(): Promise<string | null>
  insertBalance(asOf: string, amountAgorot: number, note: string): Promise<void>
  finishRun(id: string, patch: Record<string, unknown>): Promise<void>
}
export type Deps = {
  store: SyncStore; f: Fetch; cfg: MsCfg; encKey: string; userId: string; now: () => Date
  sheetsOf: (bytes: Uint8Array) => Sheet[]
}
type Res = { status: number; json: Record<string, unknown> }
const ok = (j: Record<string, unknown>): Res => ({ status: 200, json: { ok: true, ...j } })
const fail = (code: string, error: string, extra: Record<string, unknown> = {}): Res => ({ status: 200, json: { ok: false, code, error, ...extra } })

type DriveItem = { id: string; name: string; eTag?: string; file?: unknown; folder?: unknown; parentReference?: { driveId?: string; path?: string } }
const norm = (p: string) => decodeURIComponent(p).replace(/\/+$/, '').toLowerCase()

/** GET only. A nextLink must stay on graph.microsoft.com. */
async function gget(f: Fetch, token: string, url: string): Promise<Response> {
  if (!url.startsWith(GRAPH + '/')) throw new Error('graph_url_rejected')
  return await f(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } })
}
async function gjson<T>(f: Fetch, token: string, url: string): Promise<T> {
  const r = await gget(f, token, url)
  if (r.status === 401 || r.status === 403) throw new MsError('graph_forbidden', r.status)
  if (!r.ok) throw new MsError('graph_error', r.status)
  return (await r.json()) as T
}

/** The folder: stored ids first, else the share link of folder_url (→ ids stored for next time). */
export async function resolveFolder(d: Deps, token: string, s: SyncSettings): Promise<{ driveId: string; item: DriveItem; rootPath: string }> {
  let item: DriveItem | null = null
  if (s.drive_id && s.folder_item_id) {
    try { item = await gjson<DriveItem>(d.f, token, `${GRAPH}/drives/${encodeURIComponent(s.drive_id)}/items/${encodeURIComponent(s.folder_item_id)}?$select=id,name,folder,parentReference`) } catch (e) {
      if (e instanceof MsError && e.code === 'graph_forbidden') throw e
      item = null
    }
  }
  if (!item) {
    if (!s.folder_url) throw new MsError('no_folder', 0)
    const share = 'u!' + toB64Url(new TextEncoder().encode(s.folder_url))
    item = await gjson<DriveItem>(d.f, token, `${GRAPH}/shares/${share}/driveItem?$select=id,name,folder,parentReference`)
  }
  const driveId = item.parentReference?.driveId
  if (!item.folder || !driveId || !item.parentReference?.path) throw new MsError('no_folder', 0)
  const rootPath = `${item.parentReference.path}/${item.name}`
  // the folder itself must be the configured one (…/BANANI HR/BHR OFFICE/FINANCE)
  if (!norm(rootPath).endsWith('/' + norm(s.folder_path))) throw new MsError('folder_mismatch', 0)
  if (driveId !== s.drive_id || item.id !== s.folder_item_id) await d.store.saveFolderIds(driveId, item.id)
  return { driveId, item, rootPath }
}

/** Every file under the folder (recursive), each one checked to be inside it. */
export async function listFiles(d: Deps, token: string, driveId: string, root: DriveItem, rootPath: string): Promise<{ files: (DriveItem & { rel: string })[]; rejected: string[] }> {
  const files: (DriveItem & { rel: string })[] = []
  const rejected: string[] = []
  const rootN = norm(rootPath)
  const queue: { id: string; rel: string }[] = [{ id: root.id, rel: '' }]
  let folders = 0
  while (queue.length) {
    const cur = queue.shift()!
    if (++folders > 200) throw new MsError('too_many_folders', 0)
    let url: string | undefined = `${GRAPH}/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(cur.id)}/children?$select=id,name,eTag,file,folder,parentReference&$top=200`
    while (url) {
      const page: { value: DriveItem[]; '@odata.nextLink'?: string } = await gjson(d.f, token, url)
      for (const it of page.value) {
        const parent = norm(it.parentReference?.path ?? '')
        const inside = it.parentReference?.driveId === driveId && (parent === rootN || parent.startsWith(rootN + '/'))
        const rel = cur.rel ? `${cur.rel}/${it.name}` : it.name
        if (!inside) { rejected.push(it.name); continue }
        if (it.folder) queue.push({ id: it.id, rel })
        else if (it.file) files.push({ ...it, rel })
      }
      url = page['@odata.nextLink']
    }
  }
  return { files, rejected }
}

export function parseBytes(rel: string, bytes: Uint8Array, opts: ParseOpts, sheetsOf: Deps['sheetsOf']): ParsedFile {
  const kind = fileKind(rel)
  const empty = (status: ParsedFile['status'], reason?: string): ParsedFile => ({ status, source: null, movements: [], balance: null, rolling: [], privateRows: 0, reason } as unknown as ParsedFile)
  if (kind === 'ignore') return empty('ignored')
  try {
    if (kind === 'bank') return parseBankBytes(bytes, opts, sheetsOf) // Repair 71: HTML .xls or real .xlsx, either account
    const sheets = sheetsOf(bytes)
    if (kind === 'max') return parseMax(sheets, opts)
    if (kind === 'cal') return parseCal(sheets, opts)
    return parseAmex(sheets, rel.split('/').pop() ?? rel)
  } catch {
    return empty('unparsed', 'parse_error')
  }
}

const dmy = (iso: string) => iso.split('-').reverse().join('/')

export async function handle(body: Record<string, unknown>, d: Deps): Promise<Res> {
  const action = body.action === 'status' ? 'status' : 'sync'
  const conn = await d.store.connection(d.userId)
  if (!conn?.refresh_token_enc) return fail('needs_consent', MSG_NEEDS_CONSENT, { connected: false })
  if (conn.last_error) return fail('needs_consent', MSG_NEEDS_CONSENT, { connected: true, expired: true })
  if (action === 'status') return ok({ files_ok: hasFilesScope(conn.granted_scopes) })

  // a fresh token with Files.Read.All (the refresh token rotates → stored)
  let token: string
  try {
    const t = await refreshFilesTokens(d.f, d.cfg, await decryptText(d.encKey, conn.refresh_token_enc))
    token = t.access_token
    const patch: Record<string, unknown> = { last_used_at: d.now().toISOString() }
    if (t.refresh_token) patch.refresh_token_enc = await encryptText(d.encKey, t.refresh_token)
    if (t.scope) patch.granted_scopes = t.scope
    await d.store.saveConnection(d.userId, patch)
    if (!hasFilesScope(t.scope)) return fail('needs_consent', MSG_NEEDS_CONSENT, { connected: true })
  } catch (e) {
    if (e instanceof MsError && e.code === 'invalid_grant') {
      await d.store.saveConnection(d.userId, { last_error: 'invalid_grant' })
      return fail('needs_consent', MSG_NEEDS_CONSENT, { connected: true, expired: true })
    }
    // no consent for the file scope yet → mail keeps working, only the sync asks to reconnect
    if (e instanceof MsError && e.code === 'needs_consent') return fail('needs_consent', MSG_NEEDS_CONSENT, { connected: true })
    return fail('ms_unavailable', 'לא ניתן להתחבר למיקרוסופט כרגע — נסה שוב בעוד רגע')
  }

  const s = await d.store.settings()
  if (!s.business_account_suffix) return fail('not_configured', 'חשבון העסק לא הוגדר לסנכרון')
  const runId = await d.store.startRun(d.userId)
  const errors: string[] = []
  try {
    const { driveId, item, rootPath } = await resolveFolder(d, token, s)
    const { files, rejected } = await listFiles(d, token, driveId, item, rootPath)
    if (rejected.length) errors.push(`outside_folder:${rejected.length}`)
    const known = new Map((await d.store.knownFiles()).map((k) => [k.path, k.etag]))
    const changed = files.filter((x) => fileKind(x.rel) !== 'ignore' && (!x.eTag || known.get(x.rel) !== x.eTag))
    const unchanged = files.length - changed.length
    const opts: ParseOpts = { businessAccountSuffix: s.business_account_suffix, privateCards: s.private_cards ?? [], privateAccountSuffix: s.private_account_suffix ?? null }
    const parsed: (ImportFile & { etag: string | null })[] = []
    for (let i = 0; i < changed.length; i += 4) {
      await Promise.all(changed.slice(i, i + 4).map(async (x) => {
        const r = await gget(d.f, token, `${GRAPH}/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(x.id)}/content`)
        if (!r.ok) { errors.push(`download:${r.status}`); return }
        const bytes = new Uint8Array(await r.arrayBuffer())
        if (bytes.length > 20 * 1024 * 1024) { errors.push('too_large'); return }
        parsed.push({ path: x.rel, parsed: parseBytes(x.rel, bytes, opts, d.sheetsOf), etag: x.eTag ?? null })
      }))
    }
    const { rules, unassignedId } = await d.store.rules()
    const res = buildImport(parsed, rules, unassignedId)
    let inserted = 0
    for (let i = 0; i < res.rows.length; i += 500) inserted += await d.store.insertMovements(res.rows.slice(i, i + 500).map((r) => ({ ...r, sync_run_id: runId })))
    await d.store.saveFiles(parsed.map((p) => ({ path: p.path, etag: p.etag, status: p.parsed.status, rows: p.parsed.movements.length, last_run_id: runId })))
    const fingerprints = res.fingerprints.length ? await d.store.insertFingerprints(res.fingerprints) : 0
    let balance: string | null = null
    if (res.balance) {
      const latest = await d.store.latestBalanceDate()
      if (!latest || res.balance.as_of > latest) {
        await d.store.insertBalance(res.balance.as_of, res.balance.amount_agorot, `סנכרון דף חשבון · ${dmy(res.balance.as_of)}`)
        balance = res.balance.as_of
      }
    }
    await d.store.finishRun(runId, {
      finished_at: d.now().toISOString(), files_seen: files.length, files_imported: res.stats.files_ok,
      files_skipped: { ...res.stats.skipped, unchanged, private_credit_fingerprints: fingerprints }, rows_inserted: inserted,
      rows_duplicate: res.stats.rows_duplicate_in_files + (res.rows.length - inserted), errors,
    })
    return ok({ run_id: runId, files_seen: files.length, files_changed: changed.length, rows_inserted: inserted, fingerprints_inserted: fingerprints, balance_inserted: balance, errors })
  } catch (e) {
    const code = e instanceof MsError ? e.code : 'internal'
    errors.push(code)
    await d.store.finishRun(runId, { finished_at: d.now().toISOString(), errors })
    if (code === 'graph_forbidden') return fail('needs_consent', MSG_NEEDS_CONSENT, { connected: true })
    if (code === 'no_folder' || code === 'folder_mismatch') return fail('no_folder', 'תיקיית FINANCE לא נמצאה בשרפוינט')
    return fail('sync_failed', 'הסנכרון נכשל — נסה שוב בעוד רגע')
  }
}

// ── the real store (service role client) ────────────────────────────────────
// deno-lint-ignore no-explicit-any
export function supabaseStore(admin: any): SyncStore {
  const must = <T,>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data }
  return {
    settings: async () => must(await admin.from('finance_sync_settings').select('business_account_suffix, private_cards, folder_path, folder_url, drive_id, folder_item_id, private_account_suffix').single()),
    connection: async (pid) => must(await admin.from('ms_mail_connections').select('refresh_token_enc, last_error, granted_scopes').eq('profile_id', pid).maybeSingle()),
    saveConnection: async (pid, patch) => { must(await admin.from('ms_mail_connections').update(patch).eq('profile_id', pid)) },
    saveFolderIds: async (driveId, itemId) => { must(await admin.from('finance_sync_settings').update({ drive_id: driveId, folder_item_id: itemId }).eq('singleton', true)) },
    rules: async () => {
      const rules = must(await admin.from('finance_category_rules').select('pattern, match_field, source, from_date, category_id, priority')) as FinRule[]
      const u = must(await admin.from('finance_categories').select('id').eq('name', 'לא משויך').single()) as { id: string }
      return { rules, unassignedId: u.id }
    },
    knownFiles: async () => must(await admin.from('finance_sync_files').select('path, etag')),
    startRun: async (pid) => (must(await admin.from('finance_sync_runs').insert({ trigger: 'sync', created_by: pid }).select('id').single()) as { id: string }).id,
    insertMovements: async (rows) => (must(await admin.from('finance_movements').upsert(rows, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id')) as unknown[]).length,
    insertFingerprints: async (rows) => (must(await admin.from('private_credit_fingerprints').upsert(rows, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id')) as unknown[]).length,
    saveFiles: async (rows) => { if (rows.length) must(await admin.from('finance_sync_files').upsert(rows.map((r) => ({ ...r, updated_at: new Date().toISOString() })))) },
    latestBalanceDate: async () => ((must(await admin.from('cashflow_bank_balances').select('as_of').order('as_of', { ascending: false }).limit(1)) as { as_of: string }[])[0]?.as_of ?? null),
    insertBalance: async (asOf, amount, note) => { must(await admin.from('cashflow_bank_balances').insert({ as_of: asOf, amount_agorot: amount, note, created_by: null })) },
    finishRun: async (id, patch) => { must(await admin.from('finance_sync_runs').update(patch).eq('id', id)) },
  }
}
