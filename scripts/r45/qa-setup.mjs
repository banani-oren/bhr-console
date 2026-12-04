// Seeds the [TEST-R45] deals the browser QA needs (service role + the real handler with a MOCK Paperless). No real Paperless call.
import { svc, makeDeal, getEvent, signIn, state, saveState } from './lib.mjs'
import { loadHandler } from './bundle.mjs'

const { handle, PaperlessError: PErr } = await loadHandler()
const adm = await signIn('admin')
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 1, 2, 3, 4, 5, 6, 7, 8, 9])
const S3 = 'https://ezradb.s3.eu-west-1.amazonaws.com/documents/2612/x.pdf'
const issue = (eventId, put) => handle({ action: 'issue', event_id: eventId }, adm.id, { userClient: adm.client, admin: svc, put, download: async () => PDF, now: () => new Date() })
const nums = { positionNumber: '1572', candidateNumber: '92966' }

const qa = {}
const mk = async (label, o = {}) => { const d = await makeDeal({ label, ...nums, ...o }); qa[label] = d.events.map((e) => e.id); return d }

await mk('REAL')                                   // real-linked client: used ONLY for the single real preview
await mk('FAKE', { fake: true })                   // fake Paperless card: every mocked issue flow
await mk('UNLINKED', { linked: false })
await mk('NONUM', { fake: true, candidateNumber: null })
await mk('HAD', { fake: true, service: 'הדרכה' })
await mk('UNAPP', { fake: true, approved: false })
const inv = await mk('INV', { fake: true, events: [{ amount: 500, status: 'billed' }] })
await svc.from('billing_events').update({ invoice_number: '77001', invoice_date: '2026-12-01' }).eq('id', inv.events[0].id)
await mk('MANUAL', { fake: true })
const unk = await mk('UNK', { fake: true })
await svc.from('billing_events').update({ paperless_issue_status: 'unknown', paperless_issue_started_at: new Date().toISOString(), paperless_issue_error: 'timeout' }).eq('id', unk.events[1].id)
const ing = await mk('ISSUING', { fake: true })
await svc.from('billing_events').update({ paperless_issue_status: 'issuing', paperless_issue_started_at: new Date().toISOString() }).eq('id', ing.events[1].id)
const iss = await mk('ISS', { fake: true })
const r1 = await issue(iss.events[1].id, async () => ({ invoices: [{ sInvoiceNumber: '99201', sDocumentID: 'd99201', sURL: S3 }] }))
const nop = await mk('ISSNOPDF', { fake: true })
const r2 = await issue(nop.events[1].id, async (path) => { if (path.includes('search')) throw new PErr(5, 'x', 400); return { invoices: [{ sInvoiceNumber: '99202', sDocumentID: 'd99202' }] } })
console.log('ISS', JSON.stringify(r1.json), '\nISSNOPDF', JSON.stringify(r2.json))
// stored PDF for the mocked "issue ok" screen's download button
const s = state()
await svc.storage.from('paperless-invoices').upload(`${s.fakeClientId}/99301.pdf`, PDF, { contentType: 'application/pdf', upsert: true })
saveState({ ...s, qa })
console.log('seeded', Object.keys(qa).join(','), '| ISS row:', JSON.stringify((await getEvent(iss.events[1].id)).paperless_pdf_path))
