// Repair 55 — attendance-fill: the PUBLIC side of an employee's monthly attendance fill link (/fill/:token).
// verify_jwt=false — the 32-byte random token IS the credential. Only its SHA-256 is ever compared (bhr_fill_link_*,
// service role); the token itself is never stored or logged. Dependency-injected (index.ts wires the real service
// client) so the logic can be exercised without the gateway.
//
// POST { action: 'load' | 'save' | 'approve', token, changes? }
//   load    → { ok, first_name, month, days, totals, bonus }  (and counts the open)
//   save    → one change on her behalf (changes = { op, ... }, see bhr_fill_link_write) → the fresh model
//   approve → { ok: true }  (completeness check, approved, link used)
// Every refusal is HTTP 200 { ok:false, code, error(Hebrew) }; rate limit → 429. A malformed or unknown token always
// gets the SAME generic answer (code 'invalid'), so links can't be probed.
import { buildMonthDays, monthTotals, type AttendanceAbsence } from './lib/attendanceMonth.ts'
import type { AttendanceLog } from './lib/types.ts'
import { fetchBonusEvents } from './lib/bonus.ts'
import { buildMonthBonus } from './lib/bonusMonth.ts'

// deno-lint-ignore no-explicit-any
type Db = any

export type Deps = { db: Db; ip: string; todayIL: () => string }
export type Out = { status: number; json: Record<string, unknown> }

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/
export const MSG = {
  invalid: 'הקישור אינו תקין',
  expired: 'הקישור פג תוקף — בקש קישור חדש',
  revoked: 'הקישור בוטל',
  used: 'הקישור כבר שומש',
  approved: 'דוח הנוכחות של החודש הזה כבר אושר',
  rate: 'יותר מדי בקשות — נסה שוב בעוד דקה',
  failed: 'הפעולה נכשלה — נסה שוב',
} as const
const LIMIT_TOKEN = 30
const LIMIT_IP = 60

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const fail = (code: keyof typeof MSG | 'validation', error?: string, status = 200): Out =>
  ({ status, json: { ok: false, code, error: error ?? MSG[code as keyof typeof MSG] } })

/** Maps a DB error to the public answer: FILL:<code> → its Hebrew message; a Hebrew validation message as is. */
function dbError(e: { message?: string } | null | undefined): Out {
  const m = e?.message ?? ''
  const code = /FILL:(invalid|expired|revoked|used|approved)/.exec(m)?.[1] as keyof typeof MSG | undefined
  if (code) return fail(code)
  if (/[֐-׿]/.test(m)) return fail('validation', m.replace(/^.*?ERROR:\s*/, ''))
  return fail('validation', MSG.failed)
}

async function buildModel(db: Db, link: { profile_id: string; month: string; full_name: string | null }, today: string) {
  const [y, m] = link.month.split('-').map(Number)
  const first = `${link.month}-01`
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  const [ent, abs, prof] = await Promise.all([
    db.from('attendance_log').select('id, action, logged_at, work_date, notes').eq('profile_id', link.profile_id)
      .gte('work_date', first).lt('work_date', next).order('logged_at', { ascending: true }),
    db.from('attendance_absences').select('id, work_date, kind, note').eq('profile_id', link.profile_id)
      .gte('work_date', first).lt('work_date', next).order('work_date', { ascending: true }),
    db.from('profiles').select('bonus_model').eq('id', link.profile_id).maybeSingle(),
  ])
  if (ent.error || abs.error || prof.error) throw new Error('read failed')
  // Only what the page needs: no profile id, no created_at.
  const entries = (ent.data ?? []).map((e: AttendanceLog) => ({ ...e, profile_id: '', created_at: '' })) as AttendanceLog[]
  const absences = (abs.data ?? []).map((a: AttendanceAbsence) => ({ ...a, profile_id: '' })) as AttendanceAbsence[]
  const days = buildMonthDays(link.month, entries, today, absences)
  const totals = monthTotals(days)

  // The bonus block exactly as she sees it in the console: hidden without a bonus model; the bonus + the deals only.
  const model = (prof.data?.bonus_model ?? null) as { tiers?: { min: number; bonus: number }[] } | null
  let bonus = null
  if (model && link.full_name) {
    const events = await fetchBonusEvents(db as never, { leadName: link.full_name })
    const mb = buildMonthBonus(events, model.tiers ?? [], true, link.month, today.slice(0, 7))
    bonus = { ...mb, deals: mb.deals.map((d, i) => ({ ...d, deal_id: `d${i + 1}` })) } // no row ids
  }
  const firstName = (link.full_name ?? '').trim().split(/\s+/)[0] ?? ''
  return { ok: true, first_name: firstName, month: link.month, days, totals, bonus, computed_at: new Date().toISOString() }
}

export async function handle(body: Record<string, unknown>, deps: Deps): Promise<Out> {
  const { db } = deps
  const action = String(body?.action ?? '')
  const token = typeof body?.token === 'string' ? body.token : ''
  // A malformed token still counts against the caller's IP.
  const hash = TOKEN_RE.test(token) ? await sha256Hex(token) : null
  const ipKey = 'ip:' + (await sha256Hex('bhr-fill:' + deps.ip)).slice(0, 32)
  const buckets = hash ? ['t:' + hash.slice(0, 32), ipKey] : [ipKey]
  const limits = hash ? [LIMIT_TOKEN, LIMIT_IP] : [LIMIT_IP]
  const rl = await db.rpc('bhr_fill_rate_hit', { p_buckets: buckets, p_limits: limits })
  if (rl.error) return fail('validation', MSG.failed)
  if (rl.data !== true) return fail('rate', undefined, 429)
  if (!hash) return fail('invalid')
  if (!['load', 'save', 'approve'].includes(action)) return fail('invalid')

  const today = deps.todayIL()
  if (action === 'load') {
    const r = await db.rpc('bhr_fill_link_open', { p_hash: hash })
    if (r.error) return dbError(r.error)
    return { status: 200, json: await buildModel(db, r.data, today) }
  }
  if (action === 'save') {
    const changes = body?.changes
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return fail('validation', MSG.failed)
    const w = await db.rpc('bhr_fill_link_write', { p_hash: hash, p_op: changes })
    if (w.error) return dbError(w.error)
    const r = await db.rpc('bhr_fill_link_peek', { p_hash: hash })
    if (r.error) return dbError(r.error)
    return { status: 200, json: await buildModel(db, r.data, today) }
  }
  const a = await db.rpc('bhr_fill_link_approve', { p_hash: hash })
  if (a.error) return dbError(a.error)
  return { status: 200, json: { ok: true, approved_at: a.data?.approved_at ?? null } }
}
