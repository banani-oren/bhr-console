// [TEST-R51] late/open billed events: client A (2 overdue + 1 due in the future month), client B (1 overdue). No Paperless, no e-mail.
import { makeLate, state, saveState, todayJ, shiftDay } from './lib.mjs'
const s = state(); const t = todayJ()
const A1 = await makeLate({ number: 91001, label: 'A1', due: shiftDay(t, -40), invoiceDate: shiftDay(t, -70), amount: 3000, pdf: false })
const A2 = await makeLate({ number: 91002, label: 'A2', due: shiftDay(t, -3), invoiceDate: shiftDay(t, -33), amount: 1500.5, pdf: false })
const A3 = await makeLate({ number: 91003, label: 'A3-FUTURE', due: shiftDay(t, 20), invoiceDate: shiftDay(t, -10), amount: 800, pdf: false })
const B1 = await makeLate({ number: 91011, label: 'B1', clientId: s.otherClientId, clientName: '[TEST-R51] לקוח ב', due: shiftDay(t, -30), invoiceDate: shiftDay(t, -60), amount: 2200, pdf: false })
s.ev = { A1: A1.event.id, A2: A2.event.id, A3: A3.event.id, B1: B1.event.id }
saveState(s); console.log('seeded', JSON.stringify(s.ev))
