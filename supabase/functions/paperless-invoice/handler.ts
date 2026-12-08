// Repair 45 — paperless-invoice: the business logic of issuing a חשבון עסקה in Paperless (Phase 3).
// Pure with respect to the runtime: every external effect arrives through `Deps`, so the SAME code runs
//   • deployed — index.ts wires the real Paperless HTTP helper, real Supabase clients;
//   • in the QA harness (scripts/r45/harness.mjs) — a MOCK Paperless is injected here, in test code only.
// There is deliberately NO environment flag that swaps Paperless for a mock: the deployed bundle cannot reach one.
//
// Actions (all admin-only, re-validated server-side from DB data — the client payload is never trusted):
//   preview   → one Paperless call with bIsPreview:true (JPG + would-be number). No claim, no write.
//   issue     → claim (RPC) → ONE real create → write number/date (same patch builder as manual entry) → store PDF.
//   reconcile → for 'unknown': ONE documents.search (today ±1 day) | confirm a match | mark failed.
//   fetch_pdf → for 'issued' without a stored PDF: ONE documents.search by number → store.
//   refresh_allocation → Repair 60: for 'issued' without a מספר הקצאה: ONE documents.search (number + Bill + client) →
//               fill paperless_tax_confirm; when it arrived, re-download the PDF (Paperless issues a copy that prints it) and,
//               if the bytes differ, store it under a NEW path (the previous file is kept) and point the event at it.
// The Paperless API key never appears in a response or log; `aParams` is never echoed.
import { MSG_ALLOCATION_STILL_EMPTY, allocationMissing, allocationPdfPath, billEligibility, buildBillPayload, chargeTypeOf, cleanTaxConfirm, isStaleIssuing, pdfStoragePath, sameBytes, vatAgorot } from './lib/paperlessBill.ts'
import { buildBillingEventPatch } from './lib/billingEvents.ts'
import { toAgorot } from './lib/finance.ts'
import { PaperlessError, isDefiniteRefusal, paperlessIssueMessage } from './lib/paperless.ts'

// deno-lint-ignore no-explicit-any
type Sb = any

export type Deps = {
  /** Supabase client carrying the CALLER's JWT (used for the claim RPC so the audit log names the admin). */
  userClient: Sb
  /** Service-role client. */
  admin: Sb
  /** PUT to Paperless (real: paperlessPut). Throws PaperlessError. */
  put: <T = Record<string, unknown>>(path: string, body: unknown) => Promise<T>
  /** Download a presigned PDF URL → bytes. Throws on any failure. */
  download: (url: string) => Promise<Uint8Array>
  now: () => Date
}

export type HandlerResult = { status: number; json: Record<string, unknown> }

const BUCKET = 'paperless-invoices'
const ok = (json: Record<string, unknown>): HandlerResult => ({ status: 200, json: { ok: true, ...json } })
const fail = (code: string, error: string, extra: Record<string, unknown> = {}): HandlerResult => ({
  status: 200,
  json: { ok: false, code, error, ...extra },
})

const MSG_UNKNOWN =
  'תוצאת ההפקה אינה ודאית — ייתכן שהמסמך הופק בפייפרלס. לחץ "בדוק בפייפרלס" לפני כל פעולה נוספת.'
const MSG_WARN_REISSUE = 'ודא בפייפרלס שלא הופק מסמך לפני הפקה חוזרת'

/** Today in Asia/Jerusalem as YYYY-MM-DD. */
export function jerusalemToday(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}
const addDaysIso = (iso: string, n: number) => {
  const t = new Date(iso + 'T00:00:00Z')
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

/** Only presigned S3 links of Paperless are ever downloaded (no arbitrary server-side fetches). */
export function isAllowedPdfUrl(u: unknown): u is string {
  if (typeof u !== 'string') return false
  try {
    const x = new URL(u)
    return x.protocol === 'https:' && x.hostname.endsWith('.amazonaws.com')
  } catch {
    return false
  }
}

const isPdf = (b: Uint8Array) => b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d

type Ctx = {
  ev: Sb
  deal: Sb
  client: Sb | null
  serviceName: string | null
  chargeType: string
  approved: boolean
}

async function loadCtx(admin: Sb, eventId: unknown): Promise<Ctx | HandlerResult> {
  if (typeof eventId !== 'string' || !/^[0-9a-f-]{36}$/i.test(eventId)) return fail('bad_request', 'מזהה אירוע חסר')
  const { data: ev, error: e1 } = await admin.from('billing_events').select('*').eq('id', eventId).maybeSingle()
  if (e1) return fail('db_error', 'שגיאה בקריאת הנתונים')
  if (!ev) return fail('not_found', 'אירוע החיוב לא נמצא')
  const { data: deal } = await admin
    .from('transactions')
    .select('id, client_id, client_name, service_type, service_type_id, needs_approval, approved_at, custom_fields')
    .eq('id', ev.transaction_id)
    .maybeSingle()
  if (!deal) return fail('not_found', 'העסקה לא נמצאה')
  let serviceName: string | null = null
  if (deal.service_type_id) {
    const { data: st } = await admin.from('service_types').select('name').eq('id', deal.service_type_id).maybeSingle()
    serviceName = st?.name ?? null
  }
  let client: Sb | null = null
  if (deal.client_id) {
    const { data: c } = await admin
      .from('clients')
      .select('id, name, company_id, tax_id, paperless_client_id, paperless_client_name')
      .eq('id', deal.client_id)
      .maybeSingle()
    client = c ?? null
  }
  const { data: sibs } = await admin
    .from('billing_events')
    .select('amount, advance_applied')
    .eq('transaction_id', ev.transaction_id)
    .neq('status', 'cancelled')
  const chargeType = chargeTypeOf(ev, sibs ?? [])
  return { ev, deal, client, serviceName, chargeType, approved: !deal.needs_approval || !!deal.approved_at }
}

const eligibility = (c: Ctx, nowMs: number) =>
  billEligibility({
    isAdmin: true, // the caller's role was verified before any action runs
    event: c.ev,
    deal: c.deal,
    serviceName: c.serviceName,
    clientPaperlessId: c.client?.paperless_client_id ?? null,
    chargeType: c.chargeType,
    nowMs,
  })

async function setStatus(admin: Sb, eventId: string, patch: Record<string, unknown>, onlyFrom?: string[]) {
  let q = admin.from('billing_events').update(patch).eq('id', eventId)
  if (onlyFrom) q = q.in('paperless_issue_status', onlyFrom)
  const { data, error } = await q.select('id')
  return { ok: !error && (data?.length ?? 0) === 1, error }
}

/** Write the document number/date exactly as a hand-typed number would, + the issue bookkeeping. */
async function finalize(
  deps: Deps, c: Ctx, number: string, documentId: string | null, invoiceDate: string, fromStatuses: string[],
  taxConfirm: string | null = null,
): Promise<boolean> {
  const base = {
    status: c.ev.status, billing_date: c.ev.billing_date, invoice_number: null,
    invoice_date: invoiceDate, receipt_number: c.ev.receipt_number, payment_date: c.ev.payment_date,
  }
  // The ONE status/pairing logic (buildBillingEventPatch) — never re-implemented. invoice_date is passed in
  // so the builder does not stamp its own (UTC) today; Asia/Jerusalem is decided here.
  const patch = {
    ...buildBillingEventPatch(base, 'invoice_number', number, c.approved),
    invoice_date: invoiceDate,
    paperless_issue_status: 'issued',
    paperless_document_id: documentId,
    paperless_issue_error: null,
    paperless_tax_confirm: taxConfirm, // Repair 58 — מספר הקצאה (sTaxConfirm)
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await setStatus(deps.admin, c.ev.id, patch, fromStatuses)
    if (r.ok) return true
  }
  return false
}

type PdfResult = { path: string | null; message: string | null; taxConfirm?: string | null }

async function storePdf(deps: Deps, c: Ctx, number: string, urls: unknown[], searchFallback: boolean): Promise<PdfResult> {
  let bytes: Uint8Array | null = null
  for (const u of urls) {
    if (!isAllowedPdfUrl(u)) continue
    try {
      const b = await deps.download(u)
      if (isPdf(b)) { bytes = b; break }
    } catch { /* try the next source */ }
  }
  let message: string | null = null
  let taxConfirm: string | null = null
  if (!bytes && searchFallback) {
    try {
      const found = await searchBills(deps, c, number)
      const hit = found.find((d) => String(d.sDocNumber) === number)
      taxConfirm = cleanTaxConfirm(hit?.sTaxConfirm) // Repair 58: the same search also carries the allocation number
      if (hit && isAllowedPdfUrl(hit.sURL)) {
        const b = await deps.download(hit.sURL)
        if (isPdf(b)) bytes = b
      }
    } catch (e) {
      message = e instanceof PaperlessError ? paperlessIssueMessage(e) : 'לא ניתן להוריד את ה-PDF מפייפרלס'
    }
  }
  if (!bytes) return { path: null, message: message ?? 'ה-PDF לא התקבל מפייפרלס', taxConfirm }
  const path = pdfStoragePath(c.client?.id ?? c.deal.client_id, number)
  const { error } = await deps.admin.storage.from(BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: true })
  if (error) return { path: null, message: 'שמירת ה-PDF נכשלה', taxConfirm }
  await setStatus(deps.admin, c.ev.id, { paperless_pdf_path: path })
  return { path, message: null, taxConfirm }
}

type PaperlessDoc = { sDocumentID?: string; dt?: string; sDocNumber?: string | number; sURL?: string; iAmount100?: number; iVAT100?: number; sInvoiceType?: string; sClientID?: string; sTaxConfirm?: string }

/** Repair 58 — write the allocation number only into an EMPTY column (never overwrite a known value). */
async function fillTaxConfirm(deps: Deps, eventId: string, value: string | null) {
  if (!value) return
  await deps.admin.from('billing_events').update({ paperless_tax_confirm: value }).eq('id', eventId).is('paperless_tax_confirm', null)
}

/** Repair 58 — the success payload's allocation fields (same rule in the dialog). */
const allocationOut = (c: Ctx, tax: string | null) => ({
  tax_confirm: tax,
  allocation_missing: allocationMissing(toAgorot(c.ev.amount), tax),
})

/** ONE documents.search around today (±1 day) for the client, Bills only (the API's aInvoiceTypes does not filter — verified). */
async function searchBills(deps: Deps, c: Ctx, number?: string): Promise<PaperlessDoc[]> {
  const today = jerusalemToday(deps.now())
  const body: Record<string, unknown> = {
    sClientID: c.client?.paperless_client_id,
    dtStart: addDaysIso(today, -1) + 'T00:00:00',
    dtEnd: addDaysIso(today, 1) + 'T23:59:59',
  }
  if (number) body.sDocNumber = number
  const out = await deps.put<{ documents?: PaperlessDoc[] }>('/api/documents/search', body)
  return (out.documents ?? []).filter((d) => d.sInvoiceType === 'Bill')
}

// ── actions ──────────────────────────────────────────────────────────────

async function preview(deps: Deps, c: Ctx): Promise<HandlerResult> {
  const el = eligibility(c, deps.now().getTime())
  if (!el.ok) return fail(el.code, el.reason)
  const payload = buildBillPayload({
    preview: true, eventId: c.ev.id, paperlessClientId: c.client.paperless_client_id,
    itemLine: el.itemLine, amountAgorot: el.amountAgorot,
  })
  try {
    const out = await deps.put<{ invoices?: { sURL?: string; sInvoiceNumber?: string | number }[] }>('/api/invoices/create', payload)
    const inv = out.invoices?.[0]
    if (!inv?.sURL) return fail('preview_empty', 'פייפרלס לא החזירה תצוגה מקדימה — נסה שוב בעוד כמה דקות')
    return ok({
      preview_url: inv.sURL,
      expected_number: inv.sInvoiceNumber != null ? String(inv.sInvoiceNumber) : null,
      item_line: el.itemLine,
      amount_agorot: el.amountAgorot,
      vat_agorot: vatAgorot(el.amountAgorot),
      payload, // contains no key, no names — shown for QA evidence
    })
  } catch (e) {
    if (e instanceof PaperlessError) return fail('paperless_error', paperlessIssueMessage(e), { iCode: e.iCode })
    return fail('internal', 'שגיאה פנימית')
  }
}

async function issue(deps: Deps, c: Ctx): Promise<HandlerResult> {
  const el = eligibility(c, deps.now().getTime())
  if (!el.ok) return fail(el.code, el.reason)

  // D6 — claim BEFORE any Paperless call. FOR UPDATE inside the RPC serialises concurrent clicks.
  const { error: claimErr } = await deps.userClient.rpc('bhr_claim_paperless_issue', { p_event_id: c.ev.id })
  if (claimErr) {
    const m = String(claimErr.message ?? '')
    if (m.includes('paperless_claim_busy') || m.includes('paperless_claim_has_invoice')) {
      return fail('busy', 'הפקה לאירוע זה כבר בוצעה או מתבצעת — לא ניתן להפיק פעמיים')
    }
    if (m.includes('paperless_claim_forbidden')) return fail('forbidden', 'אין הרשאה')
    return fail('claim_failed', 'לא ניתן להתחיל את ההפקה — נסה שוב')
  }

  try {
    return await issueAfterClaim(deps, c, el)
  } catch (e) {
    // Anything unexpected after the claim: the outcome is not known — never leave the row stuck in 'issuing'.
    console.error('paperless-invoice issue error:', e instanceof Error ? e.message : 'unknown')
    await setStatus(deps.admin, c.ev.id, { paperless_issue_status: 'unknown', paperless_issue_error: 'שגיאה לא צפויה בעת ההפקה' })
    return fail('unknown', MSG_UNKNOWN)
  }
}

async function issueAfterClaim(deps: Deps, c: Ctx, el: Extract<ReturnType<typeof eligibility>, { ok: true }>): Promise<HandlerResult> {
  const payload = buildBillPayload({
    preview: false, eventId: c.ev.id, paperlessClientId: c.client.paperless_client_id,
    itemLine: el.itemLine, amountAgorot: el.amountAgorot,
  })

  let inv: { sInvoiceNumber?: string | number; sDocumentID?: string; sURL?: string; sDownloadPageURL?: string; sTaxConfirm?: string } | undefined
  try {
    const out = await deps.put<{ invoices?: typeof inv[] }>('/api/invoices/create', payload)
    inv = out.invoices?.[0]
  } catch (e) {
    if (e instanceof PaperlessError && isDefiniteRefusal(e)) {
      // Definite refusal: the document was NOT created. Retry is allowed (a new claim is needed).
      const msg = paperlessIssueMessage(e)
      await setStatus(deps.admin, c.ev.id, { paperless_issue_status: 'failed', paperless_issue_error: msg })
      return fail('paperless_error', msg, { iCode: e.iCode })
    }
    // Timeout / network / 5xx / anything unexpected: the document MAY exist. Never retried automatically.
    await setStatus(deps.admin, c.ev.id, {
      paperless_issue_status: 'unknown',
      paperless_issue_error: e instanceof PaperlessError ? e.message : 'שגיאה לא צפויה בעת ההפקה',
    })
    return fail('unknown', MSG_UNKNOWN)
  }

  const number = inv?.sInvoiceNumber != null ? String(inv.sInvoiceNumber).trim() : ''
  if (!number) {
    await setStatus(deps.admin, c.ev.id, { paperless_issue_status: 'unknown', paperless_issue_error: 'תשובת הפקה לא צפויה מפייפרלס (ללא מספר מסמך)' })
    return fail('unknown', MSG_UNKNOWN)
  }

  const today = jerusalemToday(deps.now())
  let tax = cleanTaxConfirm(inv?.sTaxConfirm)
  const saved = await finalize(deps, c, number, inv?.sDocumentID ? String(inv.sDocumentID) : null, today, ['issuing'], tax)
  if (!saved) {
    // The document exists in Paperless but the console could not record it: keep it findable, never lose it.
    await setStatus(deps.admin, c.ev.id, {
      paperless_issue_status: 'unknown',
      paperless_issue_error: `המסמך ${number} הופק בפייפרלס אך לא נרשם בקונסול`,
    })
    return fail('record_failed', `המסמך ${number} הופק בפייפרלס אך שמירתו בקונסול נכשלה. יש לבדוק בפייפרלס ולהזין את המספר ידנית.`, { invoice_number: number })
  }

  // PDF: never blocks the number write (already done above).
  const pdf = await storePdf(deps, c, number, [inv?.sURL], true)
  if (!tax && pdf.taxConfirm) { tax = pdf.taxConfirm; await fillTaxConfirm(deps, c.ev.id, tax) }
  return ok({ invoice_number: number, invoice_date: today, document_id: inv?.sDocumentID ? String(inv.sDocumentID) : null, pdf_path: pdf.path, pdf_message: pdf.message, ...allocationOut(c, tax) })
}

async function fetchPdf(deps: Deps, c: Ctx): Promise<HandlerResult> {
  if (c.ev.paperless_issue_status !== 'issued' || !c.ev.invoice_number) return fail('not_issued', 'אין מסמך שהופק מפייפרלס באירוע זה')
  if (c.ev.paperless_pdf_path) return ok({ pdf_path: c.ev.paperless_pdf_path })
  if (!c.client?.paperless_client_id) return fail('unlinked', 'הלקוח אינו מקושר לפייפרלס')
  try {
    const docs = await searchBills(deps, c, String(c.ev.invoice_number))
    const hit = docs.find((d) => String(d.sDocNumber) === String(c.ev.invoice_number))
    if (!hit) return fail('not_found_in_paperless', 'המסמך לא נמצא בפייפרלס בטווח התאריכים הקרוב — ייתכן שהופק לפני יותר מיום')
    await fillTaxConfirm(deps, c.ev.id, cleanTaxConfirm(hit.sTaxConfirm)) // Repair 58
    const pdf = await storePdf(deps, c, String(c.ev.invoice_number), [hit.sURL], false)
    if (!pdf.path) return fail('pdf_failed', pdf.message ?? 'ה-PDF לא התקבל מפייפרלס')
    return ok({ pdf_path: pdf.path })
  } catch (e) {
    if (e instanceof PaperlessError) return fail('paperless_error', paperlessIssueMessage(e), { iCode: e.iCode })
    return fail('internal', 'שגיאה פנימית')
  }
}

async function reconcile(deps: Deps, c: Ctx, body: Record<string, unknown>): Promise<HandlerResult> {
  const st = c.ev.paperless_issue_status
  const reconcilable = st === 'unknown' || isStaleIssuing(st, c.ev.paperless_issue_started_at, deps.now().getTime())
  if (!reconcilable) return fail('not_reconcilable', 'אירוע זה אינו במצב "לא ודאי"')
  const from = ['unknown', 'issuing']
  const resolution = body.resolution ?? 'search'

  if (resolution === 'failed') {
    const r = await setStatus(deps.admin, c.ev.id, {
      paperless_issue_status: 'failed',
      paperless_issue_error: 'סומן כנכשל ידנית לאחר בדיקה בפייפרלס',
    }, from)
    return r.ok ? ok({ status: 'failed', warning: MSG_WARN_REISSUE }) : fail('db_error', 'העדכון נכשל')
  }

  if (!c.client?.paperless_client_id) return fail('unlinked', 'הלקוח אינו מקושר לפייפרלס')
  const amountAgorot = toAgorot(c.ev.amount)

  if (resolution === 'confirm') {
    const number = String(body.number ?? '').trim()
    const docId = body.document_id != null ? String(body.document_id) : null
    if (!/^\d{1,12}$/.test(number)) return fail('bad_request', 'מספר מסמך לא תקין')
    if (Number(body.amount_agorot) !== amountAgorot) return fail('amount_mismatch', 'סכום המסמך אינו תואם לסכום האירוע')
    const { data: used } = await deps.admin.from('billing_events').select('id').eq('invoice_number', number).neq('id', c.ev.id).limit(1)
    if ((used?.length ?? 0) > 0) return fail('number_used', `מספר ${number} כבר רשום באירוע חיוב אחר`)
    const docDate = typeof body.doc_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.doc_date) ? body.doc_date.slice(0, 10) : jerusalemToday(deps.now())
    const tax = cleanTaxConfirm(body.tax_confirm) // Repair 58 — from the same search result as the number
    const saved = await finalize(deps, c, number, docId, docDate, from, tax)
    if (!saved) return fail('db_error', 'שמירת המסמך בקונסול נכשלה')
    const pdf = await storePdf(deps, c, number, [body.url], false)
    return ok({ invoice_number: number, invoice_date: docDate, document_id: docId, pdf_path: pdf.path, pdf_message: pdf.message, ...allocationOut(c, tax) })
  }

  // resolution === 'search' — ONE documents.search; Bills of this client for exactly this amount (before VAT).
  try {
    const docs = await searchBills(deps, c)
    const { data: usedRows } = await deps.admin.from('billing_events').select('invoice_number').not('invoice_number', 'is', null)
    const used = new Set((usedRows ?? []).map((r: { invoice_number: string }) => String(r.invoice_number)))
    const matches = docs
      .filter((d) => Number(d.iAmount100) === amountAgorot && !used.has(String(d.sDocNumber)))
      .map((d) => ({
        document_id: d.sDocumentID ?? null,
        number: String(d.sDocNumber),
        date: d.dt ? String(d.dt).slice(0, 10) : null,
        amount_agorot: Number(d.iAmount100),
        vat_agorot: Number(d.iVAT100 ?? 0),
        url: isAllowedPdfUrl(d.sURL) ? d.sURL : null,
        tax_confirm: cleanTaxConfirm(d.sTaxConfirm),
      }))
    return ok({ matches, warning: matches.length === 0 ? MSG_WARN_REISSUE : null })
  } catch (e) {
    if (e instanceof PaperlessError) return fail('paperless_error', paperlessIssueMessage(e), { iCode: e.iCode })
    return fail('internal', 'שגיאה פנימית')
  }
}

/**
 * Repair 60 — "רענן מספר הקצאה". An API-issued bill gets NO allocation number at create (verified on 10184, 2026-12-09);
 * Oren requests it in the Paperless UI ("שיוך מספר הקצאה" → "לקבל מרשות המיסים") and then clicks here. ONE documents.search.
 */
async function refreshAllocation(deps: Deps, c: Ctx): Promise<HandlerResult> {
  const number = String(c.ev.invoice_number ?? '').trim()
  if (c.ev.paperless_issue_status !== 'issued' || !number) return fail('not_issued', 'אין מסמך שהופק מפייפרלס באירוע זה')
  const existing = cleanTaxConfirm(c.ev.paperless_tax_confirm)
  if (existing) return ok({ tax_confirm: existing, allocation_missing: false, pdf_path: c.ev.paperless_pdf_path ?? null, pdf_replaced: false, already: true })
  if (!c.client?.paperless_client_id) return fail('unlinked', 'הלקוח אינו מקושר לפייפרלס')
  const today = jerusalemToday(deps.now())
  const docDate = typeof c.ev.invoice_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(c.ev.invoice_date) ? c.ev.invoice_date.slice(0, 10) : today
  let hit: PaperlessDoc | undefined
  try {
    const out = await deps.put<{ documents?: PaperlessDoc[] }>('/api/documents/search', {
      sClientID: c.client.paperless_client_id,
      sDocNumber: number,
      dtStart: addDaysIso(docDate < today ? docDate : today, -1) + 'T00:00:00',
      dtEnd: addDaysIso(today, 1) + 'T23:59:59',
    })
    hit = (out.documents ?? []).find((d) => d.sInvoiceType === 'Bill' && String(d.sDocNumber) === number)
  } catch (e) {
    if (e instanceof PaperlessError) return fail('paperless_error', paperlessIssueMessage(e), { iCode: e.iCode })
    return fail('internal', 'שגיאה פנימית')
  }
  if (!hit) return fail('not_found_in_paperless', `חשבון עסקה ${number} לא נמצא בפייפרלס`)
  const tax = cleanTaxConfirm(hit.sTaxConfirm)
  if (!tax) {
    return ok({ tax_confirm: null, allocation_missing: allocationMissing(toAgorot(c.ev.amount), null), pdf_path: c.ev.paperless_pdf_path ?? null, pdf_replaced: false, message: MSG_ALLOCATION_STILL_EMPTY })
  }
  await fillTaxConfirm(deps, c.ev.id, tax)
  const pdf = await replacePdfIfChanged(
    deps, c.ev.paperless_pdf_path ?? null, hit.sURL, allocationPdfPath(pdfStoragePath(c.client.id ?? c.deal.client_id, number), deps.now()),
    (path) => setStatus(deps.admin, c.ev.id, { paperless_pdf_path: path }),
  )
  return ok({ tax_confirm: tax, allocation_missing: false, pdf_path: pdf.path, pdf_replaced: pdf.replaced, pdf_message: pdf.message })
}

/** Repair 60 — download the PDF from a presigned URL; if it differs from the stored one, upload it to `newPath` (never upsert,
 *  never delete the old file) and point the event at it. A failure here never undoes the allocation value. */
export async function replacePdfIfChanged(
  deps: Pick<Deps, 'admin' | 'download'>, oldPath: string | null, url: unknown, newPath: string, point: (p: string) => Promise<{ ok: boolean }>,
): Promise<{ path: string | null; replaced: boolean; message: string | null }> {
  const noPdf = { path: oldPath, replaced: false, message: 'ה-PDF המעודכן לא התקבל מפייפרלס' }
  if (!isAllowedPdfUrl(url)) return noPdf
  let bytes: Uint8Array
  try { bytes = await deps.download(url) } catch { return noPdf }
  if (!isPdf(bytes)) return noPdf
  if (oldPath) {
    const { data: blob } = await deps.admin.storage.from(BUCKET).download(oldPath)
    if (blob && sameBytes(new Uint8Array(await blob.arrayBuffer()), bytes)) return { path: oldPath, replaced: false, message: null }
  }
  const { error } = await deps.admin.storage.from(BUCKET).upload(newPath, bytes, { contentType: 'application/pdf', upsert: false })
  if (error) return { path: oldPath, replaced: false, message: 'שמירת ה-PDF המעודכן נכשלה' }
  const r = await point(newPath)
  return r.ok ? { path: newPath, replaced: true, message: null } : { path: oldPath, replaced: false, message: 'שמירת ה-PDF המעודכן נכשלה' }
}

export async function handle(body: Record<string, unknown>, userId: string, deps: Deps): Promise<HandlerResult> {
  const { data: p } = await deps.admin.from('profiles').select('role').eq('id', userId).maybeSingle()
  if (!p || p.role !== 'admin') return { status: 403, json: { ok: false, code: 'forbidden', error: 'Forbidden' } }
  const action = body?.action
  if (!['preview', 'issue', 'reconcile', 'fetch_pdf', 'refresh_allocation'].includes(String(action))) return { status: 400, json: { ok: false, error: 'Unknown action' } }
  const c = await loadCtx(deps.admin, body.event_id)
  if (!('ev' in c)) return c
  try {
    switch (action) {
      case 'preview': return await preview(deps, c)
      case 'issue': return await issue(deps, c)
      case 'reconcile': return await reconcile(deps, c, body)
      case 'refresh_allocation': return await refreshAllocation(deps, c)
      default: return await fetchPdf(deps, c)
    }
  } catch (e) {
    console.error('paperless-invoice error:', e instanceof Error ? e.message : 'unknown')
    return fail('internal', 'שגיאה פנימית')
  }
}
