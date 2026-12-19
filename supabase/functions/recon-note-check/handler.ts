// Repair 72 — recon-note-check: "בדוק" on Oren's note in התאמת הוצאות.
//   1. interpret: the note + the row's facts → Claude → ONE intent of a closed list + parameters (structured output; the model
//      never decides a status). Every call is logged in recon_note_checks (request / response, no secrets).
//   2. verify: noteChecks.checkNote() — pure, the SAME code as the unit tests — against the console's own sources
//      (paperless_expenses 18 months back, finance_movements of every card + the bank, aliases, the current matcher result;
//      the mailbox through invoice-mail-search 'search_one' when the intent is "במייל").
//   3. store: recon_notes.intent / status / last_check_result / checked_at. NOTHING is applied here — "אשר והחל" is Oren's click
//      in the browser (RLS + audit under his own name).
// Dependency-injected (DB, Claude, the mail search, clock) so scripts/r72/harness.mjs runs this exact code with a MOCK Claude.
import { coveredMonths, reconcileExpenses, type ReconAlias, type ReconDecision, type ReconExpense, type ReconLink, type ReconMovement, type ReconSeriesRule, type MovementStatus, toCategoryRules, CATEGORY_RULE_COLS, APPROVAL_COLS, type RuleApproval } from './lib/expenseMatch.ts'
import { ownerTransfers, type EvMovement, type Fingerprint } from './lib/movementEvidence.ts'
import { checkNote, interpretUserText, noteStatusOf, parseInterpretation, INTERPRET_SCHEMA, INTERPRET_SYSTEM, type MailEvidence, type NcMovement, type NoteIntent, type NoteParams } from './lib/noteChecks.ts'

// deno-lint-ignore no-explicit-any
type Sb = any
export type ClaudeAnswer = { ok: true; json: unknown; stop_reason: string; usage?: unknown; model: string } | { ok: false; error: string; status?: number }
export type Deps = {
  admin: Sb
  now: () => Date
  userId: string | null
  /** the ONE Claude call: system + user text + JSON schema → parsed JSON (or an error) */
  claude: (req: { system: string; user: string; schema: unknown }) => Promise<ClaudeAnswer>
  /** the fresh mailbox search for one charge (invoice-mail-search 'search_one' under the caller's JWT) */
  mailSearch: (movementId: string, hint: string | null) => Promise<Record<string, unknown>>
  model: string
}
export type HandlerResult = { status: number; json: Record<string, unknown> }
const ok = (json: Record<string, unknown>): HandlerResult => ({ status: 200, json: { ok: true, ...json } })
const fail = (code: string, error: string): HandlerResult => ({ status: 200, json: { ok: false, code, error } })
const UUID = /^[0-9a-f-]{36}$/i
const must = <T>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data }
const dec = (v: unknown) => { const s = String(v ?? '0'); const neg = s.startsWith('-'); const [i, f = ''] = s.replace('-', '').split('.'); const a = Number(i || '0') * 100 + Number((f + '00').slice(0, 2)); return neg ? -a : a }
const jerusalemToday = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const BUSY_MS = 45_000

async function page(admin: Sb, table: string, cols: string) {
  const out: Record<string, unknown>[] = []
  for (let from = 0; ; from += 1000) {
    const rows = must(await admin.from(table).select(cols).order('id').range(from, from + 999)) as Record<string, unknown>[]
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}
type Mov = ReconMovement & NcMovement
/** the sources + the current matcher result (the same inputs as the tab) */
export async function loadSources(admin: Sb) {
  const [movs, cats, exps, decs, aliases, syncs, fps, links, rules, catRules, approvals] = await Promise.all([
    page(admin, 'finance_movements', 'id, source, account_ref, txn_date, charge_date, description, merchant_norm, amount, kind, category_id, provider_category, original_currency'),
    admin.from('finance_categories').select('id, name').then(must),
    page(admin, 'paperless_expenses', 'id, doc_date, supplier, supplier_ref, doc_number, account_name, amount_total, vat, currency, removed_at'),
    admin.from('expense_recon_decisions').select('*').then(must),
    admin.from('supplier_aliases').select('merchant_norm, supplier_key').then(must),
    admin.from('paperless_expense_syncs').select('status, window_from, window_to').then(must),
    page(admin, 'private_credit_fingerprints', 'id, txn_date, amount, reference'),
    admin.from('movement_document_links').select('movement_id, paperless_expense_id, revoked_at').is('revoked_at', null).then(must),
    admin.from('recon_series_rules').select('id, paperless_expense_id, merchant_norms, payment_amount, revoked_at').is('revoked_at', null).then(must),
    admin.from('finance_category_rules').select(CATEGORY_RULE_COLS).then(must), // Repair 82
    admin.from('recon_rule_approvals').select(APPROVAL_COLS).then(must), // Repair 82
  ])
  const catName = new Map((cats as { id: string; name: string }[]).map((c) => [c.id, c.name]))
  const movements = movs.map((m) => ({ ...m, amount: dec(m.amount), category: catName.get(m.category_id as string) ?? null })) as unknown as Mov[]
  const expenses = exps.map((e) => ({ ...e, amount_total: dec(e.amount_total), vat: dec(e.vat) })) as unknown as ReconExpense[]
  const owner = ownerTransfers(movements as unknown as EvMovement[], fps.map((f) => ({ ...f, amount: dec(f.amount) })) as unknown as Fingerprint[])
  const r = reconcileExpenses({
    movements, expenses, decisions: decs as ReconDecision[], aliases: aliases as ReconAlias[],
    coveredMonths: coveredMonths(syncs as { status: string; window_from: string | null; window_to: string | null }[]),
    ownerTransferIds: new Set(owner.keys()),
    categoryRules: toCategoryRules(catRules as Parameters<typeof toCategoryRules>[0], catName), approvals: approvals as RuleApproval[], // Repair 82
    links: links as ReconLink[],
    seriesRules: (rules as Record<string, unknown>[]).map((x) => ({ ...x, payment_amount: dec(x.payment_amount) })) as unknown as ReconSeriesRule[],
  })
  const statusOf = new Map<string, MovementStatus>(r.movements.map((x) => [x.m.id, x.status]))
  const takenExpense = new Map<string, string[]>()
  for (const x of r.movements) if (x.status === 'documented') for (const e of x.expenseIds) takenExpense.set(e, [...(takenExpense.get(e) ?? []), x.m.id])
  return { movements, expenses, aliases: aliases as ReconAlias[], statusOf, takenExpense }
}

const mailEvidence = (res: Record<string, unknown>): MailEvidence => {
  if (res.ok !== true) return { status: 'unavailable', error: typeof res.error === 'string' ? res.error : 'החיפוש במייל לא זמין' }
  if (res.status === 'found') return { status: 'found', subject: (res.subject as string) ?? null, sender: (res.sender as string) ?? null, received_at: (res.received_at as string) ?? null, web_link: (res.web_link as string) ?? null, attachment_names: (res.attachment_names as string[]) ?? [] }
  return { status: 'not_found' }
}

export async function checkOne(deps: Deps, noteId: string): Promise<HandlerResult> {
  if (!UUID.test(noteId)) return fail('bad_request', 'הערה לא תקינה')
  const { data: note } = await deps.admin.from('recon_notes').select('*').eq('id', noteId).maybeSingle()
  if (!note) return fail('not_found', 'ההערה לא נמצאה')
  if (!note.movement_id) return fail('bad_request', 'ההערה אינה מקושרת לשורה')
  if (note.status === 'applied') return fail('applied', 'ההערה כבר הוחלה — כתוב הערה חדשה כדי לבדוק שוב')
  if (note.status === 'checking' && deps.now().getTime() - Date.parse(note.updated_at) < BUSY_MS) return fail('too_soon', 'הבדיקה כבר רצה — המתן רגע')
  must(await deps.admin.from('recon_notes').update({ status: 'checking' }).eq('id', noteId).select('id'))
  const src = await loadSources(deps.admin)
  const row = src.movements.find((m) => m.id === note.movement_id)
  if (!row) { await deps.admin.from('recon_notes').update({ status: 'error' }).eq('id', noteId); return fail('not_found', 'השורה של ההערה לא נמצאה') }

  // 1. interpret (ONE Claude call per click)
  const user = interpretUserText(note.text, row, note.scope)
  const t0 = Date.now()
  let intent: NoteIntent = 'unknown', params: NoteParams = {}, err: string | null = null
  let ans: ClaudeAnswer
  try { ans = await deps.claude({ system: INTERPRET_SYSTEM, user, schema: INTERPRET_SCHEMA }) } catch (e) { ans = { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : 'error' } }
  if (ans.ok) ({ intent, params } = parseInterpretation(ans.json))
  else err = ans.error
  await deps.admin.from('recon_note_checks').insert({
    note_id: noteId, created_by: deps.userId, model: deps.model, intent: ans.ok ? intent : null, ok: ans.ok, error: err, duration_ms: Date.now() - t0,
    request: { system_chars: INTERPRET_SYSTEM.length, user, schema: 'INTERPRET_SCHEMA v1' },
    response: ans.ok ? { json: ans.json, stop_reason: ans.stop_reason, usage: ans.usage ?? null, model: ans.model } : { error: err, status: (ans as { status?: number }).status ?? null },
    created_at: deps.now().toISOString(),
  })
  if (!ans.ok) {
    await deps.admin.from('recon_notes').update({ status: 'error' }).eq('id', noteId)
    return fail('interpret_failed', 'לא הצלחתי לפענח את ההערה כרגע — נסה שוב בעוד רגע')
  }

  // 2. verify against the sources (+ a fresh mailbox search for "במייל")
  let mail: MailEvidence | null = null
  if (intent === 'invoice_in_mail') {
    try { mail = mailEvidence(await deps.mailSearch(row.id, params.mail_hint ?? null)) } catch { mail = { status: 'unavailable' } }
  }
  const result = checkNote({
    intent, params, noteText: note.text, scope: note.scope, row, today: jerusalemToday(deps.now()),
    movements: src.movements, expenses: src.expenses, aliases: src.aliases, statusOf: src.statusOf, takenExpense: src.takenExpense, mail,
  })
  // 3. store
  const status = noteStatusOf(result.verdict)
  must(await deps.admin.from('recon_notes').update({ intent, status, last_check_result: { ...result, params, checked_by_model: deps.model }, checked_at: deps.now().toISOString() }).eq('id', noteId).select('id'))
  return ok({ note_id: noteId, intent, status, result })
}

export async function handle(body: Record<string, unknown>, deps: Deps): Promise<HandlerResult> {
  const action = String(body.action ?? '')
  if (action === 'check') return await checkOne(deps, String(body.note_id ?? ''))
  return fail('bad_request', 'פעולה לא מוכרת')
}
