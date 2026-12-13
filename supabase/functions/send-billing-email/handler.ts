// Repair 46 — send-billing-email: sends the issued חשבון עסקה + the דוח חיוב ללקוח from OREN'S Outlook mailbox
// (Microsoft Graph, delegated Mail.Send) and records it. Admin only (checked by the entry point).
// Pure with respect to the runtime: Graph/Microsoft arrive through `Deps.f`, so scripts/r46/harness.mjs runs this
// exact code against a MOCK Graph. There is no environment flag that swaps the mock in production.
//
// The client supplies ONLY: recipients, the (edited) body, the upsell key, the report PDF it generated. Everything else
// — subject, attachment names, the Paperless PDF, the state of the event — comes from the DB / Storage, server-side.
import { bodyToHtml, emailSubject, invoiceAttachmentName, isValidEmail, dedupeEmails, MAX_BODY_CHARS, MAX_RECIPIENTS, MAX_REPORT_PDF_BYTES, OREN_EMAIL, reportAttachmentName, TEST_SUBJECT_PREFIX } from './lib/billingEmail.ts'
import { buildBillingEventPatch } from './lib/billingEvents.ts'
import { receiptAttachmentName, receiptSubject } from './lib/receiptEmail.ts'
import { filterSaveRequest, saveRecipientsOnCard } from './lib/clientRecipients.ts'
import { decryptText, encryptText } from './lib/tokenCrypto.ts'
import { MsError, refreshTokens, sendMail, type Fetch, type MsCfg } from './lib/msGraph.ts'

// deno-lint-ignore no-explicit-any
type Sb = any
export type Deps = { admin: Sb; f: Fetch; cfg: MsCfg; encKey: string; now: () => Date; userId: string }
export type HandlerResult = { status: number; json: Record<string, unknown> }

const BUCKET = 'paperless-invoices'
const ok = (json: Record<string, unknown>): HandlerResult => ({ status: 200, json: { ok: true, ...json } })
const fail = (code: string, error: string, extra: Record<string, unknown> = {}): HandlerResult => ({ status: 200, json: { ok: false, code, error, ...extra } })

export function jerusalemToday(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}
const isPdf = (b: Uint8Array) => b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d
function bytesToB64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}
function b64ToBytes(s: string): Uint8Array | null {
  try {
    const clean = s.replace(/^data:application\/pdf;base64,/, '')
    return Uint8Array.from(atob(clean), (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}


/**
 * Repair 75 — the "save on the client card" request: { save_to_client: string[], save_client_id }. The client id must be the
 * deal's client (checked BEFORE anything is sent); only addresses that are recipients of this send, valid and not Oren's own,
 * are kept. Nothing is written here — the write happens only after Graph returned 202.
 */
function saveRequest(body: Record<string, unknown>, to: string[], dealClientId: string | null): { list: string[] } | HandlerResult {
  const asked = Array.isArray(body.save_to_client) && body.save_to_client.length > 0
  if (!asked) return { list: [] }
  if (!dealClientId || typeof body.save_client_id !== 'string' || body.save_client_id !== dealClientId) {
    return fail('wrong_client', 'הכתובת לשמירה אינה שייכת ללקוח של חיוב זה — לא נשלח מייל')
  }
  return { list: filterSaveRequest(body.save_to_client, to) }
}

export async function handle(body: Record<string, unknown>, deps: Deps): Promise<HandlerResult> {
  const { admin } = deps
  const eventId = body.event_id
  if (typeof eventId !== 'string' || !/^[0-9a-f-]{36}$/i.test(eventId)) return fail('bad_request', 'מזהה אירוע חסר')

  // ── the event, re-read from the DB ─────────────────────────────────────────
  const { data: ev } = await admin.from('billing_events').select('*').eq('id', eventId).maybeSingle()
  if (!ev) return fail('not_found', 'אירוע החיוב לא נמצא')
  const { data: deal } = await admin.from('transactions').select('id, client_id, needs_approval, approved_at').eq('id', ev.transaction_id).maybeSingle()
  if (!deal) return fail('not_found', 'העסקה לא נמצאה')
  // Repair 56: kind 'receipt' = the thank-you e-mail with the חשבונית מס/קבלה (only the receipt PDF, never touches invoice_sent).
  if (body.kind === 'receipt') return await handleReceipt(body, deps, ev, deal)
  const number = String(ev.invoice_number ?? '').trim()
  if (!number || !ev.paperless_pdf_path) return fail('no_pdf', 'אין קובץ חשבון עסקה שמור לשורה זו — הפק או הורד אותו מפייפרלס תחילה')

  // ── recipients / body / report / prefix ────────────────────────────────────
  const rawTo = Array.isArray(body.to) ? body.to.filter((x): x is string => typeof x === 'string') : []
  const to = dedupeEmails(rawTo)
  if (to.length === 0) return fail('bad_recipients', 'יש להזין לפחות נמען אחד')
  if (to.length > MAX_RECIPIENTS) return fail('bad_recipients', `ניתן לשלוח עד ${MAX_RECIPIENTS} נמענים`)
  const badAddr = to.find((e) => !isValidEmail(e))
  if (badAddr) return fail('bad_recipients', `כתובת מייל לא תקינה: ${badAddr}`)
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!text || text.length > MAX_BODY_CHARS) return fail('bad_body', 'תוכן המייל ריק או ארוך מדי')
  const upsell = body.upsell_key === 'jobs' || body.upsell_key === 'training' ? (body.upsell_key as string) : null
  const reportBytes = typeof body.report_pdf_b64 === 'string' ? b64ToBytes(body.report_pdf_b64) : null
  if (!reportBytes || reportBytes.length > MAX_REPORT_PDF_BYTES || !isPdf(reportBytes)) return fail('bad_report', 'דוח החיוב אינו קובץ PDF תקין (עד 2MB)')
  // Subject is fixed server-side. The ONE exception: a QA send to Oren himself may carry the [TEST-R46] prefix.
  const wantsTest = body.subject_prefix === TEST_SUBJECT_PREFIX
  if (wantsTest && !(to.length === 1 && to[0].toLowerCase() === OREN_EMAIL)) return fail('bad_recipients', 'תחילית בדיקה מותרת רק לשליחה לכתובת של אורן')
  const subject = (wantsTest ? TEST_SUBJECT_PREFIX : '') + emailSubject(number)
  const save = saveRequest(body, to, deal.client_id)
  if (!('list' in save)) return save

  // ── the connection ─────────────────────────────────────────────────────────
  const { data: conn } = await admin.from('ms_mail_connections').select('*').eq('profile_id', deps.userId).maybeSingle()
  if (!conn?.refresh_token_enc) return fail('not_connected', 'אאוטלוק לא מחובר — יש לחבר אותו בעמוד הפרופיל')
  if (conn.last_error) return fail('reconnect', 'החיבור לאאוטלוק פג — יש לחבר מחדש בעמוד הפרופיל')

  // double-click guard (a deliberate second send is allowed after a moment)
  const since = new Date(deps.now().getTime() - 30000).toISOString()
  const { data: recent } = await admin.from('billing_event_emails').select('id').eq('billing_event_id', ev.id).eq('kind', 'invoice').eq('graph_status', 'sent').gte('sent_at', since).limit(1)
  if (recent && recent.length > 0) return fail('too_soon', 'המייל נשלח זה עתה — המתן רגע לפני שליחה נוספת')

  // ── the Paperless PDF, from Storage ────────────────────────────────────────
  const dl = await admin.storage.from(BUCKET).download(ev.paperless_pdf_path)
  if (dl.error || !dl.data) return fail('no_pdf', 'לא ניתן לקרוא את קובץ חשבון העסקה השמור')
  const invoiceBytes = new Uint8Array(await dl.data.arrayBuffer())
  if (!isPdf(invoiceBytes)) return fail('no_pdf', 'קובץ חשבון העסקה השמור אינו PDF תקין')

  // ── a fresh access token (the refresh token rotates: the new one is stored) ──
  let access: string
  try {
    const t = await refreshTokens(deps.f, deps.cfg, await decryptText(deps.encKey, conn.refresh_token_enc))
    access = t.access_token
    const patch: Record<string, unknown> = { last_used_at: deps.now().toISOString(), last_error: null }
    if (t.refresh_token) patch.refresh_token_enc = await encryptText(deps.encKey, t.refresh_token)
    await admin.from('ms_mail_connections').update(patch).eq('profile_id', deps.userId)
  } catch (e) {
    if (e instanceof MsError && e.code === 'invalid_grant') {
      await admin.from('ms_mail_connections').update({ last_error: 'invalid_grant' }).eq('profile_id', deps.userId)
      return fail('reconnect', 'החיבור לאאוטלוק פג — יש לחבר מחדש בעמוד הפרופיל')
    }
    return fail('send_failed', 'לא ניתן להתחבר לאאוטלוק כרגע — לא נשלח מייל. נסה שוב בעוד רגע')
  }

  // ── send (ONE attempt, no automatic retry) ─────────────────────────────────
  let graphStatus = 'sent'
  let sent = false
  try {
    const r = await sendMail(deps.f, access, {
      subject, html: bodyToHtml(text), to,
      attachments: [
        { name: invoiceAttachmentName(number), contentType: 'application/pdf', contentBytesB64: bytesToB64(invoiceBytes) },
        { name: reportAttachmentName(number), contentType: 'application/pdf', contentBytesB64: bytesToB64(reportBytes) },
      ],
    })
    sent = r.ok
    if (!r.ok) graphStatus = `failed:${r.status}`
  } catch {
    graphStatus = 'failed:network'
  }

  const logRow = { billing_event_id: ev.id, client_id: deal.client_id, to_emails: to, subject, body: text, upsell_key: upsell, graph_status: graphStatus, sent_at: deps.now().toISOString(), sent_by: deps.userId, kind: 'invoice' }
  const { error: logErr } = await admin.from('billing_event_emails').insert(logRow)
  if (logErr) console.error('billing_event_emails insert failed')

  if (!sent) {
    return fail('send_failed', graphStatus === 'failed:network'
      ? 'לא התקבלה תשובה מאאוטלוק — ייתכן שהמייל לא נשלח. בדוק ב"פריטים שנשלחו" לפני ניסיון נוסף'
      : 'השליחה נכשלה — המייל לא נשלח ושום דבר לא סומן בשורה')
  }

  // Repair 75: ticked new recipients → the client card, only now (after 202)
  const card = await saveRecipientsOnCard(admin, deal.client_id, save.list)

  // ── mark the row: נשלח ללקוח + today as the send date (manual when ≠ invoice_date) — the Repair 36 semantics ──
  const today = jerusalemToday(deps.now())
  const approved = !deal.needs_approval || !!deal.approved_at
  const patch = {
    ...buildBillingEventPatch(ev, 'invoice_send_date', today, approved),
    invoice_sent: true,
  }
  const { error: upErr } = await admin.from('billing_events').update(patch).eq('id', ev.id)
  if (upErr) return ok({ sent: true, marked: false, warning: 'המייל נשלח, אך לא ניתן היה לסמן "נשלח ללקוח" בשורה — סמן ידנית', to, saved_to_client: card.saved, save_warning: card.warning ?? null })
  return ok({ sent: true, marked: true, send_date: today, to, saved_to_client: card.saved, save_warning: card.warning ?? null })
}

// ── Repair 56 — the receipt e-mail ──────────────────────────────────────────────────────────────────────────
// Same re-validation as the invoice e-mail (recipients, body ≤ 6000, 30-second guard, Oren's own mailbox), but:
// subject "BANANI HR | חשבונית מס/קבלה N" and the ONE attachment "חשבונית מס-קבלה N - BANANI HR.pdf" are built here from
// the DB (the event must carry a receipt number AND a stored receipt PDF); log kind='receipt'; invoice_sent and
// invoice_send_date are never touched.
async function handleReceipt(body: Record<string, unknown>, deps: Deps, ev: Sb, deal: Sb): Promise<HandlerResult> {
  const { admin } = deps
  const number = String(ev.receipt_number ?? '').trim()
  if (!number || !ev.paperless_receipt_pdf_path || ev.paperless_receipt_status !== 'issued') {
    return fail('no_pdf', 'אין קובץ חשבונית מס/קבלה שמור לשורה זו — הפק אותה מפייפרלס תחילה')
  }
  const rawTo = Array.isArray(body.to) ? body.to.filter((x): x is string => typeof x === 'string') : []
  const to = dedupeEmails(rawTo)
  if (to.length === 0) return fail('bad_recipients', 'יש להזין לפחות נמען אחד')
  if (to.length > MAX_RECIPIENTS) return fail('bad_recipients', `ניתן לשלוח עד ${MAX_RECIPIENTS} נמענים`)
  const badAddr = to.find((e) => !isValidEmail(e))
  if (badAddr) return fail('bad_recipients', `כתובת מייל לא תקינה: ${badAddr}`)
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!text || text.length > MAX_BODY_CHARS) return fail('bad_body', 'תוכן המייל ריק או ארוך מדי')
  const upsell = body.upsell_key === 'jobs' || body.upsell_key === 'training' ? (body.upsell_key as string) : null
  const wantsTest = body.subject_prefix === TEST_SUBJECT_PREFIX
  if (wantsTest && !(to.length === 1 && to[0].toLowerCase() === OREN_EMAIL)) return fail('bad_recipients', 'תחילית בדיקה מותרת רק לשליחה לכתובת של אורן')
  const subject = (wantsTest ? TEST_SUBJECT_PREFIX : '') + receiptSubject(number)
  const save = saveRequest(body, to, deal.client_id)
  if (!('list' in save)) return save

  const { data: conn } = await admin.from('ms_mail_connections').select('*').eq('profile_id', deps.userId).maybeSingle()
  if (!conn?.refresh_token_enc) return fail('not_connected', 'אאוטלוק לא מחובר — יש לחבר אותו בעמוד הפרופיל')
  if (conn.last_error) return fail('reconnect', 'החיבור לאאוטלוק פג — יש לחבר מחדש בעמוד הפרופיל')

  const since = new Date(deps.now().getTime() - 30000).toISOString()
  const { data: recent } = await admin.from('billing_event_emails').select('id').eq('billing_event_id', ev.id).eq('kind', 'receipt').eq('graph_status', 'sent').gte('sent_at', since).limit(1)
  if (recent && recent.length > 0) return fail('too_soon', 'המייל נשלח זה עתה — המתן רגע לפני שליחה נוספת')

  const dl = await admin.storage.from(BUCKET).download(ev.paperless_receipt_pdf_path)
  if (dl.error || !dl.data) return fail('no_pdf', 'לא ניתן לקרוא את קובץ חשבונית המס/קבלה השמור')
  const receiptBytes = new Uint8Array(await dl.data.arrayBuffer())
  if (!isPdf(receiptBytes)) return fail('no_pdf', 'קובץ חשבונית המס/קבלה השמור אינו PDF תקין')

  let access: string
  try {
    const t = await refreshTokens(deps.f, deps.cfg, await decryptText(deps.encKey, conn.refresh_token_enc))
    access = t.access_token
    const patch: Record<string, unknown> = { last_used_at: deps.now().toISOString(), last_error: null }
    if (t.refresh_token) patch.refresh_token_enc = await encryptText(deps.encKey, t.refresh_token)
    await admin.from('ms_mail_connections').update(patch).eq('profile_id', deps.userId)
  } catch (e) {
    if (e instanceof MsError && e.code === 'invalid_grant') {
      await admin.from('ms_mail_connections').update({ last_error: 'invalid_grant' }).eq('profile_id', deps.userId)
      return fail('reconnect', 'החיבור לאאוטלוק פג — יש לחבר מחדש בעמוד הפרופיל')
    }
    return fail('send_failed', 'לא ניתן להתחבר לאאוטלוק כרגע — לא נשלח מייל. נסה שוב בעוד רגע')
  }

  let graphStatus = 'sent'
  let sent = false
  try {
    const r = await sendMail(deps.f, access, {
      subject, html: bodyToHtml(text), to,
      attachments: [{ name: receiptAttachmentName(number), contentType: 'application/pdf', contentBytesB64: bytesToB64(receiptBytes) }],
    })
    sent = r.ok
    if (!r.ok) graphStatus = `failed:${r.status}`
  } catch {
    graphStatus = 'failed:network'
  }
  const logRow = { billing_event_id: ev.id, client_id: deal.client_id, to_emails: to, subject, body: text, upsell_key: upsell, graph_status: graphStatus, sent_at: deps.now().toISOString(), sent_by: deps.userId, kind: 'receipt' }
  const { error: logErr } = await admin.from('billing_event_emails').insert(logRow)
  if (logErr) console.error('billing_event_emails insert failed')
  if (!sent) {
    return fail('send_failed', graphStatus === 'failed:network'
      ? 'לא התקבלה תשובה מאאוטלוק — ייתכן שהמייל לא נשלח. בדוק ב"פריטים שנשלחו" לפני ניסיון נוסף'
      : 'השליחה נכשלה — המייל לא נשלח')
  }
  const card = await saveRecipientsOnCard(admin, deal.client_id, save.list) // Repair 75: only after 202
  return ok({ sent: true, marked: false, logged: !logErr, send_date: jerusalemToday(deps.now()), to, saved_to_client: card.saved, save_warning: card.warning ?? null })
}
