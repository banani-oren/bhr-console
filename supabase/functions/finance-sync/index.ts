// Repair 68 — finance-sync (deployed entry). POST { action?: 'sync' | 'status' }. verify_jwt=true + profiles.role = 'admin'
// (403 otherwise). Wires ONLY the real fetch (Microsoft Graph, GET requests only) and the real xlsx reader.
import { createClient } from 'npm:@supabase/supabase-js@2'
import * as XLSX from 'npm:xlsx@0.18.5'
import { handle, supabaseStore } from './handler.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const sheetsOf = (bytes: Uint8Array) => {
  const wb = XLSX.read(bytes, { type: 'array', raw: true })
  return wb.SheetNames.map((name: string) => ({ name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null }) as unknown[][] }))
}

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
    if (prof?.role !== 'admin') return json({ ok: false, error: 'הסנכרון זמין למנהל המערכת בלבד' }, 403)
    const body = await req.json().catch(() => ({}))
    const r = await handle(body, {
      store: supabaseStore(admin), f: fetch, userId: me.user.id, now: () => new Date(), encKey: Deno.env.get('TOKEN_ENC_KEY')!, sheetsOf,
      cfg: { tenant: Deno.env.get('MS_TENANT_ID')!, clientId: Deno.env.get('MS_CLIENT_ID')!, clientSecret: Deno.env.get('MS_CLIENT_SECRET')!, redirectUri: `${url}/functions/v1/ms-oauth-callback` },
    })
    return json(r.json, r.status)
  } catch (e) {
    console.error('finance-sync fatal:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
