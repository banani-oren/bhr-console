// Repair 46 — ms-oauth-start: admin JWT → { url } (Microsoft authorize URL for Oren's Outlook). verify_jwt=true.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { startAuth } from './lib/msOauth.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ ok: false, error: 'Missing authorization' }, 401)
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
    const { data: me, error } = await userClient.auth.getUser()
    if (error || !me?.user) return json({ ok: false, error: 'Invalid session' }, 401)
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: prof } = await admin.from('profiles').select('role').eq('id', me.user.id).maybeSingle()
    if (prof?.role !== 'admin') return json({ ok: false, error: 'forbidden' }, 403)
    const r = await startAuth(
      {
        f: fetch, admin,
        cfg: {
          tenant: Deno.env.get('MS_TENANT_ID')!, clientId: Deno.env.get('MS_CLIENT_ID')!, clientSecret: Deno.env.get('MS_CLIENT_SECRET')!,
          redirectUri: `${url}/functions/v1/ms-oauth-callback`,
        },
        encKey: Deno.env.get('TOKEN_ENC_KEY')!, now: () => Date.now(),
      },
      me.user.id,
    )
    return json({ ok: true, ...r })
  } catch (e) {
    console.error('ms-oauth-start fatal:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
