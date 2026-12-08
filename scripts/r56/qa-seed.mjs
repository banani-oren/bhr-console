// Repair 56 UI QA data — [TEST-R56] deals on the fake-card client, one per scenario (labels in the event description).
// Every Paperless / Microsoft call of the UI run is scripted by the cdp.mjs guard; this only prepares DB rows + PDFs.
import { svc, makeDeal, makeInvoicedDeal, state, saveState } from './lib.mjs'
const s = state()
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 37, 37, 69, 79, 70])
const qa = {}
const issuedRow = async (label, o = {}) => {
  const d = await makeInvoicedDeal({ fake: true, label, invoiceNumber: o.inv })
  const num = String(o.num)
  const path = `receipts/${d.clientId}/${num}.pdf`
  await svc.storage.from('paperless-invoices').upload(path, PDF, { contentType: 'application/pdf', upsert: true })
  await svc.from('billing_events').update({
    receipt_number: num, status: 'paid', paperless_receipt_status: 'issued', paperless_receipt_pdf_path: path,
    paperless_receipt_date: '2026-12-08', paperless_receipt_document_id: 'qa' + num,
    paperless_receipt_payments: { main: { method: 2, amount_agorot: 70800 }, withholding_agorot: null },
  }).eq('id', d.ev.id)
  return { id: d.ev.id, dealId: d.dealId, num }
}
// 1. invoiced, no payment date → enter the date → the dialog opens
{ const d = await makeInvoicedDeal({ fake: true, label: 'INV', invoiceNumber: 56101, paymentDate: null }); qa.INV = { id: d.ev.id, dealId: d.dealId } }
// 2. invoiced + payment date, no receipt → row "הפק" (admin) / passive label (מנהלה)
{ const d = await makeInvoicedDeal({ fake: true, label: 'AWAIT', invoiceNumber: 56102 }); qa.AWAIT = { id: d.ev.id, dealId: d.dealId } }
// 3. issued receipt with PDF, bill not marked closed → marker, PDF, send, release
qa.ISS = await issuedRow('ISS', { inv: 56103, num: 39103 })
// 4. issued receipt for the real (deployed, guard pass-through) release
qa.REL = await issuedRow('REL', { inv: 56104, num: 39104 })
// 5. unknown receipt → בדוק
{
  const d = await makeInvoicedDeal({ fake: true, label: 'UNK', invoiceNumber: 56105 })
  await svc.from('billing_events').update({ paperless_receipt_status: 'unknown', paperless_receipt_error: 'timeout' }).eq('id', d.ev.id)
  qa.UNK = { id: d.ev.id, dealId: d.dealId }
}
// 6. no חשבון עסקה → payment date disabled ("יש להפיק חשבון עסקה תחילה")
{ const d = await makeDeal({ fake: true, label: 'NOINV' }); qa.NOINV = { id: d.events[1].id, dealId: d.dealId } }
// 7. deal-dialog entry point
{ const d = await makeInvoicedDeal({ fake: true, label: 'DLG', invoiceNumber: 56107, paymentDate: null }); qa.DLG = { id: d.ev.id, dealId: d.dealId } }
// 8. מנהלה enters a payment date (no dialog for her)
{ const d = await makeInvoicedDeal({ fake: true, label: 'ADM', invoiceNumber: 56108, paymentDate: null }); qa.ADM = { id: d.ev.id, dealId: d.dealId } }
s.qa = qa
saveState(s)
console.log(JSON.stringify(Object.fromEntries(Object.entries(qa).map(([k, v]) => [k, v.id]))))
