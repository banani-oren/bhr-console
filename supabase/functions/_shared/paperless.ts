// Repair 43 — THE Paperless HTTP helper (Deno). Source of truth; copied into each edge function
// that needs it by scripts/sync-edge-shared.mjs (generated copies live in <fn>/lib/paperless.ts).
// Facts: DOCS/PAPERLESS-API.md. Every call is PUT (except test-connection), header X-API-KEY.
// NEVER log or return the API key or `aParams` (may contain a masked key fragment).

export const PAPERLESS_BASE = 'https://api.paperless.tax'

export const MSG_BUSY = 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות'
export const MSG_BAD_KEY = 'מפתח ה-API של פייפרלס לא תקין'

export class PaperlessError extends Error {
  iCode: number | null
  /** HTTP status of the response (null = no response: timeout / network failure → outcome is AMBIGUOUS). */
  status: number | null
  /** Paperless's own Hebrew sMessage (Repair 45). Never aParams. */
  sMessage: string | null
  constructor(iCode: number | null, message: string, status: number | null = null, sMessage: string | null = null) {
    super(message)
    this.iCode = iCode
    this.status = status
    this.sMessage = sMessage
  }
}

/** Hebrew message for a Paperless iCode (5 = rate limit, 1/4 = key problems, anything else generic). */
export function paperlessMessage(iCode: number | null): string {
  if (iCode === 5) return MSG_BUSY
  if (iCode === 1 || iCode === 4) return MSG_BAD_KEY
  return `שגיאה מפייפרלס (קוד ${iCode ?? '?'})`
}

export const MSG_ALLOCATION = 'שגיאת מספר הקצאה — יש לחדש את החיבור לחשבונית ישראל בפייפרלס'

/** Repair 45 — message for the issue flow: 5 busy, 11 allocation number, others carry Paperless's own sMessage (never aParams). */
export function paperlessIssueMessage(e: PaperlessError): string {
  if (e.iCode === 5) return MSG_BUSY
  if (e.iCode === 11) return MSG_ALLOCATION
  if (e.iCode === 1 || e.iCode === 4) return MSG_BAD_KEY
  if (e.iCode == null) return e.message
  return 'שגיאה מפייפרלס (קוד ' + e.iCode + ')' + (e.sMessage ? ': ' + e.sMessage : '')
}

/** A definite Paperless refusal (HTTP 200/400 carrying an iCode): the document was NOT created. Anything else is ambiguous. */
export const isDefiniteRefusal = (e: PaperlessError) => e.iCode != null && (e.status === 400 || e.status === 200)

/** PUT a JSON body to a Paperless endpoint. Throws PaperlessError (Hebrew message, no secrets). */
export async function paperlessPut<T = Record<string, unknown>>(path: string, body: unknown): Promise<T> {
  const key = Deno.env.get('PAPERLESS_API_KEY')
  if (!key) throw new PaperlessError(1, MSG_BAD_KEY)
  let res: Response
  try {
    res = await fetch(PAPERLESS_BASE + path, {
      method: 'PUT',
      headers: { 'X-API-KEY': key, 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    })
  } catch {
    throw new PaperlessError(null, 'לא ניתן להתחבר לפייפרלס כרגע — נסה שוב בעוד כמה דקות')
  }
  const text = await res.text()
  let json: Record<string, unknown> | null = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  if (!res.ok || (json && typeof json.iCode === 'number' && json.iCode !== 0)) {
    const iCode = json && typeof json.iCode === 'number' ? (json.iCode as number) : null
    const sMessage = json && typeof json.sMessage === 'string' ? (json.sMessage as string) : null
    throw new PaperlessError(iCode, paperlessMessage(iCode), res.status, sMessage)
  }
  return (json ?? {}) as T
}

export type PaperlessClient = {
  sID: string
  sNumber?: string
  sBusinessName?: string
  sContactName?: string
  sEmail?: string
  [k: string]: unknown
}

/** All clients of the business in ONE call (`sName: ""` returns everything — verified, Repair 42). */
export async function searchAllClients(): Promise<PaperlessClient[]> {
  const out = await paperlessPut<{ clients?: PaperlessClient[] }>('/api/clients/search', { sName: '' })
  return out.clients ?? []
}
