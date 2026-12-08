// Repair 60 UI QA data (from Repair 58) — [TEST-R60] deals on the fake-card client; the scenario label is in the event description
// ("[TEST-R60] <label> אירוע 2" = the ₪6,000 / ₪3,000 event under test). Only DB rows + stored PDFs; every Paperless /
// Microsoft call of the UI run is scripted by the cdp.mjs guard.
import { svc, makeDeal, state, saveState } from './lib.mjs'
import { TAX_BILL, TAX_RCPT } from './qa-seed-consts.mjs'
const s = state()
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 37, 37, 69, 79, 70])
const qa = {}
const deal = (label, amount) => makeDeal({ fake: true, label, events: [{ amount: 1000, advance: 1000, status: 'to_bill' }, { amount, status: 'to_bill' }] })
async function billRow(label, amount, inv, tax) {
  const d = await deal(label, amount)
  const ev = d.events[1]
  const path = `${d.clientId}/${inv}.pdf`
  await svc.storage.from('paperless-invoices').upload(path, PDF, { contentType: 'application/pdf', upsert: true })
  const { error } = await svc.from('billing_events').update({
    invoice_number: String(inv), invoice_date: '2026-12-08', status: 'billed', paperless_issue_status: 'issued',
    paperless_pdf_path: path, paperless_document_id: 'qa' + inv, paperless_tax_confirm: tax,
  }).eq('id', ev.id)
  if (error) throw new Error(error.message)
  return { id: ev.id, dealId: d.dealId, clientId: d.clientId }
}
async function receiptRow(label, amount, inv, num, tax, closed = true) {
  const b = await billRow(label, amount, inv, null)
  const path = `receipts/${b.clientId}/${num}.pdf`
  await svc.storage.from('paperless-invoices').upload(path, PDF, { contentType: 'application/pdf', upsert: true })
  const { error } = await svc.from('billing_events').update({
    receipt_number: String(num), payment_date: '2026-12-07', status: 'paid', paperless_receipt_status: 'issued',
    paperless_receipt_pdf_path: path, paperless_receipt_date: '2026-12-08', paperless_receipt_document_id: 'qa' + num,
    paperless_receipt_payments: { main: { method: 2, amount_agorot: Math.round(amount * 118) }, withholding_agorot: null },
    paperless_receipt_tax_confirm: tax, paperless_bill_closed_manually_at: closed ? new Date().toISOString() : null,
  }).eq('id', b.id)
  if (error) throw new Error(error.message)
  return b
}
qa.BOK = await billRow('BOK', 6000, 58101, TAX_BILL)        // bill with an allocation → line + tooltip
qa.BMISS = await billRow('BMISS', 10080, 58102, null)       // console bill above ₪5,000 without one (like 10184) → row action + gate
qa.BLOW = await billRow('BLOW', 3000, 58103, null)          // ≤ ₪5,000 → "לא נדרש", no gate
qa.RCOK = await receiptRow('RCOK', 6000, 58104, 39201, TAX_RCPT)
qa.RMISS = await receiptRow('RMISS', 6000, 58105, 39202, null)
qa.RCLOSE = await receiptRow('RCLOSE', 6000, 58107, 39203, TAX_RCPT, false) // bill not marked closed → amber marker
{ const d = await deal('NEW', 6000); qa.NEW = { id: d.events[1].id, dealId: d.dealId } }   // issue → no allocation → success warning
{ const d = await deal('NEW2', 6000); qa.NEW2 = { id: d.events[1].id, dealId: d.dealId } } // issue → allocation → success line
{ const d = await deal('NEWR', 6000); qa.NEWR = { id: d.events[1].id, dealId: d.dealId } } // receipt issue (set below)
{
  // NEWR: invoiced + payment date → receipt "הפק"
  const path = `${s.fakeClientId}/58106.pdf`
  await svc.storage.from('paperless-invoices').upload(path, PDF, { contentType: 'application/pdf', upsert: true })
  await svc.from('billing_events').update({ invoice_number: '58106', invoice_date: '2026-12-08', status: 'billed', payment_date: '2026-12-07', paperless_issue_status: 'issued', paperless_pdf_path: path, paperless_tax_confirm: TAX_BILL }).eq('id', qa.NEWR.id)
}
s.qa = qa
saveState(s)
console.log(JSON.stringify(Object.fromEntries(Object.entries(qa).map(([k, v]) => [k, v.id]))))
