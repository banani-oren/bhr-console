// Repair 46 — AES-GCM helpers for the Outlook refresh token and the OAuth `state`. Key = edge secret TOKEN_ENC_KEY
// (32 random bytes, base64). Nothing here ever logs or returns a key or a plaintext token.
const enc = new TextEncoder()
const dec = new TextDecoder()

export const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export const toB64Url = (b: Uint8Array) => toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const fromB64Url = (s: string) => fromB64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))

async function key(keyB64: string): Promise<CryptoKey> {
  const raw = fromB64(keyB64)
  if (raw.length !== 32) throw new Error('TOKEN_ENC_KEY must be 32 bytes')
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** → base64( iv(12) | ciphertext+tag ) */
export async function encryptText(keyB64: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(keyB64), enc.encode(plain)))
  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv, 0)
  out.set(ct, iv.length)
  return toB64(out)
}

export async function decryptText(keyB64: string, token: string): Promise<string> {
  const raw = fromB64(token)
  const iv = raw.slice(0, 12)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await key(keyB64), raw.slice(12))
  return dec.decode(pt)
}

// ── OAuth state: encrypted + authenticated JSON { pid, cv (PKCE verifier), n (nonce), exp } — short-lived ──
export type OAuthState = { pid: string; cv: string; n: string; exp: number }
export const STATE_TTL_MS = 10 * 60 * 1000

export async function makeState(keyB64: string, profileId: string, verifier: string, nowMs: number): Promise<string> {
  const s: OAuthState = { pid: profileId, cv: verifier, n: toB64Url(crypto.getRandomValues(new Uint8Array(12))), exp: nowMs + STATE_TTL_MS }
  return toB64Url(enc.encode(await encryptText(keyB64, JSON.stringify(s))))
}

/** null when tampered, malformed or expired. */
export async function readState(keyB64: string, state: string | null, nowMs: number): Promise<OAuthState | null> {
  if (!state || state.length > 2000) return null
  try {
    const s = JSON.parse(await decryptText(keyB64, dec.decode(fromB64Url(state)))) as OAuthState
    if (!s?.pid || !s.cv || typeof s.exp !== 'number' || nowMs > s.exp) return null
    return s
  } catch {
    return null
  }
}
