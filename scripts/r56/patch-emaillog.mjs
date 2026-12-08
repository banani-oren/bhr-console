import { patchFile } from './patch.mjs'
patchFile('src/lib/emailLog.ts', [
  [`// ⚠ kind: 'invoice' = the Repair 46 "שלח ללקוח" e-mail, 'reminder' = a Repair 50 payment reminder. The 60-day upsell rule
// and "נשלח כבר ב־…" count ONLY kind='invoice' rows (a reminder never carries an upsell — also enforced by a CHECK).`,
   `// ⚠ kind: 'invoice' = the Repair 46 "שלח ללקוח" e-mail, 'reminder' = a Repair 50 payment reminder, 'receipt' = the Repair 56
// thank-you e-mail with the חשבונית מס/קבלה. The 60-day upsell rule counts kind IN ('invoice','receipt') (Repair 56 — an upsell
// in either e-mail counts); reminders never carry an upsell (CHECK) and never count. "נשלח כבר ב־…" is per kind.`],
  [`/** The last e-mail with an upsell that went to this client — invoice e-mails only. */
export async function fetchLastUpsell(sb: Sb, clientId: string): Promise<{ key: UpsellKey; sentAt: string } | null> {
  const { data } = await sb.from('billing_event_emails').select('upsell_key, sent_at')
    .eq('client_id', clientId).eq('kind', 'invoice')`,
   `/** The last e-mail with an upsell that went to this client — invoice AND receipt e-mails (Repair 56); never reminders. */
export async function fetchLastUpsell(sb: Sb, clientId: string): Promise<{ key: UpsellKey; sentAt: string } | null> {
  const { data } = await sb.from('billing_event_emails').select('upsell_key, sent_at')
    .eq('client_id', clientId).in('kind', ['invoice', 'receipt'])`],
], `
/** Repair 56 — when the receipt e-mail of this event last went out ("נשלח ללקוח ב-dd/MM/yyyy" of the receipt). */
export async function fetchLastReceiptSend(sb: Sb, eventId: string): Promise<string | null> {
  const { data } = await sb.from('billing_event_emails').select('sent_at')
    .eq('billing_event_id', eventId).eq('kind', 'receipt').eq('graph_status', 'sent').order('sent_at', { ascending: false }).limit(1)
  return data && data[0] ? (data[0].sent_at as string) : null
}

/** Repair 56 — last sent receipt e-mail per billing event (one select; the table is small). */
export async function fetchReceiptSends(sb: Sb): Promise<Map<string, string>> {
  const { data, error } = await sb.from('billing_event_emails').select('billing_event_id, sent_at')
    .eq('kind', 'receipt').eq('graph_status', 'sent').order('sent_at', { ascending: false }).limit(5000)
  if (error) throw error
  const m = new Map<string, string>()
  for (const r of (data ?? []) as { billing_event_id: string | null; sent_at: string }[]) {
    if (r.billing_event_id && !m.has(r.billing_event_id)) m.set(r.billing_event_id, r.sent_at)
  }
  return m
}

/** dd/MM/yyyy (Asia/Jerusalem) of a timestamp. */
export function jerusalemDmy(iso: string): string {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
  return \`\${d.slice(8, 10)}/\${d.slice(5, 7)}/\${d.slice(0, 4)}\`
}
`)
