// Shared helpers for the Repair 46 QA scripts. Throwaway [TEST-R49] data only. Never prints keys.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { env, REF, sql } from '../paperless-probe/_env.mjs'
export { env, REF, sql }
export const URL_ = `https://${REF}.supabase.co`
export const STATE = process.env.TEMP + '/r49-state.json'
export const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {})
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s))
export const svc = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
export const anon = () => createClient(URL_, env.VITE_SUPABASE_ANON_KEY, { auth: { persistSession: false } })
export async function signIn(role) {
  const u = state().users[role]
  const c = anon()
  const { data, error } = await c.auth.signInWithPassword({ email: u.email, password: u.password })
  if (error) throw new Error('signIn ' + role + ': ' + error.message)
  return { client: c, token: data.session.access_token, id: u.id }
}
export const TAG = '[TEST-R49]'
export const GIYUS_ID = 'f21ce310-c65b-4077-b47e-ec9aad0d060a'
export const HADRACHA_ID = 'b4ad96cf-6e08-4681-9319-fd1558fc56b2'
let seq = 0
/** Create a TEST deal + events with the service role. opts: {linked, service, approved, positionNumber, candidateNumber, events:[{amount,advance,status}]} */
export async function makeDeal(opts = {}) {
  const s = state()
  const clientId = opts.linked === false ? s.unlinkedClientId : opts.fake ? s.fakeClientId : s.clientId
  const tag = `${TAG} ${Date.now()}-${++seq}`
  const svcName = opts.service ?? 'גיוס'
  const { data: t, error } = await svc.from('transactions').insert({
    kind: 'service', client_id: clientId, client_name: TAG + ' לקוח', service_type: svcName,
    service_type_id: svcName === 'גיוס' ? GIYUS_ID : HADRACHA_ID, service_lead: TAG,
    position_name: `${tag} משרה-סודית`, candidate_name: `${tag} מועמד-סודי`,
    salary: 20000, commission_percent: 15, net_invoice_amount: 3000, entry_date: '2026-12-01',
    needs_approval: opts.approved === false, approved_at: opts.approved === false ? null : new Date().toISOString(),
    custom_fields: { position_number: opts.positionNumber === undefined ? 'R49001' : opts.positionNumber, candidate_number: opts.candidateNumber === undefined ? 'C48001' : opts.candidateNumber },
  }).select('id').single()
  if (error) throw new Error('makeDeal: ' + error.message)
  const evs = opts.events ?? [{ amount: 1000, advance: 1000, status: 'to_bill' }, { amount: 600, status: 'pending' }, { amount: 1400, status: 'pending' }]
  const rows = evs.map((e, i) => ({
    transaction_id: t.id, event_index: i + 1, amount: e.amount, description: `${TAG} ${opts.label ?? ''} אירוע ${i + 1}`,
    billing_date: '2026-12-01', status: e.status ?? 'pending', advance_applied: e.advance ?? 0, supplier_amount: 0,
  }))
  const { data: ev, error: e2 } = await svc.from('billing_events').insert(rows).select('*').order('event_index')
  if (e2) throw new Error('makeDeal events: ' + e2.message)
  return { dealId: t.id, events: ev, clientId }
}
export const getEvent = async (id) => (await svc.from('billing_events').select('*').eq('id', id).single()).data
