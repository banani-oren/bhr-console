// Repair 56 — paperless-receipt: issue a חשבונית מס/קבלה (Paperless iType 2) for a billing event whose payment arrived.
// Sibling of paperless-invoice (Repair 45), same shape: pure with respect to the runtime — every external effect arrives
// through `Deps`, so the SAME code runs deployed (index.ts wires the REAL Paperless helper) and in the QA harness
// (scripts/r56/harness.mjs injects a MOCK Paperless, in test code only). No environment flag can swap in a mock.
//
// Actions (admin only; every rule re-checked server-side from DB data — the client payload is never trusted):
//   preview   → ONE Paperless call with bIsPreview:true (JPG + would-be number). No claim, no write.
//   issue     → claim (RPC bhr_claim_paperless_receipt) → ONE real create → receipt_number via buildBillingEventPatch
//               (status → paid, payment_date kept) → store the PDF under receipts/.
//   reconcile → for 'unknown': ONE documents.search (InvoiceReceipts of the client, today ±1, amount) | confirm | failed.
//   fetch_pdf → for 'issued' without a stored PDF: ONE documents.search by number → store.
//   refresh_allocation → Repair 60: ONE documents.search by number → מספר הקצאה + the PDF copy that prints it (new path).
//   release   → "בטל הפקה" of a receipt: RPC bhr_release_paperless_receipt under the caller's JWT + MOVE the PDF to released/.
// The key never appears in a response or log; `aParams` is never echoed; never sBasedOnDocID, never sCurrency, notify 1/1.
import { MSG_ALLOCATION_STILL_EMPTY, allocationMissing, allocationPdfPath, chargeTypeOf, cleanTaxConfirm, isStaleIssuing, sameBytes, vatAgorot } from './lib/paperlessBill.ts'
import {
  buildReceiptPayload, normalizePaymentLines, receiptEligibility, receiptPdfPath, totalWithVatAgorot, validatePaymentLines,
  type PaymentLines,
} from './lib/paperlessReceipt.ts'
import { buildBillingEventPatch } from './lib/billingEvents.ts'
import { toAgorot } from './lib/finance.ts'
import { PaperlessError, isDefiniteRefusal, paperlessIssueMessage } from './lib/paperless.ts'

// deno-lint-ignore no-explicit-any
type Sb = any

export type Deps = {
  /** Supabase client carrying the CALLER's JWT (claim + release RPCs → the audit log names the admin). */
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
const fail = (code: string, error: string, extra: Record<string, unknown> = {}): HandlerResult => ({ status: 200, json: { ok: false, code, error, ...extra } })

const MSG_UNKNOWN = 'תוצאת ההפקה אינה ודאית — ייתכן שחשבונית המס/קבלה הופקה בפייפרלס. לחץ "בדוק בפייפרלס" לפני כל פעולה נוספת.'
const MSG_WARN_REISSUE = 'ודא בפייפרלס שלא הופק מסמך לפני הפקה חוזרת'

export function jerusalemToday(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}
const addDaysIso = (iso: string, n: number) => {
  const t = new Date(iso + 'T00:00:00Z')
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}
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

type Ctx = { ev: Sb; deal: Sb; client: Sb | null; serviceName: string | null; chargeType: string; approved: boolean }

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
    const { data: c } = await admin.from('clients').select('id, name, paperless_client_id').eq('id', deal.client_id).maybeSingle()
    client = c ?? null
  }
  const { data: sibs } = await admin.from('billing_events').select('amount, advance_applied').eq('transaction_id', ev.transaction_id).neq('status', 'cancelled')
  return { ev, deal, client, serviceName, chargeType: chargeTypeOf(ev, sibs ?? []), approved: !deal.needs_approval || !!deal.approved_at }
}

const eligibility = (c: Ctx, deps: Deps) =>
  receiptEligibility({
    isAdmin: true, // the caller's role was verified before any action runs
    event: c.ev, deal: c.deal, serviceName: c.serviceName,
    clientPaperlessId: c.client?.paperless_client_id ?? null, chargeType: c.chargeType,
    today: jerusalemToday(deps.now()), nowMs: deps.now().getTime(),
  })

async function setRow(admin: Sb, eventId: string, patch: Record<string, unknown>, onlyFrom?: string[]) {
  let q = admin.from('billing_events').update(patch).eq('id', eventId)
  if (onlyFrom) q = q.in('paperless_receipt_status', onlyFrom)
  const { data, error } = await q.select('id')
  return { ok: !error && (data?.length ?? 0) === 1, error }
}

/** The payment lines of the request, validated against the document total. */
function readLines(body: Record<string, unknown>, amountAgorot: number): { lines: PaymentLines } | HandlerResult {
  const p = body.payments as PaymentLines | undefined
  const err = validatePaymentLines(p, amountAgorot)
  if (err) return fail('bad_payments', err)
  return { lines: normalizePaymentLines(p as PaymentLines) }
}

/** Write the receipt number exactly as a hand-typed number would (status → paid, payment_date kept) + the bookkeeping. */
async function finalize(deps: Deps, c: Ctx, number: string, documentId: string | null, docDate: string, lines: PaymentLines | null, from: string[], taxConfirm: string | null = null) {
  const base = {
    status: c.ev.status, billing_date: c.ev.billing_date, invoice_number: c.ev.invoice_number,
    invoice_date: c.ev.invoice_date, receipt_number: null, payment_date: c.ev.payment_date,
  }
  const patch = {
    ...buildBillingEventPatch(base, 'receipt_number', number, c.approved),
    payment_date: c.ev.payment_date, // the date Oren entered (never replaced by "today")
    paperless_receipt_status: 'issued',
    paperless_receipt_document_id: documentId,
    paperless_receipt_error: null,
    paperless_receipt_date: docDate,
    paperless_receipt_tax_confirm: taxConfirm, // Repair 58 — מספר הקצאה (sTaxConfirm)
    ...(lines ? { paperless_receipt_payments: lines } : {}),
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await setRow(deps.admin, c.ev.id, patch, from)
    if (r.ok) return true
  }
  return false
}

type PaperlessDoc = { sDocumentID?: string; dt?: string; sDocNumber?: string | number; sURL?: string; iAmount100?: number; iVAT100?: number; sInvoiceType?: string; aItems?: { sDesc?: string }[]; sTaxConfirm?: string }

/** Repair 58 — write the allocation number only into an EMPTY column (never overwrite a known value). */
async function fillTaxConfirm(deps: Deps, eventId: string, value: string | null) {
  if (!value) return
  await deps.admin.from('billing_events').update({ paperless_receipt_tax_confirm: value }).eq('id', eventId).is('paperless_receipt_tax_confirm', null)
}

/** Repair 58 — the success payload's allocation fields (R2 guard: above the threshold with no value → warn + confirm gate). */
const allocationOut = (c: Ctx, tax: string | null) => ({
  tax_confirm: tax,
  allocation_missing: allocationMissing(toAgorot(c.ev.amount), tax),
})

/** ONE documents.search around today (±1 day) for the client; InvoiceReceipts only (aInvoiceTypes does not filter — verified). */
async function searchReceipts(deps: Deps, c: Ctx, number?: string): Promise<PaperlessDoc[]> {
  const today = jerusalemToday(deps.now())
  const body: Record<string, unknown> = {
    sClientID: c.client?.paperless_client_id,
    dtStart: addDaysIso(today, -1) + 'T00:00:00',
    dtEnd: addDaysIso(today, 1) + 'T23:59:59',
    aInvoiceTypes: [2],
  }
  if (number) body.sDocNumber = number
  const out = await deps.put<{ documents?: PaperlessDoc[] }>('/api/documents/search', body)
  return (out.documents ?? []).filter((d) => d.sInvoiceType === 'InvoiceReceipt')
}

async function storePdf(deps: Deps, c: Ctx, number: string, urls: unknown[], searchFallback: boolean): Promise<{ path: string | null; message: string | null; taxConfirm?: string | null }> {
  let bytes: Uint8Array | null = null
  for (const u of urls) {
    if (!isAllowedPdfUrl(u)) continue
    try {
      const b = await deps.download(u)
      if (isPdf(b)) { bytes = b; break }
    } catch { /* next */ }
  }
  let message: string | null = null
  let taxConfirm: string | null = null
  if (!bytes && searchFallback) {
    try {
      const hit = (await searchReceipts(deps, c, number)).find((d) => String(d.sDocNumber) === number)
      taxConfirm = cleanTaxConfirm(hit?.sTaxConfirm) // Repair 58: the same search carries the allocation number
      if (hit && isAllowedPdfUrl(hit.sURL)) {
        const b = await deps.download(hit.sURL)
        if (isPdf(b)) bytes = b
      }
    } catch (e) {
      message = e instanceof PaperlessError ? paperlessIssueMessage(e) : 'לא ניתן להוריד את ה-PDF מפייפרלס'
    }
  }
  if (!bytes) return { path: null, message: message ?? 'ה-PDF לא התקבל מפייפרלס', taxConfirm }
  const path = receiptPdfPath(c.client?.id ?? c.deal.client_id, number)
  const { error } = await deps.admin.storage.from(BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: true })
  if (error) return { path: null, message: 'שמירת ה-PDF נכשלה', taxConfirm }
  await setRow(deps.admin, c.ev.id, { paperless_receipt_pdf_path: path })
  return { path, message: null, taxConfirm }
}

// ── actions ──────────────────────────────────────────────────────────────

async function preview(deps: Deps, c: Ctx, body: Record<string, unknown>): Promise<HandlerResult> {
  const el = eligibility(c, deps)
  if (!el.ok) return fail(el.code, el.reason)
  const l = readLines(body, el.amountAgorot)
  if (!('lines' in l)) return l
  const payload = buildReceiptPayload({
    preview: true, eventId: c.ev.id, paperlessClientId: c.client.paperless_client_id, itemLine: el.itemLine,
    amountAgorot: el.amountAgorot, lines: l.lines, paymentDate: c.ev.payment_date,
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
      total_agorot: el.totalAgorot,
      payment_date: c.ev.payment_date,
      payments: l.lines,
      payload, // no key, no names — QA evidence
    })
  } catch (e) {
    if (e instanceof PaperlessError) return fail('paperless_error', paperlessIssueMessage(e), { iCode: e.iCode })
    return fail('internal', 'שגיאה פנימית')
  }
}

async function issue(deps: Deps, c: Ctx, body: Record<string, unknown>): Promise<HandlerResult> {
  const el = eligibility(c, deps)
  if (!el.ok) return fail(el.code, el.reason)
  const l = readLines(body, el.amountAgorot)
  if (!('lines' in l)) return l

  // Claim BEFORE any Paperless call (FOR UPDATE inside the RPC serialises concurrent clicks).
  const { error: claimErr } = await deps.userClient.rpc('bhr_claim_paperless_receipt', { p_event_id: c.ev.id })
  if (claimErr) {
    const m = String(claimErr.message ?? '')
    if (m.includes('receipt_claim_busy') || m.includes('receipt_claim_has_receipt')) return fail('busy', 'חשבונית מס/קבלה לאירוע זה כבר הופקה או מופקת כרגע — לא ניתן להפיק פעמיים')
    if (m.includes('receipt_claim_no_invoice')) return fail('no_invoice', 'יש להפיק חשבון עסקה תחילה')
    if (m.includes('receipt_claim_no_payment_date')) return fail('no_payment_date', 'יש להזין תאריך תשלום תחילה')
    if (m.includes('receipt_claim_forbidden')) return fail('forbidden', 'אין הרשאה')
    return fail('claim_failed', 'לא ניתן להתחיל את ההפקה — נסה שוב')
  }
  try {
    return await issueAfterClaim(deps, c, el, l.lines)
  } catch (e) {
    console.error('paperless-receipt issue error:', e instanceof Error ? e.message : 'unknown')
    await setRow(deps.admin, c.ev.id, { paperless_receipt_status: 'unknown', paperless_receipt_error: 'שגיאה לא צפויה בעת ההפקה' })
    return fail('unknown', MSG_UNKNOWN)
  }
}

async function issueAfterClaim(deps: Deps, c: Ctx, el: Extract<ReturnType<typeof eligibility>, { ok: true }>, lines: PaymentLines): Promise<HandlerResult> {
  const payload = buildReceiptPayload({
    preview: false, eventId: c.ev.id, paperlessClientId: c.client.paperless_client_id, itemLine: el.itemLine,
    amountAgorot: el.amountAgorot, lines, paymentDate: c.ev.payment_date,
  })
  let inv: { sInvoiceNumber?: string | number; sDocumentID?: string; sURL?: string; sTaxConfirm?: string } | undefined
  try {
    const out = await deps.put<{ invoices?: typeof inv[] }>('/api/invoices/create', payload)
    inv = out.invoices?.[0]
  } catch (e) {
    if (e instanceof PaperlessError && isDefiniteRefusal(e)) {
      const msg = paperlessIssueMessage(e)
      await setRow(deps.admin, c.ev.id, { paperless_receipt_status: 'failed', paperless_receipt_error: msg })
      return fail('paperless_error', msg, { iCode: e.iCode })
    }
    await setRow(deps.admin, c.ev.id, {
      paperless_receipt_status: 'unknown',
      paperless_receipt_error: e instanceof PaperlessError ? e.message : 'שגיאה לא צפויה בעת ההפקה',
    })
    return fail('unknown', MSG_UNKNOWN)
  }
  const number = inv?.sInvoiceNumber != null ? String(inv.sInvoiceNumber).trim() : ''
  if (!number) {
    await setRow(deps.admin, c.ev.id, { paperless_receipt_status: 'unknown', paperless_receipt_error: 'תשובת הפקה לא צפויה מפייפרלס (ללא מספר מסמך)' })
    return fail('unknown', MSG_UNKNOWN)
  }
  const today = jerusalemToday(deps.now())
  let tax = cleanTaxConfirm(inv?.sTaxConfirm)
  const saved = await finalize(deps, c, number, inv?.sDocumentID ? String(inv.sDocumentID) : null, today, lines, ['issuing'], tax)
  if (!saved) {
    await setRow(deps.admin, c.ev.id, { paperless_receipt_status: 'unknown', paperless_receipt_error: `המסמך ${number} הופק בפייפרלס אך לא נרשם בקונסול` })
    return fail('record_failed', `חשבונית מס/קבלה ${number} הופקה בפייפרלס אך שמירתה בקונסול נכשלה. יש לבדוק בפייפרלס ולהזין את המספר ידנית.`, { receipt_number: number })
  }
  const pdf = await storePdf(deps, c, number, [inv?.sURL], true)
  if (!tax && pdf.taxConfirm) { tax = pdf.taxConfirm; await fillTaxConfirm(deps, c.ev.id, tax) }
  return ok({ receipt_number: number, receipt_date: today, document_id: inv?.sDocumentID ? String(inv.sDocumentID) : null, payment_date: c.ev.payment_date, pdf_path: pdf.path, pdf_message: pdf.message, bill_document_id: c.ev.paperless_document_id ?? null, ...allocationOut(c, tax) })
}

async function fetchPdf(deps: Deps, c: Ctx): Promise<HandlerResult> {
  if (c.ev.paperless_receipt_status !== 'issued' || !c.ev.receipt_number) return fail('not_issued', 'אין חשבונית מס/קבלה שהופקה מפייפרלס באירוע זה')
  if (c.ev.paperless_receipt_pdf_path) return ok({ pdf_path: c.ev.paperless_receipt_pdf_path })
  if (!c.client?.paperless_client_id) return fail('unlinked', 'הלקוח אינו מקושר לפייפרלס')
  try {
    const n = String(c.ev.receipt_number)
    const hit = (await searchReceipts(deps, c, n)).find((d) => String(d.sDocNumber) === n)
    if (!hit) return fail('not_found_in_paperless', 'המסמך לא נמצא בפייפרלס בטווח התאריכים הקרוב — ייתכן שהופק לפני יותר מיום')
    await fillTaxConfirm(deps, c.ev.id, cleanTaxConfirm(hit.sTaxConfirm)) // Repair 58
    const pdf = await storePdf(deps, c, n, [hit.sURL], false)
    if (!pdf.path) return fail('pdf_failed', pdf.message ?? 'ה-PDF לא התקבל מפייפרלס')
    return ok({ pdf_path: pdf.path })
  } catch (e) {
    if (e instanceof PaperlessError) return fail('paperless_error', paperlessIssueMessage(e), { iCode: e.iCode })
    return fail('internal', 'שגיאה פנימית')
  }
}

async function reconcile(deps: Deps, c: Ctx, body: Record<string, unknown>): Promise<HandlerResult> {
  const st = c.ev.paperless_receipt_status
  const reconcilable = st === 'unknown' || isStaleIssuing(st, c.ev.paperless_receipt_started_at, deps.now().getTime())
  if (!reconcilable) return fail('not_reconcilable', 'אירוע זה אינו במצב "לא ודאי"')
  const from = ['unknown', 'issuing']
  const resolution = body.resolution ?? 'search'

  if (resolution === 'failed') {
    const r = await setRow(deps.admin, c.ev.id, { paperless_receipt_status: 'failed', paperless_receipt_error: 'סומן כנכשל ידנית לאחר בדיקה בפייפרלס' }, from)
    return r.ok ? ok({ status: 'failed', warning: MSG_WARN_REISSUE }) : fail('db_error', 'העדכון נכשל')
  }
  if (!c.client?.paperless_client_id) return fail('unlinked', 'הלקוח אינו מקושר לפייפרלס')
  const amountAgorot = toAgorot(c.ev.amount)
  if (!c.ev.payment_date) return fail('no_payment_date', 'יש להזין תאריך תשלום תחילה')

  if (resolution === 'confirm') {
    const number = String(body.number ?? '').trim()
    const docId = body.document_id != null ? String(body.document_id) : null
    if (!/^\d{1,12}$/.test(number)) return fail('bad_request', 'מספר מסמך לא תקין')
    if (Number(body.amount_agorot) !== amountAgorot) return fail('amount_mismatch', 'סכום המסמך אינו תואם לסכום האירוע')
    const { data: used } = await deps.admin.from('billing_events').select('id').eq('receipt_number', number).neq('id', c.ev.id).limit(1)
    if ((used?.length ?? 0) > 0) return fail('number_used', `מספר ${number} כבר רשום באירוע חיוב אחר`)
    const docDate = typeof body.doc_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.doc_date) ? body.doc_date.slice(0, 10) : jerusalemToday(deps.now())
    const tax = cleanTaxConfirm(body.tax_confirm) // Repair 58 — from the same search result as the number
    const saved = await finalize(deps, c, number, docId, docDate, null, from, tax)
    if (!saved) return fail('db_error', 'שמירת המסמך בקונסול נכשלה')
    const pdf = await storePdf(deps, c, number, [body.url], false)
    return ok({ receipt_number: number, receipt_date: docDate, document_id: docId, payment_date: c.ev.payment_date, pdf_path: pdf.path, pdf_message: pdf.message, bill_document_id: c.ev.paperless_document_id ?? null, ...allocationOut(c, tax) })
  }

  // 'search' — ONE documents.search; InvoiceReceipts of this client for exactly this amount (before VAT, iAmount100)
  // whose number is on no other event; when Paperless returns the item lines (aItems), the item text must match too.
  try {
    const docs = await searchReceipts(deps, c)
    const { data: usedRows } = await deps.admin.from('billing_events').select('receipt_number').not('receipt_number', 'is', null)
    const used = new Set((usedRows ?? []).map((r: { receipt_number: string }) => String(r.receipt_number)))
    const el = eligibility({ ...c, ev: { ...c.ev, paperless_receipt_status: null } }, deps)
    const itemLine = el.ok ? el.itemLine : null
    const matches = docs
      .filter((d) => Number(d.iAmount100) === amountAgorot && !used.has(String(d.sDocNumber)))
      .filter((d) => !itemLine || !Array.isArray(d.aItems) || d.aItems.length === 0 || d.aItems.some((i) => String(i.sDesc ?? '').trim() === itemLine))
      .map((d) => ({
        document_id: d.sDocumentID ?? null, number: String(d.sDocNumber), date: d.dt ? String(d.dt).slice(0, 10) : null,
        amount_agorot: Number(d.iAmount100), vat_agorot: Number(d.iVAT100 ?? 0), url: isAllowedPdfUrl(d.sURL) ? d.sURL : null,
        tax_confirm: cleanTaxConfirm(d.sTaxConfirm),
      }))
    return ok({ matches, total_agorot: totalWithVatAgorot(amountAgorot), warning: matches.length === 0 ? MSG_WARN_REISSUE : null })
  } catch (e) {
    if (e instanceof PaperlessError) return fail('paperless_error', paperlessIssueMessage(e), { iCode: e.iCode })
    return fail('internal', 'שגיאה פנימית')
  }
}

async function release(deps: Deps, c: Ctx, body: Record<string, unknown>): Promise<HandlerResult> {
  if (body.confirmed !== true) return fail('not_confirmed', 'יש לאשר שהמסמך בוטל או נמחק בפייפרלס')
  const { data, error } = await deps.userClient.rpc('bhr_release_paperless_receipt', { p_event_id: c.ev.id, p_confirmed: true })
  if (error) {
    const m = String(error.message ?? '')
    if (m.includes('receipt_release_nothing')) return fail('nothing', 'אין הפקה לבטל באירוע זה')
    if (m.includes('receipt_release_forbidden')) return fail('forbidden', 'הפעולה זמינה למנהל המערכת בלבד')
    return fail('db_error', 'שגיאה בביטול ההפקה — נסה שוב')
  }
  const r = data as { client_id: string | null; old_receipt_number: string | null; old_pdf_path: string | null }
  let moved: string | null = null
  let warning: string | null = null
  if (r.old_pdf_path) {
    const stamp = deps.now().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    const dest = `released/receipts/${r.client_id ?? 'unknown'}/${r.old_receipt_number ?? 'unnumbered'}-${stamp}.pdf`
    const mv = await deps.admin.storage.from(BUCKET).move(r.old_pdf_path, dest)
    if (mv.error) warning = 'ההפקה בוטלה, אך קובץ ה-PDF לא הועבר לתיקיית המבוטלים (הקובץ נשמר במקומו)'
    else moved = dest
  }
  return ok({ released: true, old_receipt_number: r.old_receipt_number, pdf_moved_to: moved, warning })
}

/**
 * Repair 60 — "רענן מספר הקצאה" of a console-issued חשבונית מס/קבלה with no value: ONE documents.search (number +
 * InvoiceReceipt + client) → fill paperless_receipt_tax_confirm; when it arrived, re-download the PDF and, if the bytes differ,
 * store it under a NEW path (the previous file is kept) and point the event at it. iCode 5 → busy, nothing changes.
 */
async function refreshAllocation(deps: Deps, c: Ctx): Promise<HandlerResult> {
  const number = String(c.ev.receipt_number ?? '').trim()
  if (c.ev.paperless_receipt_status !== 'issued' || !number) return fail('not_issued', 'אין חשבונית מס/קבלה שהופקה מפייפרלס באירוע זה')
  const existing = cleanTaxConfirm(c.ev.paperless_receipt_tax_confirm)
  if (existing) return ok({ tax_confirm: existing, allocation_missing: false, pdf_path: c.ev.paperless_receipt_pdf_path ?? null, pdf_replaced: false, already: true })
  if (!c.client?.paperless_client_id) return fail('unlinked', 'הלקוח אינו מקושר לפייפרלס')
  const today = jerusalemToday(deps.now())
  const d0 = String(c.ev.paperless_receipt_date ?? c.ev.payment_date ?? '')
  const docDate = /^\d{4}-\d{2}-\d{2}/.test(d0) ? d0.slice(0, 10) : today
  let hit: PaperlessDoc | undefined
  try {
    const out = await deps.put<{ documents?: PaperlessDoc[] }>('/api/documents/search', {
      sClientID: c.client.paperless_client_id,
      sDocNumber: number,
      dtStart: addDaysIso(docDate < today ? docDate : today, -1) + 'T00:00:00',
      dtEnd: addDaysIso(today, 1) + 'T23:59:59',
    })
    hit = (out.documents ?? []).find((d) => d.sInvoiceType === 'InvoiceReceipt' && String(d.sDocNumber) === number)
  } catch (e) {
    if (e instanceof PaperlessError) return fail('paperless_error', paperlessIssueMessage(e), { iCode: e.iCode })
    return fail('internal', 'שגיאה פנימית')
  }
  if (!hit) return fail('not_found_in_paperless', `חשבונית מס/קבלה ${number} לא נמצאה בפייפרלס`)
  const tax = cleanTaxConfirm(hit.sTaxConfirm)
  if (!tax) {
    return ok({ tax_confirm: null, allocation_missing: allocationMissing(toAgorot(c.ev.amount), null), pdf_path: c.ev.paperless_receipt_pdf_path ?? null, pdf_replaced: false, message: MSG_ALLOCATION_STILL_EMPTY })
  }
  await fillTaxConfirm(deps, c.ev.id, tax)
  const oldPath: string | null = c.ev.paperless_receipt_pdf_path ?? null
  const newPath = allocationPdfPath(receiptPdfPath(c.client.id ?? c.deal.client_id, number), deps.now())
  let pdf: { path: string | null; replaced: boolean; message: string | null } = { path: oldPath, replaced: false, message: 'ה-PDF המעודכן לא התקבל מפייפרלס' }
  try {
    if (isAllowedPdfUrl(hit.sURL)) {
      const bytes = await deps.download(hit.sURL)
      if (isPdf(bytes)) {
        let same = false
        if (oldPath) {
          const { data: blob } = await deps.admin.storage.from(BUCKET).download(oldPath)
          same = !!blob && sameBytes(new Uint8Array(await blob.arrayBuffer()), bytes)
        }
        if (same) pdf = { path: oldPath, replaced: false, message: null }
        else {
          const { error } = await deps.admin.storage.from(BUCKET).upload(newPath, bytes, { contentType: 'application/pdf', upsert: false })
          const r = error ? { ok: false } : await setRow(deps.admin, c.ev.id, { paperless_receipt_pdf_path: newPath })
          pdf = r.ok ? { path: newPath, replaced: true, message: null } : { path: oldPath, replaced: false, message: 'שמירת ה-PDF המעודכן נכשלה' }
        }
      }
    }
  } catch { /* the allocation value stands; the PDF message says what is missing */ }
  return ok({ tax_confirm: tax, allocation_missing: false, pdf_path: pdf.path, pdf_replaced: pdf.replaced, pdf_message: pdf.message })
}

export async function handle(body: Record<string, unknown>, userId: string, deps: Deps): Promise<HandlerResult> {
  const { data: p } = await deps.admin.from('profiles').select('role, status').eq('id', userId).maybeSingle()
  if (!p || p.role !== 'admin' || (p.status && p.status !== 'active')) return { status: 403, json: { ok: false, code: 'forbidden', error: 'Forbidden' } }
  const action = String(body?.action ?? '')
  if (!['preview', 'issue', 'reconcile', 'fetch_pdf', 'release', 'refresh_allocation'].includes(action)) return { status: 400, json: { ok: false, error: 'Unknown action' } }
  const c = await loadCtx(deps.admin, body.event_id)
  if (!('ev' in c)) return c
  try {
    switch (action) {
      case 'preview': return await preview(deps, c, body)
      case 'issue': return await issue(deps, c, body)
      case 'reconcile': return await reconcile(deps, c, body)
      case 'release': return await release(deps, c, body)
      case 'refresh_allocation': return await refreshAllocation(deps, c)
      default: return await fetchPdf(deps, c)
    }
  } catch (e) {
    console.error('paperless-receipt error:', e instanceof Error ? e.message : 'unknown')
    return fail('internal', 'שגיאה פנימית')
  }
}
