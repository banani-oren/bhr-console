// Repair 69 — paperless-expenses (deployed entry). verify_jwt=true + profiles.role = 'admin' (403 otherwise).
// Wires ONLY the real Paperless helper (documents.search — read-only). Never writes to Paperless, never returns the key.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { PaperlessError, paperlessPut } from './lib/paperless.ts'
import { handle, supabaseStore } from './handler.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    // Repair 70: the monthly run (invoice-mail-search tick) calls this function with the cron secret — acting for the
    // one Microsoft connection's profile (Oren). Anything else still needs an admin JWT.
    const cronHeader = req.headers.get('x-bhr-cron') ?? ''
    if (cronHeader) {
      const secret = Deno.env.get('R70_CRON_SECRET') ?? ''
      let d = cronHeader.length === secret.length ? 0 : 1
      for (let i = 0; i < Math.min(cronHeader.length, secret.length); i++) d |= cronHeader.charCodeAt(i) ^ secret.charCodeAt(i)
      if (secret.length < 32 || d !== 0) return json({ ok: false, error: 'forbidden' }, 403)
      const adminC = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
      const { data: conn } = await adminC.from('ms_mail_connections').select('profile_id').order('connected_at', { ascending: false }).limit(1).maybeSingle()
      if (!conn?.profile_id) return json({ ok: false, code: 'not_connected', error: 'not connected' })
      const cbody = await req.json().catch(() => ({}))
      if (cbody?.action !== 'sync') return json({ ok: false, error: 'forbidden' }, 403)
      const r = await handle(cbody, {
        store: supabaseStore(adminC), search: (b) => paperlessPut('/api/documents/search', b), userId: conn.profile_id, now: () => new Date(),
        errorOf: (e) => (e instanceof PaperlessError ? { message: e.message, iCode: e.iCode } : null),
      })
      return json(r.json, r.status)
    }
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ ok: false, error: 'Missing authorization' }, 401)
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
    const { data: me, error } = await userClient.auth.getUser()
    if (error || !me?.user) return json({ ok: false, error: 'Invalid session' }, 401)
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: prof } = await admin.from('profiles').select('role').eq('id', me.user.id).maybeSingle()
    if (prof?.role !== 'admin') return json({ ok: false, error: 'זמין למנהל המערכת בלבד' }, 403)
    const body = await req.json().catch(() => ({}))
    const r = await handle(body, {
      store: supabaseStore(admin),
      search: (b) => paperlessPut('/api/documents/search', b),
      userId: me.user.id,
      now: () => new Date(),
      errorOf: (e) => (e instanceof PaperlessError ? { message: e.message, iCode: e.iCode } : null),
    })
    return json(r.json, r.status)
  } catch (e) {
    console.error('paperless-expenses fatal:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
