// Shared helpers for the Repair 75 QA scripts. Throwaway [TEST-R75] data only. Never prints keys.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { env, REF, sql } from '../paperless-probe/_env.mjs'
export { env, REF, sql }
export const URL_ = `https://${REF}.supabase.co`
const BS = String.fromCharCode(92)
export const TMP = process.env.TEMP.split(BS).join('/')
export const STATE = TMP + '/r75-state.json'
export const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {})
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s))
export const svc = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
export const TAG = '[TEST-R75]'
export const CFG = { tenant: 't', clientId: 'c', clientSecret: 'x', redirectUri: `${URL_}/functions/v1/ms-oauth-callback` }

/** The REAL handlers (bundled from the edge functions) — run against the real DB with a MOCK Microsoft. */
export async function handlers() {
  const root = process.cwd().split(BS).join('/')
  const F = (fn, f) => `${root}/supabase/functions/${fn}/${f}`
  writeFileSync(`${TMP}/r75-entry.ts`, [
    `export { handle as sendHandle } from '${F('send-billing-email', 'handler.ts')}'`,
    `export { handle as remindHandle } from '${F('send-payment-reminder', 'handler.ts')}'`,
    `export { encryptText } from '${F('send-billing-email', 'lib/tokenCrypto.ts')}'`,
  ].join('\n') + '\n')
  execSync(`npx rolldown "${TMP}/r75-entry.ts" --format esm --platform node -o "${TMP}/r75.bundle.mjs"`, { stdio: 'pipe' })
  return import(pathToFileURL(`${TMP}/r75.bundle.mjs`).href + '?t=' + Date.now())
}

/** Mock Microsoft: token refresh OK; sendMail answers `sendStatus` (202 = success) or throws for 'network'. */
export function mockMs(sendStatus = 202) {
  const calls = []
  const f = async (url, init = {}) => {
    const u = String(url)
    calls.push({ url: u, method: init.method ?? 'GET', body: init.body ? String(init.body) : '' })
    if (u.includes('/oauth2/v2.0/token')) return new Response(JSON.stringify({ access_token: 'AT', refresh_token: 'RT2' }), { status: 200 })
    if (u.endsWith('/me/sendMail')) {
      if (sendStatus === 'network') throw new Error('network')
      return new Response(sendStatus === 202 ? null : '{"error":{}}', { status: sendStatus })
    }
    return new Response('{}', { status: 500 })
  }
  return { f, calls, sends: () => calls.filter((c) => c.url.endsWith('/me/sendMail')) }
}

export const PDF = (len = 2000) => { const b = new Uint8Array(len); b.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10]); return b }
export const cardOf = async (id) => (await svc.from('clients').select('email').eq('id', id).single()).data.email
export const setCard = async (id, email) => { const { error } = await svc.from('clients').update({ email }).eq('id', id); if (error) throw new Error(error.message) }

let seq = 0
/** A TEST deal on `clientId` with ONE event in the requested state: 'invoice' | 'receipt' | 'reminder'. */
export async function makeEvent(clientId, kind) {
  const tag = `${TAG} ${Date.now()}-${++seq}`
  const { data: t, error } = await svc.from('transactions').insert({
    kind: 'service', client_id: clientId, client_name: TAG + ' לקוח', service_type: 'גיוס', service_lead: TAG,
    position_name: `${tag} משרה`, candidate_name: `${tag} מועמד`, salary: 20000, commission_percent: 15, net_invoice_amount: 3000,
    entry_date: '2026-10-01', needs_approval: false, approved_at: new Date().toISOString(),
    custom_fields: { position_number: 'R75001', candidate_number: 'C75001' },
  }).select('id').single()
  if (error) throw new Error('deal: ' + error.message)
  const num = String(75000 + Math.floor(Math.random() * 9000))
  const { data: ev, error: e2 } = await svc.from('billing_events').insert({
    transaction_id: t.id, event_index: 1, amount: 3000, description: `${TAG} אירוע`, billing_date: '2026-10-01', status: 'pending', advance_applied: 0, supplier_amount: 0,
  }).select('*').single()
  if (e2) throw new Error('event: ' + e2.message)
  const path = `${clientId}/${num}.pdf`
  await svc.storage.from('paperless-invoices').upload(path, PDF(), { contentType: 'application/pdf', upsert: true })
  const patch = { invoice_number: num, invoice_date: kind === 'reminder' ? '2026-10-01' : '2026-12-01', status: 'billed', paperless_pdf_path: path, paperless_issue_status: 'issued' }
  if (kind === 'reminder') Object.assign(patch, { due_date: '2026-11-01', due_date_is_manual: true })
  const { error: e3 } = await svc.from('billing_events').update(patch).eq('id', ev.id)
  if (e3) throw new Error('invoice: ' + e3.message)
  if (kind === 'receipt') {
    const rn = String(30000 + Math.floor(Math.random() * 9000))
    const rp = `receipts/${clientId}/${rn}.pdf`
    await svc.storage.from('paperless-invoices').upload(rp, PDF(), { contentType: 'application/pdf', upsert: true })
    const { error: e4 } = await svc.from('billing_events').update({ receipt_number: rn, status: 'paid', payment_date: '2026-12-07', paperless_receipt_status: 'issued', paperless_receipt_pdf_path: rp }).eq('id', ev.id)
    if (e4) throw new Error('receipt: ' + e4.message)
  }
  return { dealId: t.id, id: ev.id, num }
}
