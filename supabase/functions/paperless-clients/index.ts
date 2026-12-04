// Repair 43 — paperless-clients: refresh the local cache of Paperless clients (read-only against Paperless).
// POST { action: 'sync' } → { ok: true, count, synced_at } | { ok: false, error, iCode }
// Auth: verify_jwt=true + caller's profiles.role must be admin or administration.
// Writes ONLY public.paperless_clients (service role). Never writes to Paperless, never returns the API key.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { PaperlessError, searchAllClients } from './lib/paperless.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ ok: false, error: 'Missing authorization' }, 401)

    const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } })
    const { data: me, error: meErr } = await userClient.auth.getUser()
    if (meErr || !me?.user) return json({ ok: false, error: 'Invalid session' }, 401)
    const admin = createClient(url, serviceKey)
    const { data: p } = await admin.from('profiles').select('role').eq('id', me.user.id).maybeSingle()
    if (!p || (p.role !== 'admin' && p.role !== 'administration')) return json({ ok: false, error: 'Forbidden' }, 403)

    const body = await req.json().catch(() => ({}))
    if (body?.action !== 'sync') return json({ ok: false, error: 'Unknown action' }, 400)

    let clients
    try {
      clients = await searchAllClients()
    } catch (e) {
      if (e instanceof PaperlessError) return json({ ok: false, error: e.message, iCode: e.iCode })
      throw e
    }
    // Safety: an empty answer must never wipe the cache.
    if (clients.length === 0) return json({ ok: false, error: 'פייפרלס החזירה רשימה ריקה — המטמון לא עודכן' })

    const synced_at = new Date().toISOString()
    const rows = clients.map((c) => ({
      sid: c.sID,
      name: c.sBusinessName ?? c.sContactName ?? null,
      tax_digits: String(c.sNumber ?? '').replace(/\D/g, '') || null,
      email: c.sEmail ?? null,
      raw: c,
      synced_at,
    }))
    const { error: upErr } = await admin.from('paperless_clients').upsert(rows, { onConflict: 'sid' })
    if (upErr) throw upErr
    const { error: delErr } = await admin.from('paperless_clients').delete().lt('synced_at', synced_at)
    if (delErr) throw delErr
    return json({ ok: true, count: rows.length, synced_at })
  } catch (e) {
    console.error('paperless-clients error:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
