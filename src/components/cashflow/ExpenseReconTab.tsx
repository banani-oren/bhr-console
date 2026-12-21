// Repair 69 — tab "התאמת הוצאות" of /cashflow (?tab=recon, desktop only, admin only by route + RLS).
// Once a month: every business payment out of the bank / a business card should have an expense document in Paperless,
// and every Paperless expense should have a real payment. Statuses are computed by expenseMatch.ts; Oren's decisions are
// rows in expense_recon_decisions (audited, reversible). Paperless is only READ (paperless-expenses edge fn, one call
// per click). "סיכום לעידית" = a Hebrew PDF downloaded in the browser — nothing is e-mailed.
// Repair 70 (additive): the "חשבוניות במייל" panel under the header (InvoiceMailPanel), a mail line on the missing rows,
// and the deep link ?row=<movement id> (scroll + highlight) used by the missing-invoices e-mail.
// Repair 71 (additive): every row opens a details panel (all we know about the movement: dates, אסמכתא, balance, card, type,
// provider note, original currency…) + "למי?" evidence lines (movementEvidence.ts, each labelled with its source) + Oren's own
// "מי זה?" label + "זה זה" on a Paperless candidate. Owner withdrawals (B1) and salaries (B6) become "לא דורש חשבונית" automatically.
// Repair 72 (additive): "הערה שלי" + "בדוק" in the row panel (ReconNotes → recon-note-check: Claude routes the note, noteChecks.ts
// verifies it against our sources) + "אשר והחל" (Oren's click only): "מכוסה בחשבונית מרוכזת N" links + the supplier rule;
// a note icon on rows with notes, filter "עם הערה / בדיקה נכשלה", and "הערות שלי" in the PDF.
// Repair 82 (Oren 19/12/2026 "אל תחליט לבד אף פעם"): a judgement (פרטי / לא דורש חשבונית) applies alone only by a rule Oren
// approved — otherwise the row shows "הצעה: …?" + אשר / לא / אשר ככלל; "כללים שאישרת" lists every approved rule with "בטל כלל".
// "בקש חשבונית מהספק" finds the supplier's contact and prepares a DRAFT in Oren's Outlook (never sent by the console); a batch
// action prepares one draft per supplier for every missing row of the month.
// Repair 85 (additive): switch "רק מה שחסר" (default, remembered per user) / "הכל" — hides what is done (documented, Oren's
// decisions, forwarded + ingested, settled findings) in every list, the month picker and the card filter; the mailbox is searched
// on its own when the tab opens (server: every 6 h at most), evidence on "נמצא במייל", "העבר אוטומטית חשבוניות מ-<ספק>" (a rule
// Oren switches on, listed in "כללים שאישרת"), the portal line + "הורדתי והעברתי", "פייפרלס — נדחו לאחרונה" and "פורטלים".
import { Fragment, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, Copy, ExternalLink, FileDown, Loader2, Lock, RefreshCw, Undo2, X } from 'lucide-react'
import { evidenceFor, ownerTransfers, type EvidenceCtx } from '@/lib/movementEvidence'
import type { FinMov } from '@/lib/financeMoney'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { HE_MONTHS } from '@/lib/cashflow'
import { cardLabel } from '@/lib/financeMoney'
import {
  invoiceRequestText, reconcileExpenses, reconMonth, supplierKey, toCategoryRules, EXPENSE_STATUS_LABEL, STATUS_LABEL,
  type ExpenseResult, type MovementResult, type ReconMovement, type RuleApproval,
} from '@/lib/expenseMatch'
import {
  RECON_INVALIDATE, addAlias, addDecision, closeMonth, coveredMonths, reconErrorText, revokeDecision, saveMovementLabel, syncPaperlessExpenses, useReconData,
  addNote, applyNotePlan, checkReconNote, revokeLink, revokeRule, updateNoteText,
  type PaperlessExpenseView, type ReconNote,
  approveBuiltIn, approveCategoryRule, rejectProposal,
} from '@/lib/expenseReconData'
import { ApprovedRulesSection, BatchRequestDialog, RequestDialog } from '@/components/cashflow/ReconRequests'
import ReconNotes, { NoteIcon, noteFailed } from '@/components/cashflow/ReconNotes'
import { resultLine } from '@/lib/noteChecks'
import { downloadReconPdf, type ReconPdfData, type ReconPdfRow } from '@/lib/expenseReconPdf'
import InvoiceMailPanel, { useMailRowStates } from '@/components/cashflow/InvoiceMailPanel'
import ResultChip from '@/components/cashflow/ForwardResultChip'
import { duplicateCandidates } from '@/lib/paperlessFeedback'
import { callInvoiceMail } from '@/lib/invoiceMailData'
import { cn } from '@/lib/utils'
import EntryChecksSection from '@/components/cashflow/EntryChecksSection'
import { EC_KEYS, runEntryChecks } from '@/lib/entryChecksData'
import { applyView, DEFAULT_VIEW, focusCount, focusLine, portalGroups, portalOf, rowDone, type PortalContact, type ReconView, type RowMailState } from '@/lib/reconFocus'
import { enableAutoForward, RECON_KEYS, saveReconView, useReconView, useSupplierContactRows } from '@/lib/expenseReconData'
import { autoForwardLabel, OPEN_TAB_STALE_MS } from '@/lib/mailAutomation'
import { useInvoiceMail } from '@/lib/invoiceMailData'
import { PaperlessRejectsCard, PortalsCard } from '@/components/cashflow/ReconInbox'

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const money = (ag: number) => ILS.format(ag / 100)
const money0 = (ag: number) => ILS0.format(Math.round(ag / 100))
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const ymLabel = (ym: string) => `${HE_MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
const stamp = (ts: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]))
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}
const prevMonth = (today: string) => { const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` }

const ckey = (m: Pick<ReconMovement, 'source' | 'account_ref'>) => `${m.source}:${m.account_ref}`
/** where the money left from: "בנק" or "מקס 8425" … */
const payer = (m: Pick<ReconMovement, 'source' | 'account_ref'>) => (m.source === 'bank' ? 'בנק' : cardLabel(ckey(m)))
type SortKey = 'date' | 'amount' | 'merchant'
const CHIP: Record<string, string> = {
  documented: 'bg-green-100 text-green-800', suggested: 'bg-amber-100 text-amber-800', missing: 'bg-red-100 text-red-800',
  pending_source: 'bg-slate-100 text-slate-700 border border-dashed border-slate-400', not_required: 'bg-slate-100 text-slate-700', private: 'bg-violet-100 text-violet-800',
}
const FLAG_LABEL: Record<string, string> = { invoice_requested: 'התבקשה חשבונית', uploaded: 'הועלה לפייפרלס — ייבדק בסנכרון הבא',
  portal_downloaded: 'הורד מהאזור האישי והועבר — ממתין לקליטה בפייפרלס' } // Repair 85
const HOW_LABEL: Record<string, string> = {
  confirmed: 'אושר ידנית', amount_date_name: 'סכום + תאריך + שם', alias: 'לפי כינוי ספק', unique_amount_date: 'סכום + תאריך (יחיד)', installments: 'כמה חיובים ↔ מסמך אחד', suggested: 'מוצע',
  covered_series: 'חשבונית מס מרוכזת', series: 'סדרת תשלומים ↔ מסמך אחד (עד 12 חודשים)', // Repair 72
}

export default function ExpenseReconTab({ today, vatBp }: { today: string; vatBp: number }) {
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const data = useReconData()
  const [card, setCard] = useState('all')
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'amount', dir: -1 })
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [reasonFor, setReasonFor] = useState<ReconMovement | null>(null)
  const [requestFor, setRequestFor] = useState<ReconMovement | null>(null)
  const [manualFor, setManualFor] = useState<PaperlessExpenseView | null>(null)
  const [closeOpen, setCloseOpen] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [noteFilter, setNoteFilter] = useState<'all' | 'with' | 'failed'>('all') // Repair 72
  const [batchOpen, setBatchOpen] = useState(false) // Repair 82
  // Repair 85: "רק מה שחסר" / "הכל" (recon_user_prefs, per user)
  const viewQ = useReconView()
  const [viewLocal, setViewLocal] = useState<ReconView | null>(null)
  const view: ReconView = viewLocal ?? viewQ.data ?? DEFAULT_VIEW
  const focus = view === 'missing'
  const setView = (v: ReconView) => { setViewLocal(v); void saveReconView(v).then(() => qc.setQueryData(RECON_KEYS.view, v)).catch(() => undefined) }
  const contactsQ = useSupplierContactRows()
  const contactMap = useMemo(() => new Map<string, PortalContact>((contactsQ.data ?? []).map((c) => [c.supplier_key, c])), [contactsQ.data])
  const [afConfirm, setAfConfirm] = useState<string | null>(null)
  const [autoMsg, setAutoMsg] = useState<string | null>(null)

  const cats = useMemo(() => new Map((data.categoriesQ.data ?? []).map((c) => [c.id, c.name])), [data.categoriesQ.data])
  const expensesById = useMemo(() => new Map((data.expensesQ.data ?? []).map((e) => [e.id, e])), [data.expensesQ.data])
  const covered = useMemo(() => coveredMonths(data.syncsQ.data ?? []), [data.syncsQ.data])
  // Repair 71 B1: business bank debits that arrived in the owner's private account (fingerprints: date, amount, אסמכתא)
  const owner = useMemo(() => ownerTransfers(data.movementsQ.data ?? [], data.fingerprintsQ.data ?? []), [data.movementsQ.data, data.fingerprintsQ.data])
  const labels = useMemo(() => new Map((data.labelsQ.data ?? []).map((l) => [l.movement_id, l.label])), [data.labelsQ.data])
  const movById = useMemo(() => new Map((data.movementsQ.data ?? []).map((m) => [m.id, m])), [data.movementsQ.data])
  const result = useMemo(() => {
    if (!data.movementsQ.data || !data.expensesQ.data || !data.decisionsQ.data || !data.aliasesQ.data || !data.categoriesQ.data) return null
    return reconcileExpenses({
      movements: data.movementsQ.data.map((m) => ({ ...m, category: m.category_id ? cats.get(m.category_id) ?? null : null })),
      expenses: data.expensesQ.data, decisions: data.decisionsQ.data, aliases: data.aliasesQ.data, coveredMonths: covered,
      ownerTransferIds: new Set(owner.keys()),
      links: data.linksQ.data ?? [], seriesRules: data.rulesQ.data ?? [], // Repair 72
      categoryRules: data.categoryRulesQ.data ? toCategoryRules(data.categoryRulesQ.data, cats) : [], approvals: (data.approvalsQ.data ?? []) as RuleApproval[], // Repair 82
    })
  }, [data.movementsQ.data, data.expensesQ.data, data.decisionsQ.data, data.aliasesQ.data, data.categoriesQ.data, cats, covered, owner, data.linksQ.data, data.rulesQ.data, data.categoryRulesQ.data, data.approvalsQ.data])
  const decidedAt = useMemo(() => new Map((data.decisionsQ.data ?? []).map((d) => [d.id, d.created_at])), [data.decisionsQ.data])
  // Repair 82: the latest draft per movement ("טיוטה מחכה באאוטלוק")
  const draftOf = useMemo(() => {
    const out = new Map<string, { web_link: string | null; created_at: string; to: string | null }>()
    for (const q of data.requestsQ.data ?? []) if (q.status === 'drafted') for (const id of q.movement_ids) if (!out.has(id)) out.set(id, { web_link: q.web_link, created_at: q.created_at, to: q.to_address })
    return out
  }, [data.requestsQ.data])
  // Repair 72: a row's notes = its own + the supplier-wide notes of the same merchant (newest first)
  const notesOf = useMemo(() => {
    const byRow = new Map<string, ReconNote[]>(), bySup = new Map<string, ReconNote[]>()
    for (const n of data.notesQ.data ?? []) {
      if (n.scope === 'supplier' && n.supplier_key) bySup.set(n.supplier_key, [...(bySup.get(n.supplier_key) ?? []), n])
      else if (n.movement_id) byRow.set(n.movement_id, [...(byRow.get(n.movement_id) ?? []), n])
    }
    return (m: Pick<ReconMovement, 'id' | 'merchant_norm'>) => [...(byRow.get(m.id) ?? []), ...(bySup.get(m.merchant_norm) ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))
  }, [data.notesQ.data])
  const ruleOfExpense = useMemo(() => new Map((data.rulesQ.data ?? []).map((r) => [r.paperless_expense_id, r])), [data.rulesQ.data])
  const evCtx = useMemo<EvidenceCtx | null>(() => {
    if (!result || !data.movementsQ.data || !data.expensesQ.data) return null
    const taken = new Set(result.movements.filter((x) => x.status === 'documented').flatMap((x) => x.expenseIds))
    return { all: data.movementsQ.data, expenses: data.expensesQ.data, owner, labels, taken }
  }, [result, data.movementsQ.data, data.expensesQ.data, owner, labels])
  const evOf = (x: MovementResult) => (evCtx ? evidenceFor(movById.get(x.m.id) ?? x.m, evCtx, { withPaperless: x.status !== 'documented' }) : null)

  const months = useMemo(() => {
    const s = new Set<string>()
    for (const m of data.movementsQ.data ?? []) if (m.kind === 'spend' && m.amount > 0) s.add(m.txn_date.slice(0, 7))
    return [...s].filter((m) => m <= today.slice(0, 7)).sort().reverse()
  }, [data.movementsQ.data, today])
  const ym = params.get('rm') && /^\d{4}-\d{2}$/.test(params.get('rm')!) ? params.get('rm')! : (months.includes(prevMonth(today)) ? prevMonth(today) : months[0] ?? prevMonth(today))
  const setYm = (v: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('rm', v); return n }, { replace: true })
  const mo = useMemo(() => (result ? reconMonth(result, ym, vatBp) : null), [result, ym, vatBp])
  const closed = (data.monthsQ.data ?? []).find((x) => x.month === ym) ?? null
  const lastOk = (data.syncsQ.data ?? []).find((s) => s.status === 'ok') ?? null
  const mailRows = useMailRowStates(ym)
  const focusRow = params.get('row')
  useEffect(() => {
    if (!focusRow || !mo) return
    const el = document.querySelector(`[data-testid="recon-row"][data-id="${CSS.escape(focusRow)}"]`)
    if (el) el.scrollIntoView({ block: 'center' })
  }, [focusRow, mo])
  // Repair 85: what is done — Paperless matched / covered / Oren's decision, or forwarded and ingested
  const mailOf = (id: string): RowMailState => { const ms = mailRows.get(id); return ms ? (ms.kind === 'forwarded' ? { kind: 'forwarded', result: ms.f.result ?? null } : { kind: ms.kind }) : null }
  const isDone = (x: MovementResult) => rowDone(x, mailOf(x.m.id)) != null
  const cardsInMonth = useMemo(() => {
    const s = new Set<string>()
    if (mo) for (const k of Object.values(mo.rows)) for (const x of k) if (!focus || rowDone(x, null) == null) s.add(x.m.source === 'bank' ? 'bank' : ckey(x.m))
    return [...s].sort()
  }, [mo, focus])
  const imAll = useInvoiceMail(ym)
  const openByMonth = useMemo(() => {
    // the same rule as the rows: a charge forwarded to Paperless and ingested is done (forwards are global — every month)
    const ingested = new Set((imAll.forwardsQ.data ?? []).filter((f) => f.graph_status === 'sent' && f.result === 'ingested').map((f) => f.movement_id))
    const out = new Map<string, number>()
    for (const x of result?.movements ?? []) if (rowDone(x, ingested.has(x.m.id) ? { kind: 'forwarded', result: 'ingested' } : null) == null) out.set(x.m.txn_date.slice(0, 7), (out.get(x.m.txn_date.slice(0, 7)) ?? 0) + 1)
    return out
  }, [result, imAll.forwardsQ.data])
  const portals = useMemo(() => portalGroups(result?.movements ?? [], contactMap), [result, contactMap])
  // Repair 85: the mailbox is searched on its own when the tab opens and the last automatic run is older than 6 h (the server
  // re-checks; one call, never repeated by the page), then Paperless's answers are read (5-minute guard on the server)
  const imSettings = imAll.settingsQ.data
  const [autoStarted, setAutoStarted] = useState(false)
  useEffect(() => {
    if (autoStarted || imSettings === undefined) return
    setAutoStarted(true)
    const last = imSettings?.last_auto_search_at ? Date.parse(imSettings.last_auto_search_at) : 0
    const tasks: Promise<unknown>[] = []
    if (Date.now() - last >= OPEN_TAB_STALE_MS) {
      setAutoMsg('מחפש חשבוניות חסרות במייל…')
      tasks.push(callInvoiceMail<{ ran?: boolean; searchedGroups?: number; partial?: boolean }>({ action: 'auto_search' }, 150000).then((r) => {
        setAutoMsg(!r.ok ? null : r.data.ran ? (r.data.partial ? 'החיפוש במייל ימשיך בהמשך היום' : 'החיפוש במייל הסתיים') : null)
      }))
    }
    tasks.push(callInvoiceMail({ action: 'inbox_scan' }, 120000))
    void Promise.all(tasks).then(() => { void qc.invalidateQueries({ queryKey: ['invoice-mail'] }) })
  }, [autoStarted, imSettings, qc])

  const refresh = () => { for (const k of RECON_INVALIDATE) void qc.invalidateQueries({ queryKey: k }) }
  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setErr(null)
    try { await fn(); refresh() } catch (e) { setErr(reconErrorText(e)) } finally { setBusy(null) }
  }
  const confirm = (x: MovementResult) => act(`c:${x.m.id}`, async () => {
    const e = expensesById.get(x.expenseIds[0])
    if (!e) return
    await addDecision({ movement_id: x.m.id, paperless_expense_id: e.id, decision: 'confirm_match' })
    await addAlias(x.m.merchant_norm, supplierKey(e), e.supplier)
  })
  const reject = (x: MovementResult) => act(`r:${x.m.id}`, () => addDecision({ movement_id: x.m.id, paperless_expense_id: x.expenseIds[0], decision: 'reject_match' }))
  const decide = (m: ReconMovement, decision: 'private' | 'invoice_requested' | 'uploaded' | 'portal_downloaded') => act(`${decision}:${m.id}`, () => addDecision({ movement_id: m.id, decision }))
  const revoke = (id: string) => act(`v:${id}`, () => revokeDecision(id))
  /** Repair 71: "זה זה" — a Paperless candidate (±₪10, ±30 days) confirmed by Oren = confirm_match + the alias is learned */
  const thisIsIt = (m: ReconMovement, expenseId: string) => act(`z:${m.id}`, async () => {
    const e = expensesById.get(expenseId)
    if (!e) return
    await addDecision({ movement_id: m.id, paperless_expense_id: e.id, decision: 'confirm_match' })
    await addAlias(m.merchant_norm, supplierKey(e), e.supplier)
  })
  const saveLabel = (m: ReconMovement, label: string) => act(`l:${m.id}`, () => saveMovementLabel(m.id, label))
  // Repair 72 — notes
  const noteAdd = async (m: ReconMovement, text: string, scope: 'row' | 'supplier'): Promise<string | null> => {
    let id: string | null = null
    await act('note-add', async () => { id = await addNote({ movement_id: m.id, merchant_norm: m.merchant_norm, scope, text }) })
    return id
  }
  const noteEdit = (id: string, text: string) => act(`note-edit:${id}`, () => updateNoteText(id, text))
  const noteCheck = (id: string) => act(`note-check:${id}`, async () => {
    const r = await checkReconNote(id)
    if (!r.ok) throw new Error(r.error ?? 'הבדיקה נכשלה')
  })
  const noteApply = (n: ReconNote, m: ReconMovement, pickExpenseId?: string) => act(`note-apply:${n.id}`, async () => {
    const plan = n.last_check_result?.apply
    if (!plan) throw new Error('אין מה להחיל')
    await applyNotePlan(n, plan, { pickExpenseId, merchantNorm: m.merchant_norm })
  })
  // Repair 82: Oren's answer to a suggestion — "אשר" (this row), "לא" (remembered), "אשר ככלל" (the rule applies alone from now on)
  const acceptProposal = (x: MovementResult) => act(`pa:${x.m.id}`, async () => {
    const p = x.proposal!
    await addDecision({ movement_id: x.m.id, decision: p.status === 'private' ? 'private' : 'no_invoice', reason: p.status === 'private' ? null : p.why })
  })
  const declineProposal = (x: MovementResult) => act(`pn:${x.m.id}`, () => rejectProposal(x.m.id, x.proposal!.ruleKey))
  const approveRule = (x: MovementResult) => act(`pr:${x.m.id}`, async () => {
    const p = x.proposal!
    if (p.ruleKey === 'owner_transfer' || p.ruleKey === 'payroll') return approveBuiltIn(p.ruleKey, p.ruleLabel)
    if (p.ruleKey.startsWith('category:')) return approveCategoryRule(p.ruleKey.slice(9), p.ruleLabel)
  })
  const confirmedDecisionOf = (x: MovementResult) => (data.decisionsQ.data ?? []).find((d) => !d.revoked_at && d.decision === 'confirm_match' && d.movement_id === x.m.id)?.id ?? null
  const sync = async () => {
    setBusy('sync'); setSyncMsg(null)
    const r = await syncPaperlessExpenses()
    setBusy(null)
    setSyncMsg(r.ok ? { ok: true, text: `עודכן מפייפרלס: ${r.fetched ?? 0} מסמכים${r.inserted ? ` · ${r.inserted} חדשים` : ''}${r.removed ? ` · ${r.removed} נמחקו בפייפרלס` : ''}` } : { ok: false, text: r.error ?? 'שגיאה' })
    refresh()
    // Repair 81: "בדיקת הזנות" re-runs on the synced documents (one call to entry-checks — it never calls Paperless)
    if (r.ok) void runEntryChecks('sync').then(() => { void qc.invalidateQueries({ queryKey: EC_KEYS.checks }); void qc.invalidateQueries({ queryKey: EC_KEYS.runs }) })
    // Repair 73: "again on the next sync" — Paperless's answers to forwards still pending (no Graph call when none is pending)
    void callInvoiceMail({ action: 'feedback' }, 60000).then(() => { void qc.invalidateQueries({ queryKey: ['invoice-mail'] }) })
  }
  /** Repair 73: a forwarded document was ingested → one sync, unless one ran in the last 7 minutes (Paperless ≈ 1 call / 7 min) */
  const onIngested = () => {
    const last = (data.syncsQ.data ?? [])[0]
    if (busy === 'sync' || (last && Date.now() - Date.parse(last.started_at) < 7 * 60_000)) return
    void sync()
  }
  /** Repair 73: "כבר קיים בפייפרלס" → the same supplier's document with a wider tolerance (±₪5 / ex-VAT, ±60 days) */
  const dupSuggestion = (m: ReconMovement) => {
    if (!result || !data.expensesQ.data) return null
    const taken = new Set(result.movements.filter((x) => x.status === 'documented' || x.status === 'suggested').flatMap((x) => x.expenseIds))
    const aliasSuppliers = (data.aliasesQ.data ?? []).filter((a) => a.merchant_norm === m.merchant_norm).map((a) => a.supplier_key)
    const best = duplicateCandidates(m, data.expensesQ.data, { vatBp, aliasSuppliers, taken })[0]
    return best ? expensesById.get(best.id) ?? null : null
  }

  const filt = (rows0: MovementResult[]) => {
    const rows = applyView(rows0, isDone, view) // Repair 85
    const f0 = card === 'all' ? rows : rows.filter((x) => (x.m.source === 'bank' ? 'bank' : ckey(x.m)) === card)
    // Repair 72: "עם הערה" / "בדיקה נכשלה"
    const f = noteFilter === 'all' ? f0 : f0.filter((x) => { const ns = notesOf(x.m); return noteFilter === 'with' ? ns.length > 0 : ns.some(noteFailed) })
    const k = sort.key
    return [...f].sort((a, b) => sort.dir * (k === 'amount' ? a.m.amount - b.m.amount : k === 'date' ? a.m.txn_date.localeCompare(b.m.txn_date) : a.m.description.localeCompare(b.m.description, 'he')))
  }
  const pdfRows = (rows: MovementResult[]): ReconPdfRow[] => rows.map((x) => ({ date: dmy(x.m.txn_date), name: x.m.description.trim(), source: payer(x.m), amount: x.m.amount,
    note: x.flags.filter((f) => FLAG_LABEL[f.decision]).map((f) => FLAG_LABEL[f.decision]).join(' · ') || null }))
  const pdfData = (): ReconPdfData => {
    if (!mo) throw new Error('no month')
    const byDate = (a: MovementResult, b: MovementResult) => a.m.txn_date.localeCompare(b.m.txn_date)
    return {
      monthLabel: ymLabel(ym), generatedAt: stamp(new Date().toISOString()),
      totals: { business: mo.business, documented: mo.documented, pct: mo.pct, missing: mo.missing, vatAtRisk: mo.vatAtRisk, suggested: mo.suggested, pending: mo.pending },
      closedLine: closed ? `החודש נסגר ב-${stamp(closed.closed_at)}` : null,
      missing: pdfRows([...mo.rows.missing, ...mo.rows.pending_source].sort(byDate)),
      privates: pdfRows([...mo.rows.private].sort(byDate)),
      noPayment: mo.noPayment.map((x) => ({ date: dmy(x.e.doc_date), name: x.e.supplier, source: `פייפרלס ${x.e.doc_number ?? ''}`.trim(), amount: x.e.amount_total, note: x.e.account_name })),
      // Repair 72: הערות שלי — the notes written on charges of this month (row notes; a supplier note on the row it was written on)
      notes: (data.notesQ.data ?? []).filter((n) => n.movement_id && movById.get(n.movement_id)?.txn_date.slice(0, 7) === ym).reverse().map((n) => {
        const m = movById.get(n.movement_id!)!
        return { date: dmy(m.txn_date), name: m.description.trim(), amount: m.amount, note: n.text, result: n.status === 'applied' ? `הוחל · ${resultLine(n.last_check_result)}` : resultLine(n.last_check_result) }
      }),
    }
  }
  const downloadPdf = () => act('pdf', async () => {
    if (!mo) return
    await downloadReconPdf(pdfData(), `התאמת הוצאות ${ym.slice(5, 7)}-${ym.slice(0, 4)} - סיכום לעידית.pdf`)
  })
  const doClose = () => act('close', async () => {
    if (!mo) return
    await closeMonth(ym, {
      business: mo.business, documented: mo.documented, pct: mo.pct, suggested: mo.suggested, missing: mo.missing, pending: mo.pending, vatAtRisk: mo.vatAtRisk,
      notRequired: mo.notRequired, private: mo.privateSum,
      counts: Object.fromEntries(Object.entries(mo.rows).map(([k, v]) => [k, v.length])),
      open: [...mo.rows.missing, ...mo.rows.suggested, ...mo.rows.pending_source].map((x) => ({ id: x.m.id, date: x.m.txn_date, desc: x.m.description.trim(), amount: x.m.amount, status: x.status })),
      noPayment: mo.noPayment.map((x) => ({ id: x.e.id, date: x.e.doc_date, supplier: x.e.supplier, amount: x.e.amount_total })),
    })
    setCloseOpen(false)
  })

  if (data.loading) return <Card><CardContent className="py-12 text-center text-muted-foreground" data-testid="recon-loading">טוען התאמת הוצאות…</CardContent></Card>
  if (data.error) return (
    <Card><CardContent className="space-y-3 py-10 text-center" data-testid="recon-error">
      <p className="text-destructive">לא ניתן לטעון את התאמת ההוצאות: {reconErrorText(data.error)}</p>
      <Button variant="outline" onClick={() => void data.refetchAll()}><RefreshCw className="size-4" /> נסה שוב</Button>
    </CardContent></Card>
  )
  if (!mo || !result) return null

  const headEl = ({ k, children, className }: { k?: SortKey; children: React.ReactNode; className?: string }) => (
    <th className={cn('px-2 py-1.5 text-right font-medium', className)}>
      {k ? (
        <button type="button" className="inline-flex cursor-pointer items-center gap-0.5 hover:text-foreground" onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : k === 'amount' ? -1 : 1 }))} data-testid={`recon-sort-${k}`}>
          {children}{sort.key === k && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
        </button>
      ) : children}
    </th>
  )
  const docLine = (eid: string | undefined) => {
    const e = eid ? expensesById.get(eid) : undefined
    if (!e) return null
    return <span className="block text-xs text-muted-foreground" data-testid="recon-doc">↔ {e.supplier} · {dmy(e.doc_date)} · {money(e.amount_total)}{e.doc_number ? ` · מס׳ ${e.doc_number}` : ''}</span>
  }
  const actionsEl = (x: MovementResult) => (
                  <div className="flex flex-wrap gap-1">
                    {x.status === 'suggested' && <>
                      <Button size="xs" onClick={() => void confirm(x)} disabled={busy != null} data-testid="recon-confirm"><Check className="size-3" /> אשר</Button>
                      <Button size="xs" variant="outline" onClick={() => void reject(x)} disabled={busy != null} data-testid="recon-reject">לא זה</Button>
                    </>}
                    {x.status === 'documented' && x.how === 'covered_series' && (x.covered === 'link'
                      ? <Button size="xs" variant="ghost" onClick={() => void act(`ul:${x.m.id}`, () => revokeLink(x.m.id))} disabled={busy != null} data-testid="recon-undo-cover"><Undo2 className="size-3" /> בטל כיסוי</Button>
                      : ruleOfExpense.get(x.expenseIds[0]) && <Button size="xs" variant="ghost" onClick={() => void act(`ur:${x.m.id}`, () => revokeRule(ruleOfExpense.get(x.expenseIds[0])!.id))} disabled={busy != null} data-testid="recon-undo-rule"><Undo2 className="size-3" /> בטל כלל הספק</Button>)}
                    {x.status === 'documented' && x.how !== 'covered_series' && (confirmedDecisionOf(x)
                      ? <Button size="xs" variant="ghost" onClick={() => void revoke(confirmedDecisionOf(x)!)} disabled={busy != null} data-testid="recon-undo-confirm"><Undo2 className="size-3" /> בטל אישור</Button>
                      : <Button size="xs" variant="ghost" onClick={() => void reject(x)} disabled={busy != null} data-testid="recon-reject">לא זה</Button>)}
                    {x.proposal && x.status !== 'documented' && <span className="flex w-full flex-wrap items-center gap-1 rounded border border-dashed border-violet-300 bg-violet-50 px-1.5 py-0.5" data-testid="recon-proposal" data-rule={x.proposal.ruleKey}>
                      <span className="text-[11px] font-medium text-violet-900">הצעה: {x.proposal.status === 'private' ? 'פרטי' : 'לא דורש חשבונית'}?</span>
                      <Button size="xs" onClick={() => void acceptProposal(x)} disabled={busy != null} data-testid="recon-proposal-yes"><Check className="size-3" /> אשר</Button>
                      <Button size="xs" variant="outline" onClick={() => void declineProposal(x)} disabled={busy != null} data-testid="recon-proposal-no">לא</Button>
                      {(x.proposal.ruleKey.startsWith('category:') || x.proposal.ruleKey === 'owner_transfer' || x.proposal.ruleKey === 'payroll') &&
                        <Button size="xs" variant="ghost" onClick={() => void approveRule(x)} disabled={busy != null} title={`מעכשיו: ${x.proposal.ruleLabel}`} data-testid="recon-proposal-rule">אשר ככלל</Button>}
                    </span>}
                    {(x.status === 'missing' || x.status === 'pending_source') && <>
                      <Button size="xs" variant="outline" onClick={() => void decide(x.m, 'private')} disabled={busy != null} data-testid="recon-private">פרטי</Button>
                      <Button size="xs" variant="outline" onClick={() => setReasonFor(x.m)} disabled={busy != null} data-testid="recon-no-invoice">לא דורש חשבונית</Button>
                      <Button size="xs" variant="outline" onClick={() => setRequestFor(x.m)} disabled={busy != null} data-testid="recon-request">בקש חשבונית מהספק</Button>
                      {!x.flags.some((f) => f.decision === 'uploaded') && <Button size="xs" variant="outline" onClick={() => void decide(x.m, 'uploaded')} disabled={busy != null} data-testid="recon-uploaded">הועלה לפייפרלס</Button>}
                      {portalOf(x.m, contactMap) && !x.flags.some((f) => f.decision === 'portal_downloaded') && <Button size="xs" variant="outline" onClick={() => void decide(x.m, 'portal_downloaded')} disabled={busy != null} data-testid="recon-portal-done">הורדתי והעברתי</Button>}
                    </>}
                    {(x.status === 'private' || x.status === 'not_required') && (() => {
                      const d = [...x.flags].reverse().find((f) => f.decision === (x.status === 'private' ? 'private' : 'no_invoice'))
                      return d ? <Button size="xs" variant="ghost" onClick={() => void revoke(d.id)} disabled={busy != null} data-testid="recon-undo"><Undo2 className="size-3" /> בטל</Button>
                        : <span className="text-[11px] text-muted-foreground">{x.auto === 'rule' ? 'לפי כלל שאישרת' : x.auto ? 'אוטומטי' : 'לפי הקטגוריה'}</span>
                    })()}
                  </div>
  )
  const rowsEl = ({ rows, kind }: { rows: MovementResult[]; kind: string }) => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid={`recon-table-${kind}`}>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>{headEl({ k: 'date', className: 'w-24', children: 'תאריך' })}{headEl({ k: 'merchant', children: 'בית עסק' })}{headEl({ className: 'w-28', children: 'כרטיס / בנק' })}{headEl({ k: 'amount', className: 'w-28', children: 'סכום' })}{headEl({ className: 'w-40', children: 'קטגוריה' })}{headEl({ className: 'w-36', children: 'סטטוס' })}{headEl({ className: 'w-[17rem]', children: 'פעולות' })}</tr>
        </thead>
        <tbody>
          {filt(rows).map((x) => {
            const fx = x.m.original_currency && x.m.original_currency !== 'ILS'
            const isOpen = !!expanded[x.m.id]
            const ev = evOf(x)
            return (
              <Fragment key={x.m.id}>
              <tr className={cn('border-t align-top hover:bg-muted/30', focusRow === x.m.id && 'bg-amber-50 ring-2 ring-inset ring-amber-300', isOpen && 'bg-muted/20')} data-testid="recon-row" data-status={x.status} data-id={x.m.id}>
                <td className="px-2 py-1.5 tabular-nums">{dmy(x.m.txn_date)}</td>
                <td className="px-2 py-1.5">
                  <button type="button" className="flex w-full cursor-pointer items-start gap-1 text-right" onClick={() => setExpanded((o) => ({ ...o, [x.m.id]: !isOpen }))} aria-expanded={isOpen} title="כל הפרטים" data-testid="recon-row-expand">
                    {isOpen ? <ChevronDown className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" /> : <ChevronLeft className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
                    <span className="block" title={x.m.description}>{x.m.description.trim()}<NoteIcon count={notesOf(x.m).length} failed={notesOf(x.m).some(noteFailed)} /></span>
                  </button>
                  {x.seriesNote && <span className="mt-0.5 block text-[11px] font-medium text-amber-800" data-testid="recon-series-exhausted">{x.seriesNote}</span>}
                  {ev?.who && <span className="block text-xs font-medium text-indigo-800" data-testid="recon-who">למי: {ev.who}</span>}
                  {!ev?.who && ev?.suggestedLabel && <span className="block text-[11px] text-indigo-700/80" data-testid="recon-who-suggest">בעבר סימנת: {ev.suggestedLabel}</span>}
                  {(x.status === 'documented' || x.status === 'suggested') && x.expenseIds.map((id) => <span key={id}>{docLine(id)}</span>)}
                  {x.flags.filter((f) => FLAG_LABEL[f.decision]).map((f) => (
                    <span key={f.id} className="me-1 mt-0.5 inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 text-[11px] text-sky-800" data-testid={`recon-flag-${f.decision}`}>
                      {FLAG_LABEL[f.decision]}{f.decision === 'invoice_requested' && decidedAt.get(f.id) ? ` ${dmy(new Date(decidedAt.get(f.id)!).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })).slice(0, 5)}` : ''}
                      <button type="button" aria-label="בטל" title="בטל" className="cursor-pointer" disabled={busy != null} onClick={() => void revoke(f.id)}><X className="size-3" /></button>
                    </span>
                  ))}
                  {x.status !== 'documented' && draftOf.get(x.m.id) && (() => { const d = draftOf.get(x.m.id)!; return (
                    <span className="me-1 mt-0.5 inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 text-[11px] text-sky-800" data-testid="recon-draft-waiting">טיוטה מחכה באאוטלוק{d.to ? ` · ${d.to}` : ''}
                      {d.web_link && <a href={d.web_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">פתח <ExternalLink className="size-3" /></a>}</span>) })()}
                  {(x.status === 'missing' || x.status === 'pending_source') && !x.flags.some((f) => f.decision === 'portal_downloaded') && (() => {
                    const p = portalOf(x.m, contactMap)
                    return p && <span className="mt-0.5 block text-[11px] text-teal-900" data-testid="recon-portal-line">
                      <a href={p.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium underline">הורד מהאזור האישי — {p.name} <ExternalLink className="size-3" /></a>
                      {p.steps.length > 0 && <span className="block text-muted-foreground">{p.steps.map((st, i) => `${i + 1}. ${st}`).join(' · ')}</span>}
                      <span className="block text-muted-foreground">הורד את החשבונית, העבר אותה לפייפרלס ולחץ "הורדתי והעברתי"</span></span>
                  })()}
                  {x.status === 'missing' && (() => {
                    const ms = mailRows.get(x.m.id)
                    if (!ms) return null
                    if (ms.kind === 'forwarded') {
                      // Repair 73: Paperless's answer on the row (pending keeps the Repair 70 text)
                      const r = ms.f.result ?? 'pending'
                      const dup = r === 'duplicate' ? dupSuggestion(x.m) : null
                      return <span className="mt-0.5 block" data-testid="recon-mail-forwarded" data-result={r}>
                        <ResultChip f={ms.f} />
                        {r === 'duplicate' && (dup
                          ? <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-violet-900" data-testid="recon-dup-suggest">התאמה מוצעת: {dup.supplier} · {money(dup.amount_total)} · {dup.doc_number ? `מסמך ${dup.doc_number} ` : ''}מ-{dmy(dup.doc_date)}
                              <Button size="xs" disabled={busy != null} onClick={() => void thisIsIt(x.m, dup.id)} data-testid="recon-dup-this"><Check className="size-3" /> זה זה</Button></span>
                          : <span className="block text-[11px] text-violet-900/80" data-testid="recon-dup-none">המסמך כבר בפייפרלס אבל לא נמצא בסנכרון — ייתכן שהוא עוד ממתין לטיפול בפייפרלס; סנכרן שוב מאוחר יותר</span>)}
                      </span>
                    }
                    if (ms.kind === 'no_document') return <span className="mt-0.5 block text-[11px] text-amber-900" data-testid="recon-mail-nodoc">נמצא מייל, אבל החשבונית לא מצורפת · {ms.c.subject}{ms.c.supplier_link && <> · <a href={ms.c.supplier_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium underline">פתח באתר הספק <ExternalLink className="size-3" /></a></>}</span>
                    if (ms.kind === 'already') return <span className="mt-0.5 block text-[11px] text-muted-foreground" data-testid="recon-mail-already">כבר הועבר לפייפרלס ב-{dmy(ms.c.prior_forward_at!.slice(0, 10))}</span>
                    if (ms.kind === 'found') {
                      // Repair 85: the evidence (sender · date · attachment · amount) + the per-supplier auto-forward rule (Oren's click)
                      const rs = ms.c.match_reasons ?? []
                      const ruleOn = (data.approvalsQ.data ?? []).some((a) => !a.revoked_at && a.kind === 'auto_forward' && a.supplier_key === x.m.merchant_norm)
                      const sup = x.m.description.trim()
                      return <span className="mt-0.5 block text-[11px] text-sky-800" data-testid="recon-mail-found">נמצאה במייל · {ms.c.subject}{ms.c.web_link && <> · <a href={ms.c.web_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">פתח באאוטלוק <ExternalLink className="size-3" /></a></>}
                        <span className="block text-sky-900/80" data-testid="recon-mail-evidence">{[ms.c.sender && `מאת ${ms.c.sender}`, ms.c.received_at && dmy(new Date(ms.c.received_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })),
                          ms.c.attachment_names?.length ? `קובץ: ${ms.c.attachment_names.slice(0, 2).join(', ')}` : 'ללא קובץ מצורף',
                          rs.includes('exact_amount') ? 'סכום תואם' : rs.includes('amount') ? 'סכום דומה' : null, ms.c.found_by && ms.c.found_by !== 'manual' ? 'נמצא אוטומטית' : null].filter(Boolean).join(' · ')}</span>
                        {ruleOn ? <span className="block text-muted-foreground" data-testid="recon-af-on">העברה אוטומטית מ-{sup} פעילה — התאמה מדויקת (ספק + סכום ±₪1 + PDF) תועבר בלי לחיצה</span>
                          : afConfirm === x.m.id
                            ? <span className="mt-0.5 flex flex-wrap items-center gap-1 text-foreground" data-testid="recon-af-confirm">מעכשיו: חשבונית מ-{sup} שתואמת בדיוק (ספק + סכום ±₪1 + PDF) תועבר לפייפרלס בלי לחיצה, ותופיע בסיכום השבועי.
                              <Button size="xs" disabled={busy != null} onClick={() => void act(`af:${x.m.id}`, async () => { await enableAutoForward(x.m.merchant_norm, autoForwardLabel(sup)); setAfConfirm(null) })} data-testid="recon-af-yes">הפעל</Button>
                              <Button size="xs" variant="ghost" onClick={() => setAfConfirm(null)}>ביטול</Button></span>
                            : <button type="button" className="mt-0.5 block cursor-pointer text-muted-foreground underline" onClick={() => setAfConfirm(x.m.id)} data-testid="recon-af-enable">{autoForwardLabel(sup)}</button>}
                      </span>
                    }
                    return <span className="mt-0.5 block text-[11px] text-muted-foreground" data-testid="recon-mail-not-found">לא נמצאה במייל</span>
                  })()}
                </td>
                <td className="px-2 py-1.5 text-xs">{payer(x.m)}</td>
                <td className="px-2 py-1.5 tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>{money(x.m.amount)}{fx && <span className="block text-[11px] text-muted-foreground">מט״ח</span>}</td>
                <td className="px-2 py-1.5 text-xs text-muted-foreground">{x.m.category ?? '—'}{x.why && x.why !== x.m.category && <span className="block">{x.why}</span>}</td>
                <td className="px-2 py-1.5">
                  <span className={cn('inline-block rounded px-1.5 py-0.5 text-xs', CHIP[x.status])} data-testid="recon-chip">{x.status === 'pending_source' ? 'ממתין לנתוני פייפרלס' : x.how === 'covered_series' && x.status === 'documented' ? `✅ מכוסה בחשבונית מרוכזת ${expensesById.get(x.expenseIds[0])?.doc_number ?? ''}`.trim() : STATUS_LABEL[x.status]}</span>
                  {x.how && x.status === 'documented' && <span className="block text-[11px] text-muted-foreground">{HOW_LABEL[x.how]}{x.covered === 'rule' ? ' · לפי כלל הספק' : ''}</span>}
                  {x.how === 'series' && x.status === 'suggested' && <span className="block text-[11px] text-muted-foreground" data-testid="recon-how-series">{HOW_LABEL.series}</span>}
                  {x.auto && <span className="block text-[11px] text-muted-foreground" data-testid="recon-auto">{x.auto === 'rule' ? 'לפי כלל שאישרת' : `אוטומטי · ${x.auto === 'owner' ? 'דף החשבון הפרטי' : 'תשלום משכורות'}`}</span>}
                </td>
                <td className="px-2 py-1.5">
                  {actionsEl(x)}
                </td>
              </tr>
              {isOpen && ev && (
                <tr className="bg-muted/20" data-testid="recon-details-row" data-id={x.m.id}>
                  <td colSpan={7} className="px-3 pb-3 pt-1">
                    <RowDetails key={labels.get(x.m.id) ?? ''} m={movById.get(x.m.id) ?? null} x={x} ev={ev} category={x.m.category} busy={busy != null} expensesById={expensesById}
                      onThisIsIt={(eid) => void thisIsIt(x.m, eid)} onSaveLabel={(t) => void saveLabel(x.m, t)} label={labels.get(x.m.id) ?? ''}
                      actions={actionsEl(x)}
                      notes={<ReconNotes notes={notesOf(x.m)} supplierLabel={`"${x.m.description.trim()}"`} busy={busy}
                        onAdd={(t, sc) => noteAdd(x.m, t, sc)} onEdit={noteEdit} onCheck={noteCheck} onApply={(n, pick) => noteApply(n, x.m, pick)} />} />
                  </td>
                </tr>
              )}
              </Fragment>
            )
          })}
          {filt(rows).length === 0 && <tr><td colSpan={7} className="px-2 py-4 text-center text-sm text-muted-foreground" data-testid={`recon-empty-${kind}`}>{focus && rows.length > 0 ? 'הכל טופל ✓' : 'אין תנועות'}</td></tr>}
        </tbody>
      </table>
    </div>
  )
  const sectionEl = ({ id, title, rows, sum, collapsed, tone, children }: { id: string; title: string; rows: number; sum: number; collapsed?: boolean; tone?: string; children: React.ReactNode }) => {
    const isOpen = open[id] ?? !collapsed
    return (
      <Card data-testid={`recon-section-${id}`}>
        <CardContent className="space-y-2 py-3">
          <button type="button" className="flex w-full cursor-pointer items-center gap-2 text-right" onClick={() => setOpen((o) => ({ ...o, [id]: !isOpen }))} aria-expanded={isOpen} data-testid={`recon-toggle-${id}`}>
            {isOpen ? <ChevronDown className="size-4" /> : <ChevronLeft className="size-4" />}
            <span className={cn('font-semibold', tone)}>{title}</span>
            <span className="text-sm text-muted-foreground">· {rows} · <span className="tabular-nums">{money(sum)}</span></span>
          </button>
          {isOpen && children}
        </CardContent>
      </Card>
    )
  }
  const missingRows = [...mo.rows.missing, ...mo.rows.pending_source]
  // Repair 85: the header line — every charge of the month + every Paperless document without payment
  const allMonthRows = Object.values(mo.rows).flat()
  const fc = focusCount(allMonthRows, isDone, view)
  const ec = focusCount([...mo.noPayment, ...mo.expenseResolved], (e) => e.status !== 'no_payment', view)
  const fcAll = { total: fc.total + ec.total, shown: fc.shown + ec.shown, hidden: fc.hidden + ec.hidden }
  const shownOf = (rows: MovementResult[]) => applyView(rows, isDone, view)
  const sumOf = (rows: MovementResult[]) => rows.reduce((s, x) => s + x.m.amount, 0)
  // Repair 82: rows a request can go out for (no proposal waiting, no Oren decision yet)
  const requestable = missingRows.filter((x) => !x.proposal)
  const batchSuppliers = new Set(requestable.map((x) => x.m.merchant_norm)).size

  return (
    <div className="space-y-3" data-testid="recon-tab" dir="rtl">
      {/* ── header ── */}
      <Card>
        <CardContent className="space-y-3 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">התאמת הוצאות</h2>
            <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="תצוגה" data-testid="recon-view">
              <button type="button" className={cn('cursor-pointer rounded px-2 py-0.5 text-sm', focus ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')} aria-pressed={focus} onClick={() => setView('missing')} data-testid="recon-view-missing">רק מה שחסר</button>
              <button type="button" className={cn('cursor-pointer rounded px-2 py-0.5 text-sm', !focus ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')} aria-pressed={!focus} onClick={() => setView('all')} data-testid="recon-view-all">הכל</button>
            </div>
            <select value={ym} onChange={(e) => setYm(e.target.value)} data-testid="recon-month" aria-label="חודש" className="h-8 rounded-md border bg-background px-2 text-sm">
              {!months.includes(ym) && <option value={ym}>{ymLabel(ym)}</option>}
              {months.map((m) => <option key={m} value={m}>{ymLabel(m)}{focus ? (openByMonth.get(m) ? ` · ${openByMonth.get(m)} פתוחים` : ' · ✓') : ''}</option>)}
            </select>
            <select value={card} onChange={(e) => setCard(e.target.value)} data-testid="recon-card" aria-label="כרטיס" className="h-8 rounded-md border bg-background px-2 text-sm">
              <option value="all">כל הכרטיסים והבנק</option>
              {cardsInMonth.map((c) => <option key={c} value={c}>{c === 'bank' ? 'בנק' : cardLabel(c)}</option>)}
            </select>
            <select value={noteFilter} onChange={(e) => setNoteFilter(e.target.value as 'all' | 'with' | 'failed')} data-testid="recon-note-filter" aria-label="הערות" className="h-8 rounded-md border bg-background px-2 text-sm">
              <option value="all">כל השורות</option>
              <option value="with">עם הערה</option>
              <option value="failed">בדיקה נכשלה</option>
            </select>
            <div className="ms-auto flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setCloseOpen(true)} disabled={busy != null} data-testid="recon-close"><Lock className="size-4" /> סגור חודש</Button>
              <Button size="sm" variant="outline" onClick={() => void downloadPdf()} disabled={busy != null} data-testid="recon-pdf">
                {busy === 'pdf' ? <Loader2 className="size-4 animate-spin" /> : <FileDown className="size-4" />} סיכום לעידית
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="recon-numbers">
            <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">חיובים עסקיים</p><p className="text-xl font-bold tabular-nums" data-testid="recon-business">{money0(mo.business)}</p></div>
            <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">מתועדים</p><p className="text-xl font-bold tabular-nums text-green-800" data-testid="recon-documented">{money0(mo.documented)} <span className="text-sm font-medium">({mo.pct}%)</span></p></div>
            <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">חסרה חשבונית</p><p className="text-xl font-bold tabular-nums text-red-700" data-testid="recon-missing">{money0(mo.missing)}</p>
              {mo.suggested > 0 && <p className="text-[11px] text-muted-foreground">+ {money0(mo.suggested)} בהתאמה מוצעת</p>}</div>
            <div className="rounded-lg border-2 border-red-300 bg-red-50 p-3"><p className="text-xs font-medium text-red-800">מע״מ תשומות בסיכון</p><p className="text-2xl font-bold tabular-nums text-red-700" data-testid="recon-vat-risk">{money0(mo.vatAtRisk)}</p>
              <p className="text-[11px] text-red-800/80">18/118 מהחסר</p></div>
          </div>
          <p className="text-xs text-muted-foreground" data-testid="recon-focus-line">{focusLine(fcAll)}{autoMsg && <span className="ms-2 text-sky-800" data-testid="recon-auto-msg">· {autoMsg}</span>}
            {imSettings?.last_auto_search_at && <span className="ms-2" data-testid="recon-auto-last">· חיפוש אוטומטי במייל: {stamp(imSettings.last_auto_search_at)}</span>}</p>
          <p className="text-xs text-muted-foreground" data-testid="recon-rhythm">סגירה מומלצת עד ה-10 בחודש העוקב (לפני דיווח המע״מ ב-15)</p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="recon-sync">
            <span>הוצאות מפייפרלס: {lastOk?.finished_at ? `עודכן לאחרונה ${stamp(lastOk.finished_at)}` : 'טרם סונכרן'}</span>
            <Button size="xs" variant="ghost" onClick={() => void sync()} disabled={busy != null} data-testid="recon-sync-btn">
              {busy === 'sync' ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />} סנכרן מפייפרלס
            </Button>
            {syncMsg && <span className={syncMsg.ok ? 'text-green-700' : 'text-red-700'} role="status" data-testid="recon-sync-msg">{syncMsg.text}</span>}
          </div>
          {closed && <p className="rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm text-slate-700" data-testid="recon-closed-banner">
            <Lock className="me-1 inline size-3.5" />החודש נסגר ב-{stamp(closed.closed_at)} · אפשר עדיין לעדכן — כל שינוי נרשם ביומן השינויים</p>}
          {mo.awaitingSource && <p className="rounded-md border border-dashed border-slate-400 bg-slate-50 px-3 py-1.5 text-sm text-slate-700" data-testid="recon-awaiting">
            ממתין לנתוני פייפרלס לחודש הזה — {missingRows.filter((x) => x.status === 'pending_source').length} חיובים מוצגים כ"ממתין" ואינם נספרים במע״מ בסיכון עד הסנכרון</p>}
          {err && <p className="text-sm text-red-700" role="alert" data-testid="recon-error-msg">{err}</p>}
        </CardContent>
      </Card>

      <InvoiceMailPanel month={ym} monthLabel={ymLabel(ym)} missing={mo.rows.missing} buildPdfData={pdfData} onChanged={refresh} onIngested={onIngested} />
      <PaperlessRejectsCard onEntryChecks={() => setParams((p) => { const n = new URLSearchParams(p); n.set('ec', '1'); return n }, { replace: true })} />
      <PortalsCard groups={portals} />

      {sectionEl({ id: 'missing', title: 'חסרה חשבונית', rows: shownOf(missingRows).length, sum: focus ? sumOf(shownOf(missingRows)) : mo.missing + mo.pending, tone: 'text-red-700', children: <>
        {batchSuppliers > 0 && <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="outline" onClick={() => setBatchOpen(true)} disabled={busy != null} data-testid="recon-batch-request">הכן בקשות לכל החסרות ({batchSuppliers} ספקים)</Button>
          <span className="text-[11px] text-muted-foreground">טיוטה אחת לכל ספק בתיקיית הטיוטות באאוטלוק — אתה שולח</span></div>}
        {rowsEl({ rows: missingRows, kind: 'missing' })}</> })}
      {sectionEl({ id: 'suggested', title: 'התאמה מוצעת', rows: mo.rows.suggested.length, sum: mo.suggested, tone: 'text-amber-700', children: rowsEl({ rows: mo.rows.suggested, kind: 'suggested' }) })}
      {sectionEl({ id: 'nopay', title: 'הוצאה בפייפרלס בלי תשלום', rows: mo.noPayment.length, sum: mo.noPayment.reduce((s, x) => s + x.e.amount_total, 0), children: <><ExpenseRows rows={mo.noPayment} resolved={focus ? [] : mo.expenseResolved} busy={busy} onDecide={(e, d) => void act(`${d}:${e.id}`, () => addDecision({ paperless_expense_id: e.id, decision: d }))}
          onRevoke={(id) => void revoke(id)} onManual={(e) => setManualFor(expensesById.get(e.id) ?? null)} /></> })}
      {/* Repair 81: "בדיקת הזנות" — above "מתועד" */}
      <EntryChecksSection month={ym} monthLabel={ymLabel(ym)} docsById={expensesById} focus={focus} />
      {!focus && sectionEl({ id: 'documented', title: 'מתועד', rows: mo.rows.documented.length, sum: mo.documented, tone: 'text-green-800', collapsed: true, children: rowsEl({ rows: mo.rows.documented, kind: 'documented' }) })}
      {!focus && sectionEl({ id: 'not_required', title: 'לא דורש חשבונית', rows: mo.rows.not_required.length, sum: mo.notRequired, collapsed: true, children: rowsEl({ rows: mo.rows.not_required, kind: 'not_required' }) })}
      {!focus && sectionEl({ id: 'private', title: 'פרטי', rows: mo.rows.private.length, sum: mo.privateSum, tone: 'text-violet-800', collapsed: true, children: rowsEl({ rows: mo.rows.private, kind: 'private' }) })}
      <ApprovedRulesSection approvals={data.approvalsQ.data ?? []} categoryRules={data.categoryRulesQ.data ?? []} cats={cats} seriesRules={data.rulesQ.data ?? []}
        aliases={data.aliasesQ.data ?? []} expensesById={expensesById} busy={busy != null} act={act} />
      {focus && (mo.rows.documented.length + mo.rows.not_required.length + mo.rows.private.length) > 0 && <p className="text-center text-xs text-muted-foreground" data-testid="recon-hidden-note">
        מתועד ({mo.rows.documented.length}) · לא דורש חשבונית ({mo.rows.not_required.length}) · פרטי ({mo.rows.private.length}) מוסתרים —{' '}
        <button type="button" className="cursor-pointer underline" onClick={() => setView('all')} data-testid="recon-show-all">הצג הכל</button></p>}

      <ReasonDialog m={reasonFor} onClose={() => setReasonFor(null)} busy={busy != null}
        onSave={(m, reason) => void act(`n:${m.id}`, async () => { await addDecision({ movement_id: m.id, decision: 'no_invoice', reason }); setReasonFor(null) })} />
      <RequestDialog key={requestFor?.id ?? 'none'} m={requestFor} onClose={() => setRequestFor(null)} busy={busy != null} text={requestFor ? invoiceRequestText(requestFor) : ''}
        siblings={requestFor ? requestable.filter((x) => x.m.merchant_norm === requestFor.merchant_norm).map((x) => x.m) : []}
        onMark={(m) => void act(`q:${m.id}`, async () => { await addDecision({ movement_id: m.id, decision: 'invoice_requested' }); setRequestFor(null) })}
        onDrafted={(ids) => void act('drafted', async () => { for (const id of ids) await addDecision({ movement_id: id, decision: 'invoice_requested' }) })} />
      {batchOpen && <BatchRequestDialog open={batchOpen} onClose={() => setBatchOpen(false)} monthLabel={ymLabel(ym)} rows={requestable.map((x) => x.m)}
        onDrafted={(ids) => void act('drafted', async () => { for (const id of ids) await addDecision({ movement_id: id, decision: 'invoice_requested' }) })} />}
      <ManualMatchDialog e={manualFor} onClose={() => setManualFor(null)} result={result} busy={busy != null}
        onPick={(e, m) => void act(`m:${e.id}`, async () => { await addDecision({ movement_id: m.id, paperless_expense_id: e.id, decision: 'confirm_match' }); await addAlias(m.merchant_norm, supplierKey(e), e.supplier); setManualFor(null) })} />
      <Dialog open={closeOpen} onOpenChange={(o) => { if (!o) setCloseOpen(false) }}>
        <DialogContent dir="rtl" className="sm:max-w-md" data-testid="recon-close-dialog">
          <DialogHeader>
            <DialogTitle>סגירת {ymLabel(ym)}</DialogTitle>
            <DialogDescription>נשמרת תמונת מצב של החודש (סכומים, מספרים והפריטים הפתוחים). אפשר להמשיך לעדכן אחרי הסגירה — כל שינוי נרשם ביומן השינויים.{closed ? ' החודש כבר נסגר — הסגירה תעדכן את תמונת המצב.' : ''}</DialogDescription>
          </DialogHeader>
          <ul className="space-y-0.5 text-sm">
            <li>חיובים עסקיים: {money(mo.business)}</li><li>מתועדים: {money(mo.documented)} ({mo.pct}%)</li>
            <li>חסרה חשבונית: {money(mo.missing)} · פתוחים: {missingRows.length + mo.rows.suggested.length}</li><li className="font-semibold text-red-700">מע״מ תשומות בסיכון: {money(mo.vatAtRisk)}</li>
          </ul>
          <div className="flex justify-start gap-2">
            <Button onClick={() => void doClose()} disabled={busy != null} data-testid="recon-close-confirm">{busy === 'close' && <Loader2 className="size-4 animate-spin" />} סגור חודש</Button>
            <Button variant="outline" onClick={() => setCloseOpen(false)}>ביטול</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ExpenseRows({ rows, resolved, busy, onDecide, onRevoke, onManual }: {
  rows: ExpenseResult[]; resolved: ExpenseResult[]; busy: string | null
  onDecide: (e: ExpenseResult['e'], d: 'paid_private' | 'cash' | 'duplicate') => void; onRevoke: (id: string) => void; onManual: (e: ExpenseResult['e']) => void
}) {
  const all = [...rows, ...resolved].sort((a, b) => b.e.amount_total - a.e.amount_total)
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="recon-table-nopay">
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr><th className="w-24 px-2 py-1.5 text-right font-medium">תאריך</th><th className="px-2 py-1.5 text-right font-medium">ספק</th><th className="w-28 px-2 py-1.5 text-right font-medium">מסמך</th><th className="w-28 px-2 py-1.5 text-right font-medium">סכום</th><th className="w-40 px-2 py-1.5 text-right font-medium">סעיף</th><th className="w-36 px-2 py-1.5 text-right font-medium">סטטוס</th><th className="w-[17rem] px-2 py-1.5 text-right font-medium">פעולות</th></tr>
        </thead>
        <tbody>
          {all.map((x) => (
            <tr key={x.e.id} className="border-t align-top hover:bg-muted/30" data-testid="recon-exp-row" data-status={x.status} data-id={x.e.id}>
              <td className="px-2 py-1.5 tabular-nums">{dmy(x.e.doc_date)}</td>
              <td className="px-2 py-1.5">{x.e.supplier}</td>
              <td className="px-2 py-1.5 text-xs">{x.e.doc_number ?? '—'}</td>
              <td className="px-2 py-1.5 tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>{money(x.e.amount_total)}</td>
              <td className="px-2 py-1.5 text-xs text-muted-foreground">{x.e.account_name ?? '—'}</td>
              <td className="px-2 py-1.5"><span className={cn('inline-block rounded px-1.5 py-0.5 text-xs', x.status === 'no_payment' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-700')} data-testid="recon-exp-chip">{EXPENSE_STATUS_LABEL[x.status]}</span></td>
              <td className="px-2 py-1.5">
                <div className="flex flex-wrap gap-1">
                  {x.status === 'no_payment' ? <>
                    <Button size="xs" variant="outline" disabled={busy != null} onClick={() => onDecide(x.e, 'paid_private')} data-testid="recon-exp-private">שולם מהחשבון הפרטי</Button>
                    <Button size="xs" variant="outline" disabled={busy != null} onClick={() => onDecide(x.e, 'cash')} data-testid="recon-exp-cash">מזומן</Button>
                    <Button size="xs" variant="outline" disabled={busy != null} onClick={() => onDecide(x.e, 'duplicate')} data-testid="recon-exp-duplicate">כפילות — לבדוק בפייפרלס</Button>
                    <Button size="xs" variant="outline" disabled={busy != null} onClick={() => onManual(x.e)} data-testid="recon-exp-manual">התאמה ידנית</Button>
                  </> : x.decisionId && <Button size="xs" variant="ghost" disabled={busy != null} onClick={() => onRevoke(x.decisionId!)} data-testid="recon-exp-undo"><Undo2 className="size-3" /> בטל</Button>}
                </div>
              </td>
            </tr>
          ))}
          {all.length === 0 && <tr><td colSpan={7} className="px-2 py-4 text-center text-sm text-muted-foreground" data-testid="recon-empty-nopay">כל ההוצאות בפייפרלס נמצאו בחיובים</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

function ReasonDialog({ m, onClose, onSave, busy }: { m: ReconMovement | null; onClose: () => void; onSave: (m: ReconMovement, reason: string) => void; busy: boolean }) {
  const [reason, setReason] = useState('')
  const presets = ['תרומה', 'קנס / אגרה', 'העברה בין חשבונות', 'החזר הוצאה לעובד', 'ביטוח']
  return (
    <Dialog open={!!m} onOpenChange={(o) => { if (!o) { onClose(); setReason('') } }}>
      <DialogContent dir="rtl" className="sm:max-w-md" data-testid="recon-reason-dialog">
        <DialogHeader>
          <DialogTitle>לא דורש חשבונית</DialogTitle>
          <DialogDescription>{m ? `${m.description.trim()} · ${dmy(m.txn_date)} · ${money(m.amount)}` : ''}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1">{presets.map((p) => <Button key={p} size="xs" variant={reason === p ? 'default' : 'outline'} onClick={() => setReason(p)}>{p}</Button>)}</div>
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="סיבה (חובה)" aria-label="סיבה" data-testid="recon-reason-input" className="h-9 w-full rounded-md border bg-background px-2 text-sm" />
        <div className="flex justify-start gap-2">
          <Button disabled={busy || !reason.trim()} onClick={() => m && onSave(m, reason.trim())} data-testid="recon-reason-save">שמור</Button>
          <Button variant="outline" onClick={() => { onClose(); setReason('') }}>ביטול</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ManualMatchDialog({ e, onClose, onPick, result, busy }: { e: PaperlessExpenseView | null; onClose: () => void; onPick: (e: PaperlessExpenseView, m: ReconMovement) => void; result: ReturnType<typeof reconcileExpenses>; busy: boolean }) {
  const cands = useMemo(() => {
    if (!e) return []
    const d0 = Date.parse(e.doc_date)
    return result.movements.filter((x) => (x.status === 'missing' || x.status === 'pending_source' || x.status === 'suggested')
      && Math.abs(Date.parse(x.m.txn_date) - d0) <= 60 * 86400000)
      .sort((a, b) => Math.abs(a.m.amount - e.amount_total) - Math.abs(b.m.amount - e.amount_total)).slice(0, 30)
  }, [e, result])
  return (
    <Dialog open={!!e} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-2xl" data-testid="recon-manual-dialog">
        <DialogHeader>
          <DialogTitle>התאמה ידנית</DialogTitle>
          <DialogDescription>{e ? `${e.supplier} · ${dmy(e.doc_date)} · ${money(e.amount_total)} — בחר את החיוב ששילם את המסמך (±60 יום, הקרובים בסכום קודם)` : ''}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] space-y-1 overflow-y-auto">
          {cands.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground" data-testid="recon-manual-empty">אין חיובים פתוחים בטווח</p>}
          {cands.map((x) => (
            <div key={x.m.id} className="flex items-center gap-2 rounded border px-2 py-1.5 text-sm" data-testid="recon-manual-row">
              <span className="w-20 shrink-0 tabular-nums">{dmy(x.m.txn_date)}</span>
              <span className="min-w-0 flex-1 truncate" title={x.m.description}>{x.m.description.trim()}</span>
              <span className="w-24 shrink-0 text-xs">{payer(x.m)}</span>
              <span dir="ltr" className="w-24 shrink-0 text-left tabular-nums">{money(x.m.amount)}</span>
              <Button size="xs" disabled={busy} onClick={() => e && onPick(e, x.m)} data-testid="recon-manual-pick">זה החיוב</Button>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Repair 71 — the row panel: everything we know about the movement (A), the "למי?" evidence with its sources (B),
 *  Oren's "מי זה?" label (B7) and the decision buttons (C, the same actions as the row + "זה זה"). */
function RowDetails({ m, x, ev, category, busy, expensesById, onThisIsIt, onSaveLabel, label, actions, notes }: {
  m: FinMov | null; x: MovementResult; ev: ReturnType<typeof evidenceFor>; category: string | null; busy: boolean
  expensesById: Map<string, PaperlessExpenseView>; onThisIsIt: (expenseId: string) => void; onSaveLabel: (t: string) => void; label: string; actions: React.ReactNode
  /** Repair 72: "הערה שלי" + the check result — between the evidence and the actions */
  notes?: React.ReactNode
}) {
  const [text, setText] = useState(label)
  const [copied, setCopied] = useState(false)
  const mm = m ?? (x.m as unknown as FinMov)
  const fx = mm.original_currency && mm.original_currency !== 'ILS' && mm.original_amount != null
  const refLabel = mm.source === 'amex' ? "מס' שובר" : 'אסמכתא'
  const note = mm.provider_note?.trim() || null
  const rows: { k: string; label: string; v: React.ReactNode }[] = [
    { k: 'txn', label: 'תאריך עסקה', v: dmy(mm.txn_date) },
    ...(mm.value_date ? [{ k: 'value', label: 'תאריך ערך', v: dmy(mm.value_date) }] : []),
    { k: 'charge', label: mm.source === 'bank' ? 'תאריך בבנק' : 'יורד מהבנק', v: dmy(mm.charge_date) },
    { k: 'desc', label: 'תיאור מלא', v: <span className="whitespace-pre-wrap break-words">{mm.description}</span> },
    ...(mm.reference ? [{ k: 'ref', label: refLabel, v: <span className="inline-flex items-center gap-1"><span dir="ltr" className="tabular-nums">{mm.reference}</span>
      <button type="button" className="cursor-pointer text-muted-foreground hover:text-foreground" title="העתק" aria-label="העתק" data-testid="recon-copy-ref"
        onClick={() => { void navigator.clipboard?.writeText(mm.reference ?? '').then(() => setCopied(true), () => setCopied(false)) }}><Copy className="size-3" /></button>{copied && <span className="text-[11px] text-green-700">הועתק ✓</span>}</span> }] : []),
    { k: 'amount', label: 'סכום', v: <span dir="ltr" className="tabular-nums">{money(mm.amount)}</span> },
    ...(mm.balance_after != null ? [{ k: 'bal', label: 'יתרה בבנק אחרי התנועה', v: <span dir="ltr" className={cn('tabular-nums', mm.balance_after < 0 && 'text-red-700')}>{money(mm.balance_after)}</span> }] : []),
    { k: 'src', label: 'מקור', v: payer(mm) },
    ...(mm.txn_type ? [{ k: 'type', label: 'סוג עסקה', v: mm.txn_type }] : []),
    ...(fx ? [{ k: 'fx', label: 'סכום מקורי', v: <span dir="ltr" className="tabular-nums">{(mm.original_amount! / 100).toFixed(2)} {mm.original_currency}{mm.fx_rate ? ` · שער ${mm.fx_rate}` : ''}</span> }] : []),
    ...(mm.provider_category ? [{ k: 'pcat', label: mm.source === 'cal' ? 'ענף (כאל)' : 'קטגוריה (מקס)', v: mm.provider_category }] : []),
    ...(note ? [{ k: 'note', label: mm.source === 'amex' ? 'פירוט נוסף' : 'הערות', v: <span className="font-medium">{note}</span> }] : []),
    ...(mm.pay_method ? [{ k: 'how', label: 'אופן ביצוע', v: mm.pay_method }] : []),
    { k: 'cat', label: 'קטגוריה', v: category ?? '—' },
  ]
  return (
    <div className="space-y-3 rounded-md border bg-background p-3 text-sm" dir="rtl" data-testid="recon-details">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 lg:grid-cols-3" data-testid="recon-details-fields">
        {rows.map((r) => (
          <div key={r.k} className={cn('flex min-w-0 gap-2', r.k === 'desc' && 'col-span-2 lg:col-span-3')} data-testid={`recon-field-${r.k}`}>
            <dt className="shrink-0 text-xs text-muted-foreground">{r.label}:</dt>
            <dd className="min-w-0 break-words">{r.v}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1" data-testid="recon-evidence">
        <p className="text-xs font-semibold text-indigo-900">למי?</p>
        {ev.lines.length === 0 && <p className="text-xs text-muted-foreground" data-testid="recon-evidence-empty">אין לנו מידע נוסף על הצד השני — אפשר לרשום למטה מי זה</p>}
        {ev.lines.map((l, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2" data-testid={`recon-ev-${l.kind}`}>
            <span className={cn(l.kind === 'owner' || l.kind === 'label' || l.kind === 'bit' ? 'font-medium text-indigo-900' : '')}>{l.text}</span>
            <span className="text-[11px] text-muted-foreground">· מקור: {l.from}</span>
            {l.kind === 'paperless' && l.expenseId && expensesById.has(l.expenseId) && x.status !== 'documented' && (
              <Button size="xs" disabled={busy} onClick={() => onThisIsIt(l.expenseId!)} data-testid="recon-this-is-it"><Check className="size-3" /> זה זה</Button>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2" data-testid="recon-label">
        <label className="text-xs text-muted-foreground" htmlFor={`lbl-${x.m.id}`}>מי זה?</label>
        <input id={`lbl-${x.m.id}`} value={text} onChange={(e) => setText(e.target.value)} maxLength={120} placeholder="למשל: שכירות משרד / אבא / רו״ח" className="h-8 w-64 rounded-md border bg-background px-2 text-sm" data-testid="recon-label-input" />
        <Button size="xs" variant="outline" disabled={busy || text.trim() === label.trim()} onClick={() => onSaveLabel(text)} data-testid="recon-label-save">{text.trim() || !label ? 'שמור' : 'מחק'}</Button>
        {ev.suggestedLabel && !label && (
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => setText(ev.suggestedLabel!)} data-testid="recon-label-suggest">השתמש: {ev.suggestedLabel}</Button>
        )}
      </div>
      {notes}
      <div className="flex flex-wrap items-center gap-2 border-t pt-2">
        <span className="text-xs text-muted-foreground">החלטה:</span>
        {actions}
      </div>
    </div>
  )
}
