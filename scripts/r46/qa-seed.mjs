// Repair 46 QA — seeds the [TEST-R46] deals the browser QA needs (service role only; NO Paperless call, NO e-mail).
import { svc, makeDeal, state, saveState, TAG } from './lib.mjs'
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 1, 2, 3, 4, 5, 6, 7, 8, 9])
const s = state()
await svc.from('clients').update({ contact_name: 'דנה ' + TAG + ' כהן' }).eq('id', s.fakeClientId)
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const qa = {}
const mk = async (label, o = {}) => { const d = await makeDeal({ label, fake: !o.linked === false ? false : true, positionNumber: '1572', candidateNumber: '92966', ...o }); qa[label] = { dealId: d.dealId, ids: d.events.map((e) => e.id) }; return d }
async function issue(ev, clientId, num, extra = {}) {
  const path = `${clientId}/${num}.pdf`
  await svc.storage.from('paperless-invoices').upload(path, PDF, { contentType: 'application/pdf', upsert: true })
  await svc.from('billing_events').update({ invoice_number: num, invoice_date: today, status: 'billed', paperless_issue_status: 'issued', paperless_document_id: 'doc' + num, paperless_pdf_path: path, ...extra }).eq('id', ev.id)
}
const VAR = await mk('VAR'); for (const [i, e] of VAR.events.entries()) await issue(e, VAR.clientId, String(86101 + i))   // A, B, C bodies
await mk('ELIG')                                                                                                    // eligible to issue (3 events)
await mk('UNLINK', { linked: false })                                                                               // client not linked
const PAID = await mk('PAID', { events: [{ amount: 500, status: 'billed' }] }); await issue(PAID.events[0], PAID.clientId, '86201', { receipt_number: 'R86201', payment_date: today, status: 'paid' })
const UNK = await mk('UNK', { events: [{ amount: 500, status: 'pending' }] })
await svc.from('billing_events').update({ paperless_issue_status: 'unknown', paperless_issue_started_at: new Date().toISOString(), paperless_issue_error: 'timeout' }).eq('id', UNK.events[0].id)
const FAIL = await mk('FAILED', { events: [{ amount: 500, status: 'pending' }] })
await svc.from('billing_events').update({ paperless_issue_status: 'failed', paperless_issue_error: 'שגיאה' }).eq('id', FAIL.events[0].id)
const REL = await mk('REL', { events: [{ amount: 700, status: 'billed' }] }); await issue(REL.events[0], REL.clientId, '86301')
saveState({ ...s, qa })
console.log('seeded', Object.keys(qa).join(','))
