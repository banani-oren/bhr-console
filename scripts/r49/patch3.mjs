import { rep } from './patch1.mjs'
rep('src/pages/dashboards/StatusPicture.tsx', [
[`import { Link } from 'react-router-dom'`,`import { Link, useNavigate } from 'react-router-dom'`],
[`import { jerusalemYearMonth } from '@/lib/finance'`,`import { jerusalemYearMonth } from '@/lib/finance'
import { buildBonusLedger, currentMonthKey, fetchBonusEvents, normalizeLead, type BonusEvent } from '@/lib/bonus'
import type { Profile } from '@/lib/types'`],
[`export default function StatusPicture() {`,`// Extra (Oren 2026-12-05): a compact line per employee — this month's bonus, actual + forecast. NO new math: the same
// bonus.ts engine and the SAME query keys as BonusWidget / the Bonuses page, so nothing extra is fetched.
function BonusLine() {
  const navigate = useNavigate()
  const todayKey = currentMonthKey()
  const { data: profiles = [] } = useQuery<Profile[]>({
    queryKey: ['profiles-with-bonus'],
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').not('bonus_model', 'is', null)
      if (error) throw error
      return data as Profile[]
    },
  })
  const { data: events = [] } = useQuery<BonusEvent[]>({ queryKey: ['bonus-events'], queryFn: () => fetchBonusEvents(supabase) })
  const rows = useMemo(() => profiles.map((p) => {
    const mine = events.filter((e) => normalizeLead(e.service_lead) === normalizeLead(p.full_name))
    const m = buildBonusLedger(mine, p.bonus_model?.tiers ?? [], todayKey).get(todayKey)
    return { id: p.id, name: p.full_name, actual: m?.actualBonus ?? 0, forecast: m?.forecastBonus ?? 0 }
  }), [profiles, events, todayKey])
  const ILS0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
  if (rows.length === 0) return <p className="text-xs text-muted-foreground">לא הוגדרו מודלי בונוס</p>
  return (
    <>
      {rows.map((r) => (
        <Metric key={r.id} label={r.name} value={ILS0.format(r.actual)} sub={\`בפועל · תחזית \${ILS0.format(r.forecast)}\`} onClick={() => navigate('/bonuses')} testid={\`m-bonus-\${r.id}\`} />
      ))}
    </>
  )
}

export default function StatusPicture() {`],
[`              <Row title="שעות שלא חויבו"`,`              <Row title="בונוסים" hint="החודש · לפרטים — עמוד בונוסים" testid="row-bonus">
                <BonusLine />
              </Row>

              <Row title="שעות שלא חויבו"`],
])
console.log('ok')
