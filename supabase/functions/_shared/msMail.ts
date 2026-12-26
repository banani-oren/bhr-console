// Repair 70 — Microsoft Graph calls on Oren's mailbox for the missing-invoices flow (delegated). `f` is injected (real: fetch;
// QA: a mock Graph). Never logs a token. The ONLY writes are: forward (to the Paperless inbox), create a draft (Drafts folder),
// sendMail to Oren himself — each called only from an explicit handler action. Repair 85: + a new message with ONE file to the Paperless
// inbox and a reply DRAFT (both on Oren's click only), and the forward of an exact match under a per-supplier rule Oren switched on.
import type { Fetch } from './msGraph.ts'

export const GRAPH = 'https://graph.microsoft.com/v1.0'
export class GraphError extends Error {
  constructor(public code: string, public status: number) { super(code) }
}
const auth = (token: string) => ({ Authorization: `Bearer ${token}` })

export type FoundMessage = {
  id: string; subject: string; fromAddress: string; fromName: string; receivedAt: string; bodyPreview: string
  hasAttachments: boolean; webLink: string | null; attachmentNames: string[]
  /** Repair 73: the recipients (a message Oren sent himself to the Paperless inbox) + the conversation */
  toAddresses?: string[]; conversationId?: string | null
}
type RawMsg = {
  id: string; subject?: string; receivedDateTime?: string; bodyPreview?: string; hasAttachments?: boolean; webLink?: string
  from?: { emailAddress?: { address?: string; name?: string } }
  toRecipients?: { emailAddress?: { address?: string } }[]; conversationId?: string; sentDateTime?: string
}
const toFound = (m: RawMsg): FoundMessage => ({
  id: m.id, subject: m.subject ?? '', fromAddress: m.from?.emailAddress?.address ?? '', fromName: m.from?.emailAddress?.name ?? '',
  receivedAt: m.receivedDateTime ?? '', bodyPreview: m.bodyPreview ?? '', hasAttachments: !!m.hasAttachments, webLink: m.webLink ?? null, attachmentNames: [],
  toAddresses: (m.toRecipients ?? []).map((r) => (r.emailAddress?.address ?? '').toLowerCase()).filter(Boolean), conversationId: m.conversationId ?? null,
})

/** GET /me/messages?$search="<kql>" — every folder of the mailbox. READ-ONLY. */
export async function searchMessages(f: Fetch, token: string, kql: string, top = 25): Promise<FoundMessage[]> {
  const q = `$search=${encodeURIComponent(`"${kql.replace(/"/g, '')}"`)}&$top=${top}&$select=id,subject,from,receivedDateTime,hasAttachments,bodyPreview,webLink,toRecipients,conversationId`
  const r = await f(`${GRAPH}/me/messages?${q}`, { method: 'GET', headers: auth(token) })
  if (r.status === 401 || r.status === 403) throw new GraphError('graph_forbidden', r.status)
  if (r.status === 429) throw new GraphError('throttled', r.status)
  if (!r.ok) throw new GraphError('graph_error', r.status)
  const j = (await r.json()) as { value?: RawMsg[] }
  return (j.value ?? []).map(toFound)
}

/** GET /me/messages/{id}/attachments?$select=name — names only, never the bytes. READ-ONLY. */
export async function attachmentNames(f: Fetch, token: string, messageId: string): Promise<string[]> {
  const r = await f(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}/attachments?$select=name,contentType,size`, { method: 'GET', headers: auth(token) })
  if (!r.ok) return []
  const j = (await r.json()) as { value?: { name?: string }[] }
  return (j.value ?? []).map((a) => a.name ?? '').filter(Boolean)
}

// ── Repair 73 (all READ-ONLY) ──
export type AttachmentMeta = { name: string; contentType: string; size: number; isInline: boolean }
/** GET /me/messages/{id}/attachments?$select=name,contentType,size,isInline — metadata only, never the bytes. */
export async function attachmentMeta(f: Fetch, token: string, messageId: string): Promise<AttachmentMeta[]> {
  const r = await f(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}/attachments?$select=name,contentType,size,isInline`, { method: 'GET', headers: auth(token) })
  if (!r.ok) return []
  const j = (await r.json()) as { value?: { name?: string; contentType?: string; size?: number; isInline?: boolean }[] }
  return (j.value ?? []).filter((a) => a.name).map((a) => ({ name: a.name!, contentType: a.contentType ?? '', size: Number(a.size ?? 0), isInline: !!a.isInline }))
}
/** GET /me/messages/{id}?$select=subject,receivedDateTime,body — one message's body (HTML). A GET never marks a message read. */
export async function messageBody(f: Fetch, token: string, messageId: string): Promise<{ subject: string; receivedAt: string; html: string } | null> {
  const r = await f(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}?$select=subject,receivedDateTime,body`, { method: 'GET', headers: auth(token) })
  if (!r.ok) return null
  const j = (await r.json()) as { subject?: string; receivedDateTime?: string; body?: { content?: string } }
  return { subject: j.subject ?? '', receivedAt: j.receivedDateTime ?? '', html: j.body?.content ?? '' }
}
/** GET /me/mailFolders/sentitems/messages?$search="to:<address>" — what Oren already sent to that address (newest first by our sort). */
export async function sentTo(f: Fetch, token: string, address: string, top = 100): Promise<(FoundMessage & { sentAt: string })[]> {
  const q = `$search=${encodeURIComponent(`"to:${address.replace(/"/g, '')}"`)}&$top=${top}&$select=id,subject,from,receivedDateTime,sentDateTime,hasAttachments,bodyPreview,webLink,toRecipients,conversationId`
  const r = await f(`${GRAPH}/me/mailFolders/sentitems/messages?${q}`, { method: 'GET', headers: auth(token) })
  if (r.status === 401 || r.status === 403) throw new GraphError('graph_forbidden', r.status)
  if (r.status === 429) throw new GraphError('throttled', r.status)
  if (!r.ok) throw new GraphError('graph_error', r.status)
  const j = (await r.json()) as { value?: RawMsg[] }
  return (j.value ?? []).map((m) => ({ ...toFound(m), sentAt: m.sentDateTime ?? m.receivedDateTime ?? '' }))
}

/** POST /me/messages/{id}/forward → 202. One recipient, no comment. */
export async function forwardMessage(f: Fetch, token: string, messageId: string, to: string): Promise<{ ok: boolean; status: number }> {
  const r = await f(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}/forward`, {
    method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ comment: '', toRecipients: [{ emailAddress: { address: to } }] }),
  })
  return { ok: r.status === 202 || r.status === 200, status: r.status }
}

/** POST /me/messages → a DRAFT in Oren's Drafts (never sent). 201 → { id, webLink }. */
export async function createDraft(f: Fetch, token: string, m: { subject: string; html: string; to: string[]; attachments: { name: string; contentType: string; contentBytesB64: string }[] }):
  Promise<{ ok: boolean; status: number; id: string | null; webLink: string | null }> {
  const r = await f(`${GRAPH}/me/messages`, {
    method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subject: m.subject,
      body: { contentType: 'HTML', content: m.html },
      toRecipients: m.to.map((address) => ({ emailAddress: { address } })),
      attachments: m.attachments.map((a) => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: a.name, contentType: a.contentType, contentBytes: a.contentBytesB64 })),
    }),
  })
  const j = (await r.json().catch(() => ({}))) as { id?: string; webLink?: string }
  return { ok: r.status === 201 || r.status === 200, status: r.status, id: j.id ?? null, webLink: j.webLink ?? null }
}

/** POST /me/sendMail with saveToSentItems:false (Oren's own reminder list — not kept in Sent Items). 202 = sent. */
export async function sendToSelf(f: Fetch, token: string, m: { subject: string; html: string; to: string }): Promise<{ ok: boolean; status: number }> {
  const r = await f(`${GRAPH}/me/sendMail`, {
    method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { subject: m.subject, body: { contentType: 'HTML', content: m.html }, toRecipients: [{ emailAddress: { address: m.to } }] }, saveToSentItems: false }),
  })
  return { ok: r.status === 202 || r.status === 200, status: r.status }
}

// ── Repair 82 (READ-ONLY search + the delete of a QA draft only) ──
export type ContactMessage = { id: string; subject: string; fromAddress: string; fromName: string; replyTo: string[]; otherAddresses: string[]; receivedAt: string; bodyPreview: string; hasAttachments: boolean; conversationId: string | null }
/** GET /me/messages?$search="<kql>" with the reply-to / to / cc addresses — to find who at a supplier sends invoices. READ-ONLY.
 *  Repair 87: a quote inside the KQL is escaped, not deleted — "תמי 4" is searched as a phrase. */
export async function searchContacts(f: Fetch, token: string, kql: string, top = 40): Promise<ContactMessage[]> {
  const q = `$search=${encodeURIComponent(`"${kql.replace(/\\/g, '').replace(/"/g, '\\"')}"`)}&$top=${top}&$select=id,subject,from,replyTo,toRecipients,ccRecipients,receivedDateTime,hasAttachments,bodyPreview,conversationId`
  const r = await f(`${GRAPH}/me/messages?${q}`, { method: 'GET', headers: auth(token) })
  if (r.status === 401 || r.status === 403) throw new GraphError('graph_forbidden', r.status)
  if (r.status === 429) throw new GraphError('throttled', r.status)
  if (!r.ok) throw new GraphError('graph_error', r.status)
  type A = { emailAddress?: { address?: string; name?: string } }
  const j = (await r.json()) as { value?: (RawMsg & { replyTo?: A[]; ccRecipients?: A[] })[] }
  const addr = (a: A[] | undefined) => (a ?? []).map((x) => (x.emailAddress?.address ?? '').toLowerCase()).filter(Boolean)
  return (j.value ?? []).map((m) => ({
    id: m.id, subject: m.subject ?? '', fromAddress: (m.from?.emailAddress?.address ?? '').toLowerCase(), fromName: m.from?.emailAddress?.name ?? '',
    replyTo: addr(m.replyTo), otherAddresses: [...addr(m.toRecipients), ...addr(m.ccRecipients)], receivedAt: m.receivedDateTime ?? '', bodyPreview: m.bodyPreview ?? '', hasAttachments: !!m.hasAttachments, conversationId: m.conversationId ?? null,
  }))
}
/** DELETE /me/messages/{id} — used ONLY for a [TEST-R82] draft the QA created (the handler checks the subject + recipient). */
export async function deleteMessage(f: Fetch, token: string, messageId: string): Promise<{ ok: boolean; status: number }> {
  const r = await f(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE', headers: auth(token) })
  return { ok: r.status === 204 || r.status === 200, status: r.status }
}

// ── Repair 85 — the fixes of an e-mail Paperless rejected (each called only from an explicit click of Oren's: action inbox_fix) ──
export type AttachmentRef = AttachmentMeta & { id: string }
/** GET /me/messages/{id}/attachments?$select=id,name,contentType,size,isInline — metadata + ids, never the bytes. READ-ONLY. */
export async function attachmentRefs(f: Fetch, token: string, messageId: string): Promise<AttachmentRef[]> {
  const r = await f(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}/attachments?$select=id,name,contentType,size,isInline`, { method: 'GET', headers: auth(token) })
  if (!r.ok) return []
  const j = (await r.json()) as { value?: { id?: string; name?: string; contentType?: string; size?: number; isInline?: boolean }[] }
  return (j.value ?? []).filter((a) => a.id && a.name).map((a) => ({ id: a.id!, name: a.name!, contentType: a.contentType ?? '', size: Number(a.size ?? 0), isInline: !!a.isInline }))
}
/** GET one file attachment's bytes (base64) — passed straight on to the Paperless inbox, never stored. */
export async function attachmentBytes(f: Fetch, token: string, messageId: string, attachmentId: string): Promise<{ name: string; contentType: string; contentBytes: string } | null> {
  const r = await f(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`, { method: 'GET', headers: auth(token) })
  if (!r.ok) return null
  const j = (await r.json()) as { name?: string; contentType?: string; contentBytes?: string }
  return j.contentBytes ? { name: j.name ?? 'document', contentType: j.contentType ?? 'application/octet-stream', contentBytes: j.contentBytes } : null
}
/** POST /me/sendMail — a NEW message carrying ONE file to ONE address (the Paperless inbox; the caller checks it). Kept in Sent Items. */
export async function sendFileTo(f: Fetch, token: string, m: { to: string; subject: string; file: { name: string; contentType: string; contentBytes: string } }): Promise<{ ok: boolean; status: number }> {
  const r = await f(`${GRAPH}/me/sendMail`, {
    method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { subject: m.subject, body: { contentType: 'Text', content: '' }, toRecipients: [{ emailAddress: { address: m.to } }],
      attachments: [{ '@odata.type': '#microsoft.graph.fileAttachment', name: m.file.name, contentType: m.file.contentType, contentBytes: m.file.contentBytes }] }, saveToSentItems: true }),
  })
  return { ok: r.status === 202 || r.status === 200, status: r.status }
}
/** POST /me/messages/{id}/createReply — a reply DRAFT in Oren's Drafts (never sent by the console), then the text is set on it. */
export async function createReplyDraft(f: Fetch, token: string, messageId: string, html: string): Promise<{ ok: boolean; status: number; id: string | null; webLink: string | null }> {
  const r = await f(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}/createReply`, { method: 'POST', headers: { ...auth(token), 'Content-Type': 'application/json' }, body: JSON.stringify({}) })
  const j = (await r.json().catch(() => ({}))) as { id?: string; webLink?: string; body?: { content?: string } }
  if (!(r.status === 201 || r.status === 200) || !j.id) return { ok: false, status: r.status, id: null, webLink: null }
  const u = await f(`${GRAPH}/me/messages/${encodeURIComponent(j.id)}`, { method: 'PATCH', headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: { contentType: 'HTML', content: html + (j.body?.content ?? '') } }) })
  return { ok: u.ok, status: u.status, id: j.id, webLink: j.webLink ?? null }
}
