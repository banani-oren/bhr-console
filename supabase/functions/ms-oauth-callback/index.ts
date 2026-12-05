// Repair 46 — ms-oauth-callback: PUBLIC endpoint (verify_jwt=false) — Microsoft redirects the browser here.
// The encrypted, short-lived `state` (profile id + PKCE verifier + nonce) is validated instead of a JWT.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { APP_PROFILE_URL, handleCallback } from './lib/msOauth.ts'

Deno.serve(async (req) => {
  let location = `${APP_PROFILE_URL}?outlook=error&reason=server`
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    location = await handleCallback(
      {
        f: fetch, admin: createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!),
        cfg: {
          tenant: Deno.env.get('MS_TENANT_ID')!, clientId: Deno.env.get('MS_CLIENT_ID')!, clientSecret: Deno.env.get('MS_CLIENT_SECRET')!,
          redirectUri: `${url}/functions/v1/ms-oauth-callback`,
        },
        encKey: Deno.env.get('TOKEN_ENC_KEY')!, now: () => Date.now(),
      },
      new URL(req.url).searchParams,
    )
  } catch (e) {
    console.error('ms-oauth-callback fatal:', e instanceof Error ? e.message : 'unknown')
  }
  return new Response(null, { status: 302, headers: { Location: location } })
})
