// Repair 46 — Microsoft identity platform + Graph calls for Oren's mailbox (delegated, Mail.Send). `f` is injected
// (real: fetch; QA harness: a mock Graph) so the same code is testable without Microsoft. Never logs a token or the client secret.
import { toB64Url } from './tokenCrypto.ts'

export const OREN_UPN = 'oren@banani-hr.com'
export const SCOPE = 'offline_access Mail.Send User.Read'
export type MsCfg = { tenant: string; clientId: string; clientSecret: string; redirectUri: string }
export type Fetch = typeof fetch

export class MsError extends Error {
  constructor(public code: string, public status: number) {
    super(code)
  }
}

export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = toB64Url(crypto.getRandomValues(new Uint8Array(48)))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  return { verifier, challenge: toB64Url(digest) }
}

export function authorizeUrl(cfg: MsCfg, state: string, challenge: string): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: 'code',
    redirect_uri: cfg.redirectUri,
    response_mode: 'query',
    scope: SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
    login_hint: OREN_UPN,
  })
  return `https://login.microsoftonline.com/${cfg.tenant}/oauth2/v2.0/authorize?${q.toString()}`
}

export type Tokens = { access_token: string; refresh_token: string }

async function tokenCall(f: Fetch, cfg: MsCfg, params: Record<string, string>): Promise<Tokens> {
  const body = new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, scope: SCOPE, ...params })
  const res = await f(`https://login.microsoftonline.com/${cfg.tenant}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string }
  if (!res.ok || !j.access_token) throw new MsError(j.error === 'invalid_grant' ? 'invalid_grant' : 'token_error', res.status)
  return { access_token: j.access_token, refresh_token: j.refresh_token ?? '' }
}

export const exchangeCode = (f: Fetch, cfg: MsCfg, code: string, verifier: string) =>
  tokenCall(f, cfg, { grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri, code_verifier: verifier })

export const refreshTokens = (f: Fetch, cfg: MsCfg, refreshToken: string) =>
  tokenCall(f, cfg, { grant_type: 'refresh_token', refresh_token: refreshToken })

export async function getMe(f: Fetch, accessToken: string): Promise<{ upn: string | null; mail: string | null }> {
  const res = await f('https://graph.microsoft.com/v1.0/me?$select=userPrincipalName,mail', { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!res.ok) throw new MsError('me_failed', res.status)
  const j = (await res.json()) as { userPrincipalName?: string; mail?: string }
  return { upn: j.userPrincipalName ?? null, mail: j.mail ?? null }
}

/** The mailbox must be Oren's: the UPN (or, when the UPN is a tenant alias, the primary mail) equals oren@banani-hr.com. */
export const isOrenAccount = (me: { upn: string | null; mail: string | null }) =>
  [me.upn, me.mail].some((x) => (x ?? '').trim().toLowerCase() === OREN_UPN)

export type GraphMessage = {
  subject: string
  html: string
  to: string[]
  attachments: { name: string; contentType: string; contentBytesB64: string }[]
}

/** POST /me/sendMail (saveToSentItems:true). Graph answers 202 with an empty body on success. */
export async function sendMail(f: Fetch, accessToken: string, m: GraphMessage): Promise<{ ok: boolean; status: number }> {
  const res = await f('https://graph.microsoft.com/v1.0/me/sendMail', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject: m.subject,
        body: { contentType: 'HTML', content: m.html },
        toRecipients: m.to.map((address) => ({ emailAddress: { address } })),
        attachments: m.attachments.map((a) => ({
          '@odata.type': '#microsoft.graph.fileAttachment',
          name: a.name,
          contentType: a.contentType,
          contentBytes: a.contentBytesB64,
        })),
      },
      saveToSentItems: true,
    }),
  })
  return { ok: res.status === 202 || res.status === 200, status: res.status }
}
