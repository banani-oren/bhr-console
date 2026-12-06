// Shared helpers for the Repair 50 QA scripts. Throwaway [TEST-R50] data only. Never prints keys. No real e-mail, no Paperless call.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { env, REF, sql } from '../paperless-probe/_env.mjs'
export { env, REF, sql }
export const URL_ = `https://${REF}.supabase.co`
export const STATE = (process.env.TEMP ?? '.') + '/r50-state.json'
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
export const TAG = '[TEST-R50]'
export const GIYUS_ID = 'f21ce310-c65b-4077-b47e-ec9aad0d060a'
export const todayJ = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
export const shiftDay = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const PDF = (n = 40) => { const b = new Uint8Array(n); b.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10]); return b }
let seq = 0
/**
 * One TEST deal with ONE late billed event (service role). opts: {clientId, due, number, amount, pdf: true|false|bytes, status, paid}
 * due_date is pinned (due_date_is_manual) so the eligibility date is exactly what the test says.
 */
export async function makeLate(o = {}) {
  const s = state()
  const clientId = o.clientId ?? s.clientId
  const tag = `${TAG} ${Date.now()}-${++seq}`
  const { data: t, error } = await svc.from('transactions').insert({
    kind: 'service', client_id: clientId, client_name: o.clientName ?? TAG + ' לקוח א', service_type: 'גיוס', service_type_id: GIYUS_ID, service_lead: TAG,
    position_name: `${tag} משרה`, candidate_name: `${tag} מועמד`, salary: 20000, commission_percent: 15, net_invoice_amount: o.amount ?? 3000, entry_date: '2026-11-01',
    needs_approval: false, approved_at: new Date().toISOString(), custom_fields: { position_number: 'R50001', candidate_number: 'C50001' },
  }).select('id').single()
  if (error) throw new Error('makeLate deal: ' + error.message)
  const number = String(o.number ?? 87000 + seq)
  let path = null
  if (o.pdf !== false) {
    path = `${clientId}/${number}.pdf`
    const up = await svc.storage.from('paperless-invoices').upload(path, o.pdf instanceof Uint8Array ? o.pdf : PDF(), { contentType: 'application/pdf', upsert: true })
    if (up.error) throw new Error('upload: ' + up.error.message)
  }
  const row = {
    transaction_id: t.id, event_index: 1, amount: o.amount ?? 3000, description: `${TAG} ${o.label ?? ''} תזכורת`, billing_date: '2026-11-01',
    status: o.status ?? 'billed', advance_applied: 0, supplier_amount: 0, invoice_number: number, invoice_date: o.invoiceDate ?? shiftDay(todayJ(), -50),
    due_date: o.due ?? shiftDay(todayJ(), -20), due_date_is_manual: true, invoice_sent: o.invoiceSent ?? false, invoice_send_date: o.invoiceSendDate ?? null,
    ...(path ? { paperless_issue_status: 'issued', paperless_document_id: 'doc' + number, paperless_pdf_path: path } : {}),
    ...(o.paid ? { payment_date: todayJ(), receipt_number: 'R' + number, status: 'paid' } : {}),
  }
  const { data: ev, error: e2 } = await svc.from('billing_events').insert(row).select('*').single()
  if (e2) throw new Error('makeLate event: ' + e2.message)
  return { dealId: t.id, event: ev, clientId }
}
export const getEvent = async (id) => (await svc.from('billing_events').select('*').eq('id', id).single()).data
