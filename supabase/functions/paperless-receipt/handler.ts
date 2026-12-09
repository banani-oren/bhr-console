// Repair 56 — paperless-receipt; Repair 61 — the console NEVER issues a חשבונית מס/קבלה (Oren 2026-12-09, not negotiable).
// The receipt is made in the Paperless web UI as a "מסמך המשך" of the חשבון עסקה (that closes the bill); this function LINKS it.
// Pure with respect to the runtime — every external effect arrives through `Deps`, so the SAME code runs deployed (index.ts
// wires the REAL Paperless helper) and in the QA harnesses (MOCK Paperless injected in test code only).
//
// Actions (admin only; every rule re-checked server-side from DB data — the client payload is never trusted):
//   preview / issue / reconcile → REFUSED: { ok:false, code:'receipt_issue_disabled' } (no Paperless call, no claim).
//   link_search  → ONE documents.search (client card, bill date − 1 … today + 1, aInvoiceTypes [2]); the card / type are
//                  filtered here (Paperless ignores both). Candidates carry an HMAC token over what the search returned.
//   link_confirm → verifies the token (this event, this card, InvoiceReceipt, number unused, S3 URL, < 2 h) — NO Paperless
//                  call — then receipt_number via buildBillingEventPatch (paid), PDF under receipts/, bill closed if bClosed.
//   fetch_pdf    → for 'issued' without a stored PDF: ONE documents.search by number → store.
//   refresh_allocation → Repair 60: ONE documents.search by number → מספר הקצאה + the PDF copy that prints it (new path).
//   release      → "בטל הפקה": RPC bhr_release_paperless_receipt under the caller's JWT + MOVE the PDF to released/.
// The key never appears in a response or log; `aParams` is never echoed. No code path calls invoices/create.
import { MSG_ALLOCATION_STILL_EMPTY, allocationMissing, allocationPdfPath, chargeTypeOf, cleanTaxConfirm, isStaleIssuing, sameBytes, vatAgorot } from './lib/paperlessBill.ts'
import {
  MSG_NO_NEW_RECEIPT, MSG_RECEIPT_ISSUE_DISABLED, linkEligibility, preselectCandidate, rankLinkCandidates, receiptPdfPath,
  totalWithVatAgorot, type LinkCandidate, type SearchDoc,
} from './lib/paperlessReceipt.ts'
import { buildBillingEventPatch } from './lib/billingEvents.ts'
import { toAgorot } from './lib/finance.ts'
import { PaperlessError, paperlessIssueMessage } from './lib/paperless.ts'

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
  /** Repair 61: HMAC key for the link-candidate tokens (deployed: the service-role key; never returned). */
  signKey: string
}
export type HandlerResult = { status: number; json: Record<string, unknown> }

const BUCKET = 'paperless-invoices'
const ok = (json: Record<string, unknown>): HandlerResult => ({ status: 200, json: { ok: true, ...json } })
const fail = (code: string, error: string, extra: Record<string, unknown> = {}): HandlerResult => ({ status: 200, json: { ok: false, code, error, ...extra } })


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
  linkEligibility({
    isAdmin: true, // the caller's role was verified before any action runs
    event: c.ev, deal: c.deal, clientPaperlessId: c.client?.paperless_client_id ?? null,
    today: jerusalemToday(deps.now()), nowMs: deps.now().getTime(),
  })

async function setRow(admin: Sb, eventId: string, patch: Record<string, unknown>, onlyFrom?: string[]) {
  let q = admin.from('billing_events').update(patch).eq('id', eventId)
  if (onlyFrom) q = q.in('paperless_receipt_status', onlyFrom)
  const { data, error } = await q.select('id')
  return { ok: !error && (data?.length ?? 0) === 1, error }
}

type PaperlessDoc = SearchDoc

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

/** ONE documents.search for a known receipt number (window = receipt date − 1 … today + 1). Paperless ignores sClientID and
 *  aInvoiceTypes (verified 2026-12-09) → the card and the type are filtered here. */
async function searchReceipts(deps: Deps, c: Ctx, number: string): Promise<PaperlessDoc[]> {
  const today = jerusalemToday(deps.now())
  const d0 = String(c.ev.paperless_receipt_date ?? c.ev.payment_date ?? '')
  const docDate = /^\d{4}-\d{2}-\d{2}/.test(d0) && d0.slice(0, 10) < today ? d0.slice(0, 10) : today
  const out = await deps.put<{ documents?: PaperlessDoc[] }>('/api/documents/search', {
    sClientID: c.client?.paperless_client_id,
    sDocNumber: number,
    dtStart: addDaysIso(docDate, -1) + 'T00:00:00',
    dtEnd: addDaysIso(today, 1) + 'T23:59:59',
    aInvoiceTypes: [2],
  })
  return (out.documents ?? []).filter((d) => d.sInvoiceType === 'InvoiceReceipt' && String(d.sClientID ?? '') === String(c.client?.paperless_client_id ?? ''))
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

// ── Repair 61: link a "מסמך המשך" made in Paperless ───────────────────────────────────────────────────────────────
/** What the search saw for one candidate, signed so the confirm needs NO second Paperless call and cannot be forged. */
type LinkClaim = { e: string; s: string; n: string; d: string | null; dt: string | null; a: number; v: number; t: string | null; u: string | null; b: boolean | null; x: number }
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000 // the presigned S3 URL lives 7200 s

const b64url = (u8: Uint8Array) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s: string) => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4))
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0))
}
async function hmac(key: string, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode('bhr-r61-link:' + key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)))
}
async function signClaim(key: string, c: LinkClaim): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify(c)))
  return body + '.' + b64url(await hmac(key, body))
}
async function readClaim(key: string, token: unknown): Promise<LinkClaim | null> {
  if (typeof token !== 'string' || token.length > 4000 || !/^[\w-]+\.[\w-]+$/.test(token)) return null
  const [body, sig] = token.split('.')
  try {
    const want = await hmac(key, body)
    const got = unb64url(sig)
    if (got.length !== want.length) return null
    let diff = 0
    for (let i = 0; i < want.length; i++) diff |= want[i] ^ got[i]
    if (diff !== 0) return null
    return JSON.parse(new TextDecoder().decode(unb64url(body))) as LinkClaim
  } catch {
    return null
  }
}

/** Receipt numbers already on ANY billing event (the link never reuses one). */
async function usedReceiptNumbers(admin: Sb): Promise<Set<string>> {
  const { data } = await admin.from('billing_events').select('receipt_number').not('receipt_number', 'is', null)
  return new Set((data ?? []).map((r: { receipt_number: string }) => String(r.receipt_number).trim()))
}

/**
 * ONE documents.search: the client's card, the bill date − 1 … today + 1, aInvoiceTypes [2]. Refused (no call) when the
 * event already has a receipt number — never a second "מסמך המשך" for a bill that already has a receipt.
 */
async function linkSearch(deps: Deps, c: Ctx): Promise<HandlerResult> {
  const el = eligibility(c, deps)
  if (!el.ok) return fail(el.code, el.reason)
  const sid = String(c.client.paperless_client_id)
  const today = jerusalemToday(deps.now())
  const billDay = /^\d{4}-\d{2}-\d{2}/.test(String(c.ev.invoice_date ?? '')) ? String(c.ev.invoice_date).slice(0, 10) : addDaysIso(today, -365)
  const start = billDay < today ? billDay : today
  let docs: PaperlessDoc[]
  try {
    const out = await deps.put<{ documents?: PaperlessDoc[] }>('/api/documents/search', {
      sClientID: sid,
      dtStart: addDaysIso(start, -1) + 'T00:00:00',
      dtEnd: addDaysIso(today, 1) + 'T23:59:59',
      aInvoiceTypes: [2],
    })
    docs = out.documents ?? []
  } catch (e) {
    if (e instanceof PaperlessError) return fail('paperless_error', paperlessIssueMessage(e), { iCode: e.iCode })
    return fail('internal', 'שגיאה פנימית')
  }
  const totalAgorot = totalWithVatAgorot(toAgorot(c.ev.amount))
  const ranked = rankLinkCandidates(docs, { clientSid: sid, totalAgorot, usedNumbers: await usedReceiptNumbers(deps.admin), billNumber: String(c.ev.invoice_number), isAllowedUrl: isAllowedPdfUrl })
  const exp = deps.now().getTime() + TOKEN_TTL_MS
  const candidates = await Promise.all(ranked.candidates.map(async (k: LinkCandidate) => ({
    number: k.number, document_id: k.document_id, date: k.date, amount_agorot: k.amount_agorot, vat_agorot: k.vat_agorot,
    total_agorot: k.total_agorot, tax_confirm: k.tax_confirm, exact: k.exact, from_bill: k.from_bill, has_pdf: !!k.url,
    token: await signClaim(deps.signKey, { e: c.ev.id, s: sid, n: k.number, d: k.document_id, dt: k.date, a: k.amount_agorot, v: k.vat_agorot, t: k.tax_confirm, u: k.url, b: ranked.bill_closed, x: exp }),
  })))
  return ok({
    candidates, preselect: preselectCandidate(ranked.candidates), total_agorot: totalAgorot,
    bill_closed: ranked.bill_closed, bill_document_id: ranked.bill_document_id,
    message: candidates.length === 0 ? MSG_NO_NEW_RECEIPT : null,
  })
}

/** "זה המסמך": everything re-validated from the signed claim + the DB. No Paperless call (only the S3 PDF download). */
async function linkConfirm(deps: Deps, c: Ctx, body: Record<string, unknown>): Promise<HandlerResult> {
  const el = eligibility(c, deps)
  if (!el.ok) return fail(el.code, el.reason)
  const k = await readClaim(deps.signKey, body.token)
  if (!k) return fail('bad_token', 'המסמך שנבחר אינו תקין — חפש שוב')
  if (k.x < deps.now().getTime()) return fail('expired', 'תוצאות החיפוש פגו — חפש שוב')
  if (k.e !== c.ev.id) return fail('bad_token', 'המסמך שנבחר שייך לאירוע אחר — חפש שוב')
  if (k.s !== String(c.client.paperless_client_id)) return fail('wrong_client', 'המסמך שייך לכרטיס לקוח אחר בפייפרלס')
  const number = String(k.n ?? '').trim()
  if (!/^\d{1,12}$/.test(number)) return fail('bad_request', 'מספר מסמך לא תקין')
  if (!isAllowedPdfUrl(k.u)) return fail('bad_pdf_url', 'קישור ה-PDF של המסמך אינו תקין — חפש שוב')
  const { data: used } = await deps.admin.from('billing_events').select('id').eq('receipt_number', number).neq('id', c.ev.id).limit(1)
  if ((used?.length ?? 0) > 0) return fail('number_used', `חשבונית מס/קבלה ${number} כבר מקושרת לאירוע חיוב אחר`)

  const today = jerusalemToday(deps.now())
  const docDate = k.dt && /^\d{4}-\d{2}-\d{2}$/.test(k.dt) && k.dt <= today ? k.dt : today
  const paymentDate = c.ev.payment_date ? String(c.ev.payment_date).slice(0, 10) : docDate
  const base = {
    status: c.ev.status, billing_date: c.ev.billing_date, invoice_number: c.ev.invoice_number,
    invoice_date: c.ev.invoice_date, receipt_number: null, payment_date: paymentDate,
  }
  const patch: Record<string, unknown> = {
    ...buildBillingEventPatch(base, 'receipt_number', number, c.approved),
    payment_date: paymentDate, // the date Oren entered, else the document date (never "today" by accident)
    paperless_receipt_status: 'issued',
    paperless_receipt_document_id: k.d,
    paperless_receipt_error: null,
    paperless_receipt_date: docDate,
    paperless_receipt_payments: null, // made in Paperless — the console has no payment lines
    paperless_receipt_tax_confirm: cleanTaxConfirm(k.t),
    ...(k.b === true ? { paperless_bill_closed_manually_at: deps.now().toISOString() } : {}),
  }
  // Only from a row that still has no receipt (FOR the double click / a concurrent link of another tab).
  const { data: upd, error } = await deps.admin.from('billing_events').update(patch).eq('id', c.ev.id).is('receipt_number', null)
    .or('paperless_receipt_status.is.null,paperless_receipt_status.in.(failed,unknown,issuing)').select('id')
  if (error) {
    if (String(error.message ?? '').includes('duplicate')) return fail('number_used', `חשבונית מס/קבלה ${number} כבר מקושרת לאירוע חיוב אחר`)
    return fail('db_error', 'שמירת המסמך בקונסול נכשלה')
  }
  if ((upd?.length ?? 0) !== 1) return fail('has_receipt', 'כבר קיים מספר חשבונית מס קבלה באירוע זה')
  const pdf = await storePdf(deps, c, number, [k.u], false)
  return ok({
    linked: true, receipt_number: number, receipt_date: docDate, document_id: k.d, payment_date: paymentDate,
    pdf_path: pdf.path, pdf_message: pdf.message, bill_document_id: c.ev.paperless_document_id ?? null,
    bill_closed: k.b, amount_mismatch: k.a + k.v !== totalWithVatAgorot(toAgorot(c.ev.amount)),
    ...allocationOut(c, cleanTaxConfirm(k.t)),
  })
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
    hit = (out.documents ?? []).find((d) => d.sInvoiceType === 'InvoiceReceipt' && String(d.sDocNumber) === number && String(d.sClientID ?? '') === String(c.client?.paperless_client_id ?? ''))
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
  // Repair 61: the API issue path is gone for good — refused before anything is read or called.
  if (['preview', 'issue', 'reconcile'].includes(action)) return fail('receipt_issue_disabled', MSG_RECEIPT_ISSUE_DISABLED)
  if (!['link_search', 'link_confirm', 'fetch_pdf', 'release', 'refresh_allocation'].includes(action)) return { status: 400, json: { ok: false, error: 'Unknown action' } }
  const c = await loadCtx(deps.admin, body.event_id)
  if (!('ev' in c)) return c
  try {
    switch (action) {
      case 'link_search': return await linkSearch(deps, c)
      case 'link_confirm': return await linkConfirm(deps, c, body)
      case 'release': return await release(deps, c, body)
      case 'refresh_allocation': return await refreshAllocation(deps, c)
      default: return await fetchPdf(deps, c)
    }
  } catch (e) {
    console.error('paperless-receipt error:', e instanceof Error ? e.message : 'unknown')
    return fail('internal', 'שגיאה פנימית')
  }
}
