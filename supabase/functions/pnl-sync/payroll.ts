// Repair 80 — pnl-sync { action: 'load_payslips' }: עידית's payslips + pension reports from Oren's mailbox (READ-ONLY).
// Every PDF from idit@ / office@idit-cpa.com received since PAYROLL_FROM that is not her P&L report is read ONCE per parser
// version (payroll_sources), classified by its content (payslip.ts), and only NUMBERS are stored: per employee × work
// month (payroll_months) and per fund × employee (payroll_pension). Nothing else of the PDF is kept — no ID number, bank
// details, address or the file. At most BATCH attachments are downloaded per call (edge CPU budget); the answer says
// `more: true` until every attachment was read — the UI repeats the call, the cron tick reads one batch a day.
// A newer payslip of the same employee + month with different numbers replaces the older one (history kept); identical
// copies (the same slip sent alone and in the "לעובדים מרשימה" e-mail) are counted, not stored twice.
import {
  PAYROLL_PARSER_VERSION, classifyPayrollPdf, employeeKey, isOwner, matchEmployee, parsePayslips, parsePensionReport, samePayslip,
  type PayslipParsed, type Person,
} from './lib/payslip.ts'
import type { PdfItem } from './lib/pdfItems.ts'

export const PAYROLL_FROM = '2026-01-01'
export const PAYROLL_BATCH = 6
const MAX_BYTES = 3 * 1024 * 1024

export type PFound = { id: string; subject: string; fromAddress: string; receivedAt: string; hasAttachments: boolean }
export type PAtt = { id: string; name: string; contentType: string; size: number }
export type PayrollDeps = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Supabase client (Deno import) is untyped here
  admin: { from: (t: string) => any }
  token(): Promise<{ token: string } | { error: { code: string; error: string } }>
  /** every message of the KQL query (all pages), newest first */
  searchAll(token: string, kql: string): Promise<PFound[]>
  attachments(token: string, messageId: string): Promise<PAtt[]>
  download(token: string, messageId: string, attId: string): Promise<Uint8Array>
  pdfRuns(bytes: Uint8Array): Promise<PdfItem[]>
  isIditPnlName(name: string): boolean
  senders: string[]
  now(): Date
  userId: string | null
  trigger: 'manual' | 'cron'
}
type Result = { status: number; json: Record<string, unknown> }
const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data }
const dec = (ag: number) => (ag / 100).toFixed(2)
const toAg = (v: string | number | null) => Math.round(Number(v ?? 0) * 100)

type CurRow = { id: string; received_at: string; gross: string; net: string; deductions: string; employer_bl: string; employer_pension: string; employer_severance: string }

async function storePayslip(deps: PayrollDeps, sourceId: string, page: number, p: PayslipParsed, people: Person[], receivedAt: string) {
  const name = (p.employeeName ?? '').slice(0, 80) || 'לא מזוהה'
  if (isOwner(name)) return 'owner' as const // Oren is self-employed — never payroll
  if (!p.month) return 'no_month' as const
  const person = matchEmployee(name, people)
  const key = employeeKey(name, person)
  const row = {
    source_id: sourceId, page, employee_key: key, profile_id: person?.id ?? null, employee_name: name,
    employee_no: p.employeeNo && /^\d{1,6}$/.test(p.employeeNo) ? p.employeeNo : null, work_month: p.month,
    status: p.ok ? 'ok' : 'mismatch', error: p.error, gross: dec(p.gross), deductions: dec(p.deductions), net: dec(p.net),
    employer_bl: dec(p.employerBl), employer_pension: dec(p.employerPension), employer_severance: dec(p.employerSeverance),
    employer_study_fund: dec(p.employerStudyFund), employer_other: dec(p.employerOther), employer_other_labels: p.employerOtherLabels.slice(0, 10),
    final_payslip: p.finalPayslip, received_at: receivedAt, is_current: false,
  }
  if (!p.ok) { must(await deps.admin.from('payroll_months').insert(row)); return 'mismatch' as const }
  const cur = ((must(await deps.admin.from('payroll_months').select('id, received_at, gross, net, deductions, employer_bl, employer_pension, employer_severance')
    .eq('employee_key', key).eq('work_month', p.month).eq('is_current', true)) ?? []) as CurRow[])[0]
  if (cur) {
    const c = { gross: toAg(cur.gross), net: toAg(cur.net), deductions: toAg(cur.deductions), employerBl: toAg(cur.employer_bl), employerPension: toAg(cur.employer_pension), employerSeverance: toAg(cur.employer_severance) }
    if (samePayslip(c, p)) return 'duplicate' as const
    const at = deps.now().toISOString()
    if (receivedAt > cur.received_at) {
      must(await deps.admin.from('payroll_months').update({ is_current: false, superseded_at: at }).eq('id', cur.id))
      must(await deps.admin.from('payroll_months').insert({ ...row, is_current: true }))
      return 'replaced' as const
    }
    must(await deps.admin.from('payroll_months').insert({ ...row, superseded_at: at })) // an OLDER version read later: history only
    return 'older' as const
  }
  must(await deps.admin.from('payroll_months').insert({ ...row, is_current: true }))
  return 'new' as const
}

export async function loadPayslips(deps: PayrollDeps): Promise<Result> {
  const since = new Date(deps.now().getTime() - 120000).toISOString()
  const { data: busy } = await deps.admin.from('pnl_syncs').select('id').eq('kind', 'payroll').eq('status', 'running').gte('started_at', since)
  if ((busy ?? []).length) return { status: 200, json: { ok: false, code: 'running', error: 'טעינת תלושים כבר רצה — נסה שוב בעוד דקה' } }
  const runId = (must(await deps.admin.from('pnl_syncs').insert({ kind: 'payroll', trigger: deps.trigger, created_by: deps.userId }).select('id').single()) as { id: string }).id
  const finish = async (status: 'ok' | 'error', detail: Record<string, unknown>, error: string | null = null) =>
    must(await deps.admin.from('pnl_syncs').update({ status, finished_at: deps.now().toISOString(), detail, error }).eq('id', runId))
  const t = await deps.token()
  if ('error' in t) { await finish('error', {}, t.error.error); return { status: 200, json: { ok: false, ...t.error } } }
  const msgs = new Map<string, PFound>()
  try {
    for (const s of deps.senders) for (const m of await deps.searchAll(t.token, `from:${s}`)) {
      if (m.hasAttachments && deps.senders.includes(m.fromAddress.toLowerCase()) && m.receivedAt.slice(0, 10) >= PAYROLL_FROM) msgs.set(m.id, m)
    }
  } catch (e) {
    const error = 'לא ניתן לחפש בתיבת הדואר כרגע — נסה שוב בעוד רגע'
    await finish('error', { stage: 'search', why: e instanceof Error ? e.message : 'unknown' }, error)
    return { status: 200, json: { ok: false, code: 'graph', error } }
  }
  const done = new Set(((must(await deps.admin.from('payroll_sources').select('message_id, attachment_name, kind').eq('parser_version', PAYROLL_PARSER_VERSION)) ?? []) as { message_id: string; attachment_name: string; kind: string }[])
    .filter((s) => s.kind !== 'error').map((s) => `${s.message_id}|${s.attachment_name}`))
  const people = (must(await deps.admin.from('profiles').select('id, full_name, status')) ?? []) as Person[]
  const c = { messages: msgs.size, read: 0, payslips: 0, new: 0, replaced: 0, duplicate: 0, older: 0, mismatch: 0, owner: 0, pension: 0, other: 0, errors: 0 }
  let more = false
  // oldest first: a correction (newer e-mail) is read after the slip it corrects
  for (const m of [...msgs.values()].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))) {
    if (more) break
    let atts: PAtt[]
    try { atts = await deps.attachments(t.token, m.id) } catch { c.errors++; continue }
    for (const a of atts) {
      if (!/\.pdf$/i.test(a.name) && !/pdf/i.test(a.contentType)) continue
      if (deps.isIditPnlName(a.name) || done.has(`${m.id}|${a.name}`)) continue
      if (c.read >= PAYROLL_BATCH) { more = true; break }
      c.read++
      // a failed earlier attempt of this attachment is replaced
      must(await deps.admin.from('payroll_sources').delete().eq('message_id', m.id).eq('attachment_name', a.name).eq('parser_version', PAYROLL_PARSER_VERSION))
      const src = { message_id: m.id, attachment_name: a.name.slice(0, 300), received_at: m.receivedAt, subject: m.subject.slice(0, 300), parser_version: PAYROLL_PARSER_VERSION }
      let runs: PdfItem[]
      try {
        if (a.size > MAX_BYTES) throw new Error('הקובץ גדול מדי')
        const bytes = await deps.download(t.token, m.id, a.id)
        if (bytes.length < 5 || String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') throw new Error('not a pdf')
        runs = await deps.pdfRuns(bytes)
      } catch (e) {
        c.errors++
        must(await deps.admin.from('payroll_sources').insert({ ...src, kind: 'error', status: 'error', error: `לא ניתן לקרוא את הקובץ (${e instanceof Error ? e.message : 'שגיאה'})`.slice(0, 300) }))
        continue
      }
      const kind = classifyPayrollPdf(runs)
      const pages = new Set(runs.map((r) => r.page)).size
      if (kind === 'other') { c.other++; must(await deps.admin.from('payroll_sources').insert({ ...src, kind, status: 'skipped', pages })); continue }
      const source = must(await deps.admin.from('payroll_sources').insert({ ...src, kind, status: 'ok', pages }).select('id').single()) as { id: string }
      if (kind === 'payslip') {
        const slips = parsePayslips(runs)
        let bad = 0
        for (const [i, p] of slips.entries()) {
          c.payslips++
          const r = await storePayslip(deps, source.id, i + 1, p, people, m.receivedAt)
          if (r === 'mismatch' || r === 'no_month') bad++
          c[r === 'no_month' ? 'mismatch' : r]++
        }
        if (bad) must(await deps.admin.from('payroll_sources').update({ status: bad === slips.length ? 'error' : 'partial', error: slips.find((s) => !s.ok)?.error?.slice(0, 300) ?? null }).eq('id', source.id))
      } else {
        const r = parsePensionReport(runs)
        if (!r.ok) must(await deps.admin.from('payroll_sources').update({ status: r.lines.length ? 'partial' : 'error', error: r.error?.slice(0, 300) ?? null }).eq('id', source.id))
        for (const l of r.lines) {
          if (isOwner(l.employeeName)) continue
          const person = matchEmployee(l.employeeName, people)
          const key = employeeKey(l.employeeName, person)
          // the newest report of an employee × month × fund wins
          const { data: newer } = await deps.admin.from('payroll_pension').select('id').eq('employee_key', key).eq('work_month', l.month).eq('fund', l.fund).gt('received_at', m.receivedAt)
          if ((newer ?? []).length) continue
          must(await deps.admin.from('payroll_pension').delete().eq('employee_key', key).eq('work_month', l.month).eq('fund', l.fund))
          must(await deps.admin.from('payroll_pension').insert({
            source_id: source.id, employee_key: key, profile_id: person?.id ?? null, employee_name: l.employeeName.slice(0, 80) || 'לא מזוהה',
            employee_no: /^\d{1,6}$/.test(l.employeeNo) ? l.employeeNo : null, work_month: l.month, fund: l.fund.slice(0, 80),
            salary: dec(l.salary), employee_amt: dec(l.employee), employer_amt: dec(l.employer), severance_amt: dec(l.severance), total: dec(l.total), received_at: m.receivedAt,
          }))
          c.pension++
        }
      }
    }
  }
  const detail = { ...c, more }
  await finish('ok', detail)
  return { status: 200, json: { ok: true, ...detail } }
}
