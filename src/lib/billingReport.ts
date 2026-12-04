// Repair 44 — "דוח חיוב ללקוח": a print-ready (browser "Save as PDF") report of the
// selected billing events of ONE client, with the full placement details. It is the
// second attachment Oren sends with the Paperless חשבון עסקה (which, for discretion,
// carries only position + candidate numbers). Generated fresh on every click from
// current DB data — nothing is stored.
import { supabase } from '@/lib/supabase'
import { BRAND_LOGO_PNG } from '@/lib/brandLogoData'
import { fromAgorot, isGiyus, toAgorot } from '@/lib/finance'

export type ReportEventInput = {
  id: string
  transaction_id: string
  event_index: number
  amount: number | string
  description: string | null
  invoice_number: string | null
  advance_applied: number | string | null
}

type DealRow = {
  id: string
  client_id: string | null
  client_name: string
  service_type: string
  position_name: string | null
  candidate_name: string | null
  work_start_date: string | null
  salary: number | string | null
  commission_percent: number | string | null
  custom_fields: Record<string, unknown> | null
}

type SiblingEvent = { transaction_id: string; event_index: number; amount: number | string; advance_applied: number | string | null }

export type ReportBlock = {
  isGiyus: boolean
  dealId: string
  eventIndex: number
  positionNumber: string
  positionName: string
  candidateName: string
  workStartDate: string
  salaryLabel: string
  salary: string
  commissionPercent: string
  chargeType: string
  description: string
  amountAgorot: number
  invoiceNumber: string
}

export type BillingReportData = {
  clientName: string
  businessNumber: string | null
  blocks: ReportBlock[]
  totalAgorot: number
  fileTitle: string
}

const DASH = '—'
const FETCH_TIMEOUT_MS = 10000

const ILS = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS' })
const money = (agorot: number) => ILS.format(fromAgorot(agorot))

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const nonEmpty = (v: unknown): string | null => {
  if (v == null) return null
  const s = String(v).trim()
  return s === '' ? null : s
}

/** "YYYY-MM-DD…" → "dd/MM/yyyy" (pure string reformat — no timezone drift). */
function isoToDmy(iso: string | null | undefined): string {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null
  return m ? `${m[3]}/${m[2]}/${m[1]}` : DASH
}

/** Today in Asia/Jerusalem as { dmy: dd/MM/yyyy, dashed: dd-MM-yyyy }. */
function todayJerusalem(): { dmy: string; dashed: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem',
  }).formatToParts(new Date())
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const d = get('day'), mo = get('month'), y = get('year')
  return { dmy: `${d}/${mo}/${y}`, dashed: `${d}-${mo}-${y}` }
}

function moneyOrDash(v: unknown): string {
  const s = nonEmpty(v)
  if (s == null) return DASH
  const n = Number(s)
  return Number.isFinite(n) && n > 0 ? money(toAgorot(n)) : DASH
}

/**
 * סוג החיוב from structured data only (never the description text):
 *  - advance_applied > 0            → "מקדמה"
 *  - otherwise the event's share of the deal's non-advance events (they are generated as
 *    percentages of the remaining commission, so amount / Σ amounts = the split percent).
 */
function chargeTypeOf(ev: ReportEventInput, siblings: SiblingEvent[]): string {
  if (Number(ev.advance_applied) > 0) return 'מקדמה'
  const splits = siblings.filter((s) => !(Number(s.advance_applied) > 0))
  const sumAgorot = splits.reduce((a, s) => a + toAgorot(s.amount), 0)
  if (sumAgorot <= 0) return DASH
  const pct = Math.round((toAgorot(ev.amount) / sumAgorot) * 100)
  return `${pct}%`
}

/** Fetch the full deals + client (+ sibling events, for the split percent) and build the report model. */
export async function loadBillingReport(events: ReportEventInput[]): Promise<BillingReportData> {
  if (events.length === 0) throw new Error('empty')
  const dealIds = Array.from(new Set(events.map((e) => e.transaction_id)))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), FETCH_TIMEOUT_MS)
  try {
    const { data: deals, error: dErr } = await supabase
      .from('transactions')
      .select('id, client_id, client_name, service_type, position_name, candidate_name, work_start_date, salary, commission_percent, custom_fields')
      .in('id', dealIds)
      .abortSignal(controller.signal)
    if (dErr) throw dErr
    const dealList = (deals ?? []) as DealRow[]
    if (dealList.length !== dealIds.length) throw new Error('missing deals')

    const { data: sibs, error: sErr } = await supabase
      .from('billing_events')
      .select('transaction_id, event_index, amount, advance_applied')
      .in('transaction_id', dealIds)
      .neq('status', 'cancelled')
      .abortSignal(controller.signal)
    if (sErr) throw sErr
    const siblingList = (sibs ?? []) as SiblingEvent[]

    const clientIds = Array.from(new Set(dealList.map((d) => d.client_id).filter((x): x is string => !!x)))
    if (clientIds.length > 1) throw new Error('multiple clients')
    let businessNumber: string | null = null
    let clientName = dealList[0].client_name
    if (clientIds.length === 1) {
      const { data: client, error: cErr } = await supabase
        .from('clients')
        .select('name, company_id')
        .eq('id', clientIds[0])
        .abortSignal(controller.signal)
        .single()
      if (cErr) throw cErr
      clientName = client?.name ?? clientName
      businessNumber = nonEmpty(client?.company_id)
    }

    const dealById = new Map(dealList.map((d) => [d.id, d]))
    const ordered = [...events].sort((a, b) =>
      a.transaction_id === b.transaction_id
        ? a.event_index - b.event_index
        : (dealById.get(a.transaction_id)?.position_name ?? '').localeCompare(dealById.get(b.transaction_id)?.position_name ?? '', 'he') ||
          a.transaction_id.localeCompare(b.transaction_id),
    )

    const blocks: ReportBlock[] = ordered.map((ev) => {
      const deal = dealById.get(ev.transaction_id)!
      const cf = deal.custom_fields ?? {}
      const giyus = isGiyus({ service_type: deal.service_type })
      const final = nonEmpty(cf.final_salary)
      const finalOk = final != null && Number(final) > 0
      return {
        isGiyus: giyus,
        dealId: deal.id,
        eventIndex: ev.event_index,
        positionNumber: nonEmpty(cf.position_number) ?? DASH,
        positionName: nonEmpty(deal.position_name) ?? DASH,
        candidateName: nonEmpty(deal.candidate_name) ?? DASH,
        workStartDate: isoToDmy(deal.work_start_date),
        salaryLabel: finalOk ? 'שכר' : 'שכר משוער',
        salary: finalOk ? moneyOrDash(final) : moneyOrDash(deal.salary),
        commissionPercent: nonEmpty(deal.commission_percent) != null ? `${Number(deal.commission_percent)}%` : DASH,
        chargeType: chargeTypeOf(ev, siblingList.filter((s) => s.transaction_id === ev.transaction_id)),
        description: nonEmpty(ev.description) ?? DASH,
        amountAgorot: toAgorot(ev.amount),
        invoiceNumber: nonEmpty(ev.invoice_number) ?? DASH,
      }
    })

    const totalAgorot = blocks.reduce((a, b) => a + b.amountAgorot, 0)
    const { dashed } = todayJerusalem()
    const single = events.length === 1 ? nonEmpty(events[0].invoice_number) : null
    const fileTitle = `דוח חיוב - ${clientName} - ${dashed}${single ? ` - חשבון עסקה ${single}` : ''}`
    return { clientName, businessNumber, blocks, totalAgorot, fileTitle }
  } finally {
    clearTimeout(timer)
  }
}

function blockHtml(b: ReportBlock): string {
  const rows: Array<[string, string, boolean?]> = b.isGiyus
    ? [
        ['מספר משרה', b.positionNumber],
        ['שם המשרה', b.positionName],
        ['שם המועמד', b.candidateName],
        ['תאריך תחילת עבודה', b.workStartDate],
        [b.salaryLabel, b.salary],
        ['אחוז עמלה', b.commissionPercent],
        ['סוג החיוב', b.chargeType],
        ['סכום החיוב לפני מע"מ', money(b.amountAgorot), true],
        ['מספר חשבון עסקה', b.invoiceNumber],
      ]
    : [
        ['תיאור', b.description],
        ['סכום החיוב לפני מע"מ', money(b.amountAgorot), true],
        ['מספר חשבון עסקה', b.invoiceNumber],
      ]
  return `<section class="block">${rows
    .map(([k, v, strong]) => `<div class="row"><span class="k">${escapeHtml(k)}</span><span class="v${strong ? ' strong' : ''}">${escapeHtml(v)}</span></div>`)
    .join('')}</section>`
}

export function buildBillingReportHtml(data: BillingReportData): string {
  const { dmy } = todayJerusalem()
  return `<!DOCTYPE html>
<html dir="rtl" lang="he">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(data.fileTitle)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; direction: rtl; margin: 0; padding: 24px 32px; color: #111; font-size: 13px; }
    .head { display: flex; align-items: center; gap: 16px; border-bottom: 2px solid #7c3aed; padding-bottom: 12px; margin-bottom: 16px; }
    .brand { height: 56px; width: auto; display: block; }
    .co { flex: 1; font-size: 12px; color: #444; line-height: 1.6; }
    .co .name { font-size: 16px; font-weight: 700; color: #111; }
    h1 { font-size: 22px; font-weight: 700; margin: 0 0 4px; color: #4c1d95; }
    .meta { font-size: 13px; color: #555; margin-bottom: 18px; }
    .meta strong { color: #111; }
    .block { border: 1px solid #e5e7eb; border-radius: 6px; margin-bottom: 12px; page-break-inside: avoid; }
    .row { display: flex; padding: 6px 12px; border-bottom: 1px solid #f0eefb; }
    .row:last-child { border-bottom: 0; }
    .row:nth-child(even) { background: #f9f7ff; }
    .k { width: 190px; color: #555; flex: none; }
    .v { flex: 1; text-align: right; }
    .strong { font-weight: 700; }
    .foot { margin-top: 18px; padding-top: 10px; border-top: 2px solid #7c3aed; font-size: 15px; }
    .foot strong { font-size: 17px; }
    .vat { margin-top: 4px; font-size: 12px; color: #555; }
  </style>
</head>
<body>
  <div class="head">
    <img class="brand" src="${BRAND_LOGO_PNG}" alt="Banani HR">
    <div class="co">
      <div class="name">BANANI HR</div>
      <div>מנחם בגין 44, תל אביב</div>
      <div><span dir="ltr">052-2331135</span> · <span dir="ltr">oren@banani-hr.com</span> · <span dir="ltr">banani-hr.com</span></div>
    </div>
  </div>
  <h1>דוח חיוב</h1>
  <div class="meta">
    <span>לקוח: <strong>${escapeHtml(data.clientName)}</strong></span>${data.businessNumber ? `&nbsp;&nbsp;<span>מספר עסק: <strong>${escapeHtml(data.businessNumber)}</strong></span>` : ''}&nbsp;&nbsp;
    <span>תאריך: ${escapeHtml(dmy)}</span>
  </div>
  ${data.blocks.map(blockHtml).join('')}
  <div class="foot">סה"כ לפני מע"מ: <strong>${escapeHtml(money(data.totalAgorot))}</strong>
    <div class="vat">הסכומים אינם כוללים מע"מ</div>
  </div>
  <script>window.onload = function() { window.print(); }<\/script>
</body>
</html>`
}

/** Opens the report in a new window (which auto-opens the print dialog). Returns false if the popup was blocked. */
export function openBillingReportWindow(data: BillingReportData): boolean {
  const win = window.open('', '_blank')
  if (!win) return false
  win.document.write(buildBillingReportHtml(data))
  win.document.close()
  return true
}
