// Repair 50 — send-payment-reminder: e-mails ONE payment reminder per client (covering the chosen late invoices) from OREN'S
// Outlook mailbox (Microsoft Graph, delegated Mail.Send), attaching each invoice's stored חשבון עסקה PDF, and logs it.
// Admin only (checked by the entry point). Dependency-injected like send-billing-email: scripts/r50 runs this exact code against
// a MOCK Graph; no environment flag swaps the mock in production. The console never sends on its own — only on Oren's click.
//
// The client supplies ONLY: client_id, event_ids, recipients, the (edited) body, the level. Everything else — eligibility,
// subject, attachment names, the PDFs — is re-derived server-side. A reminder NEVER touches invoice_sent / invoice_send_date /
// status / any money field: the only write is the log rows in billing_event_emails (kind='reminder').
import { bodyToHtml, dedupeEmails, isValidEmail, MAX_BODY_CHARS, MAX_RECIPIENTS } from './lib/billingEmail.ts'
import {
  isReminderEligible, MAX_REMINDER_ATTACHMENT_BYTES, MAX_REMINDER_EVENTS, orderInvoices, REMINDER_DOUBLE_CLICK_MS, reminderAttachmentName,
  reminderSubject, type ReminderLevel,
} from './lib/reminderEmail.ts'
import { filterSaveRequest, saveRecipientsOnCard } from './lib/clientRecipients.ts'
import { decryptText, encryptText } from './lib/tokenCrypto.ts'
import { MsError, refreshTokens, sendMail, type Fetch, type MsCfg } from './lib/msGraph.ts'

// deno-lint-ignore no-explicit-any
type Sb = any
export type Deps = { admin: Sb; f: Fetch; cfg: MsCfg; encKey: string; now: () => Date; userId: string }
export type HandlerResult = { status: number; json: Record<string, unknown> }

const BUCKET = 'paperless-invoices'
const UUID = /^[0-9a-f-]{36}$/i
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

export async function handle(body: Record<string, unknown>, deps: Deps): Promise<HandlerResult> {
  const { admin } = deps

  // ── request shape ──────────────────────────────────────────────────────────
  const clientId = body.client_id
  if (typeof clientId !== 'string' || !UUID.test(clientId)) return fail('bad_request', 'מזהה לקוח חסר')
  const rawIds = Array.isArray(body.event_ids) ? body.event_ids.filter((x): x is string => typeof x === 'string') : []
  const eventIds = [...new Set(rawIds)]
  if (eventIds.length === 0) return fail('bad_request', 'יש לבחור לפחות חשבון אחד')
  if (eventIds.some((i) => !UUID.test(i))) return fail('bad_request', 'מזהה חשבון לא תקין')
  if (eventIds.length > MAX_REMINDER_EVENTS) return fail('bad_request', `ניתן לכלול עד ${MAX_REMINDER_EVENTS} חשבונות בתזכורת אחת`)
  const level = body.level === 1 || body.level === 2 ? (body.level as ReminderLevel) : null
  if (!level) return fail('bad_level', 'נוסח התזכורת חייב להיות 1 או 2')

  const rawTo = Array.isArray(body.to) ? body.to.filter((x): x is string => typeof x === 'string') : []
  const to = dedupeEmails(rawTo)
  if (to.length === 0) return fail('bad_recipients', 'יש להזין לפחות נמען אחד')
  if (to.length > MAX_RECIPIENTS) return fail('bad_recipients', `ניתן לשלוח עד ${MAX_RECIPIENTS} נמענים`)
  const badAddr = to.find((e) => !isValidEmail(e))
  if (badAddr) return fail('bad_recipients', `כתובת מייל לא תקינה: ${badAddr}`)
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!text || text.length > MAX_BODY_CHARS) return fail('bad_body', 'תוכן המייל ריק או ארוך מדי')

  // ── the events + their deals, re-read from the DB ──────────────────────────
  const { data: client } = await admin.from('clients').select('id').eq('id', clientId).maybeSingle()
  if (!client) return fail('not_found', 'הלקוח לא נמצא')
  const { data: evs } = await admin.from('billing_events').select('*').in('id', eventIds)
  if (!evs || evs.length !== eventIds.length) return fail('not_found', 'אחד החשבונות לא נמצא')
  const dealIds = [...new Set(evs.map((e: { transaction_id: string }) => e.transaction_id))]
  const { data: deals } = await admin.from('transactions').select('id, client_id').in('id', dealIds)
  const clientOfDeal = new Map((deals ?? []).map((d: { id: string; client_id: string | null }) => [d.id, d.client_id]))
  if (evs.some((e: { transaction_id: string }) => clientOfDeal.get(e.transaction_id) !== clientId)) {
    return fail('wrong_client', 'אחד החשבונות אינו שייך ללקוח שנבחר')
  }
  const today = jerusalemToday(deps.now())
  for (const e of evs) {
    if (e.status === 'paid' || e.payment_date || String(e.receipt_number ?? '').trim()) return fail('not_eligible', `חשבון עסקה ${e.invoice_number ?? ''} כבר שולם — לא ניתן לשלוח עליו תזכורת`.replace('  ', ' '))
    if (e.status === 'cancelled') return fail('not_eligible', 'אחד החשבונות בוטל — לא ניתן לשלוח עליו תזכורת')
    if (!isReminderEligible(e, today)) return fail('not_eligible', `חשבון עסקה ${e.invoice_number ?? ''} אינו זכאי לתזכורת (נדרשים 3 ימי עסקים אחרי מועד התשלום)`.replace('  ', ' '))
  }
  const ordered = orderInvoices(evs.map((e: Record<string, unknown>) => ({ ...e, invoice_number: String(e.invoice_number).trim(), due_date: (e.due_date as string | null) ?? null }))) as Array<Record<string, unknown> & { id: string; invoice_number: string; paperless_pdf_path: string | null }>
  const subject = reminderSubject(ordered.map((e) => e.invoice_number))
  // Repair 75: "save on the client card" — the card is the reminder's client (already checked against every event); a different
  // save_client_id is refused before anything is sent. Written only after Graph returned 202.
  let saveList: string[] = []
  if (Array.isArray(body.save_to_client) && body.save_to_client.length > 0) {
    if (body.save_client_id !== undefined && body.save_client_id !== clientId) return fail('wrong_client', 'הכתובת לשמירה אינה שייכת ללקוח של התזכורת — לא נשלח מייל')
    saveList = filterSaveRequest(body.save_to_client, to)
  }

  // ── the connection ─────────────────────────────────────────────────────────
  const { data: conn } = await admin.from('ms_mail_connections').select('*').eq('profile_id', deps.userId).maybeSingle()
  if (!conn?.refresh_token_enc) return fail('not_connected', 'אאוטלוק לא מחובר — יש לחבר אותו בעמוד הפרופיל')
  if (conn.last_error) return fail('reconnect', 'החיבור לאאוטלוק פג — יש לחבר מחדש בעמוד הפרופיל')

  // double-click guard, per client (a deliberate second reminder is allowed after a moment)
  const since = new Date(deps.now().getTime() - REMINDER_DOUBLE_CLICK_MS).toISOString()
  const { data: recent } = await admin.from('billing_event_emails').select('id').eq('client_id', clientId).eq('kind', 'reminder').eq('graph_status', 'sent').gte('sent_at', since).limit(1)
  if (recent && recent.length > 0) return fail('too_soon', 'תזכורת נשלחה ללקוח זה עתה — המתן רגע לפני שליחה נוספת')

  // ── the stored PDFs (an invoice with no stored PDF is mentioned in the body but not attached) ──
  const attachments: { name: string; contentType: string; contentBytesB64: string }[] = []
  let total = 0
  for (const e of ordered) {
    const path = String(e.paperless_pdf_path ?? '').trim()
    if (!path) continue
    const dl = await admin.storage.from(BUCKET).download(path)
    if (dl.error || !dl.data) return fail('no_pdf', `לא ניתן לקרוא את קובץ חשבון עסקה ${e.invoice_number}`)
    const bytes = new Uint8Array(await dl.data.arrayBuffer())
    if (!isPdf(bytes)) return fail('no_pdf', `קובץ חשבון עסקה ${e.invoice_number} השמור אינו PDF תקין`)
    total += bytes.length
    attachments.push({ name: reminderAttachmentName(e.invoice_number), contentType: 'application/pdf', contentBytesB64: bytesToB64(bytes) })
  }
  if (total > MAX_REMINDER_ATTACHMENT_BYTES) {
    return fail('too_large', 'גודל הקבצים המצורפים גדול מדי (מעל 2MB) — בטל סימון של חלק מהחשבונות ושלח אותם בתזכורת נפרדת')
  }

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
    const r = await sendMail(deps.f, access, { subject, html: bodyToHtml(text), to, attachments })
    sent = r.ok
    if (!r.ok) graphStatus = `failed:${r.status}`
  } catch {
    graphStatus = 'failed:network'
  }

  // one log row per included invoice (also for a failed send). Nothing else is written — no invoice_sent, no status.
  const sentAt = deps.now().toISOString()
  const rows = ordered.map((e) => ({
    billing_event_id: e.id, client_id: clientId, to_emails: to, subject, body: text, upsell_key: null, graph_status: graphStatus,
    sent_at: sentAt, sent_by: deps.userId, kind: 'reminder', reminder_level: level,
  }))
  const { error: logErr } = await admin.from('billing_event_emails').insert(rows)
  if (logErr) console.error('billing_event_emails insert failed')

  if (!sent) {
    return fail('send_failed', graphStatus === 'failed:network'
      ? 'לא התקבלה תשובה מאאוטלוק — ייתכן שהמייל לא נשלח. בדוק ב"פריטים שנשלחו" לפני ניסיון נוסף'
      : 'השליחה נכשלה — התזכורת לא נשלחה')
  }
  const card = await saveRecipientsOnCard(admin, clientId, saveList)
  return ok({ sent: true, logged: !logErr, count: ordered.length, attached: attachments.length, to, saved_to_client: card.saved, save_warning: card.warning ?? null })
}
