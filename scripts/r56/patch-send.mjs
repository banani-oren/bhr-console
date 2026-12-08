import { patchFile } from './patch.mjs'
const f = 'supabase/functions/send-billing-email/handler.ts'
const fn = `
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
  if (to.length > MAX_RECIPIENTS) return fail('bad_recipients', \`ניתן לשלוח עד \${MAX_RECIPIENTS} נמענים\`)
  const badAddr = to.find((e) => !isValidEmail(e))
  if (badAddr) return fail('bad_recipients', \`כתובת מייל לא תקינה: \${badAddr}\`)
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!text || text.length > MAX_BODY_CHARS) return fail('bad_body', 'תוכן המייל ריק או ארוך מדי')
  const upsell = body.upsell_key === 'jobs' || body.upsell_key === 'training' ? (body.upsell_key as string) : null
  const wantsTest = body.subject_prefix === TEST_SUBJECT_PREFIX
  if (wantsTest && !(to.length === 1 && to[0].toLowerCase() === OREN_EMAIL)) return fail('bad_recipients', 'תחילית בדיקה מותרת רק לשליחה לכתובת של אורן')
  const subject = (wantsTest ? TEST_SUBJECT_PREFIX : '') + receiptSubject(number)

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
    if (!r.ok) graphStatus = \`failed:\${r.status}\`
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
  return ok({ sent: true, marked: false, logged: !logErr, send_date: jerusalemToday(deps.now()), to })
}
`
patchFile(f, [
  [`import { buildBillingEventPatch } from './lib/billingEvents.ts'`,
   `import { buildBillingEventPatch } from './lib/billingEvents.ts'\nimport { receiptAttachmentName, receiptSubject } from './lib/receiptEmail.ts'`],
  [`  const number = String(ev.invoice_number ?? '').trim()\n  if (!number || !ev.paperless_pdf_path)`,
   `  // Repair 56: kind 'receipt' = the thank-you e-mail with the חשבונית מס/קבלה (only the receipt PDF, never touches invoice_sent).\n  if (body.kind === 'receipt') return await handleReceipt(body, deps, ev, deal)\n  const number = String(ev.invoice_number ?? '').trim()\n  if (!number || !ev.paperless_pdf_path)`],
], fn)
patchFile('supabase/functions/send-billing-email/index.ts', [[
  `report_pdf_b64, subject_prefix? }.`,
  `report_pdf_b64, subject_prefix? }.\n// Repair 56: + { kind: 'receipt' } → the thank-you e-mail with the חשבונית מס/קבלה (no report PDF; see handler.ts).`]])
