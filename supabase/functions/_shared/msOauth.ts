// Repair 46 — the two halves of connecting Oren's Outlook (authorization-code flow + PKCE, delegated).
// Pure with respect to the runtime (Deps injected) so scripts/r46/harness.mjs can run it against a MOCK Microsoft.
import { encryptText, makeState, readState } from './tokenCrypto.ts'
import { OREN_UPN, authorizeUrl, exchangeCode, getMe, isOrenAccount, pkcePair, type Fetch, type MsCfg } from './msGraph.ts'

// deno-lint-ignore no-explicit-any
type Sb = any
export type OauthDeps = { f: Fetch; admin: Sb; cfg: MsCfg; encKey: string; now: () => number }

export const APP_PROFILE_URL = 'https://app.banani-hr.com/profile'

/** Step 1 — the caller (an admin, verified by the entry point) gets the Microsoft authorize URL. */
export async function startAuth(deps: OauthDeps, profileId: string): Promise<{ url: string }> {
  const { verifier, challenge } = await pkcePair()
  const state = await makeState(deps.encKey, profileId, verifier, deps.now())
  return { url: authorizeUrl(deps.cfg, state, challenge) }
}

const back = (reason: string | null) => (reason ? `${APP_PROFILE_URL}?outlook=error&reason=${encodeURIComponent(reason)}` : `${APP_PROFILE_URL}?outlook=connected`)

/** Step 2 — Microsoft redirects the browser here (public endpoint: the encrypted `state` is the authentication). Returns the Location. */
export async function handleCallback(deps: OauthDeps, q: URLSearchParams): Promise<string> {
  const st = await readState(deps.encKey, q.get('state'), deps.now())
  if (!st) return back('state')
  if (q.get('error')) return back('denied')
  const code = q.get('code')
  if (!code) return back('code')

  const { data: prof } = await deps.admin.from('profiles').select('id, role').eq('id', st.pid).maybeSingle()
  if (!prof || prof.role !== 'admin') return back('forbidden')

  let tokens
  try {
    tokens = await exchangeCode(deps.f, deps.cfg, code, st.cv)
  } catch {
    return back('token')
  }
  if (!tokens.refresh_token) return back('no_refresh')

  let me
  try {
    me = await getMe(deps.f, tokens.access_token)
  } catch {
    return back('me')
  }
  // Only Oren's own mailbox may be connected — anything else is refused and NOTHING is stored.
  if (!isOrenAccount(me)) return back('wrong_account')

  const { error } = await deps.admin.from('ms_mail_connections').upsert({
    profile_id: st.pid,
    ms_upn: me.upn ?? OREN_UPN,
    refresh_token_enc: await encryptText(deps.encKey, tokens.refresh_token),
    connected_at: new Date(deps.now()).toISOString(),
    last_used_at: null,
    last_error: null,
    // Repair 68: what Microsoft granted (the code exchange asks for SCOPE incl. Files.Read.All) — /cashflow reads it
    granted_scopes: tokens.scope || null,
  })
  return error ? back('store') : back(null)
}
