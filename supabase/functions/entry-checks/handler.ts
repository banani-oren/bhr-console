// Repair 81 — entry-checks: "בדיקת הזנות" over the Paperless expense documents (READ-ONLY on Paperless — it reads only the
// console's own copy, public.paperless_expenses). Dependency-injected (db, clock, mail) so scripts/r81/harness.mjs runs THIS
// code against the real DB with a MOCK mail sender.
//   run    (admin JWT; trigger manual | sync) → load → the SAME matcher as the recon tab → runEntryChecks → entry_checks
//   status (admin JWT) → the last run + open counts
//   digest (admin JWT, preview only) → the e-mail the next Sunday would send — never sends
//   tick   (cron secret) → run when a Paperless sync finished after the last run (or the last run is > 20 h old) + the
//          Sunday 09:30 digest to oren@banani-hr.com (Resend), once a week, only when there is something new
import { coveredMonths, reconcileExpenses, type ReconAlias, type ReconDecision, type ReconExpense, type ReconLink, type ReconMovement, type ReconSeriesRule, toCategoryRules, CATEGORY_RULE_COLS, APPROVAL_COLS, type RuleApproval } from './lib/expenseMatch.ts'
import { ownerTransfers, type EvMovement, type Fingerprint } from './lib/movementEvidence.ts'
import { EC_FROM, digestDue, digestItems, digestMail, planEntryChecks, runEntryChecks, type AutoForwardLine, type DigestLine, type EcExpense, type EcRow } from './lib/entryChecks.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Supabase client (Deno import) is untyped here
export type Db = { from: (t: string) => any }
export type Deps = {
  db: Db
  now: () => Date
  /** one e-mail to Oren; resolves { ok } — never throws */
  sendMail: (m: { to: string; subject: string; html: string }) => Promise<{ ok: boolean; error?: string }>
  userId: string | null
  cron: boolean
  appUrl?: string
}
export type Result = { status: number; json: Record<string, unknown> }
export const DIGEST_TO = 'oren@banani-hr.com'
export const APP_URL = 'https://app.banani-hr.com'
const RUN_GUARD_MS = 60_000
const DAILY_MS = 20 * 3600_000

const must = <T>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }
const dec = (v: unknown): number => { const s = String(v ?? '0').trim(); const neg = s.startsWith('-'); const [i, f = ''] = s.replace('-', '').split('.'); const a = Number(i || '0') * 100 + Number((f + '00').slice(0, 2)); return neg ? -a : a }
const jerusalemDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d)
async function page(db: Db, t: string, cols: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  for (let f = 0; ; f += 1000) {
    const r = must(await db.from(t).select(cols).order('id').range(f, f + 999)) as Record<string, unknown>[]
    out.push(...r)
    if (r.length < 1000) return out
  }
}

/** The inputs of the checks — the same loading as invoice-mail-search loadRecon (+ the document fields the checks need). */
export async function loadInputs(db: Db) {
  const [movs, cats, exps, decs, aliases, syncs, settings, fps, links, rules, catRules, approvals] = await Promise.all([
    page(db, 'finance_movements', 'id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id, provider_category, original_amount, original_currency, reference'),
    db.from('finance_categories').select('id, name').then(must),
    page(db, 'paperless_expenses', 'id, doc_date, supplier, supplier_ref, doc_number, account_name, amount_total, vat, currency, removed_at'),
    db.from('expense_recon_decisions').select('*').then(must),
    db.from('supplier_aliases').select('merchant_norm, supplier_key').then(must),
    db.from('paperless_expense_syncs').select('status, window_from, window_to').then(must),
    db.from('cashflow_settings').select('vat_rate_bp').limit(1).then(must),
    page(db, 'private_credit_fingerprints', 'id, txn_date, amount, reference'),
    db.from('movement_document_links').select('movement_id, paperless_expense_id, revoked_at').is('revoked_at', null).then(must),
    db.from('recon_series_rules').select('id, paperless_expense_id, merchant_norms, payment_amount, revoked_at').is('revoked_at', null).then(must),
    db.from('finance_category_rules').select(CATEGORY_RULE_COLS).then(must), // Repair 82
    db.from('recon_rule_approvals').select(APPROVAL_COLS).then(must), // Repair 82
  ])
  const catName = new Map((cats as { id: string; name: string }[]).map((c) => [c.id, c.name]))
  const movements = movs.map((m) => ({ ...m, amount: dec(m.amount), original_amount: m.original_amount == null ? null : dec(m.original_amount), category: catName.get(m.category_id as string) ?? null })) as unknown as ReconMovement[]
  const expenses = exps.map((e) => ({ ...e, amount_total: dec(e.amount_total), vat: dec(e.vat) })) as unknown as EcExpense[]
  const owner = ownerTransfers(movements as unknown as EvMovement[], fps.map((f) => ({ ...f, amount: dec(f.amount) })) as unknown as Fingerprint[])
  const seriesRules = (rules as Record<string, unknown>[]).map((r) => ({ ...r, payment_amount: dec(r.payment_amount) })) as unknown as ReconSeriesRule[]
  const recon = reconcileExpenses({
    movements, expenses: expenses as unknown as ReconExpense[], decisions: decs as ReconDecision[], aliases: aliases as ReconAlias[],
    coveredMonths: coveredMonths(syncs as { status: string; window_from: string | null; window_to: string | null }[]),
    ownerTransferIds: new Set(owner.keys()),
    categoryRules: toCategoryRules(catRules as Parameters<typeof toCategoryRules>[0], catName), approvals: approvals as RuleApproval[], // Repair 82
    links: links as ReconLink[], seriesRules,
  })
  const vatBp = Number((settings as { vat_rate_bp: number }[])[0]?.vat_rate_bp ?? 1800)
  return { expenses, recon, decisions: decs as ReconDecision[], aliases: aliases as ReconAlias[], links: links as ReconLink[], seriesRules, vatBp }
}

async function openCounts(db: Db) {
  const rows = must(await db.from('entry_checks').select('severity').eq('status', 'open')) as { severity: string }[]
  return { open_errors: rows.filter((r) => r.severity === 'error').length, open_warnings: rows.filter((r) => r.severity === 'warning').length }
}

export async function runChecks(deps: Deps, trigger: 'manual' | 'sync' | 'cron'): Promise<Result> {
  const { db } = deps
  const t0 = deps.now().getTime()
  const since = new Date(t0 - RUN_GUARD_MS).toISOString()
  const running = must(await db.from('entry_check_runs').select('id').eq('status', 'running').gte('started_at', since)) as unknown[]
  if (running.length) return { status: 200, json: { ok: false, code: 'running', error: 'בדיקה כבר רצה — נסה שוב בעוד דקה' } }
  const run = must(await db.from('entry_check_runs').insert({ trigger, created_by: deps.userId }).select('id').single()) as { id: string }
  try {
    const inp = await loadInputs(db)
    const today = jerusalemDate(deps.now())
    const findings = runEntryChecks({ ...inp, today, from: EC_FROM })
    const existing = must(await db.from('entry_checks').select('id, paperless_expense_id, check_code, severity, message, fix, evidence, status, fix_reported_at, first_seen_at, closed_at, dismissed_reason, dismissed_by, dismissed_at')) as EcRow[] // Repair 82: + dismissed_* — the upsert re-sends the whole row and Postgres checks entry_checks_dismiss on the proposed row
    const nowIso = deps.now().toISOString()
    const plan = planEntryChecks(existing, findings, nowIso)
    for (let i = 0; i < plan.insert.length; i += 300) must(await db.from('entry_checks').insert(plan.insert.slice(i, i + 300)))
    // one upsert for every still-failing finding: the stored row + the patch (the guard trigger does not limit the service role)
    const byId = new Map(existing.map((r) => [r.id, r]))
    const ups = plan.update.map((u) => ({ ...byId.get(u.id), ...u.patch, id: u.id }))
    for (let i = 0; i < ups.length; i += 300) must(await db.from('entry_checks').upsert(ups.slice(i, i + 300), { onConflict: 'id' }))
    if (plan.close.length) for (let i = 0; i < plan.close.length; i += 300) must(await db.from('entry_checks').update({ status: 'fixed', closed_at: nowIso, recheck_failed_at: null }).in('id', plan.close.slice(i, i + 300)))
    const counts = await openCounts(db)
    const out = {
      status: 'ok', finished_at: deps.now().toISOString(), docs: inp.expenses.filter((e) => !e.removed_at && e.doc_date >= EC_FROM).length,
      findings: findings.length, inserted: plan.insert.length, closed: plan.close.length, new_count: plan.newCount, ...counts, duration_ms: deps.now().getTime() - t0,
    }
    must(await db.from('entry_check_runs').update(out).eq('id', run.id))
    return { status: 200, json: { ok: true, ...out } }
  } catch (e) {
    const error = e instanceof Error ? e.message.slice(0, 300) : 'unknown'
    await db.from('entry_check_runs').update({ status: 'error', finished_at: deps.now().toISOString(), error, duration_ms: deps.now().getTime() - t0 }).eq('id', run.id)
    console.error('entry-checks run failed:', error)
    return { status: 200, json: { ok: false, code: 'error', error: 'הבדיקה נכשלה — נסה שוב בעוד רגע' } }
  }
}

/** the digest lines (open, first seen in the last 7 days, not yet sent) + the e-mail */
export async function buildDigest(deps: Deps) {
  const rows = must(await deps.db.from('entry_checks').select('id, paperless_expense_id, check_code, severity, message, fix, status, first_seen_at, notified_at').eq('status', 'open')) as
    { id: string; paperless_expense_id: string; check_code: string; severity: 'warning' | 'error'; message: string; fix: string | null; status: string; first_seen_at: string; notified_at: string | null }[]
  const items = digestItems(rows, deps.now().toISOString())
  // Repair 85: the forwards made this week by a per-supplier rule Oren approved (invoice-mail-search, auto = true), not yet listed
  const since = new Date(deps.now().getTime() - 7 * 86400000).toISOString()
  const autoRows = must(await deps.db.from('invoice_forwards').select('id, subject, created_at, finance_movements!inner(txn_date, description, amount)').eq('auto', true).eq('graph_status', 'sent').is('digest_at', null).gte('created_at', since).order('created_at')) as
    { id: string; subject: string | null; created_at: string; finance_movements: { txn_date: string; description: string; amount: string } }[]
  const autoForwards: AutoForwardLine[] = autoRows.map((f) => ({ date: f.finance_movements.txn_date, supplier: f.finance_movements.description.trim(), amount: dec(f.finance_movements.amount), subject: f.subject, forwarded_at: f.created_at }))
  const autoIds = autoRows.map((f) => f.id)
  if (!items.length && !autoForwards.length) return { items, mail: null, autoIds }
  if (!items.length) return { items, autoIds, mail: digestMail([], `${deps.appUrl ?? APP_URL}/cashflow?tab=recon`, autoForwards) }
  const docs = must(await deps.db.from('paperless_expenses').select('id, doc_date, supplier, doc_number, amount_total').in('id', [...new Set(items.map((i) => i.paperless_expense_id))])) as
    { id: string; doc_date: string; supplier: string; doc_number: string | null; amount_total: string }[]
  const docOf = new Map(docs.map((d) => [d.id, d]))
  const lines: DigestLine[] = items.map((i) => {
    const d = docOf.get(i.paperless_expense_id)
    return { severity: i.severity, code: i.check_code as DigestLine['code'], doc_date: d?.doc_date ?? '', supplier: d?.supplier ?? '', doc_number: d?.doc_number ?? null, amount_total: dec(d?.amount_total), message: i.message, fix: i.fix }
  })
  const newest = lines.map((l) => l.doc_date).sort().reverse()[0] ?? jerusalemDate(deps.now())
  const link = `${deps.appUrl ?? APP_URL}/cashflow?tab=recon&rm=${newest.slice(0, 7)}&ec=1`
  return { items, autoIds, mail: digestMail(lines, link, autoForwards) }
}

export async function tick(deps: Deps): Promise<Result> {
  const { db } = deps
  const now = deps.now()
  // 1) run when a Paperless sync finished after the last ok run, or once a day (the "no payment after 45 days" ages)
  const lastSync = (must(await db.from('paperless_expense_syncs').select('finished_at').eq('status', 'ok').order('finished_at', { ascending: false }).limit(1)) as { finished_at: string | null }[])[0]
  const lastRun = (must(await db.from('entry_check_runs').select('started_at').eq('status', 'ok').order('started_at', { ascending: false }).limit(1)) as { started_at: string }[])[0]
  const stale = !lastRun || now.getTime() - Date.parse(lastRun.started_at) > DAILY_MS || (!!lastSync?.finished_at && Date.parse(lastSync.finished_at) > Date.parse(lastRun.started_at))
  const ran = stale ? await runChecks(deps, 'cron') : null
  // 2) the Sunday 09:30 digest
  const st = (must(await db.from('entry_check_settings').select('*').eq('id', 1)) as { last_digest_week: string | null }[])[0]
  const due = digestDue(now, st?.last_digest_week ?? null)
  if (!due.due) return { status: 200, json: { ok: true, ran: ran?.json ?? null, digest: 'not_due' } }
  const { items, mail, autoIds } = await buildDigest(deps)
  if (!mail) {
    must(await db.from('entry_check_settings').update({ last_digest_week: due.week, last_digest_at: now.toISOString(), last_digest_count: 0, last_digest_error: null }).eq('id', 1))
    return { status: 200, json: { ok: true, ran: ran?.json ?? null, digest: 'nothing_new' } }
  }
  // claim the week first (a second tick in the same minute never sends twice)
  const claimed = must(await db.from('entry_check_settings').update({ last_digest_week: due.week, last_digest_at: now.toISOString() }).eq('id', 1)
    .or(`last_digest_week.is.null,last_digest_week.neq.${due.week}`).select('id')) as unknown[]
  if (!claimed.length) return { status: 200, json: { ok: true, ran: ran?.json ?? null, digest: 'claimed_elsewhere' } }
  const r = await deps.sendMail({ to: DIGEST_TO, subject: mail.subject, html: mail.html })
  if (!r.ok) {
    must(await db.from('entry_check_settings').update({ last_digest_error: (r.error ?? 'send failed').slice(0, 300), last_digest_count: 0 }).eq('id', 1))
    return { status: 200, json: { ok: false, ran: ran?.json ?? null, digest: 'failed', error: r.error } }
  }
  const ids = items.map((i) => i.id)
  for (let i = 0; i < ids.length; i += 300) must(await db.from('entry_checks').update({ notified_at: now.toISOString() }).in('id', ids.slice(i, i + 300)))
  if (autoIds.length) must(await db.from('invoice_forwards').update({ digest_at: now.toISOString() }).in('id', autoIds)) // Repair 85
  must(await db.from('entry_check_settings').update({ last_digest_count: items.length, last_digest_error: null }).eq('id', 1))
  return { status: 200, json: { ok: true, ran: ran?.json ?? null, digest: 'sent', count: items.length, auto_forwards: autoIds.length, subject: mail.subject } }
}

export async function handle(body: { action?: string; trigger?: string } | null, deps: Deps): Promise<Result> {
  const action = body?.action ?? 'status'
  if (deps.cron) return action === 'tick' ? tick(deps) : { status: 403, json: { ok: false, error: 'forbidden' } }
  if (action === 'status') {
    const last = (must(await deps.db.from('entry_check_runs').select('*').order('started_at', { ascending: false }).limit(1)) as unknown[])[0] ?? null
    return { status: 200, json: { ok: true, last, ...(await openCounts(deps.db)) } }
  }
  if (action === 'run') return runChecks(deps, body?.trigger === 'sync' ? 'sync' : 'manual')
  if (action === 'digest') {
    const { items, mail } = await buildDigest(deps)
    return { status: 200, json: { ok: true, preview: true, count: items.length, subject: mail?.subject ?? null, html: mail?.html ?? null } }
  }
  return { status: 400, json: { ok: false, error: 'פעולה לא מוכרת' } }
}
