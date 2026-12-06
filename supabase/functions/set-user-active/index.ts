// Repair 54: deactivate / reactivate a user (admin only). Leaving employees are deactivated, never deleted.
// POST { user_id, active: boolean, reassign?: { to_user_id, transaction_ids[] } }
// Deactivate: (1) reassign chosen open deals (RPC under the ADMIN's JWT → the audit log names the admin)
//             (2) profiles.status='inactive' + deactivated_at/by   (3) ban (auth admin API)
//             (4) revoke every session + refresh token (bhr_revoke_user_sessions, service role)
//   Any failure after (2) rolls back to the previous state (status, ban, reassignment) and returns the error.
// Reactivate: status='active', deactivated_* cleared, ban lifted. Role, bonus model and password untouched.
// verify_jwt=false (like delete-user): the caller is resolved and checked here.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ error: 'נדרשת התחברות', code: 'unauthorized' }, 401)

    const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } })
    const { data: me, error: meErr } = await userClient.auth.getUser()
    if (meErr || !me?.user) return json({ error: 'נדרשת התחברות', code: 'unauthorized' }, 401)

    const admin = createClient(url, serviceKey)
    const { data: caller } = await admin.from('profiles').select('id, role, status').eq('id', me.user.id).single()
    if (!caller || caller.role !== 'admin' || caller.status !== 'active') {
      return json({ error: 'רק מנהל יכול להשבית או להפעיל משתמשים', code: 'forbidden' }, 403)
    }

    const body = await req.json().catch(() => ({}))
    const userId = typeof body?.user_id === 'string' ? body.user_id : ''
    const active = body?.active
    if (!userId || typeof active !== 'boolean') return json({ error: 'בקשה לא תקינה', code: 'bad_request' }, 400)
    if (userId === caller.id) return json({ error: 'לא ניתן להשבית את עצמך', code: 'self' }, 400)

    const { data: target } = await admin.from('profiles')
      .select('id, full_name, role, status, deactivated_at, deactivated_by').eq('id', userId).maybeSingle()
    if (!target) return json({ error: 'המשתמש לא נמצא', code: 'not_found' }, 404)

    // ── Reactivate ──────────────────────────────────────────────────────────
    if (active) {
      if (target.status === 'active') return json({ ok: true, unchanged: true })
      const { error: unbanErr } = await admin.auth.admin.updateUserById(userId, { ban_duration: 'none' })
      if (unbanErr) return json({ error: `הסרת החסימה נכשלה: ${unbanErr.message}`, code: 'unban_failed' }, 500)
      const { error: upErr } = await admin.from('profiles')
        .update({ status: 'active', deactivated_at: null, deactivated_by: null }).eq('id', userId)
      if (upErr) {
        await admin.auth.admin.updateUserById(userId, { ban_duration: '876000h' })
        return json({ error: `ההפעלה נכשלה: ${upErr.message}`, code: 'update_failed' }, 500)
      }
      return json({ ok: true, active: true })
    }

    // ── Deactivate ──────────────────────────────────────────────────────────
    if (target.status === 'inactive') return json({ ok: true, unchanged: true })
    if (target.role === 'admin') {
      const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true })
        .eq('role', 'admin').eq('status', 'active').neq('id', userId)
      if (!count) return json({ error: 'לא ניתן להשבית את המנהל הפעיל האחרון', code: 'last_admin' }, 400)
    }

    // (1) optional reassignment — fails the whole call if it fails
    const reassign = body?.reassign
    let reassigned: { to: string; ids: string[] } | null = null
    if (reassign && Array.isArray(reassign.transaction_ids) && reassign.transaction_ids.length > 0) {
      const to = String(reassign.to_user_id ?? '')
      const ids = reassign.transaction_ids.map(String)
      const { error: rErr } = await userClient.rpc('reassign_open_deals', { p_from_user: userId, p_to_user: to, p_transaction_ids: ids })
      if (rErr) return json({ error: `העברת העסקאות נכשלה: ${rErr.message}`, code: 'reassign_failed' }, 400)
      reassigned = { to, ids }
    }

    const undoReassign = async () => {
      if (!reassigned) return
      // Status is active again at this point, so the reverse move is accepted by the same RPC.
      const { error } = await userClient.rpc('reassign_open_deals', { p_from_user: reassigned.to, p_to_user: userId, p_transaction_ids: reassigned.ids })
      if (error) console.error('set-user-active: undo reassign failed', error.message)
    }

    // (2) status
    const { error: stErr } = await admin.from('profiles')
      .update({ status: 'inactive', deactivated_at: new Date().toISOString(), deactivated_by: caller.id }).eq('id', userId)
    if (stErr) { await undoReassign(); return json({ error: `ההשבתה נכשלה: ${stErr.message}`, code: 'update_failed' }, 500) }

    const restoreStatus = async () => {
      await admin.from('profiles').update({ status: 'active', deactivated_at: null, deactivated_by: null }).eq('id', userId)
      await undoReassign()
    }

    // (3) ban
    const { error: banErr } = await admin.auth.admin.updateUserById(userId, { ban_duration: '876000h' })
    if (banErr) { await restoreStatus(); return json({ error: `חסימת ההתחברות נכשלה: ${banErr.message}`, code: 'ban_failed' }, 500) }

    // (4) revoke sessions
    const { data: revoked, error: revErr } = await admin.rpc('bhr_revoke_user_sessions', { p_user: userId })
    if (revErr) {
      await admin.auth.admin.updateUserById(userId, { ban_duration: 'none' })
      await restoreStatus()
      return json({ error: `ניתוק החיבורים הפעילים נכשל: ${revErr.message}`, code: 'revoke_failed' }, 500)
    }

    return json({ ok: true, active: false, sessions_revoked: revoked ?? 0, reassigned: reassigned?.ids.length ?? 0 })
  } catch (e) {
    console.error('set-user-active error:', e)
    return json({ error: e instanceof Error ? e.message : 'שגיאה', code: 'internal' }, 500)
  }
})
