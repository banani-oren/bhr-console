import { readFileSync, writeFileSync } from 'node:fs'
const CR = String.fromCharCode(13), LF = String.fromCharCode(10)
const rep = (p, pairs) => {
  let s = readFileSync(p, 'utf8')
  const crlf = s.includes(CR + LF)
  s = s.split(CR + LF).join(LF)
  for (const [a, b] of pairs) {
    if (!s.includes(a)) throw new Error('missing in ' + p + ': ' + a.slice(0, 60))
    s = s.replace(a, () => b)
  }
  writeFileSync(p, crlf ? s.split(LF).join(CR + LF) : s)
}
export { rep }
if (process.argv[1].endsWith('patch1.mjs')) {
rep('src/lib/finance.ts', [
[`  const late: (T & { daysLate: number })[] = []
  const bucketAg = [0, 0, 0, 0]
`,`  const late: (T & { daysLate: number })[] = []
  // Repair 49: the event lists behind C / R_upcoming / P / no-due-date, collected in the SAME loop as the
  // sums, so a drill-down can never disagree with its headline.
  const paidInT: T[] = []
  const upcoming: T[] = []
  const paidMonth: T[] = []
  const noDueList: T[] = []
  const bucketAg = [0, 0, 0, 0]
`],
[`      if (!due) { noDue += a; noDueCount += 1 }
    }
    if (paidInMonth) P += a
`,`      if (!due) { noDue += a; noDueCount += 1; noDueList.push(e) }
    }
    if (paidInMonth) { P += a; paidMonth.push(e) }
`],
[`      if (paidInMonth) C += a
      else {`,`      if (paidInMonth) { C += a; paidInT.push(e) }
      else {`],
[`        } else Rupcoming += a
      }`,`        } else { Rupcoming += a; upcoming.push(e) }
      }`],
[`    lateEvents: late,
    agingBuckets`,`    lateEvents: late,
    paidInTEvents: paidInT,
    upcomingEvents: upcoming,
    paidMonthEvents: paidMonth,
    noDueEvents: noDueList,
    agingBuckets`],
])
rep('src/lib/billingEvents.ts', [[`/**
 * The client is late paying an issued invoice`,`/**
 * Repair 49 — THE "planned but not yet invoiced" rule of דוח צפי גבייה (section 4): open (pending / to_bill),
 * planned billing_date on or before the month end. Shared by CollectionForecastDialog and the admin
 * dashboard's 3-month forecast so the two can never drift.
 */
export function isPlannedNotBilledBy(
  e: { status: BillingEvent['status']; billing_date: string | null },
  monthEnd: string,
): boolean {
  return collectionBucket(e.status) === 'not_billed' && !!e.billing_date && e.billing_date <= monthEnd
}

/**
 * The client is late paying an issued invoice`]])
rep('src/components/CollectionForecastDialog.tsx', [
[`import { collectionBucket } from '@/lib/billingEvents'`,`import { collectionBucket, isPlannedNotBilledBy } from '@/lib/billingEvents'`],
[`    const section4Rows = rows.filter(
      (r) => collectionBucket(r.status) === 'not_billed' && r.billing_date && r.billing_date <= monthEnd,
    )`,`    const section4Rows = rows.filter((r) => isPlannedNotBilledBy(r, monthEnd))`],
])
rep('src/pages/Clients.tsx', [[`  const [search, setSearch] = useState('')
  // Repair 35`,`  // Repair 49: ?q=<name> pre-fills the search (the dashboard's client links).
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '')
  // Repair 35`]])
console.log('ok')
}
