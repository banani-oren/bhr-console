// Repair 55 — attendance-fill (deployed entry). verify_jwt=false: the fill-link token in the POST body is the
// credential (see handler.ts). Wires the service-role client; never logs the request body (the token).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { handle } from './handler.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const todayIL = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ ok: false, code: 'invalid', error: 'הקישור אינו תקין' }, 405)
  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('cf-connecting-ip') || 'unknown'
    const body = await req.json().catch(() => ({}))
    const r = await handle(body, { db, ip, todayIL })
    return json(r.json, r.status)
  } catch (e) {
    console.error('attendance-fill error:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, code: 'validation', error: 'הפעולה נכשלה — נסה שוב' }, 500)
  }
})
