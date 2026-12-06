// Seeds the [TEST-R50] late-invoice data the browser QA needs (service role only; NO Paperless call, NO e-mail).
import { svc, makeLate, state, saveState, todayJ, shiftDay, TAG } from './lib.mjs'
const s = state()
const today = todayJ()
const mkClient = async (name) => {
  const { data, error } = await svc.from('clients').insert({ name, status: 'פעיל', email: 'test-r50-third@example.com', contact_name: `${TAG} דנה`, commission_percent: 15, warranty_days: 90, payment_terms: 'שוטף+30', payment_split_json: [{ percent: 30, days: 0 }, { percent: 70, days: 90 }], paperless_client_id: 'r50fakecard', paperless_client_name: 'כרטיס מדומה (TEST-R50)', paperless_linked_at: new Date().toISOString(), paperless_link_source: 'manual' }).select('id').single()
  if (error) throw new Error(error.message)
  return data.id
}
s.thirdClientId ??= await mkClient(`${TAG} לקוח ג`)
const ui = {}
ui.E1 = await makeLate({ number: 89001, label: 'E1', due: shiftDay(today, -20), amount: 3000 })            // with PDF, has a prior reminder (level 1)
ui.E2 = await makeLate({ number: 89002, label: 'E2', due: shiftDay(today, -25), amount: 1500.5, pdf: false }) // NO stored PDF, never reminded
ui.E3 = await makeLate({ number: 89003, label: 'E3', due: shiftDay(today, -30), amount: 4200 })            // with PDF, never reminded
ui.E4 = await makeLate({ number: 89004, label: 'E4-INWINDOW', due: shiftDay(today, -1), amount: 900 })     // late but < 3 working days
ui.E5 = await makeLate({ number: 89005, label: 'E5-PAID', paid: true, amount: 700 })                       // paid — never listed
ui.B1 = await makeLate({ number: 89011, label: 'B1-INWINDOW', clientId: s.otherClientId, clientName: TAG + ' לקוח ב', due: shiftDay(today, -1), amount: 1100 }) // client B: only an in-window invoice
ui.C1 = await makeLate({ number: 89021, label: 'C1', clientId: s.thirdClientId, clientName: TAG + ' לקוח ג', due: shiftDay(today, -40), amount: 2500 })        // client C: for the empty-state test
// a logged level-1 reminder for E1, 5 days ago (as the edge function writes it)
const sentAt = new Date(Date.now() - 5 * 86400000).toISOString()
const { error } = await svc.from('billing_event_emails').insert({ billing_event_id: ui.E1.event.id, client_id: s.clientId, to_emails: ['test-r50-client@example.com'], subject: `${TAG} תזכורת`, body: `${TAG} seeded`, graph_status: 'sent', sent_at: sentAt, sent_by: s.users.admin.id, kind: 'reminder', reminder_level: 1 })
if (error) throw new Error(error.message)
s.ui = Object.fromEntries(Object.entries(ui).map(([k, v]) => [k, { dealId: v.dealId, eventId: v.event.id, number: v.event.invoice_number }]))
saveState(s)
console.log('seeded', JSON.stringify(Object.fromEntries(Object.entries(s.ui).map(([k, v]) => [k, v.number]))))
