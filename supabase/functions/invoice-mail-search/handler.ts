// Repair 70 — invoice-mail-search: the missing-invoices flow on Oren's mailbox (Microsoft Graph, delegated).
// Actions (admin, one click each — checked by the entry point):
//   search        A: for every "חסרה חשבונית" charge of the month → mailbox search (READ-ONLY) → invoice_candidates
//   forward       B: forward the chosen found messages to the Paperless expense inbox (stored address, *@mail.paperless.tax only)
//   find_idit / set_idit   C: find עידית's address in the mailbox / store it after Oren confirms it
//   draft_idit    C: a DRAFT in Oren's Outlook Drafts (never sent by the console) + the "סיכום לעידית" PDF
//   send_missing  D: ONE message to oren@banani-hr.com with what was NOT found (Sun–Thu 09:00–17:00, else queued)
//   status        the month's summary
//   feedback      Repair 73: read Paperless's answers (notifications@paperless.tax, READ-ONLY) → invoice_forwards.result
//   auto_search   Repair 85: the automatic search (also on every cron tick when due) + new-mail scan + the per-supplier auto-forward rule
//   inbox_scan / inbox_fix / inbox_done   Repair 85: every Paperless answer (any sender) → paperless_inbox_events + the one-click fixes
// Every log row is stamped with deps.now() (the guards compare against the same clock).
// Cron (shared secret, no user): tick = dispatch the queue + advance the monthly run (E): sync → search → notify.
// Dependency-injected (DB client, fetch, clock, the call to the sibling functions) so scripts/r70/harness.mjs runs this exact
// code against a MOCK Microsoft. No environment flag swaps the mock in production. One attempt per send; no automatic retry.
import { coveredMonths, reconcileExpenses, reconMonth, invoiceRequestText, type ReconDecision, type ReconExpense, type ReconAlias, type ReconMovement, type ReconLink, type ReconSeriesRule, toCategoryRules, CATEGORY_RULE_COLS, APPROVAL_COLS, type RuleApproval } from './lib/expenseMatch.ts'
import { ownerTransfers, type EvMovement, type Fingerprint } from './lib/movementEvidence.ts'
import {
  amountSearchAmounts, buildAmountKql, buildKql, daysBetween, DOUBLE_CLICK_MS, FOUND_SCORE, isWorkingTime, iditDraftHtml, iditPdfName, iditSubject, isKartessetFor, jerusalemDate,
  MAX_FORWARDS_PER_CLICK, missingListHtml, missingSubject, monthlyRunDue, nextWorkingSlot, OREN_EMAIL, PAPERLESS_INBOX_RE, pickBest,
  prevYm, scoreMessage, searchWindow, sendsByMail, termsFor, APP_URL, type MailItem, type MailMessage, type MissingLine,
} from './lib/invoiceMail.ts'
import { decryptText, encryptText } from './lib/tokenCrypto.ts'
import { MsError, refreshMailRwTokens, type Fetch, type MsCfg } from './lib/msGraph.ts'
import { attachmentBytes, attachmentMeta, attachmentNames, attachmentRefs, createDraft, createReplyDraft, deleteMessage, forwardMessage, GraphError, messageBody, searchContacts, searchMessages, sendFileTo, sendToSelf, sentTo } from './lib/msMail.ts'
import {
  ASK_PDF_HTML, AUTO_RESEARCH_MS, autoForwardCheck, autoSearchable, autoSearchDue, chooseFix, exactAmountIn, inboxResultOf, notificationSender, originalKql, pickOriginal, senderMerchants,
} from './lib/mailAutomation.ts' // Repair 85
import {
  addressOnPage, chooseContact, clientDomainsOf, contactFresh, contactKql, contactKql2, contactKqlTo, contactTerms, domainOf, hasUsable, isContactPage, isEmail, isForeignSupplier, isJobBoard, isManualContact, isNoReply, isOurs, personalAreaFor, publicHttps, rankContacts,
  requestHtml, requestSubject, sameSite, senderMatches, SITE_MAX_PAGES, siteContacts, siteLinks, sitePages, supplierDomains, TEST_PREFIX, WEB_MAX_SUPPLIERS, webName,
  type ContactChecked, type RequestLine, type SupplierContact, type WebAnswer,
} from './lib/supplierContact.ts' // Repair 87: two mail passes, the supplier's site, the web
import {
  classifyAttachment, correlate, documentStatus, htmlToText, invoiceLink, parseNotification, priorForward, PAPERLESS_NOTIFY_FROM,
  type FwdRow, type NotifyMsg, type SentMessage,
} from './lib/paperlessFeedback.ts'

// deno-lint-ignore no-explicit-any
type Sb = any
export type Deps = {
  admin: Sb; f: Fetch; cfg: MsCfg; encKey: string; now: () => Date
  userId: string | null
  trigger: 'manual' | 'cron'
  /** cron only: call a sibling edge function (finance-sync / paperless-expenses) with the cron secret */
  callFn?: (name: string, body: Record<string, unknown>) => Promise<Record<string, unknown>>
  /** wall-clock budget of one invocation (ms) */
  budgetMs?: number
  /** QA only: use this profile's connection row (the deployed entry never sets it → the newest connection = Oren's) */
  connProfileId?: string | null
  /** QA only (Repair 85): the automatic run / scan / auto-forward see only these charges (the deployed entry never sets it → all) */
  autoScope?: (m: { id: string; merchant_norm: string; txn_date: string }) => boolean
  /** Repair 87: ONE Claude call with the server-side web search. Gets ONLY the supplier's name + domain. Missing = no key → the step is skipped */
  webSearch?: (q: { name: string; domain: string | null }) => Promise<WebSearchResult>
}
export type WebSearchResult = { ok: true; answer: WebAnswer } | { ok: false; /** the account refuses every call (no credit / bad key / not enabled) */ off: boolean; error: string }
export type HandlerResult = { status: number; json: Record<string, unknown> }
const ok = (json: Record<string, unknown>): HandlerResult => ({ status: 200, json: { ok: true, ...json } })
const fail = (code: string, error: string, extra: Record<string, unknown> = {}): HandlerResult => ({ status: 200, json: { ok: false, code, error, ...extra } })
const YM = /^\d{4}-\d{2}$/
const UUID = /^[0-9a-f-]{36}$/i
const MSG = {
  notConnected: 'החשבון של מיקרוסופט לא מחובר — יש לחבר אותו בעמוד הפרופיל',
  reconnect: 'החיבור למיקרוסופט פג — חבר מחדש בעמוד הפרופיל',
  consent: 'חסרה הרשאת קריאת מייל — חבר מחדש את חשבון מיקרוסופט בעמוד הפרופיל',
  busy: 'מיקרוסופט עמוסה כרגע — נסה שוב בעוד כמה דקות',
}
const must = <T>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }
const dec = (v: unknown) => { const s = String(v ?? '0'); const neg = s.startsWith('-'); const [i, f = ''] = s.replace('-', '').split('.'); const a = Number(i || '0') * 100 + Number((f + '00').slice(0, 2)); return neg ? -a : a }
const isPdf = (b: Uint8Array) => b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d
const MAX_PDF = 2 * 1024 * 1024

// ── the month's reconciliation, computed on the server with the SAME pure matcher as the tab ──
type Mov = ReconMovement & { original_amount: number | null }
export type Recon = ReturnType<typeof reconcileExpenses> & { vatBp: number; aliasNames: Map<string, string[]> }
async function page(admin: Sb, table: string, cols: string) {
  const out: Record<string, unknown>[] = []
  for (let from = 0; ; from += 1000) {
    const rows = must(await admin.from(table).select(cols).order('id').range(from, from + 999)) as Record<string, unknown>[]
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}
export async function loadRecon(admin: Sb): Promise<Recon> {
  const [movs, cats, exps, decs, aliases, syncs, settings, fps, links, rules, catRules, approvals] = await Promise.all([
    page(admin, 'finance_movements', 'id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id, provider_category, original_amount, original_currency, reference'),
    admin.from('finance_categories').select('id, name').then(must),
    page(admin, 'paperless_expenses', 'id, doc_date, supplier, supplier_ref, doc_number, account_name, amount_total, vat, currency, removed_at'),
    admin.from('expense_recon_decisions').select('*').then(must),
    admin.from('supplier_aliases').select('merchant_norm, supplier_key, supplier_name').then(must),
    admin.from('paperless_expense_syncs').select('status, window_from, window_to').then(must),
    admin.from('cashflow_settings').select('vat_rate_bp').limit(1).then(must),
    page(admin, 'private_credit_fingerprints', 'id, txn_date, amount, reference'), // Repair 71
    admin.from('movement_document_links').select('movement_id, paperless_expense_id, revoked_at').is('revoked_at', null).then(must), // Repair 72
    admin.from('recon_series_rules').select('id, paperless_expense_id, merchant_norms, payment_amount, revoked_at').is('revoked_at', null).then(must), // Repair 72
    admin.from('finance_category_rules').select(CATEGORY_RULE_COLS).then(must), // Repair 82
    admin.from('recon_rule_approvals').select(APPROVAL_COLS).then(must), // Repair 82
  ])
  const catName = new Map((cats as { id: string; name: string }[]).map((c) => [c.id, c.name]))
  const movements = movs.map((m) => ({ ...m, amount: dec(m.amount), original_amount: m.original_amount == null ? null : dec(m.original_amount), category: catName.get(m.category_id as string) ?? null })) as unknown as Mov[]
  const owner = ownerTransfers(movements as unknown as EvMovement[], fps.map((f) => ({ ...f, amount: dec(f.amount) })) as unknown as Fingerprint[])
  const r = reconcileExpenses({
    movements,
    expenses: exps.map((e) => ({ ...e, amount_total: dec(e.amount_total), vat: dec(e.vat) })) as unknown as ReconExpense[],
    decisions: decs as ReconDecision[], aliases: aliases as ReconAlias[],
    coveredMonths: coveredMonths(syncs as { status: string; window_from: string | null; window_to: string | null }[]),
    ownerTransferIds: new Set(owner.keys()),
    categoryRules: toCategoryRules(catRules as Parameters<typeof toCategoryRules>[0], catName), approvals: approvals as RuleApproval[], // Repair 82
    links: links as ReconLink[],
    seriesRules: (rules as Record<string, unknown>[]).map((r) => ({ ...r, payment_amount: dec(r.payment_amount) })) as unknown as ReconSeriesRule[],
  })
  const aliasNames = new Map<string, string[]>()
  for (const a of aliases as { merchant_norm: string; supplier_name: string | null; supplier_key: string }[]) aliasNames.set(a.merchant_norm, [...(aliasNames.get(a.merchant_norm) ?? []), a.supplier_name ?? a.supplier_key])
  const vatBp = Number((settings as { vat_rate_bp: number }[])[0]?.vat_rate_bp ?? 1800)
  return { ...r, vatBp, aliasNames }
}
const toItem = (m: Mov): MailItem => ({
  id: m.id, txn_date: m.txn_date, description: m.description, merchant_norm: m.merchant_norm, amount: m.amount, source: m.source,
  account_ref: m.account_ref, category: m.category, original_amount: m.original_amount ?? null, original_currency: m.original_currency ?? null,
})
const vatIn = (x: number, bp: number) => Math.round((x * bp) / (10000 + bp))

type Cand = { movement_id: string; status: 'found' | 'not_found'; score: number; message_id: string | null; sender: string | null; sender_name: string | null; subject: string | null; received_at: string | null; attachment_names: string[]; web_link: string | null; searched_at: string
  doc_kind?: 'document' | 'no_document' | null; prior_forward_at?: string | null } // Repair 73
/** Repair 73: a found message Paperless can read and Oren never sent there before = forwardable */
const forwardable = (c: Cand | undefined) => !!c && c.status === 'found' && c.doc_kind !== 'no_document' && !c.prior_forward_at
type Fwd = { movement_id: string; message_id: string; graph_status: string; created_at: string }

/** missing charges of the month + their candidate / forward state */
export async function monthState(admin: Sb, month: string, recon?: Recon) {
  const r = recon ?? await loadRecon(admin)
  const mo = reconMonth(r, month, r.vatBp)
  const missing = mo.rows.missing.map((x) => x.m as Mov)
  const ids = missing.map((m) => m.id)
  const cands: Cand[] = ids.length ? must(await admin.from('invoice_candidates').select('*').in('movement_id', ids)) : []
  const fwds: Fwd[] = ids.length ? must(await admin.from('invoice_forwards').select('movement_id, message_id, graph_status, created_at').in('movement_id', ids)) : []
  const candOf = new Map(cands.map((c) => [c.movement_id, c]))
  const sentFwd = new Map<string, Fwd>()
  for (const f of fwds) if (f.graph_status === 'sent') sentFwd.set(f.movement_id, f)
  const found = missing.filter((m) => !sentFwd.has(m.id) && forwardable(candOf.get(m.id)))
  const forwarded = missing.filter((m) => sentFwd.has(m.id))
  // Repair 73: found in the mail but nothing Paperless can read → still "not found" for the lists (download it from the site);
  // already sent to the Paperless inbox by Oren → neither found nor not found
  const already = missing.filter((m) => !sentFwd.has(m.id) && candOf.get(m.id)?.status === 'found' && !!candOf.get(m.id)?.prior_forward_at)
  const noDoc = missing.filter((m) => !sentFwd.has(m.id) && candOf.get(m.id)?.status === 'found' && !candOf.get(m.id)?.prior_forward_at && candOf.get(m.id)?.doc_kind === 'no_document')
  const notFound = missing.filter((m) => !sentFwd.has(m.id) && !forwardable(candOf.get(m.id)) && !already.includes(m))
  const sum = (a: Mov[]) => a.reduce((s, m) => s + m.amount, 0)
  return {
    r, mo, missing, candOf, sentFwd, found, forwarded, notFound, already, noDoc,
    summary: {
      month, missing: { count: missing.length, amount: sum(missing) }, found: { count: found.length, amount: sum(found) },
      forwarded: { count: forwarded.length, amount: sum(forwarded) }, notFound: { count: notFound.length, amount: sum(notFound) },
      noDocument: { count: noDoc.length, amount: sum(noDoc) }, alreadyForwarded: { count: already.length, amount: sum(already) }, // Repair 73
      searched: missing.filter((m) => candOf.has(m.id)).length,
      vatAtRisk: mo.vatAtRisk, vatNotFound: vatIn(sum(notFound), r.vatBp), vatAfterForward: vatIn(sum(missing) - sum(forwarded), r.vatBp),
    },
  }
}

// ── the Microsoft token (the one connection: oren@banani-hr.com) ──
async function access(deps: Deps): Promise<{ token: string } | { error: HandlerResult; expired: boolean }> {
  let cq = deps.admin.from('ms_mail_connections').select('profile_id, refresh_token_enc, last_error, ms_upn')
  if (deps.connProfileId) cq = cq.eq('profile_id', deps.connProfileId)
  const { data: conn } = await cq.order('connected_at', { ascending: false }).limit(1).maybeSingle()
  if (!conn?.refresh_token_enc) return { error: fail('not_connected', MSG.notConnected), expired: true }
  if (conn.last_error) return { error: fail('reconnect', MSG.reconnect), expired: true }
  try {
    const t = await refreshMailRwTokens(deps.f, deps.cfg, await decryptText(deps.encKey, conn.refresh_token_enc))
    const patch: Record<string, unknown> = { last_used_at: deps.now().toISOString(), last_error: null }
    if (t.refresh_token) patch.refresh_token_enc = await encryptText(deps.encKey, t.refresh_token)
    await deps.admin.from('ms_mail_connections').update(patch).eq('profile_id', conn.profile_id)
    return { token: t.access_token }
  } catch (e) {
    if (e instanceof MsError && e.code === 'invalid_grant') {
      await deps.admin.from('ms_mail_connections').update({ last_error: 'invalid_grant' }).eq('profile_id', conn.profile_id)
      return { error: fail('reconnect', MSG.reconnect), expired: true }
    }
    if (e instanceof MsError && e.code === 'needs_consent') return { error: fail('needs_consent', MSG.consent), expired: true }
    return { error: fail('ms_unavailable', 'לא ניתן להתחבר למיקרוסופט כרגע — נסה שוב בעוד רגע'), expired: false }
  }
}

// ── A: search ──
const RESEARCH_MS = 2 * 3600 * 1000
export async function runSearch(deps: Deps, month: string, opts: { runId: string; fresh?: boolean; t0: number
  /** Repair 85 (the automatic run): one recon + one token for all months, its own resume window, only the charges it searches */
  recon?: Recon; token?: string; reSearchMs?: number; foundBy?: 'manual' | 'auto'; only?: (m: Mov, c: Cand | undefined) => boolean
  /** stop (partial) after this many searched groups — the edge CPU budget (~2 s) is spent mostly on the HTTPS calls */
  maxGroups?: number }) {
  const st = await monthState(deps.admin, month, opts.recon)
  const a = opts.token ? { token: opts.token } : await access(deps)
  if ('error' in a) return { st, error: a.error, expired: a.expired, partial: false, searchedGroups: 0 }
  const budget = deps.budgetMs ?? 110_000
  const now = deps.now()
  const todo = st.missing.filter((m) => !st.sentFwd.has(m.id) && (!opts.only || opts.only(m, st.candOf.get(m.id))))
  const reSearch = opts.reSearchMs ?? RESEARCH_MS
  const groups = new Map<string, Mov[]>()
  for (const m of todo) groups.set(m.merchant_norm, [...(groups.get(m.merchant_norm) ?? []), m])
  let partial = false, searchedGroups = 0
  const sent = new SentCache(deps.admin) // Repair 73: what Oren already sent to the Paperless inbox (read lazily, once per run)
  for (const [merchant, ms] of [...groups].sort((x, y) => y[1].reduce((s, m) => s + m.amount, 0) - x[1].reduce((s, m) => s + m.amount, 0))) {
    // resume: a group searched in the last 2 hours is skipped (unless fresh)
    if (!opts.fresh && ms.every((m) => { const c = st.candOf.get(m.id); return c && now.getTime() - Date.parse(c.searched_at) < reSearch })) continue
    if (Date.now() - opts.t0 > budget) { partial = true; break }
    if (opts.maxGroups != null && searchedGroups >= opts.maxGroups) { partial = true; break }
    const items = ms.map(toItem)
    const terms = termsFor(items[0], st.r.aliasNames.get(merchant) ?? [])
    const from = items.map((i) => searchWindow(i.txn_date).from).sort()[0]
    const to = items.map((i) => searchWindow(i.txn_date).to).sort().reverse()[0]
    const kql = buildKql(terms, from, to, items.map((i) => i.amount))
    let msgs: MailMessage[] = []
    if (kql) {
      try {
        msgs = await searchMessages(deps.f, a.token, kql)
      } catch (e) {
        if (e instanceof GraphError && (e.code === 'graph_forbidden')) return { st, error: fail('needs_consent', MSG.consent), expired: true, partial: false, searchedGroups }
        if (e instanceof GraphError && e.code === 'throttled') { partial = true; break }
        continue // one failed search never fails the month; the group stays unsearched
      }
      msgs = await withIndexAmounts(deps, a.token, terms, from, to, items, msgs)
      // attachment names (never the bytes) for the most promising messages
      const pre = msgs.map((msg) => ({ msg, s: Math.max(0, ...items.map((i) => scoreMessage(i, terms, msg, st.r.vatBp).score)) }))
        .filter((x) => x.s >= 40).sort((x, y) => y.s - x.s).slice(0, Math.max(4, items.length * 2))
      for (const x of pre) x.msg.attachmentNames = await attachmentNames(deps.f, a.token, x.msg.id)
    }
    // one message ↔ one charge across months too: a message already held by another charge stays with it unless this
    // charge's claim is stronger (higher score, or the same score and a nearer date) — then the other charge loses it.
    const heldRows = msgs.length ? (must(await deps.admin.from('invoice_candidates').select('movement_id, message_id, score, finance_movements!inner(txn_date)').eq('status', 'found').in('message_id', msgs.map((m) => m.id))) as { movement_id: string; message_id: string; score: number; finance_movements: { txn_date: string } }[]) : []
    const ownIds = new Set(items.map((i) => i.id))
    const held = new Map(heldRows.filter((h) => !ownIds.has(h.movement_id)).map((h) => [h.message_id, h]))
    const dist = (txn: string, msg: MailMessage) => Math.abs(daysBetween(txn, msg.receivedAt.slice(0, 10)))
    const fwdMsgs = msgs.length ? new Set((must(await deps.admin.from('invoice_forwards').select('message_id').eq('graph_status', 'sent').in('message_id', msgs.map((m) => m.id))) as { message_id: string }[]).map((x) => x.message_id)) : new Set<string>()
    const usable = msgs.filter((msg) => {
      if (fwdMsgs.has(msg.id)) return false // already forwarded to Paperless for some charge
      const h = held.get(msg.id)
      if (!h) return true
      const mine = items.map((i) => ({ s: scoreMessage(i, terms, msg, st.r.vatBp).score, d: dist(i.txn_date, msg) })).sort((x, y) => y.s - x.s || x.d - y.d)[0]
      return !!mine && (mine.s > h.score || (mine.s === h.score && mine.d < dist(h.finance_movements.txn_date, msg)))
    })
    const picks = pickBest(items, terms, usable, st.r.vatBp)
    for (const p of picks) {
      const h = p.msg ? held.get(p.msg.id) : undefined
      if (h && p.score >= FOUND_SCORE) must(await deps.admin.from('invoice_candidates').update({ status: 'not_found', message_id: null, sender: null, sender_name: null, subject: null, received_at: null, attachment_names: [], web_link: null, searched_at: deps.now().toISOString() }).eq('movement_id', h.movement_id).eq('message_id', h.message_id))
    }
    const at = deps.now().toISOString()
    const extra = new Map<string, Record<string, unknown>>()
    for (const p of picks) if (p.msg && p.score >= FOUND_SCORE) extra.set(p.itemId, await readability(deps, a.token, p.msg, terms.domains, sent))
    const itemOf = new Map(items.map((i) => [i.id, i]))
    const foundBy = opts.foundBy ?? 'manual'
    const rows = picks.map((p) => p.msg && p.score >= FOUND_SCORE
      ? { movement_id: p.itemId, month, run_id: opts.runId, status: 'found', score: p.score, message_id: p.msg.id, sender: p.msg.fromAddress, sender_name: p.msg.fromName, subject: p.msg.subject.slice(0, 500), received_at: p.msg.receivedAt || null, attachment_names: p.msg.attachmentNames.slice(0, 10), web_link: p.msg.webLink ?? null, searched_at: at, ...extra.get(p.itemId),
          match_reasons: reasonsOf(itemOf.get(p.itemId)!, p.msg, p.reasons), found_by: foundBy } // Repair 85
      : { movement_id: p.itemId, month, run_id: opts.runId, status: 'not_found', score: p.score, message_id: null, sender: null, sender_name: null, subject: null, received_at: null, attachment_names: [], web_link: null, searched_at: at, ...NO_EXTRA, match_reasons: [], found_by: foundBy })
    must(await deps.admin.from('invoice_candidates').upsert(rows, { onConflict: 'movement_id' }))
    searchedGroups++
  }
  return { st: await monthState(deps.admin, month, st.r), error: null, expired: false, partial, searchedGroups }
}

/** Repair 85: the evidence of a found message (scoreMessage reasons) + 'exact_amount' when the charge's amount (±₪1, with agorot) is in it */
function reasonsOf(item: MailItem, msg: MailMessage, reasons: string[]): string[] {
  const out = reasons.filter((r) => !r.startsWith('days:')).slice(0, 8)
  if (exactAmountIn(item, `${msg.subject} ${msg.bodyPreview} ${msg.attachmentNames.join(' ')}`, msg.indexAmounts ?? [])) out.push('exact_amount')
  return out
}
/**
 * Repair 73 follow-up: one extra search per distinct amount of the group not already seen in a message (≤ 3) — the supplier search narrowed to the amount. The
 * mailbox index reads PDF text, so the messages it returns carry that amount (indexAmounts); messages the main search missed are
 * added. Best effort and READ-ONLY: a failed call only means no index amounts.
 */
async function withIndexAmounts(deps: Deps, token: string, terms: ReturnType<typeof termsFor>, from: string, to: string, items: MailItem[], msgs: MailMessage[]): Promise<MailMessage[]> {
  const byId = new Map(msgs.map((m) => [m.id, m]))
  // only charges whose amount no message already shows in its subject / preview / file names (saves a call per charge)
  const unseen = items.filter((i) => !msgs.some((m) => scoreMessage(i, terms, m).reasons.includes('amount')))
  for (const amt of amountSearchAmounts(unseen)) {
    const kql = buildAmountKql(terms, from, to, amt)
    if (!kql) continue
    let hits: MailMessage[] = []
    try { hits = await searchMessages(deps.f, token, kql, 10) } catch { continue }
    for (const h of hits) {
      const m = byId.get(h.id) ?? (byId.set(h.id, h), h)
      m.indexAmounts = [...new Set([...(m.indexAmounts ?? []), amt])]
    }
  }
  return [...byId.values()]
}

// ── Repair 72: ONE charge, a fresh mailbox search (READ-ONLY) for the note check ("החשבונית במייל") ──
export async function searchOne(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const id = String(body.movement_id ?? '')
  if (!UUID.test(id)) return fail('bad_request', 'שורה לא תקינה')
  const hint = typeof body.hint === 'string' ? body.hint.slice(0, 80) : ''
  const { data: m } = await deps.admin.from('finance_movements').select('id, source, account_ref, txn_date, description, merchant_norm, amount, kind, original_amount, original_currency').eq('id', id).maybeSingle()
  if (!m) return fail('not_found', 'השורה לא נמצאה')
  const { data: al } = await deps.admin.from('supplier_aliases').select('supplier_name, supplier_key').eq('merchant_norm', m.merchant_norm)
  const item: MailItem = { id: m.id, txn_date: m.txn_date, description: m.description, merchant_norm: m.merchant_norm, amount: dec(m.amount), source: m.source,
    account_ref: m.account_ref, category: null, original_amount: m.original_amount == null ? null : dec(m.original_amount), original_currency: m.original_currency ?? null }
  const terms = termsFor(item, [...((al ?? []) as { supplier_name: string | null; supplier_key: string }[]).map((a) => a.supplier_name ?? a.supplier_key), ...(hint ? [hint] : [])])
  const w = searchWindow(item.txn_date)
  const kql = buildKql(terms, w.from, w.to, [item.amount])
  if (!kql) return ok({ status: 'not_found', searched: false })
  const a = await access(deps)
  if ('error' in a) return a.error
  let msgs: MailMessage[] = []
  try { msgs = await searchMessages(deps.f, a.token, kql) } catch (e) {
    if (e instanceof GraphError && e.code === 'graph_forbidden') return fail('needs_consent', MSG.consent)
    if (e instanceof GraphError && e.code === 'throttled') return fail('busy', MSG.busy)
    return fail('ms_unavailable', 'החיפוש במייל נכשל — נסה שוב בעוד רגע')
  }
  msgs = await withIndexAmounts(deps, a.token, terms, w.from, w.to, [item], msgs)
  const pre = msgs.map((msg) => ({ msg, s: scoreMessage(item, terms, msg, 1800).score })).filter((x) => x.s >= 40).sort((x, y) => y.s - x.s).slice(0, 4)
  for (const x of pre) x.msg.attachmentNames = await attachmentNames(deps.f, a.token, x.msg.id)
  const fwd = msgs.length ? new Set((must(await deps.admin.from('invoice_forwards').select('message_id').eq('graph_status', 'sent').in('message_id', msgs.map((x) => x.id))) as { message_id: string }[]).map((x) => x.message_id)) : new Set<string>()
  const pick = pickBest([item], terms, msgs.filter((x) => !fwd.has(x.id)), 1800)[0]
  const at = deps.now().toISOString()
  const found = !!pick?.msg && pick.score >= FOUND_SCORE
  const extra = found ? await readability(deps, a.token, pick.msg!, terms.domains, new SentCache(deps.admin)) : {} // Repair 73
  const row = found
    ? { movement_id: id, month: item.txn_date.slice(0, 7), status: 'found', score: pick.score, message_id: pick.msg!.id, sender: pick.msg!.fromAddress, sender_name: pick.msg!.fromName, subject: pick.msg!.subject.slice(0, 500), received_at: pick.msg!.receivedAt || null, attachment_names: pick.msg!.attachmentNames.slice(0, 10), web_link: pick.msg!.webLink ?? null, searched_at: at, ...extra, match_reasons: reasonsOf(item, pick.msg!, pick.reasons), found_by: 'manual' } // Repair 85
    : null
  // a found message is stored like the monthly search (references only); a not-found result never overwrites an earlier "found"
  if (row) must(await deps.admin.from('invoice_candidates').upsert(row, { onConflict: 'movement_id' }))
  return ok({ status: found ? 'found' : 'not_found', searched: true, subject: row?.subject ?? null, sender: row?.sender ?? null, received_at: row?.received_at ?? null, web_link: row?.web_link ?? null, attachment_names: row?.attachment_names ?? [] })
}

// ── D: the message to Oren (sent now inside Sun–Thu 09:00–17:00, otherwise queued) ──
export async function buildMissing(deps: Deps, month: string) {
  const st = await monthState(deps.admin, month)
  const { data: everFound } = await deps.admin.from('invoice_candidates').select('movement_id, finance_movements!inner(merchant_norm)').eq('status', 'found')
  const foundBefore = new Set<string>(((everFound ?? []) as { finance_movements: { merchant_norm: string } }[]).map((x) => x.finance_movements.merchant_norm))
  const lines: MissingLine[] = st.notFound.map((m) => {
    const it = toItem(m)
    return { ...it, request: sendsByMail(it, foundBefore) ? invoiceRequestText(m) : null }
  })
  const vat = vatIn(lines.reduce((s, x) => s + x.amount, 0), st.r.vatBp)
  return {
    st, lines,
    subject: missingSubject(month, lines.length, vat),
    html: missingListHtml({ month, lines, vatAtRisk: vat, foundWaiting: st.found.length, reconUrl: `${APP_URL}/cashflow?tab=recon&rm=${month}` }),
  }
}
async function deliver(deps: Deps, row: { id: string; subject: string; html: string }): Promise<{ sent: boolean; graphStatus: string; expired?: boolean; error?: HandlerResult }> {
  const a = await access(deps)
  if ('error' in a) {
    await deps.admin.from('invoice_mail_outbox').update({ status: 'failed', graph_status: `failed:${a.error.json.code}`, sent_at: deps.now().toISOString() }).eq('id', row.id)
    return { sent: false, graphStatus: `failed:${a.error.json.code}`, expired: a.expired, error: a.error }
  }
  let graphStatus = 'sent'
  try {
    const r = await sendToSelf(deps.f, a.token, { subject: row.subject, html: row.html, to: OREN_EMAIL })
    if (!r.ok) graphStatus = `failed:${r.status}`
  } catch { graphStatus = 'failed:network' }
  await deps.admin.from('invoice_mail_outbox').update({ status: graphStatus === 'sent' ? 'sent' : 'failed', graph_status: graphStatus, sent_at: deps.now().toISOString() }).eq('id', row.id)
  return { sent: graphStatus === 'sent', graphStatus }
}
export async function sendMissing(deps: Deps, month: string): Promise<HandlerResult> {
  const since = new Date(deps.now().getTime() - DOUBLE_CLICK_MS).toISOString()
  const { data: recent } = await deps.admin.from('invoice_mail_outbox').select('id').eq('kind', 'missing_list').gte('created_at', since).lte('created_at', deps.now().toISOString()).limit(1)
  if (recent && recent.length) return fail('too_soon', 'רשימת חוסרים נשלחה זה עתה — המתן רגע לפני שליחה נוספת')
  const b = await buildMissing(deps, month)
  const now = deps.now()
  const inHours = isWorkingTime(now)
  const sendAfter = inHours ? now : nextWorkingSlot(now)
  const row = must(await deps.admin.from('invoice_mail_outbox').insert({
    kind: 'missing_list', month, trigger: deps.trigger, to_address: OREN_EMAIL, subject: b.subject, html: b.html,
    status: inHours ? 'sending' : 'queued', send_after: sendAfter.toISOString(), created_by: deps.userId, created_at: now.toISOString(),
  }).select('id, subject, html').single()) as { id: string; subject: string; html: string }
  const counts = { lines: b.lines.length, found: b.st.found.length }
  if (!inHours) return ok({ queued: true, send_after: sendAfter.toISOString(), id: row.id, ...counts })
  const d = await deliver(deps, row)
  if (!d.sent) return d.error ?? fail('send_failed', d.graphStatus === 'failed:network' ? 'לא התקבלה תשובה מאאוטלוק — ייתכן שהמייל לא נשלח' : 'השליחה נכשלה — הרשימה לא נשלחה', { id: row.id })
  return ok({ sent: true, id: row.id, ...counts })
}

// ── B: forward ──
async function forward(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const raw = Array.isArray(body.movement_ids) ? body.movement_ids.filter((x): x is string => typeof x === 'string') : []
  const ids = [...new Set(raw)]
  if (!ids.length) return fail('bad_request', 'יש לבחור לפחות חשבונית אחת')
  if (ids.some((i) => !UUID.test(i))) return fail('bad_request', 'מזהה לא תקין')
  if (ids.length > MAX_FORWARDS_PER_CLICK) return fail('bad_request', `ניתן להעביר עד ${MAX_FORWARDS_PER_CLICK} חשבוניות בלחיצה אחת`)
  const { data: settings } = await deps.admin.from('invoice_mail_settings').select('paperless_inbox').limit(1).maybeSingle()
  const to = String(settings?.paperless_inbox ?? '')
  if (!PAPERLESS_INBOX_RE.test(to)) return fail('bad_inbox', 'כתובת תיבת ההוצאות של פייפרלס אינה תקינה')
  const since = new Date(deps.now().getTime() - DOUBLE_CLICK_MS).toISOString()
  // (≤ now too: a row "from the future" of the clock — QA's mock clock vs real rows — is not a double click)
  const { data: recent } = await deps.admin.from('invoice_forwards').select('id').gte('created_at', since).lte('created_at', deps.now().toISOString()).limit(1)
  if (recent && recent.length) return fail('too_soon', 'הועברו חשבוניות זה עתה — המתן רגע לפני העברה נוספת')
  // re-check every item on the server: still missing, a found candidate, never forwarded successfully
  const { data: cands } = await deps.admin.from('invoice_candidates').select('movement_id, month, status, message_id, subject, attachment_names, doc_kind, prior_forward_at').in('movement_id', ids)
  const candOf = new Map((cands ?? []).map((c: { movement_id: string }) => [c.movement_id, c])) as Map<string, { movement_id: string; month: string; status: string; message_id: string | null; subject: string | null; attachment_names: string[] | null; doc_kind: string | null; prior_forward_at: string | null }>
  const months = [...new Set([...candOf.values()].map((c) => c.month))]
  const recon = await loadRecon(deps.admin)
  const stillMissing = new Set<string>()
  for (const m of months) for (const x of reconMonth(recon, m, recon.vatBp).rows.missing) stillMissing.add(x.m.id)
  const { data: prior } = await deps.admin.from('invoice_forwards').select('movement_id').in('movement_id', ids).eq('graph_status', 'sent')
  const done = new Set((prior ?? []).map((p: { movement_id: string }) => p.movement_id))
  for (const id of ids) {
    const c = candOf.get(id)
    if (!c || c.status !== 'found' || !c.message_id) return fail('not_found', 'לאחת השורות אין חשבונית שנמצאה במייל')
    if (done.has(id)) return fail('already_forwarded', 'אחת החשבוניות כבר הועברה לפייפרלס')
    // Repair 73: never forward what Paperless cannot read, nor what Oren already sent there himself
    if (c.doc_kind === 'no_document') return fail('no_document', 'באחד המיילים החשבונית לא מצורפת — יש להוריד אותה מאתר הספק')
    if (c.prior_forward_at) return fail('prior_forward', 'אחד המיילים כבר הועבר לפייפרלס בעבר')
    if (!stillMissing.has(id)) return fail('not_missing', 'אחד החיובים כבר אינו "חסרה חשבונית" — רענן את המסך')
  }
  const a = await access(deps)
  if ('error' in a) return a.error
  const results: { movement_id: string; ok: boolean; status: string }[] = []
  for (const id of ids) {
    const c = candOf.get(id)!
    let graphStatus = 'sent'
    try {
      const r = await forwardMessage(deps.f, a.token, c.message_id!, to)
      if (!r.ok) graphStatus = `failed:${r.status}`
    } catch { graphStatus = 'failed:network' }
    await deps.admin.from('invoice_forwards').insert({ movement_id: id, message_id: c.message_id, to_address: to, subject: c.subject, graph_status: graphStatus, created_by: deps.userId, created_at: deps.now().toISOString(),
      attachment_names: (c.attachment_names ?? []).slice(0, 10), result: graphStatus === 'sent' ? 'pending' : null }) // Repair 73
    results.push({ movement_id: id, ok: graphStatus === 'sent', status: graphStatus })
  }
  const sent = results.filter((r) => r.ok).length
  return ok({ sent, failed: results.length - sent, results })
}

// ── Repair 73 A: can Paperless read the found message, and was it already sent there? (READ-ONLY on the mailbox) ──
const NO_EXTRA = { attachments: [], doc_kind: null, supplier_link: null, prior_forward_at: null, prior_forward_subject: null }
/** the Paperless inbox's Sent Items (once per run) + attachment metadata of a sent message (cached, ≤ 20 per run) */
class SentCache {
  private list: SentMessage[] | null = null
  private inbox: string | null = null
  private metaCalls = 0
  constructor(private admin: Sb) {}
  async inboxAddr() {
    if (this.inbox == null) { const { data } = await this.admin.from('invoice_mail_settings').select('paperless_inbox').limit(1).maybeSingle(); this.inbox = String(data?.paperless_inbox ?? '').toLowerCase() }
    return this.inbox
  }
  async sent(f: Fetch, token: string): Promise<SentMessage[]> {
    if (this.list) return this.list
    const inbox = await this.inboxAddr()
    try { this.list = PAPERLESS_INBOX_RE.test(inbox) ? (await sentTo(f, token, inbox)).filter((m) => (m.toAddresses ?? []).includes(inbox)).map((m) => ({ id: m.id, subject: m.subject, sentAt: m.sentAt, conversationId: m.conversationId ?? null, toAddresses: m.toAddresses, hasAttachments: m.hasAttachments } as SentMessage & { hasAttachments: boolean })) : [] }
    catch { this.list = [] } // best effort: the check never fails the search
    return this.list
  }
  async withAttachments(f: Fetch, token: string, around: string): Promise<SentMessage[]> {
    const list = await this.sent(f, token)
    const t = Date.parse(around)
    for (const s of list as (SentMessage & { hasAttachments?: boolean })[]) {
      if (s.attachments || !s.hasAttachments || this.metaCalls >= 20) continue
      if (Math.abs(Date.parse(s.sentAt) - t) > 60 * 86400000) continue
      this.metaCalls++
      s.attachments = await attachmentMeta(f, token, s.id).catch(() => [])
    }
    return list
  }
}
async function readability(deps: Deps, token: string, msg: MailMessage, domains: string[], sent: SentCache): Promise<Record<string, unknown>> {
  const meta = await attachmentMeta(deps.f, token, msg.id).catch(() => [])
  const atts = meta.map((m) => ({ ...m, kind: classifyAttachment(m) }))
  const doc_kind = meta.length ? documentStatus(meta) : (msg.attachmentNames.length ? 'document' : 'no_document')
  let supplier_link: string | null = null
  if (doc_kind === 'no_document') {
    const b = await messageBody(deps.f, token, msg.id).catch(() => null)
    if (b) supplier_link = invoiceLink(b.html, domains, msg.fromAddress)
  }
  const inbox = await sent.inboxAddr()
  const list = await sent.withAttachments(deps.f, token, msg.receivedAt)
  const prior = priorForward({ id: msg.id, subject: msg.subject, receivedAt: msg.receivedAt, conversationId: msg.conversationId ?? null, attachments: meta, toAddresses: msg.toAddresses ?? [] }, list, inbox)
  return { attachments: atts.slice(0, 15), doc_kind, supplier_link, prior_forward_at: prior?.at || null, prior_forward_subject: prior?.subject?.slice(0, 500) ?? null }
}

// ── Repair 73 B: Paperless's answers (notifications@paperless.tax) → invoice_forwards.result. READ-ONLY on the mailbox ──
const FEEDBACK_DAYS = 7
export async function checkFeedback(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const preview = body.preview === true // QA / Part C: return the parsed notifications, write nothing
  const since = new Date(deps.now().getTime() - FEEDBACK_DAYS * 86400000).toISOString()
  const pend = must(await deps.admin.from('invoice_forwards').select('id, movement_id, created_at, attachment_names, result, notification_id, subject').eq('graph_status', 'sent').eq('result', 'pending').gte('created_at', since).order('created_at')) as (FwdRow & { movement_id: string; subject: string | null })[]
  if (!pend.length && !preview) return ok({ pending: 0, updated: 0, results: [] })
  const a = await access(deps)
  if ('error' in a) return a.error
  const from = (pend[0]?.created_at ?? since).slice(0, 10)
  const dayBefore = new Date(Date.parse(`${from}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)
  let msgs: MailMessage[]
  try { msgs = await searchMessages(deps.f, a.token, `from:${PAPERLESS_NOTIFY_FROM} AND received>=${dayBefore}`, 50) } catch (e) {
    if (e instanceof GraphError && e.code === 'graph_forbidden') return fail('needs_consent', MSG.consent)
    if (e instanceof GraphError && e.code === 'throttled') return fail('busy', MSG.busy)
    return fail('ms_unavailable', 'לא ניתן לקרוא את תשובות פייפרלס כרגע — נסה שוב בעוד רגע')
  }
  msgs = msgs.filter((m) => m.fromAddress.toLowerCase() === PAPERLESS_NOTIFY_FROM)
  const usedRows = msgs.length ? must(await deps.admin.from('invoice_forwards').select('notification_id').in('notification_id', msgs.map((m) => m.id))) as { notification_id: string }[] : []
  const used = new Set(usedRows.map((u) => u.notification_id))
  const notes: (NotifyMsg & { subject: string; text: string })[] = []
  for (const m of msgs) {
    if (used.has(m.id) && !preview) continue
    const b = await messageBody(deps.f, a.token, m.id).catch(() => null)
    const text = b ? htmlToText(b.html) : m.bodyPreview
    notes.push({ id: m.id, receivedAt: m.receivedAt, parsed: parseNotification(m.subject, text), subject: m.subject, text })
  }
  const map = correlate(pend, notes)
  if (preview) {
    return ok({ pending: pend.length, notifications: notes.map((n) => ({ id: n.id, received_at: n.receivedAt, subject: n.subject, text: n.text.slice(0, 1500), parsed: n.parsed, used: used.has(n.id) })),
      correlation: [...map].map(([fid, n]) => ({ forward_id: fid, notification_id: n.id, kind: n.parsed.kind })) })
  }
  const results: { forward_id: string; movement_id: string; result: string }[] = []
  for (const f of pend) {
    const n = map.get(f.id)
    if (!n) continue
    const full = notes.find((x) => x.id === n.id)!
    // conditional: a second poller never overwrites a result already set
    const upd = must(await deps.admin.from('invoice_forwards').update({ result: n.parsed.kind, result_at: deps.now().toISOString(), notification_id: n.id, notification_subject: full.subject.slice(0, 300), result_detail: { count: n.parsed.count, files: n.parsed.files.slice(0, 20), received_at: n.receivedAt } })
      .eq('id', f.id).eq('result', 'pending').select('id')) as unknown[]
    if (upd.length) results.push({ forward_id: f.id, movement_id: f.movement_id, result: n.parsed.kind })
  }
  const ingested = results.filter((r) => r.result === 'ingested').length
  // a newly ingested document → one Paperless sync (cron path only; the browser asks for it itself — the sync refuses while one runs)
  let sync: unknown = null
  if (ingested && deps.trigger === 'cron' && deps.callFn) sync = await deps.callFn('paperless-expenses', { action: 'sync' }).catch(() => ({ ok: false }))
  return ok({ pending: pend.length - results.length, updated: results.length, ingested, results, sync })
}

// ── C: עידית ──
async function findIdit(deps: Deps): Promise<HandlerResult> {
  const a = await access(deps)
  if ('error' in a) return a.error
  let msgs: MailMessage[]
  try { msgs = await searchMessages(deps.f, a.token, 'כרטסת', 50) } catch { return fail('ms_unavailable', MSG.busy) }
  const by = new Map<string, { email: string; name: string; count: number; last: string; score: number }>()
  for (const m of msgs) {
    const email = m.fromAddress.toLowerCase()
    if (!email || email === OREN_EMAIL) continue
    const x = by.get(email) ?? { email, name: m.fromName, count: 0, last: '', score: 0 }
    x.count++
    if (m.receivedAt > x.last) x.last = m.receivedAt
    x.score = x.count + (/עידית|גולריז|idit|golriz/i.test(`${m.fromName} ${email}`) ? 100 : 0)
    by.set(email, x)
  }
  const candidates = [...by.values()].sort((p, q) => q.score - p.score || q.last.localeCompare(p.last)).slice(0, 3).map(({ score: _s, ...x }) => x)
  return ok({ candidates })
}
async function setIdit(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : null
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) return fail('bad_email', 'כתובת מייל לא תקינה')
  must(await deps.admin.from('invoice_mail_settings').update({ idit_email: email, idit_name: name, idit_confirmed_at: deps.now().toISOString(), updated_at: deps.now().toISOString() }).eq('singleton', true))
  return ok({ idit_email: email })
}
async function draftIdit(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const month = String(body.month ?? '')
  if (!YM.test(month)) return fail('bad_request', 'חודש לא תקין')
  const { data: settings } = await deps.admin.from('invoice_mail_settings').select('idit_email, idit_confirmed_at').limit(1).maybeSingle()
  if (!settings?.idit_email || !settings?.idit_confirmed_at) return fail('no_idit', 'יש לאשר קודם את כתובת המייל של עידית')
  const b64 = typeof body.pdf_b64 === 'string' ? body.pdf_b64 : ''
  let pdf: Uint8Array
  try { pdf = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) } catch { return fail('bad_pdf', 'קובץ הסיכום אינו תקין') }
  if (!isPdf(pdf) || pdf.length > MAX_PDF) return fail('bad_pdf', 'קובץ הסיכום אינו PDF תקין או גדול מדי')
  const since = new Date(deps.now().getTime() - DOUBLE_CLICK_MS).toISOString()
  const { data: recent } = await deps.admin.from('invoice_mail_outbox').select('id').eq('kind', 'idit_draft').gte('created_at', since).lte('created_at', deps.now().toISOString()).limit(1)
  if (recent && recent.length) return fail('too_soon', 'טיוטה נוצרה זה עתה — המתן רגע לפני יצירה נוספת')

  const st = await monthState(deps.admin, month)
  const today = jerusalemDate(deps.now())
  const { data: fwds } = st.missing.length ? await deps.admin.from('invoice_forwards').select('movement_id, created_at').eq('graph_status', 'sent').in('movement_id', st.missing.map((m) => m.id)) : { data: [] }
  const todayIds = new Set((fwds ?? []).filter((f: { created_at: string }) => jerusalemDate(new Date(f.created_at)) === today).map((f: { movement_id: string }) => f.movement_id))
  const line = (m: ReconMovement) => ({ date: m.txn_date, name: m.description.trim(), amount: m.amount })
  const a = await access(deps)
  if ('error' in a) return a.error
  // the כרטסת of the month and the month before: asked for when no mail from עידית carries it
  const missingKartesset: string[] = []
  try {
    const msgs = await searchMessages(deps.f, a.token, `from:${settings.idit_email} AND כרטסת AND received>=${prevYm(month)}-01`, 50)
    for (const m of msgs) if (m.hasAttachments) m.attachmentNames = await attachmentNames(deps.f, a.token, m.id)
    for (const ym of [prevYm(month), month]) if (!msgs.some((m) => isKartessetFor(m, ym))) missingKartesset.push(ym)
  } catch { /* the check is best-effort: no line is added */ }
  const html = iditDraftHtml({
    month, business: st.mo.business, documented: st.mo.documented, pct: st.mo.pct,
    vatBefore: st.summary.vatAtRisk, vatAfter: st.summary.vatAfterForward,
    forwardedToday: st.forwarded.filter((m) => todayIds.has(m.id)).map(line).sort((x, y) => x.date.localeCompare(y.date)),
    privates: st.mo.rows.private.map((x) => line(x.m)).sort((x, y) => x.date.localeCompare(y.date)),
    noPayment: st.mo.noPayment.map((x) => ({ date: x.e.doc_date, name: x.e.supplier, amount: x.e.amount_total })),
    stillMissing: st.missing.length - st.forwarded.length,
    missingKartesset,
    notes: await monthNotes(deps.admin, month), // Repair 72
  })
  const subject = iditSubject(month)
  let r: { ok: boolean; status: number; id: string | null; webLink: string | null }
  try {
    r = await createDraft(deps.f, a.token, { subject, html, to: [settings.idit_email], attachments: [{ name: iditPdfName(month), contentType: 'application/pdf', contentBytesB64: b64 }] })
  } catch { r = { ok: false, status: 0, id: null, webLink: null } }
  const graphStatus = r.ok ? 'drafted' : `failed:${r.status || 'network'}`
  await deps.admin.from('invoice_mail_outbox').insert({
    kind: 'idit_draft', month, trigger: 'manual', to_address: settings.idit_email, subject, html, status: r.ok ? 'drafted' : 'failed',
    graph_status: graphStatus, web_link: r.webLink, created_by: deps.userId, sent_at: deps.now().toISOString(), created_at: deps.now().toISOString(),
  })
  if (!r.ok) return fail('draft_failed', 'יצירת הטיוטה נכשלה — לא נוצרה טיוטה. נסה שוב בעוד רגע')
  return ok({ drafted: true, web_link: r.webLink, missing_kartesset: missingKartesset })
}

// ── Repair 82 Part B: "בקש חשבונית מהספק" — the right contact per supplier + a DRAFT in Oren's Outlook (never sent by the console) ──
const CONTACT_MAX = 40
const PAGE_MS = 6000
const PAGE_CHARS = 300_000
/** Repair 87 (edge CPU ~2 s): at most this many suppliers are really searched per invocation; the page asks again for the rest */
const CONTACT_SEARCHES_PER_CALL = 8
/** GET one public page (https only, ≤ 6 s, ≤ 300 KB of text). Redirects are followed by hand (≤ 3), each hop checked: a public https
 *  host, and with `site` the same site. Best effort, never throws. */
async function fetchPage(f: Fetch, url: string, site?: string): Promise<{ html: string; url: string }> {
  const none = { html: '', url }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), PAGE_MS)
  try {
    let at = url
    for (let hop = 0; hop <= 3; hop++) {
      const u = publicHttps(at)
      if (!u || (site && !sameSite(u.hostname, site))) return none
      const r = await f(u.href, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BHR-Console)', 'Accept-Language': 'he,en;q=0.8' }, signal: ctl.signal } as RequestInit)
      if (r.status >= 300 && r.status < 400) { const to = r.headers.get('location'); await r.body?.cancel(); if (!to) return none; at = new URL(to, u).href; continue }
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('html')) { await r.body?.cancel(); return none }
      return { html: (await r.text()).slice(0, PAGE_CHARS), url: u.href }
    }
    return none
  } catch { return none } finally { clearTimeout(t) }
}
type WebHit = { address: string; score: number; url: string }
/** the supplier's own site: the home page, then the "צור קשר" links found on it, then the usual paths — ≤ 5 pages, same site only */
async function searchSite(f: Fetch, domain: string, stop: () => boolean): Promise<{ hits: WebHit[]; personal: string | null; contactPage: string | null; opened: number }> {
  const seen = new Set<string>(), found = new Map<string, WebHit>()
  const [home, homeWww, ...paths] = sitePages(domain)
  let queue = [home], personal: string | null = null, contactPage: string | null = null, opened = 0, tried = 0
  while (queue.length && tried < SITE_MAX_PAGES && !stop()) {
    const url = queue.shift()!
    if (seen.has(url)) continue
    seen.add(url); tried++
    const p = await fetchPage(f, url, domain)
    if (!p.html) { if (url === home) queue = [homeWww, ...paths]; continue }
    opened++; seen.add(p.url)
    for (const h of siteContacts(p.html, domain)) if ((found.get(h.address)?.score ?? 0) < h.score) found.set(h.address, { ...h, url: p.url })
    const links = siteLinks(p.html, p.url)
    personal ??= links.personal
    if (url === home || url === homeWww) queue = [...links.contact, ...paths]
    else if (isContactPage(p.url)) contactPage ??= p.url
    if ([...found.values()].some((h) => h.score >= 65)) break // a billing address: nothing better to find
    if (found.size && url !== home && url !== homeWww) break
  }
  return { hits: [...found.values()].sort((a, b) => b.score - a.score || a.address.localeCompare(b.address)), personal, contactPage, opened }
}
type MovRow = { id: string; source: string; account_ref: string; txn_date: string; description: string; merchant_norm: string; amount: unknown; kind: string; original_currency: string | null; original_amount: unknown; reference: string | null }
async function movementsOf(admin: Sb, keys: string[]): Promise<MovRow[]> {
  if (!keys.length) return []
  return must(await admin.from('finance_movements').select('id, source, account_ref, txn_date, description, merchant_norm, amount, kind, original_currency, original_amount, reference').in('merchant_norm', keys).order('txn_date', { ascending: false }).limit(2000)) as MovRow[]
}
/** the web step is off for a while after the API refused a call (no credit): one refusal, not one per supplier */
const WEB_OFF_MS = 6 * 3600_000
/** contacts { supplier_keys, refresh?, preview?, stage?, web_budget? } — per supplier (merchant_norm): saved → portal list → mailbox (24 months, then
 *  by sender without a date limit) → the supplier's site → the web (one Claude search, verified on the page) → none.
 *  stage 'mail' | 'site' | 'web' (one supplier — the dialog shows the stage that really runs): `checked.next` says what is left. Without it: all. */
export async function resolveContacts(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const keys = [...new Set((Array.isArray(body.supplier_keys) ? body.supplier_keys : []).map((k) => String(k ?? '').trim()).filter((k) => k && k.length <= 200))]
  if (!keys.length || keys.length > CONTACT_MAX) return fail('bad_request', `בחר בין 1 ל-${CONTACT_MAX} ספקים`)
  const refresh = body.refresh === true, preview = body.preview === true
  const stage = body.stage === 'mail' || body.stage === 'site' || body.stage === 'web' ? body.stage : null
  if (stage && (keys.length !== 1 || preview)) return fail('bad_request', 'חיפוש בשלבים הוא לספק אחד')
  let webLeft = Math.min(WEB_MAX_SUPPLIERS, Math.max(0, Number.isInteger(body.web_budget) ? Number(body.web_budget) : WEB_MAX_SUPPLIERS))
  const t0 = Date.now(), budget = deps.budgetMs ?? 60_000
  const over = () => Date.now() - t0 > budget
  const nowMs = deps.now().getTime()
  const today = jerusalemDate(deps.now())
  const saved = must(await deps.admin.from('supplier_contacts').select('*').in('supplier_key', keys)) as (SupplierContact & { last_verified: string })[]
  const savedOf = new Map(saved.map((c) => [c.supplier_key, c]))
  const movs = await movementsOf(deps.admin, keys)
  const { data: aliasRows } = await deps.admin.from('supplier_aliases').select('merchant_norm, supplier_name, supplier_key').in('merchant_norm', keys)
  const out: (SupplierContact & { cached?: boolean; trace?: unknown })[] = []
  // the companies that are also our clients (a person there is the client contact, not the supplier's billing)
  const { data: clientRows } = await deps.admin.from('clients').select('email').not('email', 'is', null)
  const clientDomains = clientDomainsOf(((clientRows ?? []) as { email: string | null }[]).map((x) => x.email))
  let token: string | null = null, mailError: string | null = null, partial = false, searched = 0, webUsed = 0
  let webOff: boolean | null = deps.webSearch ? null : true
  const webAvailable = async () => {
    if (webOff === null) {
      const { data } = refresh ? { data: null } : await deps.admin.from('supplier_contacts').select('supplier_key').eq('checked->>web_off', 'true').gte('last_verified', new Date(nowMs - WEB_OFF_MS).toISOString()).limit(1)
      webOff = !!data?.length
    }
    return !webOff && webLeft > 0
  }
  for (const key of keys) {
    const s = savedOf.get(key)
    const going = (stage === 'site' || stage === 'web') && s?.checked?.next === stage // the next stage of a search that already started
    if (s && (isManualContact(s) || (!refresh && !going && contactFresh(s, nowMs)))) { out.push({ ...s, cached: true }); continue }
    if (over() || searched >= CONTACT_SEARCHES_PER_CALL) { partial = true; continue }
    const mine = movs.filter((m) => m.merchant_norm === key)
    const desc = mine[0]?.description?.trim() || key
    const aliasNames = ((aliasRows ?? []) as { merchant_norm: string; supplier_name: string | null; supplier_key: string }[]).filter((a) => a.merchant_norm === key).map((a) => a.supplier_name ?? a.supplier_key)
    // a QA tag ("[TEST-R82] …") is not a supplier word
    const untag = (x: string) => x.replace(/\[test-[a-z0-9]+\]\s*/gi, '')
    const terms = contactTerms(termsFor({ description: untag(desc), merchant_norm: untag(key) }, aliasNames), untag(desc))
    const currency = mine.find((m) => m.original_currency && m.original_currency !== 'ILS')?.original_currency ?? null
    const base = { supplier_key: key, supplier_name: desc, text: `${key} ${desc}`, foreign: !!currency }
    const trace: Record<string, unknown> = {}
    // the portal list needs no mailbox
    let c = chooseContact({ ...base, ranked: [] })
    if (c.channel !== 'portal') {
      searched++
      const before: ContactChecked = going ? (s?.checked ?? {}) : {}
      const checked: ContactChecked = { ...before, next: null }
      let ranked: ReturnType<typeof rankContacts> = going ? (s?.candidates ?? []).filter((x) => x.source !== 'web').map((x) => ({ ...x, detail: x.detail ?? '' })) : []
      let web: WebHit[] = going ? (s?.candidates ?? []).filter((x) => x.source === 'web').map((x) => ({ address: x.address, score: x.score, url: x.detail ?? '' })) : []
      let domains = [...new Set([...terms.domains, ...(before.domains ?? [])])]
      let personal = personalAreaFor(`${key} ${desc} ${domains.join(' ')}`) ?? (going ? s?.personal_area_url ?? null : null)
      let contactPage = going ? s?.contact_page_url ?? null : null
      const kql = contactKql(terms, today)
      const usable = () => hasUsable(ranked) || web.length > 0
      let interrupted = false
      const jobBoard = isJobBoard(`${key} ${desc}`)
      if (!going && kql) {
        if (!token && !mailError) { const a = await access(deps); if ('error' in a) mailError = String(a.error.json.error ?? 'mail'); else token = a.token }
        if (token && !mailError) {
          try {
            const seen = (m: { fromAddress: string; fromName: string; receivedAt: string }) => `${m.fromAddress} (${m.fromName}) ${m.receivedAt.slice(0, 10)}`
            const pass1 = await searchContacts(deps.f, token, kql, 40)
            const isTheirs = (m: { fromAddress: string; fromName: string; subject: string }) => senderMatches(m, terms)
            let msgs = pass1.filter((m) => isTheirs(m) || isOurs(m.fromAddress))
            const learn = () => { domains = [...new Set([...domains, ...supplierDomains(msgs.filter((m) => !isOurs(m.fromAddress)))])] }
            learn(); ranked = rankContacts(msgs, { domains, today, jobBoard, clientDomains }); checked.mail = true
            trace.kql1 = kql; trace.hits1 = pass1.length; trace.matched1 = msgs.filter((m) => !isOurs(m.fromAddress)).map(seen).slice(0, 12)
            if (!hasUsable(ranked)) {
              const kql2 = contactKql2(terms, domains)
              if (kql2) {
                const pass2 = await searchContacts(deps.f, token, kql2, 50)
                const byId = new Map([...msgs, ...pass2.filter((m) => isOurs(m.fromAddress) || isTheirs(m) || domains.some((d) => sameSite(domainOf(m.fromAddress), d)))].map((m) => [m.id, m]))
                msgs = [...byId.values()]
                learn(); ranked = rankContacts(msgs, { domains, today, jobBoard, clientDomains })
                trace.kql2 = kql2; trace.hits2 = pass2.length; trace.matched2 = msgs.filter((m) => !isOurs(m.fromAddress)).map(seen).slice(0, 20)
              }
            } else {
              // an address is there: did Oren ever write to somebody at this supplier? (a real person goes above an invoice sender)
              const kqlTo = contactKqlTo(domains)
              if (kqlTo) { msgs = [...msgs, ...(await searchContacts(deps.f, token, kqlTo, 15)).filter((m) => isOurs(m.fromAddress))]; ranked = rankContacts(msgs, { domains, today, jobBoard, clientDomains }) }
            }
            personal ??= personalAreaFor(domains.join(' '))
          } catch (e) {
            if (e instanceof GraphError && (e.status === 401 || e.status === 403)) mailError = MSG.consent
            else if (e instanceof GraphError && e.code === 'throttled') { partial = true; break }
            else if (!(e instanceof GraphError)) throw e
            else interrupted = true
          }
        }
      }
      checked.domains = domains.slice(0, 5)
      if (mailError || interrupted) checked.mail = ranked.length > 0 || !!before.mail
      // the site
      const siteDomains = domains.slice(0, 2)
      if (!usable() && siteDomains.length && !checked.site && stage !== 'web') {
        if (stage === 'mail') checked.next = 'site'
        else {
          for (const d of siteDomains) {
            const r = await searchSite(deps.f, d, over)
            if (r.opened) checked.site = true // a site that did not open was not searched
            personal ??= r.personal; contactPage ??= r.contactPage
            if (r.hits.length) { web = r.hits; break }
          }
        }
      }
      // the web: one Claude call, and the address counts only when the server finds it on the page itself
      const name = webName(untag(desc))
      if (!usable() && !checked.next && !checked.web && name && await webAvailable()) {
        if (stage === 'mail' || stage === 'site') checked.next = 'web'
        else if (over()) { partial = true; continue }
        else {
          webLeft--; webUsed++
          const r = await deps.webSearch!({ name, domain: siteDomains[0] ?? null })
          if (!r.ok) { if (r.off) { webOff = true; checked.web_off = true }; trace.web = r.error }
          else {
            checked.web = true
            const a = r.answer
            if (a.address && a.page_url) {
              const p = await fetchPage(deps.f, a.page_url)
              if (addressOnPage(p.html, a.address)) web = [{ address: a.address, score: 45, url: p.url }]
              else trace.web_rejected = 'not on the page'
            }
            if (!personal && a.personal_area_url) { const p = await fetchPage(deps.f, a.personal_area_url); if (p.html) personal = p.url } // a link that opens
          }
        }
      }
      c = chooseContact({ ...base, ranked, web, checked, personalArea: personal, contactPage })
    }
    c.foreign_supplier = isForeignSupplier({ name: desc, currency, address: c.address ?? null })
    out.push(preview ? { ...c, trace } : c)
    // nothing is remembered when the mailbox could not be searched (a "none" then says nothing about the supplier)
    if (!preview && !(c.channel === 'none' && !c.checked?.mail && mailError)) {
      const { error } = await deps.admin.from('supplier_contacts').upsert({
        supplier_key: key, supplier_name: desc.slice(0, 200), channel: c.channel, address: c.address ?? null, url: c.url ?? null, steps: c.steps ?? null,
        source: c.source, source_detail: c.source_detail?.slice(0, 500) ?? null, source_date: c.source_date ?? null, confidence: c.confidence,
        automatic: !!c.automatic, candidates: c.candidates ?? null, checked: c.checked ?? null,
        personal_area_url: c.personal_area_url && c.personal_area_url.length <= 500 ? c.personal_area_url : null, contact_page_url: c.contact_page_url && c.contact_page_url.length <= 500 ? c.contact_page_url : null,
        foreign_supplier: !!c.foreign_supplier, last_verified: deps.now().toISOString(), updated_at: deps.now().toISOString(), updated_by: deps.userId,
      }, { onConflict: 'supplier_key' })
      if (error) console.error('supplier_contacts:', error.message)
    }
  }
  const done = new Set(out.map((x) => x.supplier_key))
  return ok({ contacts: out, partial, mail_error: mailError, web_used: webUsed, web_off: webOff === true, remaining: keys.filter((k) => !done.has(k)) })
}
const DRAFT_MAX = 30
const LAST4 = /^\d{4}$/
/** draft_request { groups: [{ supplier_key, movement_ids, to?, lang? }], test? } → ONE draft per supplier in Oren's Drafts (POST /me/messages) */
export async function draftRequests(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const groups = (Array.isArray(body.groups) ? body.groups : []) as Record<string, unknown>[]
  if (!groups.length || groups.length > DRAFT_MAX) return fail('bad_request', `בין 1 ל-${DRAFT_MAX} ספקים בכל לחיצה`)
  const test = body.test === true
  const { data: settings } = await deps.admin.from('invoice_mail_settings').select('business_name, business_tax_id').limit(1).maybeSingle()
  const business = { name: (settings?.business_name as string | null) || 'BANANI HR', taxId: (settings?.business_tax_id as string | null) ?? null }
  const keys = groups.map((g) => String(g.supplier_key ?? ''))
  const contacts = new Map(((must(await deps.admin.from('supplier_contacts').select('supplier_key, channel, address, supplier_name').in('supplier_key', keys))) as { supplier_key: string; channel: string; address: string | null; supplier_name: string | null }[]).map((c) => [c.supplier_key, c]))
  const ids = groups.flatMap((g) => (Array.isArray(g.movement_ids) ? g.movement_ids : []).map(String))
  if (!ids.length || ids.length > 300 || ids.some((i) => !UUID.test(i))) return fail('bad_request', 'חיובים לא תקינים')
  const movs = new Map(((must(await deps.admin.from('finance_movements').select('id, source, account_ref, txn_date, description, merchant_norm, amount, kind, original_currency, original_amount, reference').in('id', ids))) as MovRow[]).map((m) => [m.id, m]))
  const since = new Date(deps.now().getTime() - DOUBLE_CLICK_MS).toISOString()
  const { data: recent } = await deps.admin.from('invoice_requests').select('supplier_key').eq('status', 'drafted').gte('created_at', since).lte('created_at', deps.now().toISOString())
  const recentKeys = new Set(((recent ?? []) as { supplier_key: string }[]).map((r) => r.supplier_key))
  const a = await access(deps)
  if ('error' in a) return a.error
  const results: Record<string, unknown>[] = []
  for (const g of groups) {
    const key = String(g.supplier_key ?? '')
    const mids = (Array.isArray(g.movement_ids) ? g.movement_ids : []).map(String)
    const ms = mids.map((i) => movs.get(i)).filter((m): m is MovRow => !!m)
    const res = (o: Record<string, unknown>) => results.push({ supplier_key: key, ...o })
    if (!ms.length || ms.length !== mids.length || ms.some((m) => m.merchant_norm !== key || m.kind !== 'spend' || dec(m.amount) <= 0)) { res({ ok: false, code: 'bad_movements', error: 'החיובים אינם של הספק הזה' }); continue }
    if (recentKeys.has(key)) { res({ ok: false, code: 'too_soon', error: 'טיוטה לספק הזה נוצרה זה עתה' }); continue }
    const c = contacts.get(key)
    let to = String(g.to ?? c?.address ?? '').trim().toLowerCase()
    if (test) { if (to !== OREN_EMAIL) { res({ ok: false, code: 'test_recipient', error: 'טיוטת בדיקה רק לכתובת של אורן' }); continue } }
    else if (!g.to && c?.channel === 'portal') { res({ ok: false, code: 'portal', error: 'ספק עם אזור אישי — מורידים את החשבונית משם' }); continue }
    if (!isEmail(to) || isNoReply(to)) { res({ ok: false, code: 'bad_address', error: 'כתובת לא תקינה (או כתובת no-reply)' }); continue }
    const name = (c?.supplier_name || ms[0].description || key).trim()
    const currency = ms.find((m) => m.original_currency && m.original_currency !== 'ILS')?.original_currency ?? null
    const lang = g.lang === 'en' || g.lang === 'he' ? g.lang : (isForeignSupplier({ name, currency, address: to }) ? 'en' : 'he')
    const lines: RequestLine[] = ms.map((m) => ({
      date: m.txn_date, amount: dec(m.amount), payer: m.source === 'bank' ? 'bank' : 'card', card4: m.source !== 'bank' && LAST4.test(m.account_ref) ? m.account_ref : null,
      reference: m.reference, currency: m.original_currency, original_amount: m.original_amount == null ? null : dec(m.original_amount),
    }))
    const draft = { supplier: name, lines, business, replyTo: OREN_EMAIL, lang: lang as 'he' | 'en' }
    const subject = (test ? TEST_PREFIX : '') + requestSubject(draft)
    let r: { ok: boolean; status: number; id: string | null; webLink: string | null }
    try { r = await createDraft(deps.f, a.token, { subject, html: requestHtml(draft), to: [to], attachments: [] }) } catch { r = { ok: false, status: 0, id: null, webLink: null } }
    const row = must(await deps.admin.from('invoice_requests').insert({
      supplier_key: key, supplier_name: name.slice(0, 200), movement_ids: mids, to_address: to, subject, lang, status: r.ok ? 'drafted' : 'failed',
      graph_status: r.ok ? 'drafted' : `failed:${r.status || 'network'}`, graph_message_id: r.id, web_link: r.webLink, created_by: deps.userId, created_at: deps.now().toISOString(),
    }).select('id').single()) as { id: string }
    if (!r.ok) { res({ ok: false, code: 'draft_failed', error: 'יצירת הטיוטה נכשלה — לא נוצרה טיוטה', request_id: row.id }); continue }
    if (g.to && !test && (!c || c.address !== to)) {
      // the address Oren chose is remembered for the next request (source: manual)
      await deps.admin.from('supplier_contacts').upsert({ supplier_key: key, supplier_name: name.slice(0, 200), channel: 'email', address: to, url: null, steps: null, source: 'manual', source_detail: null, source_date: null, confidence: 100, automatic: false, candidates: null, checked: null, foreign_supplier: lang === 'en', last_verified: deps.now().toISOString(), updated_at: deps.now().toISOString(), updated_by: deps.userId }, { onConflict: 'supplier_key' })
    }
    res({ ok: true, request_id: row.id, web_link: r.webLink, to, subject, lang })
  }
  return ok({ results, drafted: results.filter((x) => x.ok).length })
}
/** delete_test_draft { request_id } — QA only: a [TEST-R82] draft addressed to Oren is removed from his Drafts */
async function deleteTestDraft(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const id = String(body.request_id ?? '')
  if (!UUID.test(id)) return fail('bad_request', 'בקשה לא תקינה')
  const { data: row } = await deps.admin.from('invoice_requests').select('subject, to_address, graph_message_id').eq('id', id).maybeSingle()
  if (!row || !String(row.subject).startsWith(TEST_PREFIX) || row.to_address !== OREN_EMAIL || !row.graph_message_id) return fail('forbidden', 'רק טיוטת בדיקה')
  const a = await access(deps)
  if ('error' in a) return a.error
  const r = await deleteMessage(deps.f, a.token, row.graph_message_id)
  return r.ok ? ok({ deleted: true }) : fail('delete_failed', `מחיקה נכשלה (${r.status})`)
}

/** Repair 72: Oren's notes on charges of the month + their check result ("הערות שלי") */
export async function monthNotes(admin: Sb, month: string): Promise<{ date: string; name: string; amount: number; note: string; result: string }[]> {
  const from = `${month}-01`
  const [y, m] = month.split('-').map(Number)
  const to = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  const { data } = await admin.from('recon_notes').select('text, status, last_check_result, created_at, finance_movements!inner(txn_date, description, amount)')
    .gte('finance_movements.txn_date', from).lt('finance_movements.txn_date', to).order('created_at')
  return ((data ?? []) as { text: string; status: string; last_check_result: { answer?: string } | null; finance_movements: { txn_date: string; description: string; amount: unknown } }[])
    .map((n) => ({ date: n.finance_movements.txn_date, name: n.finance_movements.description.trim(), amount: dec(n.finance_movements.amount), note: n.text,
      result: n.status === 'applied' ? `הוחל · ${n.last_check_result?.answer ?? ''}`.trim() : n.last_check_result?.answer ?? 'טרם נבדק' }))
}

// ── Repair 85 B: the mailbox is searched on its own (every sync, at least daily Sun–Thu, + on opening the tab after 6 h) ──
const AUTO_STALE_RUN_MS = 3 * 60_000
/** supplier groups searched per invocation (measured 21/12/2026: all months in one call → "CPU Time exceeded"); the next tick resumes */
const AUTO_GROUPS_PER_CALL = 15
const AUTO_FORWARD_MAX = 10
const SCAN_MAX = 50
async function lastSyncAt(admin: Sb): Promise<string | null> {
  const [fin, pap] = await Promise.all([
    admin.from('finance_sync_runs').select('finished_at').not('finished_at', 'is', null).order('finished_at', { ascending: false }).limit(1),
    admin.from('paperless_expense_syncs').select('finished_at').eq('status', 'ok').order('finished_at', { ascending: false }).limit(1),
  ])
  return [fin.data?.[0]?.finished_at, pap.data?.[0]?.finished_at].filter(Boolean).sort().reverse()[0] ?? null
}
/**
 * The automatic run: every open "חסרה חשבונית" charge whose mail window is still open (or never searched in 12 months), all months,
 * newest first; resumes on the next tick (a group searched in the last 20 h is skipped). Then: new mail from known supplier domains
 * since the last scan, and the forwards Oren approved per supplier (exact matches only). READ-ONLY on the mailbox except those forwards.
 */
export async function autoSearch(deps: Deps, t0: number, trigger: 'cron' | 'open_tab', force = false): Promise<Record<string, unknown>> {
  const now = deps.now()
  const { data: st } = await deps.admin.from('invoice_mail_settings').select('last_auto_search_at, last_mail_scan_at').limit(1).maybeSingle()
  const last = (must(await deps.admin.from('invoice_mail_runs').select('id, status, started_at, error').eq('kind', 'auto').order('started_at', { ascending: false }).limit(1)) as { id: string; status: string; started_at: string; error: string | null }[])[0]
  if (last?.status === 'running' && now.getTime() - Date.parse(last.started_at) < AUTO_STALE_RUN_MS && now.getTime() >= Date.parse(last.started_at)) return { ran: false, why: 'running' }
  const partial = last?.status === 'partial' || last?.status === 'running' || (last?.status === 'error' && last.error === 'worker_stopped') // resume on the next tick
  if (!force && !autoSearchDue({ now, lastAutoAt: st?.last_auto_search_at ?? null, lastSyncAt: await lastSyncAt(deps.admin), partial, trigger })) return { ran: false, why: 'not_due' }
  const today = jerusalemDate(now)
  // a run the worker never finished (CPU / wall-clock limit) is closed as such
  await deps.admin.from('invoice_mail_runs').update({ status: 'error', error: 'worker_stopped', finished_at: now.toISOString() }).eq('kind', 'auto').eq('status', 'running').lt('started_at', new Date(now.getTime() - AUTO_STALE_RUN_MS).toISOString())
  const run = must(await deps.admin.from('invoice_mail_runs').insert({ kind: 'auto', month: today.slice(0, 7), trigger: deps.trigger, created_by: deps.userId, started_at: now.toISOString() }).select('id').single()) as { id: string }
  const finish = async (patch: Record<string, unknown>) => { await deps.admin.from('invoice_mail_runs').update({ finished_at: deps.now().toISOString(), ...patch }).eq('id', run.id) }
  const a = await access(deps)
  if ('error' in a) { await finish({ status: a.expired ? 'ms_expired' : 'error', error: String(a.error.json.code) }); return { ran: true, error: a.error.json.code } }
  const recon = await loadRecon(deps.admin)
  const inScope = (m: { id: string; merchant_norm: string; txn_date: string }) => !deps.autoScope || deps.autoScope(m)
  const months = [...new Set(recon.movements.filter((x) => x.status === 'missing' && inScope(x.m)).map((x) => x.m.txn_date.slice(0, 7)))].sort().reverse()
  let searchedGroups = 0, found = 0
  for (const month of months) {
    const r = await runSearch(deps, month, { runId: run.id, t0, recon, token: a.token, reSearchMs: force ? 0 : AUTO_RESEARCH_MS, foundBy: 'auto', only: (m, c) => inScope(m) && autoSearchable(m, c?.searched_at, today),
      maxGroups: AUTO_GROUPS_PER_CALL - searchedGroups })
    if (r.error) { await finish({ status: r.expired ? 'ms_expired' : 'error', error: String(r.error.json.code), summary: { searchedGroups } }); return { ran: true, error: r.error.json.code } }
    searchedGroups += r.searchedGroups
    found += r.st.found.length
    if (r.partial) { await finish({ status: 'partial', summary: { searchedGroups, months: months.length } }); return { ran: true, partial: true, searchedGroups } }
  }
  const scan = await scanNewMail(deps, a.token, recon, st?.last_mail_scan_at ?? null).catch((e) => ({ error: String(e).slice(0, 200) }))
  const fwd = await autoForward(deps, a.token, recon).catch((e) => ({ error: String(e).slice(0, 200) }))
  await deps.admin.from('invoice_mail_settings').update({ last_auto_search_at: deps.now().toISOString(), updated_at: deps.now().toISOString() }).eq('singleton', true)
  const summary = { searchedGroups, months: months.length, foundWaiting: found, scan, autoForward: fwd }
  await finish({ status: 'ok', summary })
  return { ran: true, ...summary }
}
/** new mail since the last scan from a known supplier domain → attached to that supplier's open charge (one message ↔ one charge) */
async function scanNewMail(deps: Deps, token: string, recon: Recon, since: string | null) {
  const now = deps.now()
  const from = (since ? new Date(Math.min(Date.parse(since), now.getTime()) - 86400000) : new Date(now.getTime() - 2 * 86400000)).toISOString().slice(0, 10)
  let msgs: MailMessage[] = []
  try { msgs = await searchMessages(deps.f, token, `hasattachment:true AND received>=${from}`, SCAN_MAX) } catch { return { scanned: 0, attached: 0, error: 'search' } }
  const open = recon.movements.filter((x) => x.status === 'missing' && (!deps.autoScope || deps.autoScope(x.m))).map((x) => x.m as Mov)
  const byMerchant = new Map<string, Mov[]>()
  for (const m of open) byMerchant.set(m.merchant_norm, [...(byMerchant.get(m.merchant_norm) ?? []), m])
  const termsOf = new Map([...byMerchant].map(([k, ms]) => [k, termsFor(toItem(ms[0]), recon.aliasNames.get(k) ?? [])]))
  const merchants = [...termsOf].filter(([, t]) => t.domains.length).map(([merchant_norm, t]) => ({ merchant_norm, domains: t.domains }))
  const ids = msgs.map((m) => m.id)
  const held = new Set(ids.length ? (must(await deps.admin.from('invoice_candidates').select('message_id').eq('status', 'found').in('message_id', ids)) as { message_id: string }[]).map((x) => x.message_id) : [])
  const fwd = new Set(ids.length ? (must(await deps.admin.from('invoice_forwards').select('message_id').eq('graph_status', 'sent').in('message_id', ids)) as { message_id: string }[]).map((x) => x.message_id) : [])
  const sent = new SentCache(deps.admin)
  let attached = 0
  for (const msg of msgs) {
    if (held.has(msg.id) || fwd.has(msg.id)) continue
    for (const mk of senderMerchants(msg.fromAddress, merchants)) {
      const ms = byMerchant.get(mk) ?? []
      const openIds = ms.map((m) => m.id)
      const cands = openIds.length ? must(await deps.admin.from('invoice_candidates').select('movement_id, status').in('movement_id', openIds)) as { movement_id: string; status: string }[] : []
      const taken = new Set(cands.filter((c) => c.status === 'found').map((c) => c.movement_id))
      const items = ms.filter((m) => !taken.has(m.id)).map(toItem)
      if (!items.length) continue
      msg.attachmentNames = await attachmentNames(deps.f, token, msg.id)
      const t = termsOf.get(mk)!
      const pick = pickBest(items, t, [msg], recon.vatBp).find((p) => p.msg && p.score >= FOUND_SCORE)
      if (!pick || !pick.msg) continue
      const item = items.find((i) => i.id === pick.itemId)!
      const extra = await readability(deps, token, pick.msg, t.domains, sent)
      must(await deps.admin.from('invoice_candidates').upsert({ movement_id: item.id, month: item.txn_date.slice(0, 7), status: 'found', score: pick.score, message_id: msg.id, sender: msg.fromAddress, sender_name: msg.fromName,
        subject: msg.subject.slice(0, 500), received_at: msg.receivedAt || null, attachment_names: msg.attachmentNames.slice(0, 10), web_link: msg.webLink ?? null, searched_at: deps.now().toISOString(), ...extra,
        match_reasons: reasonsOf(item, msg, pick.reasons), found_by: 'scan' }, { onConflict: 'movement_id' }))
      held.add(msg.id); attached++
      break
    }
  }
  await deps.admin.from('invoice_mail_settings').update({ last_mail_scan_at: now.toISOString() }).eq('singleton', true)
  return { scanned: msgs.length, attached }
}
/**
 * The per-supplier rule "העבר אוטומטית חשבוניות מ-<ספק>" (recon_rule_approvals kind auto_forward, switched on by Oren, revocable):
 * only an exact match (supplier + amount ±₪1 + a real PDF), never forwarded before, still missing — logged (auto) and listed in the
 * Sunday digest. No rule → nothing is forwarded.
 */
async function autoForward(deps: Deps, token: string, recon: Recon) {
  const rules = must(await deps.admin.from('recon_rule_approvals').select('supplier_key').eq('kind', 'auto_forward').is('revoked_at', null)) as { supplier_key: string }[]
  const on = new Set(rules.map((r) => r.supplier_key))
  if (!on.size) return { rules: 0, sent: 0 }
  const { data: settings } = await deps.admin.from('invoice_mail_settings').select('paperless_inbox').limit(1).maybeSingle()
  const to = String(settings?.paperless_inbox ?? '')
  if (!PAPERLESS_INBOX_RE.test(to)) return { rules: on.size, sent: 0, error: 'bad_inbox' }
  const rows = recon.movements.filter((x) => x.status === 'missing' && on.has(x.m.merchant_norm) && (!deps.autoScope || deps.autoScope(x.m))).map((x) => x.m)
  if (!rows.length) return { rules: on.size, sent: 0 }
  const ids = rows.map((m) => m.id)
  const cands = must(await deps.admin.from('invoice_candidates').select('movement_id, status, message_id, subject, attachment_names, attachments, doc_kind, prior_forward_at, match_reasons').in('movement_id', ids)) as (Cand & { attachments: { name: string; contentType?: string; size?: number; isInline?: boolean }[]; match_reasons: string[]; subject: string | null })[]
  const prior = new Set((must(await deps.admin.from('invoice_forwards').select('movement_id, message_id').eq('graph_status', 'sent').in('movement_id', ids)) as { movement_id: string; message_id: string }[]).flatMap((x) => [x.movement_id, x.message_id]))
  let sent = 0, failed = 0
  for (const c of cands) {
    if (sent + failed >= AUTO_FORWARD_MAX) break
    if (!autoForwardCheck(c, { ruleOn: true, alreadyForwarded: prior.has(c.movement_id) || (!!c.message_id && prior.has(c.message_id)) }).ok) continue
    let graphStatus = 'sent'
    try { const r = await forwardMessage(deps.f, token, c.message_id!, to); if (!r.ok) graphStatus = `failed:${r.status}` } catch { graphStatus = 'failed:network' }
    await deps.admin.from('invoice_forwards').insert({ movement_id: c.movement_id, message_id: c.message_id, to_address: to, subject: c.subject, graph_status: graphStatus, created_by: null, created_at: deps.now().toISOString(),
      attachment_names: (c.attachment_names ?? []).slice(0, 10), result: graphStatus === 'sent' ? 'pending' : null, auto: true })
    prior.add(c.movement_id); if (c.message_id) prior.add(c.message_id)
    if (graphStatus === 'sent') sent++; else failed++
  }
  return { rules: on.size, sent, failed }
}

// ── Repair 85 C: every answer of notifications@paperless.tax — whoever sent the original (READ-ONLY on the mailbox) ──
const INBOX_LOOKBACK_DAYS = 14
const ORIGINAL_LOOKUPS = 8
export async function scanInbox(deps: Deps, opts: { force?: boolean; token?: string } = {}): Promise<HandlerResult> {
  const now = deps.now()
  const { data: st } = await deps.admin.from('invoice_mail_settings').select('last_inbox_scan_at').limit(1).maybeSingle()
  const lastAt = st?.last_inbox_scan_at ? Date.parse(st.last_inbox_scan_at) : null
  if (!opts.force && lastAt != null && now.getTime() - lastAt < 5 * 60_000 && now.getTime() >= lastAt) return ok({ skipped: true })
  const a = opts.token ? { token: opts.token } : await access(deps)
  if ('error' in a) return a.error
  const sinceMs = Math.max(now.getTime() - INBOX_LOOKBACK_DAYS * 86400000, lastAt != null ? lastAt - 86400000 : 0)
  let msgs: MailMessage[]
  try { msgs = await searchMessages(deps.f, a.token, `from:${PAPERLESS_NOTIFY_FROM} AND received>=${new Date(sinceMs).toISOString().slice(0, 10)}`, 50) } catch (e) {
    if (e instanceof GraphError && e.code === 'graph_forbidden') return fail('needs_consent', MSG.consent)
    if (e instanceof GraphError && e.code === 'throttled') return fail('busy', MSG.busy)
    return fail('ms_unavailable', 'לא ניתן לקרוא את תשובות פייפרלס כרגע — נסה שוב בעוד רגע')
  }
  msgs = msgs.filter((m) => m.fromAddress.toLowerCase() === PAPERLESS_NOTIFY_FROM)
  const known = new Set(msgs.length ? (must(await deps.admin.from('paperless_inbox_events').select('notification_id').in('notification_id', msgs.map((m) => m.id))) as { notification_id: string }[]).map((x) => x.notification_id) : [])
  const fwdOf = new Map(msgs.length ? (must(await deps.admin.from('invoice_forwards').select('id, movement_id, notification_id').in('notification_id', msgs.map((m) => m.id))) as { id: string; movement_id: string; notification_id: string }[]).map((f) => [f.notification_id, f]) : [])
  let added = 0, lookups = 0
  const counts: Record<string, number> = {}
  for (const m of msgs.sort((x, y) => x.receivedAt.localeCompare(y.receivedAt))) {
    if (known.has(m.id)) continue
    const b = await messageBody(deps.f, a.token, m.id).catch(() => null)
    const text = b ? htmlToText(b.html) : m.bodyPreview
    const parsed = parseNotification(m.subject, text)
    const result = inboxResultOf(parsed.kind)
    const sender = notificationSender(text)
    const f = fwdOf.get(m.id)
    const row: Record<string, unknown> = { notification_id: m.id, received_at: m.receivedAt, subject: m.subject.slice(0, 300), result, files: parsed.files.slice(0, 20), original_sender: sender, web_link: m.webLink ?? null,
      forward_id: f?.id ?? null, movement_id: f?.movement_id ?? null, created_at: now.toISOString() }
    if (result === 'no_document') {
      // find the original e-mail (same sender / time / file names) and the one-click fix
      const kql = originalKql({ sender, files: parsed.files.map((x) => x.name), notifiedAt: m.receivedAt })
      let orig: MailMessage | null = null
      if (kql && lookups < ORIGINAL_LOOKUPS) {
        lookups++
        const cands = await searchMessages(deps.f, a.token, kql, 15).catch(() => [] as MailMessage[])
        for (const c of cands.slice(0, 6)) c.attachmentNames = await attachmentNames(deps.f, a.token, c.id).catch(() => [])
        orig = pickOriginal(cands, { files: parsed.files.map((x) => x.name), sender, notifiedAt: m.receivedAt }) as MailMessage | null
      }
      if (orig) {
        const meta = await attachmentMeta(deps.f, a.token, orig.id).catch(() => [])
        const ob = await messageBody(deps.f, a.token, orig.id).catch(() => null)
        const fix = chooseFix({ found: true, attachments: meta, html: ob?.html ?? '', domains: [], sender: orig.fromAddress })
        Object.assign(row, { original_message_id: orig.id, original_subject: orig.subject.slice(0, 500), original_received_at: orig.receivedAt || null, original_web_link: orig.webLink ?? null,
          fix_kind: fix.kind, fix_detail: { ...fix, attachments: meta.slice(0, 10).map((x) => ({ name: x.name, contentType: x.contentType, size: x.size, isInline: x.isInline })) } })
      } else Object.assign(row, { fix_kind: 'not_found', fix_detail: { searched: !!kql } })
    }
    const ins = await deps.admin.from('paperless_inbox_events').upsert(row, { onConflict: 'notification_id', ignoreDuplicates: true })
    if (!ins.error) { added++; counts[result] = (counts[result] ?? 0) + 1 }
  }
  // a forward whose answer was correlated after the event was stored (Repair 73 feedback) → link the event to its charge
  const loose = must(await deps.admin.from('paperless_inbox_events').select('id, notification_id').is('forward_id', null).gte('received_at', new Date(now.getTime() - INBOX_LOOKBACK_DAYS * 86400000).toISOString())) as { id: string; notification_id: string }[]
  if (loose.length) {
    const fs = must(await deps.admin.from('invoice_forwards').select('id, movement_id, notification_id').in('notification_id', loose.map((l) => l.notification_id))) as { id: string; movement_id: string; notification_id: string }[]
    for (const f of fs) await deps.admin.from('paperless_inbox_events').update({ forward_id: f.id, movement_id: f.movement_id }).eq('notification_id', f.notification_id).is('forward_id', null)
  }
  await deps.admin.from('invoice_mail_settings').update({ last_inbox_scan_at: now.toISOString() }).eq('singleton', true)
  return ok({ scanned: msgs.length, added, counts })
}
const FILE_MAX = 3 * 1024 * 1024
/** inbox_fix { event_id, kind: forward_file | ask_pdf } — Oren's click only; one attempt; 30-second guard */
async function inboxFix(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const id = String(body.event_id ?? '')
  const kind = String(body.kind ?? '')
  if (!UUID.test(id) || !['forward_file', 'ask_pdf'].includes(kind)) return fail('bad_request', 'בקשה לא תקינה')
  const since = new Date(deps.now().getTime() - DOUBLE_CLICK_MS).toISOString()
  const { data: recent } = await deps.admin.from('paperless_inbox_events').select('id').gte('fix_at', since).lte('fix_at', deps.now().toISOString()).limit(1)
  if (recent && recent.length) return fail('too_soon', 'פעולה בוצעה זה עתה — המתן רגע')
  const { data: ev } = await deps.admin.from('paperless_inbox_events').select('*').eq('id', id).maybeSingle()
  if (!ev) return fail('not_found', 'התשובה לא נמצאה')
  if (ev.result !== 'no_document' || ev.fix_status) return fail('not_open', 'הדחייה הזו כבר טופלה')
  if (!ev.original_message_id) return fail('no_original', 'המייל המקורי לא נמצא בתיבה')
  const a = await access(deps)
  if ('error' in a) return a.error
  const stamp = { fix_at: deps.now().toISOString(), fix_by: deps.userId }
  if (kind === 'forward_file') {
    const want = String((ev.fix_detail as { attachment?: string } | null)?.attachment ?? '')
    const { data: settings } = await deps.admin.from('invoice_mail_settings').select('paperless_inbox').limit(1).maybeSingle()
    const to = String(settings?.paperless_inbox ?? '')
    if (!PAPERLESS_INBOX_RE.test(to)) return fail('bad_inbox', 'כתובת תיבת ההוצאות של פייפרלס אינה תקינה')
    const refs = await attachmentRefs(deps.f, a.token, ev.original_message_id)
    const ref = refs.find((r) => r.name === want && classifyAttachment(r) === 'document')
    if (!ref) return fail('no_file', 'הקובץ כבר לא נמצא במייל המקורי')
    if (ref.size > FILE_MAX) return fail('too_big', 'הקובץ גדול מדי להעברה (מעל 3MB) — העלה אותו לפייפרלס ידנית')
    const file = await attachmentBytes(deps.f, a.token, ev.original_message_id, ref.id)
    if (!file) return fail('no_file', 'לא ניתן לקרוא את הקובץ מהמייל')
    const r = await sendFileTo(deps.f, a.token, { to, subject: `${ev.original_subject ?? 'חשבונית'}`.slice(0, 250), file }).catch(() => ({ ok: false, status: 0 }))
    await deps.admin.from('paperless_inbox_events').update({ ...stamp, fix_result: r.ok ? `sent:${ref.name}`.slice(0, 200) : `failed:${r.status}`, ...(r.ok ? { fix_status: 'done' } : {}) }).eq('id', id)
    return r.ok ? ok({ sent: true, file: ref.name }) : fail('send_failed', r.status === 0 ? 'לא התקבלה תשובה מאאוטלוק — בדוק בפריטים שנשלחו לפני ניסיון נוסף' : 'השליחה נכשלה')
  }
  const d = await createReplyDraft(deps.f, a.token, ev.original_message_id, ASK_PDF_HTML).catch(() => ({ ok: false, status: 0, id: null, webLink: null }))
  await deps.admin.from('paperless_inbox_events').update({ ...stamp, fix_result: d.ok ? 'drafted' : `failed:${d.status}`, ...(d.ok ? { fix_status: 'done', fix_detail: { ...(ev.fix_detail ?? {}), draft_link: d.webLink } } : {}) }).eq('id', id)
  return d.ok ? ok({ drafted: true, web_link: d.webLink }) : fail('draft_failed', 'יצירת הטיוטה נכשלה')
}
/** inbox_done { event_id, status: done | dismissed | reopen } — "טופל" / "לא רלוונטי" / "החזר" */
async function inboxDone(deps: Deps, body: Record<string, unknown>): Promise<HandlerResult> {
  const id = String(body.event_id ?? '')
  const status = String(body.status ?? '')
  if (!UUID.test(id) || !['done', 'dismissed', 'reopen'].includes(status)) return fail('bad_request', 'בקשה לא תקינה')
  const r = must(await deps.admin.from('paperless_inbox_events').update(status === 'reopen' ? { fix_status: null } : { fix_status: status, fix_by: deps.userId, fix_result: status === 'done' ? 'marked_done' : 'dismissed' }).eq('id', id).select('id')) as unknown[]
  return r.length ? ok({ updated: true }) : fail('not_found', 'התשובה לא נמצאה')
}

// ── E: the cron tick ──
async function dispatchQueue(deps: Deps) {
  if (!isWorkingTime(deps.now())) return { sent: 0, failed: 0 }
  const due = must(await deps.admin.from('invoice_mail_outbox').select('id, subject, html').eq('status', 'queued').lte('send_after', deps.now().toISOString()).order('send_after').limit(5)) as { id: string; subject: string; html: string }[]
  let sent = 0, failed = 0
  for (const row of due) {
    // claim (a second tick never sends the same row): queued → sending
    const claimed = must(await deps.admin.from('invoice_mail_outbox').update({ status: 'sending' }).eq('id', row.id).eq('status', 'queued').select('id')) as unknown[]
    if (!claimed.length) continue
    const d = await deliver(deps, row)
    if (d.sent) sent++; else failed++
  }
  return { sent, failed }
}
const EXPIRED_CODES = new Set(['reconnect', 'needs_consent', 'not_connected'])
async function advanceMonthly(deps: Deps, t0: number) {
  const budget = deps.budgetMs ?? 110_000
  let run = (must(await deps.admin.from('invoice_mail_runs').select('*').eq('kind', 'monthly').eq('status', 'running').order('started_at', { ascending: false }).limit(1)) as Record<string, unknown>[])[0] ?? null
  if (!run) {
    const { data: settings } = await deps.admin.from('invoice_mail_settings').select('last_monthly_run_month').limit(1).maybeSingle()
    const due = monthlyRunDue(deps.now(), settings?.last_monthly_run_month ?? null)
    if (!due) return { started: false }
    // claim the month (a parallel tick cannot start the same run twice)
    const q = deps.admin.from('invoice_mail_settings').update({ last_monthly_run_month: due.runMonth, updated_at: deps.now().toISOString() }).eq('singleton', true)
    const claimed = must(await (settings?.last_monthly_run_month ? q.eq('last_monthly_run_month', settings.last_monthly_run_month) : q.is('last_monthly_run_month', null)).select('id')) as unknown[]
    if (!claimed.length) return { started: false }
    run = must(await deps.admin.from('invoice_mail_runs').insert({ kind: 'monthly', month: due.covers, trigger: 'cron', step: 'sync', summary: {}, started_at: deps.now().toISOString() }).select('*').single()) as Record<string, unknown>
  }
  const id = run.id as string, month = run.month as string
  let step = run.step as string
  const summary = { ...((run.summary as Record<string, unknown>) ?? {}) }
  const save = async (patch: Record<string, unknown>) => { must(await deps.admin.from('invoice_mail_runs').update({ summary, ...patch }).eq('id', id)) }
  while (Date.now() - t0 < budget) {
    if (step === 'sync') {
      const fin = deps.callFn ? await deps.callFn('finance-sync', { action: 'sync' }).catch(() => ({ ok: false, code: 'call_failed' })) : { ok: false, code: 'no_call' }
      const pap = deps.callFn ? await deps.callFn('paperless-expenses', { action: 'sync' }).catch(() => ({ ok: false, code: 'call_failed' })) : { ok: false, code: 'no_call' }
      summary.sync = { finance: { ok: !!fin.ok, code: fin.code ?? null }, paperless: { ok: !!pap.ok, code: pap.code ?? null } }
      if (EXPIRED_CODES.has(String(fin.code ?? ''))) summary.ms_expired = true
      step = summary.ms_expired ? 'notify' : 'search'
      await save({ step })
      continue
    }
    if (step === 'search') {
      const s = await runSearch(deps, month, { runId: id, t0 })
      if (s.error) { if (s.expired) summary.ms_expired = true; summary.search_error = s.error.json.code; step = 'notify'; await save({ step }); continue }
      summary.search = s.st.summary
      if (s.partial) { await save({}); return { started: true, step, partial: true } }
      step = 'notify'
      await save({ step })
      continue
    }
    if (step === 'notify') {
      const st = await monthState(deps.admin, month)
      summary.result = st.summary
      if (summary.ms_expired) {
        await save({ step: 'done', status: 'ms_expired', finished_at: deps.now().toISOString() })
        return { started: true, step: 'done', status: 'ms_expired' }
      }
      const r = await sendMissing(deps, month)
      summary.notify = r.json
      const expired = r.json.ok === false && EXPIRED_CODES.has(String(r.json.code))
      await save({ step: 'done', status: expired ? 'ms_expired' : r.json.ok ? 'ok' : 'error', error: r.json.ok ? null : String(r.json.code), finished_at: deps.now().toISOString() })
      return { started: true, step: 'done', status: expired ? 'ms_expired' : r.json.ok ? 'ok' : 'error' }
    }
    break
  }
  return { started: true, step, partial: true }
}

// ── entry ──
export async function handle(body: Record<string, unknown>, deps: Deps): Promise<HandlerResult> {
  const t0 = Date.now()
  const action = String(body.action ?? '')
  if (deps.trigger === 'cron') {
    if (action !== 'tick') return { status: 403, json: { ok: false, error: 'forbidden' } }
    const queue = await dispatchQueue(deps)
    const monthly = await advanceMonthly(deps, t0)
    // Repair 73: "again on the next sync" — Paperless's answers to forwards still pending (cheap: nothing to do → no Graph call)
    const feedback = await checkFeedback(deps, {}).then((r) => r.json).catch(() => ({ ok: false }))
    // Repair 85: every Paperless answer (any sender) at most every 30 minutes, then the automatic mailbox search (if due)
    const { data: ist } = await deps.admin.from('invoice_mail_settings').select('last_inbox_scan_at').limit(1).maybeSingle()
    const inboxDue = !ist?.last_inbox_scan_at || deps.now().getTime() - Date.parse(ist.last_inbox_scan_at) >= 30 * 60_000
    // one of the two per tick (the edge CPU budget): the inbox scan when due, otherwise the automatic search
    const inbox = inboxDue ? await scanInbox(deps, { force: true }).then((r) => r.json).catch((e) => ({ ok: false, error: String(e).slice(0, 200) })) : { skipped: true }
    const auto = !inboxDue && Date.now() - t0 < 60_000 ? await autoSearch(deps, t0, 'cron').catch((e) => ({ ok: false, error: String(e).slice(0, 200) })) : { skipped: inboxDue ? 'inbox_tick' : 'budget' }
    return ok({ queue, monthly, feedback, inbox, auto })
  }
  if (action === 'tick') return { status: 403, json: { ok: false, error: 'forbidden' } }
  const month = String(body.month ?? '')
  switch (action) {
    case 'status': {
      if (!YM.test(month)) return fail('bad_request', 'חודש לא תקין')
      return ok({ summary: (await monthState(deps.admin, month)).summary })
    }
    case 'search': {
      if (!YM.test(month)) return fail('bad_request', 'חודש לא תקין')
      const since = new Date(deps.now().getTime() - DOUBLE_CLICK_MS).toISOString()
      const { data: recent } = await deps.admin.from('invoice_mail_runs').select('id').eq('kind', 'search').eq('status', 'running').gte('started_at', since).limit(1)
      if (recent && recent.length) return fail('too_soon', 'חיפוש כבר רץ — המתן רגע')
      const run = must(await deps.admin.from('invoice_mail_runs').insert({ kind: 'search', month, trigger: 'manual', created_by: deps.userId, started_at: deps.now().toISOString() }).select('id').single()) as { id: string }
      const s = await runSearch(deps, month, { runId: run.id, fresh: body.fresh === true, t0 })
      if (s.error) {
        await deps.admin.from('invoice_mail_runs').update({ status: s.expired ? 'ms_expired' : 'error', error: String(s.error.json.code), finished_at: deps.now().toISOString() }).eq('id', run.id)
        return s.error
      }
      await deps.admin.from('invoice_mail_runs').update({ status: s.partial ? 'partial' : 'ok', summary: s.st.summary, finished_at: deps.now().toISOString() }).eq('id', run.id)
      return ok({ partial: s.partial, summary: s.st.summary })
    }
    case 'search_one': return await searchOne(deps, body) // Repair 72
    case 'feedback': return await checkFeedback(deps, body) // Repair 73
    case 'forward': return await forward(deps, body)
    case 'find_idit': return await findIdit(deps)
    case 'set_idit': return await setIdit(deps, body)
    case 'draft_idit': return await draftIdit(deps, body)
    case 'contacts': return await resolveContacts(deps, body) // Repair 82
    case 'draft_request': return await draftRequests(deps, body) // Repair 82
    case 'delete_test_draft': return await deleteTestDraft(deps, body) // Repair 82
    case 'auto_search': return ok(await autoSearch(deps, t0, 'open_tab', body.force === true)) // Repair 85
    case 'inbox_scan': return await scanInbox(deps, { force: body.force === true }) // Repair 85
    case 'inbox_fix': return await inboxFix(deps, body) // Repair 85
    case 'inbox_done': return await inboxDone(deps, body) // Repair 85
    case 'send_missing': {
      if (!YM.test(month)) return fail('bad_request', 'חודש לא תקין')
      return await sendMissing(deps, month)
    }
    default: return fail('bad_request', 'פעולה לא מוכרת')
  }
}
