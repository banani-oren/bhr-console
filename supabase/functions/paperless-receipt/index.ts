// Repair 56 — paperless-receipt (deployed entry). POST { action: preview|issue|reconcile|fetch_pdf|release, event_id, payments?, ... }
// Auth: verify_jwt=true + profiles.role = 'admin' (403 otherwise). All logic lives in handler.ts (testable with a mock
// Paperless injected by the QA harness); THIS file wires only the REAL Paperless HTTP helper — the PAPERLESS_API_KEY
// secret is read inside paperlessPut and never appears in a response or log.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { paperlessPut } from './lib/paperless.ts'
import { handle } from './handler.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

async function download(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!res.ok) throw new Error('download failed')
  return new Uint8Array(await res.arrayBuffer())
}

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

    const body = await req.json().catch(() => ({}))
    const r = await handle(body, me.user.id, { userClient, admin, put: paperlessPut, download, now: () => new Date() })
    return json(r.json, r.status)
  } catch (e) {
    console.error('paperless-receipt fatal:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
