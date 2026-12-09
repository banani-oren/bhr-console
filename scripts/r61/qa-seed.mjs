// Repair 61 UI QA data — [TEST-R56] deals on the fake-card client (the Repair 56 seed users/clients), one per scenario
// (label in the event description). Only DB rows; every Paperless / Microsoft call of the UI run is scripted by cdp.mjs.
import { svc, makeDeal, makeInvoicedDeal, state, saveState } from '../r56/lib.mjs'
const s = state()
const qa = {}
const inv = async (label, invoiceNumber, paymentDate, docId) => {
  const d = await makeInvoicedDeal({ fake: true, label, invoiceNumber, paymentDate })
  if (docId) await svc.from('billing_events').update({ paperless_issue_status: 'issued', paperless_document_id: docId }).eq('id', d.ev.id)
  return { id: d.ev.id, dealId: d.dealId }
}
qa.PAYD = await inv('PAYD', 61101, null, 'qaB61101')      // invoiced, no payment date → enter it → the dialog opens
qa.ROWA = await inv('ROWA', 61102, '2026-12-07', 'qaB61102') // payment date, no receipt → row action "קשר חשבונית מס/קבלה"
qa.NODOC = await inv('NODOC', 61103, '2026-12-07', null)    // bill typed by hand (no Paperless id) → documents-list link + hint
{
  const d = await inv('UNK', 61104, '2026-12-07', 'qaB61104')  // legacy unknown API receipt → "בדוק" opens the same dialog
  await svc.from('billing_events').update({ paperless_receipt_status: 'unknown', paperless_receipt_error: 'timeout' }).eq('id', d.id)
  qa.UNK = d
}
qa.DLG = await inv('DLG', 61105, null, 'qaB61105')          // deal-dialog entry point @1024
qa.ADM = await inv('ADM', 61106, null, 'qaB61106')          // מנהלה enters a payment date (no dialog)
{ const d = await makeDeal({ fake: true, label: 'NOINV' }); qa.NOINV = { id: d.events[1].id, dealId: d.dealId } }
s.qa = qa
saveState(s)
console.log(JSON.stringify(Object.fromEntries(Object.entries(qa).map(([k, v]) => [k, v.id]))))
