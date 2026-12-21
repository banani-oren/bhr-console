// Repair 85 (Oren 21/12/2026) — "רק מה שחסר": what is done leaves the התאמת הוצאות screen, what is missing stays. PURE (agorot);
// `npm run test:recon-focus`. Also the supplier-portal list ("פורטלים — N חשבוניות להורדה") and its CSV.
//   done (hidden): ✅ matched to a Paperless document (incl. covered by an approved one-invoice rule) · forwarded and INGESTED by
//     Paperless · "לא דורש חשבונית" / "פרטי" decided by Oren or by a rule he approved (a mere suggestion stays) · a Paperless document
//     settled (paid privately / cash / duplicate) · an entry-check finding dismissed or fixed
//   open (kept): missing · suggested (and every "הצעה: …?") · forwarded but not yet ingested · rejected by Paperless · portal
//     download pending · request drafted (waiting for the supplier) · waiting for Paperless data
import { portalFor } from './supplierContact'

export type ReconView = 'missing' | 'all'
export const DEFAULT_VIEW: ReconView = 'missing'
export type RowMailState = { kind: 'forwarded'; result: string | null } | { kind: 'found' | 'no_document' | 'already' | 'not_found' } | null | undefined
export type DoneWhy = 'documented' | 'decided' | 'ingested'
/** why a movement row is done — null = still open (shown in "רק מה שחסר") */
export function rowDone(x: { status: string }, mail?: RowMailState): DoneWhy | null {
  if (x.status === 'documented') return 'documented'
  if (x.status === 'not_required' || x.status === 'private') return 'decided'
  if (mail && mail.kind === 'forwarded' && mail.result === 'ingested') return 'ingested'
  return null
}
/** a Paperless document: open only while it has no payment and no decision */
export const expenseDone = (x: { status: string }) => x.status !== 'no_payment'
/** an entry-check finding: open only while status = open */
export const findingDone = (x: { status: string }) => x.status !== 'open'

export type FocusCount = { total: number; shown: number; hidden: number }
export function focusCount<T>(rows: T[], done: (r: T) => boolean, view: ReconView): FocusCount {
  const hidden = view === 'missing' ? rows.filter(done).length : 0
  return { total: rows.length, shown: rows.length - hidden, hidden }
}
/** "מוצגים N מתוך M · הוסתרו K שטופלו" */
export const focusLine = (c: FocusCount) => `מוצגים ${c.shown} מתוך ${c.total}${c.hidden ? ` · הוסתרו ${c.hidden} שטופלו` : ''}`
export const applyView = <T,>(rows: T[], done: (r: T) => boolean, view: ReconView) => (view === 'missing' ? rows.filter((r) => !done(r)) : rows)

// ── D: supplier portals ─────────────────────────────────────────────────────────
export type PortalContact = { supplier_key: string; supplier_name?: string | null; channel: string; url?: string | null; steps?: string[] | null }
export type PortalInfo = { name: string; url: string; steps: string[] }
/** the portal of a charge: a saved supplier contact with channel 'portal', else the built-in portal list by the description */
export function portalOf(m: { merchant_norm: string; description: string }, contacts: Map<string, PortalContact>): PortalInfo | null {
  const c = contacts.get(m.merchant_norm)
  if (c && c.channel === 'portal' && c.url) return { name: c.supplier_name || m.description.trim(), url: c.url, steps: c.steps ?? [] }
  if (c && c.channel === 'email') return null // the supplier answers by mail — not a portal
  const p = portalFor(`${m.description} ${m.merchant_norm}`)
  return p ? { name: p.name, url: p.url, steps: p.steps } : null
}
export type PortalCharge = { id: string; date: string; amount: number; card: string; description: string }
export type PortalGroup = { key: string; name: string; url: string; steps: string[]; charges: PortalCharge[]; total: number }
/** "פורטלים — N חשבוניות להורדה": the open missing charges whose supplier has a portal, minus those marked "הורדתי והעברתי" */
export function portalGroups(rows: { m: { id: string; txn_date: string; amount: number; source: string; account_ref: string; merchant_norm: string; description: string }; status: string; flags: { decision: string }[] }[], contacts: Map<string, PortalContact>): PortalGroup[] {
  const out = new Map<string, PortalGroup>()
  for (const x of rows) {
    if (x.status !== 'missing' && x.status !== 'pending_source') continue
    if (x.flags.some((f) => f.decision === 'portal_downloaded')) continue
    const p = portalOf(x.m, contacts)
    if (!p) continue
    const key = p.url
    const g = out.get(key) ?? { key, name: p.name, url: p.url, steps: p.steps, charges: [], total: 0 }
    g.charges.push({ id: x.m.id, date: x.m.txn_date, amount: x.m.amount, card: x.m.source === 'bank' ? 'בנק' : x.m.account_ref, description: x.m.description.trim() })
    g.total += x.m.amount
    out.set(key, g)
  }
  for (const g of out.values()) g.charges.sort((a, b) => a.date.localeCompare(b.date))
  return [...out.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
}
const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
const shekels = (ag: number) => `${ag < 0 ? '-' : ''}${Math.floor(Math.abs(ag) / 100)}.${String(Math.abs(ag) % 100).padStart(2, '0')}`
/** CSV (UTF-8 BOM, Excel opens Hebrew correctly): ספק · קישור · תאריך · סכום · כרטיס · תיאור — one line per charge */
export function portalCsv(groups: PortalGroup[]): string {
  const head = ['ספק', 'קישור', 'תאריך', 'סכום', 'כרטיס (4 ספרות) / בנק', 'תיאור בדף החיוב']
  const lines = groups.flatMap((g) => g.charges.map((c) => [g.name, g.url, `${c.date.slice(8, 10)}/${c.date.slice(5, 7)}/${c.date.slice(0, 4)}`, shekels(c.amount), c.card, c.description].map(csvCell).join(',')))
  return '\ufeff' + [head.join(','), ...lines].join('\r\n') + '\r\n'
}
