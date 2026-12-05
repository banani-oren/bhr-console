import { rep } from './patch1.mjs'
rep('src/pages/dashboards/AdminDashboard.tsx', [
[`import { YtdKpiRow, ServiceTypeBreakdown } from './YtdFinance'`,
`import { YtdKpiRow, ServiceTypeBreakdown } from './YtdFinance'
import StatusPicture from './StatusPicture'
import { ungeneratedRemainderAgorot, fromAgorot } from '@/lib/finance'`],
[`  const stats = useMemo(() => {
    const { year: curYear, month: curMonth } = jerusalemYearMonth()`,
`  // Repair 49 — "טרם חויב" must equal דוחות חיוב's: events not yet invoiced PLUS the contracted money that has no billing
  // event yet (net_invoice_amount − Σ non-cancelled events, the virtual remainder row there; fallen deals never — Repair 47).
  // Before this the card counted only existing pending/to_bill events and showed ₪0 next to דוחות חיוב's ₪71,352.
  const { data: dealRows, isError: dealsError } = useQuery({
    queryKey: ['admin-dashboard-deal-remainders'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('transactions')
        .select('id, net_invoice_amount, placement_status, billing_events(amount, status)')
      if (error) throw error
      return (data ?? []) as unknown as { id: string; net_invoice_amount: number | string | null; placement_status: string | null; billing_events: { amount: number | string; status: string }[] }[]
    },
  })
  const remainder = useMemo(() => {
    let agorot = 0, count = 0
    for (const d of dealRows ?? []) {
      const a = ungeneratedRemainderAgorot(d, d.billing_events ?? [])
      if (a > 0) { agorot += a; count += 1 }
    }
    return { sum: fromAgorot(agorot), count }
  }, [dealRows])

  const stats = useMemo(() => {
    const { year: curYear, month: curMonth } = jerusalemYearMonth()`],
[`    const notBilledCount = notBilled.length
    const notBilledSum = sumEventInvoice(notBilled)`,
`    const notBilledCount = notBilled.length + remainder.count
    const notBilledSum = (toAgorot(sumEventInvoice(notBilled)) + toAgorot(remainder.sum)) / 100`],
[`  }, [billingEvents])

  const monthlyRevenue`,`  }, [billingEvents, remainder])

  const monthlyRevenue`],
[`      sub: ILS.format(stats.notBilledSum),
    },`,`      sub: ILS.format(stats.notBilledSum) + (dealsError ? ' (חלקי — טעינת היתרות נכשלה)' : ''),
    },`],
[`      <PendingApprovalsCard />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">`,`      <StatusPicture />

      <PendingApprovalsCard />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">`],
])
console.log('ok')
