// Repair 78 — pnl-sync: the two inputs of the P&L tab (dependency-injected; scripts/r78/harness.mjs runs THIS code with a
// MOCK Graph + MOCK Paperless + a fake PDF reader).
//   { action: 'status' }        → the last run of each kind + the reports per tax year (no outside call)
//   { action: 'load_idit' }     → Oren's mailbox, READ-ONLY: messages from idit@ / office@idit-cpa.com with a PDF named
//                                 "דוח רווח והפסד…" → the PDF stored (private bucket idit-reports) → parsed (iditPnl.ts) →
//                                 idit_pnl_reports (+ lines). A message+attachment already parsed by this parser version
//                                 is skipped. Nothing is ever sent, moved, marked read or deleted.
//   { action: 'sync_income' }   → ONE Paperless documents.search for the tax year (READ-ONLY) → paperless_income_docs.
//   { action: 'load_payslips' } → Repair 80: עידית's payslips + pension reports (READ-ONLY, payroll.ts) → payroll_months.
//   { action: 'tick' }          → cron: load_idit, then sync_income when the last ok income run is older than 20 h, then one
//                                 load_payslips batch.
import { mapIncomeDoc, INCOME_SYNC_FROM, type PaperlessIncomeDoc, type PaperlessIncomeRow } from './lib/pnlIncome.ts'
import { parseIditPnl, PARSER_VERSION, type IditParsed } from './lib/iditPnl.ts'
import type { PdfItem } from './lib/pdfItems.ts'
import { loadPayslips, type PFound } from './payroll.ts'

export type Found = { id: string; subject: string; fromAddress: string; receivedAt: string; hasAttachments: boolean }
export type Att = { id: string; name: string; contentType: string; size: number }
export type Mail = {
  token(): Promise<{ token: string } | { error: { code: string; error: string } }>
  search(token: string, kql: string): Promise<Found[]>
  attachments(token: string, messageId: string): Promise<Att[]>
  download(token: string, messageId: string, attId: string): Promise<Uint8Array>
  /** Repair 80: every page of a search (the payslip import reads the whole year) */
  searchAll(token: string, kql: string): Promise<PFound[]>
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Supabase client (Deno import) is untyped here
type Db = { from: (t: string) => any; storage: { from: (b: string) => any } }
export type Deps = {
  admin: Db
  mail: Mail
  search: (body: Record<string, unknown>) => Promise<{ documents?: PaperlessIncomeDoc[] }>
  errorOf: (e: unknown) => { message: string; iCode: number | null } | null
  pdfItems: (bytes: Uint8Array) => Promise<PdfItem[]>
  /** Repair 80: runs from the operator list (payslips — pdfItems.ts pdfRuns) */
  pdfRuns: (bytes: Uint8Array) => Promise<PdfItem[]>
  now: () => Date
  userId: string | null
  trigger: 'manual' | 'cron'
}
type Result = { status: number; json: Record<string, unknown> }

export const IDIT_SENDERS = ['idit@idit-cpa.com', 'office@idit-cpa.com']
/** "דוח רווח והפסד לפי חודשים - BANANI HR …pdf" — the business name is required (Idit keeps other clients) */
export const isIditPnlName = (name: string) => /\.pdf$/i.test(name) && /רווח\s*(ו|ו-)?\s*הפסד/.test(name) && /BANANI\s*HR/i.test(name)
const jerusalemDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d)
const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data }

async function startRun(deps: Deps, kind: 'income' | 'idit') {
  return (must(await deps.admin.from('pnl_syncs').insert({ kind, trigger: deps.trigger, created_by: deps.userId }).select('id').single()) as { id: string }).id
}
async function finishRun(deps: Deps, id: string, status: 'ok' | 'error', detail: Record<string, unknown>, error: string | null = null) {
  must(await deps.admin.from('pnl_syncs').update({ status, finished_at: deps.now().toISOString(), detail, error }).eq('id', id))
}

export async function loadIdit(deps: Deps): Promise<Result> {
  if (await running(deps, 'idit')) return { status: 200, json: { ok: false, code: 'running', error: 'טעינה כבר רצה — נסה שוב בעוד דקה' } }
  const runId = await startRun(deps, 'idit')
  const t = await deps.mail.token()
  if ('error' in t) { await finishRun(deps, runId, 'error', {}, t.error.error); return { status: 200, json: { ok: false, ...t.error } } }
  const seen = new Map<string, Found>()
  try {
    for (const s of IDIT_SENDERS) for (const m of await deps.mail.search(t.token, `from:${s}`)) if (m.hasAttachments && IDIT_SENDERS.includes(m.fromAddress.toLowerCase())) seen.set(m.id, m)
  } catch (e) {
    const error = 'לא ניתן לחפש בתיבת הדואר כרגע — נסה שוב בעוד רגע'
    await finishRun(deps, runId, 'error', { stage: 'search', why: e instanceof Error ? e.message : 'unknown' }, error)
    return { status: 200, json: { ok: false, code: 'graph', error } }
  }
  const msgs = [...seen.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, 15)
  // a report already read by this parser version is skipped — except a parse_error (e.g. a reader failure), which is retried
  const { data: done } = await deps.admin.from('idit_pnl_reports').select('id, message_id, attachment_name, status, pdf_path').eq('parser_version', PARSER_VERSION)
  const prior = new Map(((done ?? []) as { id: string; message_id: string; attachment_name: string; status: string; pdf_path: string | null }[]).map((d) => [`${d.message_id}|${d.attachment_name}`, d]))
  const added: Record<string, unknown>[] = []
  let found = 0
  for (const m of msgs) {
    let atts: Att[]
    try { atts = await deps.mail.attachments(t.token, m.id) } catch { continue }
    for (const a of atts.filter((x) => isIditPnlName(x.name))) {
      found++
      const old = prior.get(`${m.id}|${a.name}`)
      if (old && old.status !== 'parse_error') continue
      if (old) {
        must(await deps.admin.from('idit_pnl_reports').delete().eq('id', old.id))
        if (old.pdf_path) await deps.admin.storage.from('idit-reports').remove([old.pdf_path])
      }
      const receivedYear = Number((m.receivedAt || deps.now().toISOString()).slice(0, 4))
      let parsed: IditParsed
      let path: string | null = null
      try {
        const bytes = await deps.mail.download(t.token, m.id, a.id)
        if (bytes.length < 5 || String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') throw new Error('not a pdf')
        path = `${receivedYear}/${m.receivedAt.replace(/[^0-9]/g, '').slice(0, 14)}-${crypto.randomUUID().slice(0, 8)}.pdf`
        const up = await deps.admin.storage.from('idit-reports').upload(path, bytes, { contentType: 'application/pdf', upsert: false })
        if (up.error) path = null
        parsed = parseIditPnl(await deps.pdfItems(bytes), { fallbackYear: receivedYear, fallbackAsOf: m.receivedAt.slice(0, 10) })
      } catch (e) {
        parsed = { status: 'parse_error', error: `לא ניתן לקרוא את הקובץ (${e instanceof Error ? e.message : 'שגיאה'})`, taxYear: receivedYear, asOf: m.receivedAt.slice(0, 10), lines: [], checks: [] }
      }
      const rep = must(await deps.admin.from('idit_pnl_reports').insert({
        tax_year: parsed.taxYear ?? receivedYear, as_of: parsed.asOf, received_at: m.receivedAt, message_id: m.id, attachment_name: a.name,
        subject: m.subject.slice(0, 300), from_address: m.fromAddress.toLowerCase(), pdf_path: path, status: parsed.status, error: parsed.error,
        checks: parsed.checks.filter((c) => !c.ok).slice(0, 50), parser_version: PARSER_VERSION,
      }).select('id').single()) as { id: string }
      if (parsed.lines.length) must(await deps.admin.from('idit_pnl_lines').insert(parsed.lines.map((l) => ({ report_id: rep.id, ...l }))))
      // every new account of a parsed report gets a mapping row (never overwrites Oren's edits)
      const accts = parsed.lines.filter((l) => l.kind === 'line').map((l) => ({ account: l.account, section: l.section, source: 'idit' }))
      if (parsed.status === 'ok' && accts.length) must(await deps.admin.from('pnl_account_map').upsert(accts, { onConflict: 'account', ignoreDuplicates: true }))
      added.push({ id: rep.id, tax_year: parsed.taxYear, as_of: parsed.asOf, status: parsed.status, error: parsed.error, lines: parsed.lines.length })
    }
  }
  const detail = { messages: msgs.length, attachments: found, added: added.length }
  await finishRun(deps, runId, 'ok', detail)
  return { status: 200, json: { ok: true, ...detail, reports: added } }
}

async function running(deps: Deps, kind: string) {
  const since = new Date(deps.now().getTime() - 120000).toISOString()
  const { data } = await deps.admin.from('pnl_syncs').select('id').eq('kind', kind).eq('status', 'running').gte('started_at', since)
  return (data ?? []).length > 0
}

export async function syncIncome(deps: Deps): Promise<Result> {
  if (await running(deps, 'income')) return { status: 200, json: { ok: false, code: 'running', error: 'סנכרון כבר רץ — נסה שוב בעוד דקה' } }
  const now = deps.now()
  const window = { from: INCOME_SYNC_FROM, to: jerusalemDate(now) }
  const runId = await startRun(deps, 'income')
  let docs: PaperlessIncomeDoc[]
  try {
    const r = await deps.search({ dtStart: `${window.from}T00:00:00`, dtEnd: `${window.to}T23:59:59` })
    docs = Array.isArray(r?.documents) ? r.documents : []
  } catch (e) {
    const pe = deps.errorOf(e)
    const error = pe?.message ?? 'לא ניתן להתחבר לפייפרלס כרגע — נסה שוב בעוד כמה דקות'
    await finishRun(deps, runId, 'error', { window }, error)
    return { status: 200, json: { ok: false, code: pe?.iCode === 5 ? 'busy' : 'paperless', iCode: pe?.iCode ?? null, error } }
  }
  // documents.search ignores type filters → keep CLIENT documents only (expense documents carry no sClientID)
  const rows = docs.map(mapIncomeDoc).filter((r): r is PaperlessIncomeRow => r !== null && r.doc_date >= window.from && r.doc_date <= window.to)
  if (rows.length === 0) {
    await finishRun(deps, runId, 'error', { window, fetched: docs.length }, 'empty')
    return { status: 200, json: { ok: false, code: 'empty', error: 'פייפרלס החזירה רשימה ריקה — הנתונים לא עודכנו' } }
  }
  const at = deps.now().toISOString()
  for (let i = 0; i < rows.length; i += 500) must(await deps.admin.from('paperless_income_docs').upsert(rows.slice(i, i + 500).map((r) => ({ ...r, synced_at: at, removed_at: null })), { onConflict: 'paperless_doc_id' }))
  // a stored document of the window that Paperless no longer returns → removed_at (never deleted)
  const ids = new Set(rows.map((r) => r.paperless_doc_id))
  const existing = must(await deps.admin.from('paperless_income_docs').select('id, paperless_doc_id').is('removed_at', null).gte('doc_date', window.from).lte('doc_date', window.to)) as { id: string; paperless_doc_id: string }[]
  const gone = existing.filter((e) => !ids.has(e.paperless_doc_id)).map((e) => e.id)
  if (gone.length) must(await deps.admin.from('paperless_income_docs').update({ removed_at: at }).in('id', gone))
  const byType: Record<string, number> = {}
  for (const r of rows) byType[r.doc_type] = (byType[r.doc_type] ?? 0) + 1
  const detail = { window, fetched: docs.length, stored: rows.length, removed: gone.length, byType }
  await finishRun(deps, runId, 'ok', detail)
  return { status: 200, json: { ok: true, ...detail } }
}

export async function status(deps: Deps): Promise<Result> {
  const last = async (kind: string) => ((await deps.admin.from('pnl_syncs').select('kind, status, started_at, finished_at, detail, error').eq('kind', kind).order('started_at', { ascending: false }).limit(1)).data ?? [])[0] ?? null
  return { status: 200, json: { ok: true, income: await last('income'), idit: await last('idit') } }
}

export async function handle(body: { action?: string } | null, deps: Deps): Promise<Result> {
  const action = body?.action ?? 'status'
  if (deps.trigger === 'cron' && action !== 'tick') return { status: 403, json: { ok: false, error: 'forbidden' } }
  if (action === 'status') return status(deps)
  if (action === 'load_idit') return loadIdit(deps)
  if (action === 'sync_income') return syncIncome(deps)
  if (action === 'load_payslips') return loadPayslips(payrollDeps(deps))
  if (action === 'tick') {
    const idit = await loadIdit(deps)
    const { data } = await deps.admin.from('pnl_syncs').select('started_at').eq('kind', 'income').eq('status', 'ok').order('started_at', { ascending: false }).limit(1)
    const lastOk = (data ?? [])[0]?.started_at as string | undefined
    const due = !lastOk || deps.now().getTime() - new Date(lastOk).getTime() > 20 * 3600 * 1000
    const income = due ? await syncIncome(deps) : { status: 200, json: { ok: true, skipped: 'recent' } }
    const payroll = await loadPayslips(payrollDeps(deps)).catch(() => ({ status: 200, json: { ok: false, error: 'payroll' } }))
    return { status: 200, json: { ok: true, idit: idit.json, income: income.json, payroll: payroll.json } }
  }
  return { status: 400, json: { ok: false, error: 'פעולה לא מוכרת' } }
}

export const payrollDeps = (deps: Deps) => ({
  admin: deps.admin, token: () => deps.mail.token(), searchAll: deps.mail.searchAll, attachments: deps.mail.attachments, download: deps.mail.download,
  pdfRuns: deps.pdfRuns, isIditPnlName, senders: IDIT_SENDERS, now: deps.now, userId: deps.userId, trigger: deps.trigger,
})
