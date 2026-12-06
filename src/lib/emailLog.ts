// Repair 50 — reads of public.billing_event_emails (admin SELECT) shared by the send dialogs, the drill/row lines and QA.
// Every function takes the Supabase client as a parameter (no import of the browser singleton) so the SAME query text runs
// in the app and in scripts/r50 against a real admin session.
//
// ⚠ kind: 'invoice' = the Repair 46 "שלח ללקוח" e-mail, 'reminder' = a Repair 50 payment reminder. The 60-day upsell rule
// and "נשלח כבר ב־…" count ONLY kind='invoice' rows (a reminder never carries an upsell — also enforced by a CHECK).
import type { UpsellKey } from '@/lib/billingEmail'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = any

export type ReminderStat = { count: number; last: string | null }

/** The last e-mail with an upsell that went to this client — invoice e-mails only. */
export async function fetchLastUpsell(sb: Sb, clientId: string): Promise<{ key: UpsellKey; sentAt: string } | null> {
  const { data } = await sb.from('billing_event_emails').select('upsell_key, sent_at')
    .eq('client_id', clientId).eq('kind', 'invoice').eq('graph_status', 'sent').not('upsell_key', 'is', null)
    .order('sent_at', { ascending: false }).limit(1)
  return data && data[0] ? { key: data[0].upsell_key as UpsellKey, sentAt: data[0].sent_at as string } : null
}

/** When the invoice e-mail of this event last went out ("נשלח כבר ב־…") — invoice e-mails only. */
export async function fetchLastInvoiceSend(sb: Sb, eventId: string): Promise<string | null> {
  const { data } = await sb.from('billing_event_emails').select('sent_at')
    .eq('billing_event_id', eventId).eq('kind', 'invoice').eq('graph_status', 'sent').order('sent_at', { ascending: false }).limit(1)
  return data && data[0] ? (data[0].sent_at as string) : null
}

/** Sent reminders per billing event: how many and when the last one went out. One select (the table is small). */
export async function fetchReminderStats(sb: Sb): Promise<Map<string, ReminderStat>> {
  const { data, error } = await sb.from('billing_event_emails').select('billing_event_id, sent_at')
    .eq('kind', 'reminder').eq('graph_status', 'sent').order('sent_at', { ascending: false }).limit(5000)
  if (error) throw error
  const m = new Map<string, ReminderStat>()
  for (const r of (data ?? []) as { billing_event_id: string | null; sent_at: string }[]) {
    if (!r.billing_event_id) continue
    const s = m.get(r.billing_event_id)
    if (s) s.count += 1
    else m.set(r.billing_event_id, { count: 1, last: r.sent_at })
  }
  return m
}

/** "תזכורת אחרונה: dd/MM/yyyy (n)" — the Jerusalem date of the last reminder. */
export function lastReminderText(s: ReminderStat | undefined | null): string {
  if (!s || s.count <= 0 || !s.last) return 'לא נשלחה תזכורת'
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(s.last))
  return `תזכורת אחרונה: ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} (${s.count})`
}
