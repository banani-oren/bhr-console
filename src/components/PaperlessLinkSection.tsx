import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronsUpDown, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  digitsOnly,
  fetchPaperlessCache,
  fmtSyncTime,
  normHe,
  syncPaperlessClients,
  type PaperlessCard,
} from '@/lib/paperless'

// Repair 43 — "כרטיס בפייפרלס" section of the client dialog (admin + administration only; the
// Clients page itself is closed to recruiters). Picks one card from the cached Paperless client
// list. The link is written by the dialog's normal save (Clients.tsx) — this component only edits
// form state. Refresh = ONE call to the paperless-clients edge function, on click only (D6).

type Props = {
  linkedId: string | null
  linkedName: string | null
  linkSource: string | null
  /** The console ח.פ currently typed in the dialog (for the mismatch warning). */
  companyId: string
  onChange: (sid: string | null, name: string | null) => void
}

const SOURCE_LABEL: Record<string, string> = {
  auto_taxid: 'קושר אוטומטית לפי ח.פ',
  auto_latest_doc: 'קושר אוטומטית לפי המסמך האחרון',
  manual: 'קושר ידנית',
}

export default function PaperlessLinkSection({ linkedId, linkedName, linkSource, companyId, onChange }: Props) {
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)

  const { data: cache = [], isLoading, isError } = useQuery<PaperlessCard[]>({
    queryKey: ['paperless-clients'],
    queryFn: fetchPaperlessCache,
    staleTime: 60_000,
  })

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const lastSync = useMemo(
    () => cache.reduce<string | null>((m, c) => (m == null || c.synced_at > m ? c.synced_at : m), null),
    [cache],
  )

  const matches = useMemo(() => {
    const q = normHe(query)
    const qd = digitsOnly(query)
    const list = q
      ? cache.filter((c) => normHe(c.name).includes(q) || (qd.length >= 3 && (c.tax_digits ?? '').includes(qd)))
      : cache
    return list.slice(0, 60)
  }, [cache, query])

  const linkedCard = linkedId ? cache.find((c) => c.sid === linkedId) ?? null : null
  const consoleDigits = digitsOnly(companyId)
  const mismatch =
    !!linkedCard && !!linkedCard.tax_digits && !!consoleDigits && linkedCard.tax_digits !== consoleDigits

  async function refresh() {
    setRefreshError(null)
    setRefreshing(true)
    try {
      await syncPaperlessClients()
      await queryClient.invalidateQueries({ queryKey: ['paperless-clients'] })
    } catch (e) {
      setRefreshError(e instanceof Error ? e.message : 'הרענון נכשל — נסה שוב בעוד כמה דקות')
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div data-testid="paperless-section" className="space-y-3">
      <h3 className="text-sm font-semibold text-purple-700">כרטיס בפייפרלס</h3>

      <div className="space-y-1.5 max-w-xl" ref={wrapperRef}>
        <Label>כרטיס לקוח בפייפרלס</Label>
        <div className="relative">
          <button
            type="button"
            data-testid="paperless-picker-trigger"
            onClick={() => setOpen((o) => !o)}
            className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-3 text-sm text-right"
          >
            <span className={linkedId ? 'truncate' : 'truncate text-muted-foreground'}>
              {linkedId ? (linkedCard?.name ?? linkedName ?? linkedId) : 'לא מקושר — בחר כרטיס'}
            </span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
          </button>
          {open && (
            <div
              className="absolute z-50 mt-1 w-full rounded-lg border bg-popover text-popover-foreground shadow-md"
              data-testid="paperless-picker-panel"
            >
              <div className="p-2 border-b">
                <Input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="חיפוש לפי שם או ח.פ..."
                  data-testid="paperless-picker-search"
                />
              </div>
              <div className="max-h-64 overflow-y-auto py-1" role="listbox">
                {isLoading ? (
                  <p className="px-3 py-3 text-sm text-muted-foreground">טוען...</p>
                ) : isError ? (
                  <p className="px-3 py-3 text-sm text-destructive">טעינת הרשימה נכשלה</p>
                ) : cache.length === 0 ? (
                  <p className="px-3 py-3 text-sm text-muted-foreground" data-testid="paperless-empty-cache">
                    אין רשימה — לחץ רענן רשימה מפייפרלס
                  </p>
                ) : matches.length === 0 ? (
                  <p className="px-3 py-3 text-sm text-muted-foreground">לא נמצאו כרטיסים</p>
                ) : (
                  matches.map((c) => (
                    <button
                      key={c.sid}
                      type="button"
                      role="option"
                      aria-selected={c.sid === linkedId}
                      data-testid="paperless-option"
                      onClick={() => {
                        onChange(c.sid, c.name)
                        setOpen(false)
                        setQuery('')
                      }}
                      className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-sm text-right hover:bg-purple-50"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {c.sid === linkedId ? <Check className="h-4 w-4 shrink-0 text-green-600" /> : <span className="w-4 shrink-0" />}
                        <span className="truncate">{c.name ?? c.sid}</span>
                      </span>
                      <span dir="ltr" className="shrink-0 text-xs text-muted-foreground">{c.tax_digits ?? '—'}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
        {linkedId && linkSource && (
          <p className="text-xs text-muted-foreground">{SOURCE_LABEL[linkSource] ?? linkSource}</p>
        )}
        {linkedId && !linkedCard && !isLoading && cache.length > 0 && (
          <p className="text-xs text-amber-700">הכרטיס המקושר לא נמצא ברשימה המקומית — ייתכן שנמחק בפייפרלס. רענן את הרשימה.</p>
        )}
      </div>

      {mismatch && (
        <p
          className="max-w-xl rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800"
          role="alert"
          data-testid="paperless-taxid-mismatch"
        >
          הח.פ בפייפרלס שונה מהח.פ בקונסול
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!linkedId}
          onClick={() => onChange(null, null)}
          data-testid="paperless-unlink"
        >
          נקה קישור
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={refreshing}
          onClick={() => void refresh()}
          data-testid="paperless-refresh"
        >
          <RefreshCw className={`h-3.5 w-3.5 ms-1 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'מרענן...' : 'רענן רשימה מפייפרלס'}
        </Button>
        <span className="text-xs text-muted-foreground" data-testid="paperless-last-sync">
          {isLoading ? '' : lastSync ? `עודכן לאחרונה: ${fmtSyncTime(lastSync)}` : 'הרשימה טרם נטענה'}
        </span>
      </div>
      {refreshError && (
        <p className="text-sm text-destructive" role="alert" data-testid="paperless-refresh-error">{refreshError}</p>
      )}
    </div>
  )
}
