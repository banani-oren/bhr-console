// Repair 81 — entry-checks (deployed entry). verify_jwt=true; manual = admin JWT (403 otherwise); cron = header x-bhr-cron
// = R70_CRON_SECRET (constant-time), action 'tick' only. Reads only the console's own tables; Paperless is never called.
// The weekly digest goes through Resend (RESEND_API_KEY, from noreply@banani-hr.com) to oren@banani-hr.com only.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { DIGEST_TO, handle } from './handler.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

async function sendMail(m: { to: string; subject: string; html: string }): Promise<{ ok: boolean; error?: string }> {
  if (m.to !== DIGEST_TO) return { ok: false, error: 'recipient' }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY') ?? ''}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'BHR Console <noreply@banani-hr.com>', to: m.to, subject: m.subject, html: m.html }),
      signal: AbortSignal.timeout(20000),
    })
    if (!res.ok) return { ok: false, error: `resend ${res.status}` }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'network' }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const cronHeader = req.headers.get('x-bhr-cron') ?? ''
    if (cronHeader) {
      const secret = Deno.env.get('R70_CRON_SECRET') ?? ''
      let d = cronHeader.length === secret.length ? 0 : 1
      for (let i = 0; i < Math.min(cronHeader.length, secret.length); i++) d |= cronHeader.charCodeAt(i) ^ secret.charCodeAt(i)
      if (secret.length < 32 || d !== 0) return json({ ok: false, error: 'forbidden' }, 403)
      const body = await req.json().catch(() => ({}))
      const r = await handle(body, { db: admin, now: () => new Date(), sendMail, userId: null, cron: true })
      return json(r.json, r.status)
    }
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ ok: false, error: 'Missing authorization' }, 401)
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
    const { data: me, error } = await userClient.auth.getUser()
    if (error || !me?.user) return json({ ok: false, error: 'Invalid session' }, 401)
    const { data: prof } = await admin.from('profiles').select('role, status').eq('id', me.user.id).maybeSingle()
    if (prof?.role !== 'admin' || prof?.status === 'inactive') return json({ ok: false, error: 'זמין למנהל המערכת בלבד' }, 403)
    const body = await req.json().catch(() => ({}))
    if (body?.action === 'tick') return json({ ok: false, error: 'forbidden' }, 403)
    const r = await handle(body, { db: admin, now: () => new Date(), sendMail, userId: me.user.id, cron: false })
    return json(r.json, r.status)
  } catch (e) {
    console.error('entry-checks fatal:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
