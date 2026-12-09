// Repair 57 UI QA data — [TEST-R57] deals on the fake-card client mixing every דוחות חיוב row state.
// Only DB rows + stored dummy PDFs; every Paperless / Microsoft call of the UI run is blocked by the cdp.mjs guard.
// Labels sit in the description ("[TEST-R57] <LABEL> …") so the UI test can find each row.
import { svc, state, saveState, TAG, GIYUS_ID } from './lib.mjs'
const s = state()
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 37, 37, 69, 79, 70])
const qa = {}
const LONG_CLIENT = `${TAG} חברת ההשקעות, הפיתוח והייזום הבינלאומית המאוחדת בע"מ`
const LONG_DESC = 'משרה 1572 · מנהלת כספים בכירה לחטיבת הנדל"ן המניב · מועמדת: ישראלה ישראלי-כהן · חלק שני מתוך שלושה (70%)'

async function deal({ label, client = `${TAG} לקוח`, service = 'גיוס', approved = true, net = 3000, events }) {
  const { data: t, error } = await svc.from('transactions').insert({
    kind: service === 'שירות משאבי אנוש' ? 'time_period' : 'service', client_id: s.fakeClientId, client_name: client,
    service_type: service, service_type_id: service === 'גיוס' ? GIYUS_ID : null, service_lead: TAG,
    position_name: `${TAG} ${label} משרה`, candidate_name: `${TAG} מועמד`, salary: 20000, commission_percent: 15,
    net_invoice_amount: net, entry_date: '2026-11-01', needs_approval: !approved, approved_at: approved ? new Date().toISOString() : null,
    custom_fields: { position_number: 'R57001', candidate_number: 'C57001' },
  }).select('id').single()
  if (error) throw new Error('deal ' + label + ': ' + error.message)
  const rows = events.map((e, i) => ({
    transaction_id: t.id, event_index: i + 1, amount: e.amount, description: `${TAG} ${label} ${e.desc ?? 'אירוע ' + (i + 1)}`,
    billing_date: e.billing_date ?? '2026-12-20', status: e.status ?? 'pending', advance_applied: 0, supplier_amount: 0,
  }))
  const { data: ev, error: e2 } = await svc.from('billing_events').insert(rows).select('*').order('event_index')
  if (e2) throw new Error('events ' + label + ': ' + e2.message)
  return { dealId: t.id, events: ev }
}
const upd = async (id, patch) => { const { error } = await svc.from('billing_events').update(patch).eq('id', id); if (error) throw new Error(error.message) }
const pdf = async (path) => svc.storage.from('paperless-invoices').upload(path, PDF, { contentType: 'application/pdf', upsert: true })

// 1. long client name + long description, empty dates (to_bill, planned date in the past → red)
{ const d = await deal({ label: 'LONG', client: LONG_CLIENT, events: [{ amount: 12600, status: 'to_bill', billing_date: '2026-11-15', desc: LONG_DESC }] }); qa.LONG = d.events[0].id }
// 2. שירות משאבי אנוש
{ const d = await deal({ label: 'HR', service: 'שירות משאבי אנוש', net: 4200, events: [{ amount: 4200, status: 'pending', desc: 'שעות עבודה · נובמבר 2026' }] }); qa.HR = d.events[0].id }
// 3. remainder row (net 9,000, events 3,000)
{ const d = await deal({ label: 'REM', net: 9000, events: [{ amount: 3000, status: 'pending' }] }); qa.REM = d.events[0].id; qa.REM_DEAL = d.dealId }
// 4. unapproved deal
{ const d = await deal({ label: 'UNAPP', approved: false, events: [{ amount: 3000, status: 'pending' }] }); qa.UNAPP = d.events[0].id }
// 5. issued bill, overdue → send / reminder / PDF / release / הורד דוח + last-reminder line + late-send dot + red due date
{
  const d = await deal({ label: 'BILL', events: [{ amount: 6000, status: 'to_bill', billing_date: '2026-10-01' }] })
  const id = d.events[0].id
  const path = `${s.fakeClientId}/57101.pdf`; await pdf(path)
  await upd(id, { invoice_number: '57101', invoice_date: '2026-10-01', status: 'billed', paperless_issue_status: 'issued', paperless_pdf_path: path, paperless_document_id: 'qa57101', paperless_tax_confirm: '20261001101010101341111111' })
  const { error } = await svc.from('billing_event_emails').insert({ billing_event_id: id, client_id: s.fakeClientId, to_emails: ['test-r57-client@example.com'], subject: `${TAG} תזכורת`, body: `${TAG} seeded`, graph_status: 'sent', sent_at: '2026-12-03T09:00:00Z', sent_by: s.users.admin.id, kind: 'reminder', reminder_level: 1 })
  if (error) throw new Error(error.message)
  qa.BILL = id
}
// 6. paid with an issued receipt, bill not marked closed → amber marker
{
  const d = await deal({ label: 'PAID', events: [{ amount: 6000, status: 'to_bill', billing_date: '2026-11-01' }] })
  const id = d.events[0].id
  const bp = `${s.fakeClientId}/57102.pdf`; await pdf(bp)
  await upd(id, { invoice_number: '57102', invoice_date: '2026-11-01', status: 'billed', invoice_sent: true, paperless_issue_status: 'issued', paperless_pdf_path: bp, paperless_document_id: 'qa57102', paperless_tax_confirm: '20261101101010101341111111' })
  const rp = `receipts/${s.fakeClientId}/39701.pdf`; await pdf(rp)
  await upd(id, { receipt_number: '39701', payment_date: '2026-12-07', status: 'paid', paperless_receipt_status: 'issued', paperless_receipt_pdf_path: rp, paperless_receipt_date: '2026-12-08', paperless_receipt_document_id: 'qa39701', paperless_receipt_payments: { main: { method: 2, amount_agorot: 708000 }, withholding_agorot: null }, paperless_receipt_tax_confirm: '20261208111111111341222222', paperless_bill_closed_manually_at: null })
  qa.PAID = id
}
// 7. hand-typed invoice (no Paperless), paid date entered → receipt "הפק" (payment arrived)
{
  const d = await deal({ label: 'HAND', events: [{ amount: 2500, status: 'to_bill', billing_date: '2026-11-20' }] })
  await upd(d.events[0].id, { invoice_number: '57103', invoice_date: '2026-11-20', status: 'billed', invoice_sent: true, payment_date: '2026-12-06' })
  qa.HAND = d.events[0].id
}
s.qa = qa
saveState(s)
console.log(JSON.stringify(qa))
