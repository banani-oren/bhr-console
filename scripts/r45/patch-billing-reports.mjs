// One-off, idempotent-by-failure patch of src/pages/BillingReports.tsx (additive Repair 45 wiring).
import { readFileSync, writeFileSync } from 'node:fs'
const f = new URL('../../src/pages/BillingReports.tsx', import.meta.url)
let s = readFileSync(f, 'utf8')
const crlf = s.includes('\r\n')
s = s.replace(/\r\n/g, '\n')
const rep = (from, to) => {
  if (s.split(from).length !== 2) throw new Error('pattern not unique/found: ' + from.slice(0, 70))
  s = s.replace(from, to)
}

rep("import { FileText, Receipt, Search, X, Filter } from 'lucide-react'",
  "import { FileText, Receipt, Search, X, Filter, FilePlus, FileDown, SearchCheck } from 'lucide-react'")
rep("import { supabase } from '@/lib/supabase'\n",
  "import { supabase } from '@/lib/supabase'\nimport { useAuth } from '@/lib/auth'\nimport { billEligibility, chargeTypeOf, isStaleIssuing } from '@/lib/paperlessBill'\nimport { callPaperlessInvoice, downloadStoredInvoice } from '@/lib/paperlessInvoice'\n")
rep("import TransactionDialog from '@/components/TransactionDialog'\n",
  "import TransactionDialog from '@/components/TransactionDialog'\nimport PaperlessIssueDialog from '@/components/PaperlessIssueDialog'\n")
rep("'client_name' | 'client_id' | 'service_type' | 'service_type_id' | 'needs_approval' | 'approved_at'\n  >",
  "'client_name' | 'client_id' | 'service_type' | 'service_type_id' | 'needs_approval' | 'approved_at' | 'custom_fields'\n  >")
rep("type DealWithEvents = Transaction & { billing_events: { amount: number | string; status: string }[] }",
  "type DealWithEvents = Transaction & { billing_events: { amount: number | string; status: string; advance_applied?: number | string | null }[] }\n\n// Repair 45: what a row needs to offer \"הפק חשבון עסקה\" (admin only; loaded only for an admin).\ntype PaperlessClientLink = { id: string; name: string; company_id: string | null; paperless_client_id: string | null; paperless_client_name: string | null }\ntype PaperlessRowCtx = {\n  isAdmin: boolean\n  link: PaperlessClientLink | null\n  siblings: { amount: number | string; status: string; advance_applied?: number | string | null }[]\n  serviceName: string | null\n}")
rep("  const toggleSort = (key: string) => setSort((prev) => toggleSortKey(prev, key))\n",
  "  const toggleSort = (key: string) => setSort((prev) => toggleSortKey(prev, key))\n  const { profile } = useAuth()\n  const isAdmin = profile?.role === 'admin'\n")
rep("needs_approval, approved_at)')\n        .order('billing_date', { ascending: true })",
  "needs_approval, approved_at, custom_fields)')\n        .order('billing_date', { ascending: true })")
rep("supabase.from('transactions').select('*, billing_events(amount, status)')\n      if (clientId)",
  "supabase.from('transactions').select('*, billing_events(amount, status, advance_applied)')\n      if (clientId)")
// clients (paperless links) — admin only
rep("  // Repair 41: open the full deal from a billing-event row.",
  "  // Repair 45: Paperless card per console client (admin only) — for the \"הפק חשבון עסקה\" eligibility.\n  const { data: clientLinks = [] } = useQuery<PaperlessClientLink[]>({\n    queryKey: ['clients_paperless_links'],\n    enabled: isAdmin,\n    queryFn: async () => {\n      const { data, error } = await supabase.from('clients').select('id, name, company_id, paperless_client_id, paperless_client_name')\n      if (error) throw error\n      return (data ?? []) as PaperlessClientLink[]\n    },\n  })\n  const linkByClient = useMemo(() => new Map(clientLinks.map((c) => [c.id, c])), [clientLinks])\n  const dealById = useMemo(() => new Map(deals.map((d) => [d.id, d])), [deals])\n  const serviceNameById = useMemo(() => new Map(serviceTypes.map((t) => [t.id, t.name])), [serviceTypes])\n  const paperlessCtx = (e: EventWithTxn): PaperlessRowCtx => ({\n    isAdmin,\n    link: e.transactions.client_id ? linkByClient.get(e.transactions.client_id) ?? null : null,\n    siblings: dealById.get(e.transaction_id)?.billing_events ?? [],\n    serviceName: e.transactions.service_type_id ? serviceNameById.get(e.transactions.service_type_id) ?? null : null,\n  })\n\n  // Repair 41: open the full deal from a billing-event row.")
rep("                    onOpenDeal={() => openDealForEvent(r.event)}\n                  />",
  "                    onOpenDeal={() => openDealForEvent(r.event)}\n                    paperless={paperlessCtx(r.event)}\n                  />")
rep("  onOpenDeal,\n}: {\n  event: EventWithTxn",
  "  onOpenDeal,\n  paperless,\n}: {\n  event: EventWithTxn")
rep("  onOpenDeal: () => Promise<void>\n}) {\n  const [opening, setOpening] = useState(false)",
  "  onOpenDeal: () => Promise<void>\n  paperless: PaperlessRowCtx\n}) {\n  const [opening, setOpening] = useState(false)\n  const [pdOpen, setPdOpen] = useState(false)\n  const [pdBusy, setPdBusy] = useState<string | null>(null)")

// the action block (before the return)
rep("  const dueRed = isOverduePayment(event, today)\n  const billingRed = isDueToInvoice(event, today)\n",
  `  const dueRed = isOverduePayment(event, today)
  const billingRed = isDueToInvoice(event, today)

  // ── Repair 45: Paperless issue (admin only; no new column — it lives in the מספר חשבון עסקה cell) ──
  const nonCancelledSiblings = paperless.siblings.filter((s) => s.status !== 'cancelled')
  const chargeType = chargeTypeOf({ amount: event.amount, advance_applied: event.advance_applied }, nonCancelledSiblings)
  const elig = billEligibility({
    isAdmin: paperless.isAdmin,
    event,
    deal: event.transactions,
    serviceName: paperless.serviceName,
    clientPaperlessId: paperless.link?.paperless_client_id ?? null,
    chargeType,
  })
  const issueStatus = event.paperless_issue_status ?? null
  const needsCheck = !hasInvoiceNumber && (issueStatus === 'unknown' || isStaleIssuing(issueStatus, event.paperless_issue_started_at))
  const pdfMissing = hasInvoiceNumber && issueStatus === 'issued' && !event.paperless_pdf_path
  const downloadPdf = async () => {
    if (!event.paperless_pdf_path || !event.invoice_number) return
    setPdBusy('download'); setRowError(null)
    const err = await downloadStoredInvoice(event.paperless_pdf_path, event.invoice_number, event.transactions.client_name)
    if (err) setRowError(err)
    setPdBusy(null)
  }
  const fetchPdf = async () => {
    setPdBusy('fetch'); setRowError(null)
    const r = await callPaperlessInvoice({ action: 'fetch_pdf', event_id: event.id })
    if (!r.ok) setRowError(r.error)
    await onChanged()
    setPdBusy(null)
  }
  const showIssue = paperless.isAdmin && !hasInvoiceNumber && event.status !== 'cancelled'
  const issueTitle = elig.ok
    ? 'הפק חשבון עסקה בפייפרלס'
    : needsCheck
      ? 'תוצאת ההפקה אינה ודאית — בדוק בפייפרלס'
      : elig.reason + (issueStatus === 'failed' && event.paperless_issue_error ? ' · ניסיון אחרון: ' + event.paperless_issue_error : '')
`)

// the cell
rep(`          placeholder={busy === 'invoice_number' ? 'שומר...' : ''}
        />
      </TableCell>`,
  `          placeholder={busy === 'invoice_number' ? 'שומר...' : ''}
        />
        {showIssue && (
          <div className="mt-1">
            {needsCheck ? (
              <Button type="button" size="sm" variant="outline" onClick={() => setPdOpen(true)} title={issueTitle} data-testid="paperless-reconcile-btn"
                className="h-6 gap-1 px-1.5 text-[11px] border-amber-400 text-amber-800 hover:bg-amber-50">
                <SearchCheck className="h-3 w-3" />בדוק בפייפרלס
              </Button>
            ) : (
              <span title={issueTitle} className="inline-block">
                <Button type="button" size="sm" variant="outline" disabled={!elig.ok} onClick={() => setPdOpen(true)} data-testid="paperless-issue-btn"
                  className="h-6 gap-1 px-1.5 text-[11px] border-purple-300 text-purple-700 hover:bg-purple-50">
                  <FilePlus className="h-3 w-3" />הפק
                </Button>
              </span>
            )}
          </div>
        )}
        {hasInvoiceNumber && event.paperless_pdf_path && (
          <div className="mt-1">
            <Button type="button" size="sm" variant="ghost" disabled={pdBusy !== null} onClick={() => void downloadPdf()}
              title="הורד חשבון עסקה (PDF)" aria-label="הורד חשבון עסקה (PDF)" data-testid="paperless-pdf-btn"
              className="h-6 gap-1 px-1.5 text-[11px] text-purple-700 hover:bg-purple-50">
              <FileDown className="h-3.5 w-3.5" />PDF
            </Button>
          </div>
        )}
        {pdfMissing && paperless.isAdmin && (
          <div className="mt-1">
            <Button type="button" size="sm" variant="ghost" disabled={pdBusy !== null} onClick={() => void fetchPdf()}
              title="ה-PDF לא נשמר בקונסול — הורד אותו מפייפרלס" data-testid="paperless-fetch-pdf-btn"
              className="h-6 gap-1 px-1.5 text-[11px] text-amber-800 hover:bg-amber-50">
              <FileDown className="h-3.5 w-3.5" />{pdBusy === 'fetch' ? 'מוריד…' : 'הורד PDF'}
            </Button>
          </div>
        )}
      </TableCell>`)

// dialog mount (after the closing </TableRow> of the main row, before rowError row)
rep("    </TableRow>\n    {rowError && (",
  `    </TableRow>
    {pdOpen && paperless.isAdmin && (
      <PaperlessIssueDialog
        open={pdOpen}
        onOpenChange={setPdOpen}
        mode={needsCheck ? 'reconcile' : 'issue'}
        event={event}
        clientName={event.transactions.client_name}
        cardName={paperless.link?.paperless_client_name ?? null}
        taxId={paperless.link?.company_id ?? null}
        itemLine={elig.ok ? elig.itemLine : ''}
        amountAgorot={toAgorot(event.amount)}
        onChanged={onChanged}
      />
    )}
    {rowError && (`)

writeFileSync(f, crlf ? s.replace(/\n/g, '\r\n') : s)
console.log('patched')
