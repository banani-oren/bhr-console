// Repair 46 QA — "בטל הפקה": RPC + edge function against the REAL database. Throwaway [TEST-R46] data only. No Paperless call at all.
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { svc, signIn, makeDeal, getEvent, state, sql } from './lib.mjs'

const BS = String.fromCharCode(92)
const root = process.cwd().split(BS).join('/'), tmp = process.env.TEMP.split(BS).join('/')
writeFileSync(`${tmp}/r46-be-entry.ts`, `export { buildBillingEventPatch } from '${root}/supabase/functions/send-billing-email/lib/billingEvents.ts'\n`)
execSync(`npx rolldown "${tmp}/r46-be-entry.ts" --format esm --platform node -o "${tmp}/r46-be.bundle.mjs"`, { stdio: 'pipe' })
const { buildBillingEventPatch } = await import(pathToFileURL(`${tmp}/r46-be.bundle.mjs`).href)

let fails = 0
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`) }
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 1, 2, 3])
const s = state()
const adm = await signIn('admin'), ad2 = await signIn('administration'), rec = await signIn('recruiter')
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const COLS = ['status', 'invoice_number', 'invoice_date', 'invoice_sent', 'invoice_send_date', 'invoice_send_date_is_manual', 'due_date', 'due_date_is_manual', 'payment_date', 'receipt_number']
const pick = (e) => Object.fromEntries(COLS.map((c) => [c, e[c]]))

async function makeIssued(label, o = {}) {
  const d = await makeDeal({ label, fake: true, positionNumber: '1572', candidateNumber: '92966', events: [{ amount: 1000, advance: 1000, status: 'to_bill' }, { amount: 600, status: 'pending' }] })
  const ev = d.events[1]
  const num = String(88000 + Math.floor(Math.random() * 900))
  const path = `${d.clientId}/${num}.pdf`
  await svc.storage.from('paperless-invoices').upload(path, PDF, { contentType: 'application/pdf', upsert: true })
  const patch = { invoice_number: num, invoice_date: today, status: 'billed', invoice_sent: true, invoice_send_date: today, invoice_send_date_is_manual: false,
    paperless_issue_status: o.status ?? 'issued', paperless_document_id: 'doc' + num, paperless_pdf_path: o.noPdf ? null : path, paperless_issue_started_at: new Date().toISOString() }
  if (o.status === 'unknown' || o.status === 'failed' || o.status === 'issuing') { patch.invoice_number = null; patch.invoice_date = null; patch.status = 'pending'; patch.invoice_sent = false; patch.invoice_send_date = null; patch.paperless_pdf_path = null }
  if (o.paid) Object.assign(patch, { receipt_number: 'R' + num, payment_date: today, status: 'paid' })
  if (o.stale) patch.paperless_issue_started_at = new Date(Date.now() - 20 * 60000).toISOString()
  const { error } = await svc.from('billing_events').update(patch).eq('id', ev.id)
  if (error) throw new Error(error.message)
  return { d, id: ev.id, num, path }
}
const rpc = (c, id, confirmed = true) => c.client.rpc('bhr_release_paperless_issue', { p_event_id: id, p_confirmed: confirmed })

console.log('— RPC: authorization & confirmation —')
{
  const a = await makeIssued('AUTH')
  const noConf = await rpc(adm, a.id, false)
  check('admin without confirmation → release_not_confirmed', noConf.error?.message.includes('release_not_confirmed'), JSON.stringify(noConf.error))
  check('  row untouched', (await getEvent(a.id)).invoice_number === a.num)
  for (const [n, c] of [['administration', ad2], ['recruiter', rec]]) {
    const r = await rpc(c, a.id, true)
    check(`${n} → forbidden (42501)`, r.error?.code === '42501', JSON.stringify(r.error))
  }
  const anon = (await import('./lib.mjs')).anon()
  const ra = await anon.rpc('bhr_release_paperless_issue', { p_event_id: a.id, p_confirmed: true })
  check('anon → denied', !!ra.error && ra.error.code !== undefined, JSON.stringify(ra.error))
  check('  row still untouched after all denials', (await getEvent(a.id)).invoice_number === a.num && (await getEvent(a.id)).paperless_issue_status === 'issued')
}

console.log('— RPC: paid is blocked —')
{
  const p = await makeIssued('PAID', { paid: true })
  const r = await rpc(adm, p.id)
  check('paid event → "לא ניתן לבטל הפקה של חיוב ששולם"', r.error?.message.includes('לא ניתן לבטל הפקה של חיוב ששולם'), JSON.stringify(r.error))
  const e = await getEvent(p.id)
  check('  paid row untouched', e.invoice_number === p.num && e.receipt_number && e.paperless_issue_status === 'issued')
}

console.log('— RPC: result EQUALS clearing the number by hand —')
{
  for (const variant of ['approved-billed', 'cancelled', 'future-billing-date']) {
    const A = await makeIssued('EQA-' + variant), B = await makeIssued('EQB-' + variant)
    if (variant === 'cancelled') for (const x of [A, B]) await svc.from('billing_events').update({ status: 'cancelled' }).eq('id', x.id)
    if (variant === 'future-billing-date') for (const x of [A, B]) await svc.from('billing_events').update({ billing_date: '2099-01-01' }).eq('id', x.id)
    // normalise both to identical field values
    for (const x of [A, B]) await svc.from('billing_events').update({ invoice_date: '2026-12-01', invoice_send_date: '2026-12-03', invoice_send_date_is_manual: true }).eq('id', x.id)
    const before = await getEvent(A.id)
    // A: the manual path (the browser's saveField → buildBillingEventPatch('invoice_number','')), applied as the same single UPDATE
    const patch = buildBillingEventPatch(before, 'invoice_number', '', true)
    await svc.from('billing_events').update(patch).eq('id', A.id)
    // B: the release RPC
    const rr = await rpc(adm, B.id)
    const ea = await getEvent(A.id), eb = await getEvent(B.id)
    check(`${variant}: RPC ok`, !rr.error, JSON.stringify(rr.error))
    check(`${variant}: all invoice/status/due/send columns identical to a manual clear`, JSON.stringify(pick(ea)) === JSON.stringify(pick(eb)), JSON.stringify([pick(ea), pick(eb)]))
    check(`${variant}: invoice_number/date null, sent false, status = ${eb.status}`, eb.invoice_number === null && eb.invoice_date === null && eb.invoice_sent === false && eb.invoice_send_date === null && eb.invoice_send_date_is_manual === false)
    check(`${variant}: every paperless_* column cleared`, ['paperless_issue_status', 'paperless_issue_started_at', 'paperless_document_id', 'paperless_pdf_path', 'paperless_issue_error'].every((c) => eb[c] === null))
    if (variant === 'approved-billed') check('  status back to to_bill/pending (not billed)', ['to_bill', 'pending'].includes(eb.status), eb.status)
    if (variant === 'cancelled') check('  cancelled stays cancelled', eb.status === 'cancelled')
    if (variant === 'future-billing-date') check('  future billing date → pending', eb.status === 'pending', eb.status)
  }
}

console.log('— RPC: unknown / failed / issuing —')
{
  for (const st of ['unknown', 'failed']) {
    const x = await makeIssued('ST-' + st, { status: st })
    const r = await rpc(adm, x.id)
    const e = await getEvent(x.id)
    check(`${st} → released`, !r.error && e.paperless_issue_status === null && e.invoice_number === null, JSON.stringify(r.error))
  }
  const fresh = await makeIssued('ISSUING', { status: 'issuing' })
  const r = await rpc(adm, fresh.id)
  check('fresh issuing → refused (nothing to release)', r.error?.message.includes('release_nothing_to_release'), JSON.stringify(r.error))
  const stale = await makeIssued('STALE', { status: 'issuing', stale: true })
  const r2 = await rpc(adm, stale.id)
  check('stale issuing (>5 min) → released', !r2.error && (await getEvent(stale.id)).paperless_issue_status === null, JSON.stringify(r2.error))
  const none = await makeDeal({ label: 'PLAIN', fake: true })
  const r3 = await rpc(adm, none.events[1].id)
  check('event with no issue on record → refused', r3.error?.message.includes('release_nothing_to_release'), JSON.stringify(r3.error))
}

console.log('— edge function release-paperless-issue (deployed) —')
{
  const call = (c, body) => c.client.functions.invoke('release-paperless-issue', { body })
  const x = await makeIssued('EDGE')
  const forb = []
  for (const [n, c] of [['administration', ad2], ['recruiter', rec]]) { const r = await call(c, { event_id: x.id, confirmed: true }); forb.push(`${n}:${r.error?.context?.status}`) }
  check('administration + recruiter → 403', forb.every((f) => f.endsWith(':403')), forb.join(','))
  const un = await fetch(`${process.env.VITE_URL ?? ''}`).catch(() => null); void un
  const r0 = await call(adm, { event_id: x.id, confirmed: false })
  check('without confirmed → not_confirmed, row untouched', r0.data?.code === 'not_confirmed' && (await getEvent(x.id)).invoice_number === x.num, JSON.stringify(r0.data))
  const r1 = await call(adm, { event_id: x.id, confirmed: true })
  check('admin + confirmed → ok', r1.data?.ok === true && r1.data.released === true, JSON.stringify(r1.data))
  const e = await getEvent(x.id)
  check('  row released (number cleared)', e.invoice_number === null && e.paperless_issue_status === null && e.paperless_pdf_path === null)
  check('  PDF moved to released/<client>/<number>-<timestamp>.pdf', typeof r1.data?.pdf_moved_to === 'string' && new RegExp(`^released/${x.d.clientId}/${x.num}-\\d{14}\\.pdf$`).test(r1.data.pdf_moved_to), r1.data?.pdf_moved_to)
  const oldGone = await svc.storage.from('paperless-invoices').download(x.path)
  const newThere = r1.data?.pdf_moved_to ? await svc.storage.from('paperless-invoices').download(r1.data.pdf_moved_to) : { error: 'x' }
  check('  old path no longer holds the file; moved file exists and is the same bytes (NOT deleted)', !!oldGone.error && !newThere.error && (await newThere.data.arrayBuffer()).byteLength === PDF.length)
  const again = await call(adm, { event_id: x.id, confirmed: true })
  check('  second release → nothing to release', again.data?.code === 'nothing', JSON.stringify(again.data))
  // audit log
  const au = await sql(`select actor_id, action, changes from audit_log where table_name='billing_events' and row_id='${x.id}' order by id desc limit 3`)
  const hit = Array.isArray(au.body) ? au.body.find((r) => r.changes?.invoice_number?.old === x.num) : null
  check('  audit_log row: names the admin, shows invoice_number old→null and paperless status old→null', !!hit && hit.actor_id === s.users.admin.id && hit.changes.invoice_number.new === null && hit.changes.paperless_issue_status?.old === 'issued', JSON.stringify(au.body).slice(0, 400))
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exit(fails ? 1 : 0)
