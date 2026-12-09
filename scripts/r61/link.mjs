// Repair 61 — shared test wiring for the receipt LINK flow (a "מסמך המשך" made in Paperless, linked by the console).
// Used by the r61 harness and by the receipt sections of the r56 / r58 / r60 harnesses that used to ISSUE a receipt.
export const FAKE_SID = 'r45fakeid0' // the [TEST] client card of the r45/r56/r58/r60 seeds (never a real Paperless card)
export const S3 = 'https://ezradb.s3.eu-west-1.amazonaws.com/documents/2612/r61.pdf'
export const SIGN_KEY = 'r61-test-sign-key' // test wiring only; the deployed function signs with its own service-role key

/** A documents.search row as Paperless returns it (verified shape, 2026-12-09). */
export const rdoc = (num, o = {}) => ({
  sDocumentID: o.docId ?? 'rd' + num,
  dt: (o.dt ?? '2026-12-08') + 'T00:00:00',
  sDocNumber: String(num),
  sURL: o.url === undefined ? S3 : o.url,
  iAmount100: o.amount ?? 60000,
  iVAT100: o.vat ?? Math.round((o.amount ?? 60000) * 0.18),
  sClientID: o.sid ?? FAKE_SID,
  sInvoiceType: o.type ?? 'InvoiceReceipt',
  ...(o.tax ? { sTaxConfirm: o.tax } : {}),
  ...(o.closed ? { bClosed: true } : {}),
  ...(o.items ? { aItems: o.items } : {}),
})

/**
 * Link `doc` to `eventId` through the real handler: ONE mocked link_search, then link_confirm with the token of that number.
 * `run(mock, body)` calls the handler with the harness's deps; `mockFn(handlers)` builds a mock Paperless.
 */
export async function linkReceipt(run, mockFn, eventId, doc, extra = []) {
  const m = mockFn({ '/api/documents/search': { documents: [doc, ...extra] } })
  const s = await run(m, { action: 'link_search', event_id: eventId })
  const cand = s.json.candidates?.find((c) => c.number === String(doc.sDocNumber))
  if (!cand) return { s, c: null, m }
  const mc = mockFn({})
  const c = await run(mc, { action: 'link_confirm', event_id: eventId, token: cand.token })
  return { s, c, m, mc }
}
