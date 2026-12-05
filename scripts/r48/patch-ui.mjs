import { readFileSync, writeFileSync } from 'node:fs'
const f = 'src/components/TransactionDialog.tsx'
let s = readFileSync(f, 'utf8')
const rep = (a, b) => { if (s.split(a).length !== 2) throw new Error('anchor not unique: ' + a.slice(0, 50)); s = s.replace(a, b) }
rep(`  const [deleting, setDeleting] = useState(false)

  const handleDelete`, `  const [deleting, setDeleting] = useState(false)
  // Repair 48: deleting an event of a לא הושלמה deal re-syncs the deal's net (DB trigger) to Σ its remaining
  // non-cancelled events — tell the user the new value before they confirm.
  const fallenDelete = paperless.deal.placement_status === 'not_completed'
  const fallenNewNet = paperless.siblings
    .filter((x) => x.id !== event.id && x.status !== 'cancelled')
    .reduce((sum, x) => sum + Math.round(Number(x.amount) * 100), 0) / 100

  const handleDelete`)
rep(`          ) : (
            <div className="flex items-center gap-1 text-xs">
              <span className="text-red-600">מחק?</span>`, `          ) : (
            <div className="flex flex-wrap items-center gap-1 text-xs">
              {fallenDelete ? (
                <span className="text-red-600" data-testid="fallen-delete-confirm">
                  העסקה סומנה 'לא הושלמה'. מחיקת החיוב תעדכן את ערך העסקה ל־{ILS.format(fallenNewNet)}. למחוק?
                </span>
              ) : (
                <span className="text-red-600">מחק?</span>
              )}`)
writeFileSync(f, s, 'utf8')
