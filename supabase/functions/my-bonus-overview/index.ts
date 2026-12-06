// Repair 31 — the recruiter's bonus overview (presentation payload only).
// Reads with the service role, scoped to the CALLER's own service_lead resolved from the JWT
// (never from a request parameter), runs the same bonus engine as the app (lib/ = generated
// copies of src/lib), and returns ONLY bonus amounts + deal counts — no revenue, no deal
// amounts, no tier thresholds in shekels.
//
// Internal exception (QA parity only): when the bearer token is a service_role JWT — a
// secret no browser ever holds — `lead_name` may be supplied to compute another lead's
// overview server-side (optional `today`/`tiers` overrides exist for the same QA purpose).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { fetchBonusEvents } from './lib/bonus.ts'
import { buildBonusOverview } from './lib/bonusOverview.ts'
import { buildMonthBonus } from './lib/bonusMonth.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const jerusalemToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())

// verify_jwt=true: the gateway has already validated the signature, so the role claim can be trusted.
const isServiceRoleJwt = (jwt: string): boolean => {
  try {
    const payload = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return payload?.role === 'service_role'
  } catch {
    return false
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ error: 'Missing authorization' }, 401)
    const token = authHeader.slice(7)

    const admin = createClient(url, serviceKey)
    let leadName: string
    let bonusModel: { tiers?: { min: number; bonus: number }[] } | null
    let today = jerusalemToday()
    // Repair 53: optional { month: 'YYYY-MM' } → the response also carries month_bonus (the monthly attendance
    // report's "בונוס החודש (לידיעה)": the bonus + the deals that counted — no total, no tier threshold, no deal amounts).
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {}
    const month = typeof body?.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(body.month) ? body.month : null

    if (isServiceRoleJwt(token)) {
      leadName = String(body?.lead_name ?? '')
      if (!leadName) return json({ error: 'lead_name required' }, 400)
      if (typeof body?.today === 'string') today = body.today
      const { data: p } = await admin.from('profiles').select('bonus_model').ilike('full_name', leadName).maybeSingle()
      bonusModel = Array.isArray(body?.tiers) ? { tiers: body.tiers } : (p?.bonus_model ?? null)
    } else {
      const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } })
      const { data: me, error: meErr } = await userClient.auth.getUser()
      if (meErr || !me?.user) return json({ error: 'Invalid session' }, 401)
      const { data: p } = await admin.from('profiles').select('full_name, bonus_model, status').eq('id', me.user.id).single()
      if (!p?.full_name) return json({ error: 'Profile not found' }, 403)
      // Repair 54: an inactive caller is refused (the admin's views compute any lead's history in the browser).
      if (p.status !== 'active') return json({ error: 'החשבון הושבת. לפרטים פנה למנהל המערכת.', code: 'inactive' }, 403)
      leadName = p.full_name
      bonusModel = p.bonus_model ?? null
    }

    const events = await fetchBonusEvents(admin as never, { leadName })
    const overview = buildBonusOverview(events, bonusModel?.tiers ?? [], today)
    if (month) {
      return json({ ...overview, month_bonus: buildMonthBonus(events, bonusModel?.tiers ?? [], bonusModel != null, month, today.slice(0, 7)) })
    }
    return json(overview)
  } catch (e) {
    console.error('my-bonus-overview error:', e)
    return json({ error: 'Internal error' }, 500)
  }
})
