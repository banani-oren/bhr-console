// Repair 75 — a new address typed when sending to a client is saved on the client card (clients.email), after a successful send.
// Pure (no supabase, no DOM, no Deno): the SAME rules run in the three send dialogs and in send-billing-email / send-payment-reminder
// (copied by `npm run sync:edge`). The browser only ASKS (checkbox per new address, ticked by default); the server re-validates
// and writes, only after Graph returned 202. Never removes an address; never touches the Paperless card e-mail.
import { dedupeEmails, isValidEmail, splitEmails } from './billingEmail'

/** Oren's own addresses / domains — never saved on a client card (D5). */
export const NEVER_SAVE_ADDRESSES = ['bananioren@gmail.com']
export const NEVER_SAVE_DOMAINS = ['banani-hr.com', 'recruiters.co.il']

const norm = (e: string) => e.trim().toLowerCase()

/** True when the address is Oren's own (private address or one of his domains, incl. sub-domains). */
export function isOwnAddress(addr: string): boolean {
  const a = norm(addr)
  if (NEVER_SAVE_ADDRESSES.includes(a)) return true
  const domain = a.slice(a.lastIndexOf('@') + 1)
  return NEVER_SAVE_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d))
}

/** May this address be offered / saved on a client card? Valid and not one of Oren's own. */
export const isSavableAddress = (addr: string) => isValidEmail(addr.trim()) && !isOwnAddress(addr)

/** Is the address already in clients.email (case-insensitive, trimmed)? */
export function isOnCard(addr: string, cardEmail: string | null | undefined): boolean {
  const k = norm(addr)
  return splitEmails(cardEmail).some((e) => norm(e) === k)
}

/** The recipients that are NOT on the card ("חדש" chips), in recipient order, de-duplicated. */
export function newRecipients(recipients: string[], cardEmail: string | null | undefined): string[] {
  return dedupeEmails(recipients).filter((r) => !isOnCard(r, cardEmail))
}

/** The new recipients that get a "שמור בכרטיס הלקוח" checkbox (new AND savable). */
export function savableNewRecipients(recipients: string[], cardEmail: string | null | undefined): string[] {
  return newRecipients(recipients, cardEmail).filter(isSavableAddress)
}

/**
 * Appends addresses to clients.email in the existing format: the current text is kept exactly as it is (order, spelling,
 * separators — nothing is ever removed), new addresses are added after it separated by ", ". Addresses already on the card
 * (case-insensitive), invalid ones, Oren's own and duplicates are skipped. Returns the new value and what was added.
 */
export function appendToCardEmail(cardEmail: string | null | undefined, toAdd: string[]): { value: string | null; added: string[] } {
  const current = (cardEmail ?? '').trim()
  const added: string[] = []
  for (const raw of toAdd) {
    const a = raw.trim()
    if (!isSavableAddress(a)) continue
    if (isOnCard(a, current) || added.some((x) => norm(x) === norm(a))) continue
    added.push(a)
  }
  if (added.length === 0) return { value: cardEmail ?? null, added }
  return { value: [current, ...added].filter(Boolean).join(', '), added }
}

/**
 * Server-side filter of the client's "save" request: only addresses that are actually among the recipients of THIS send,
 * valid and savable. (The append itself de-duplicates against the card.)
 */
export function filterSaveRequest(save: unknown, to: string[]): string[] {
  const list = Array.isArray(save) ? save.filter((x): x is string => typeof x === 'string') : []
  const toKeys = new Set(to.map(norm))
  return dedupeEmails(list).filter((a) => toKeys.has(norm(a)) && isSavableAddress(a))
}

export const savedOnCardText = (addrs: string[]) => `נשמר בכרטיס הלקוח: ${addrs.join(', ')}`

// ── server-side write (used by send-billing-email + send-payment-reminder; the DB client is injected) ─────────
/** The minimal slice of a supabase client this needs (the service-role client in the edge functions; a fake in the unit tests). */
type Db = {
  from: (t: 'clients') => {
    select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => PromiseLike<{ data: { id: string; email: string | null } | null; error: unknown }> } }
    update: (p: { email: string | null }) => { eq: (k: string, v: string) => PromiseLike<{ error: unknown }> }
  }
}
/**
 * After a SUCCESSFUL send only: re-reads clients.email and appends the requested addresses (appendToCardEmail). Never throws;
 * a failed write is reported as a warning (the e-mail already went out). Returns the addresses actually added.
 */
export async function saveRecipientsOnCard(admin: Db, clientId: string, addrs: string[]): Promise<{ saved: string[]; warning?: string }> {
  if (addrs.length === 0) return { saved: [] }
  try {
    const { data: c, error } = await admin.from('clients').select('id, email').eq('id', clientId).maybeSingle()
    if (error || !c) return { saved: [], warning: 'המייל נשלח, אך לא ניתן היה לשמור את הכתובת בכרטיס הלקוח' }
    const { value, added } = appendToCardEmail(c.email, addrs)
    if (added.length === 0) return { saved: [] }
    const { error: upErr } = await admin.from('clients').update({ email: value }).eq('id', clientId)
    if (upErr) return { saved: [], warning: 'המייל נשלח, אך לא ניתן היה לשמור את הכתובת בכרטיס הלקוח' }
    return { saved: added }
  } catch {
    return { saved: [], warning: 'המייל נשלח, אך לא ניתן היה לשמור את הכתובת בכרטיס הלקוח' }
  }
}
