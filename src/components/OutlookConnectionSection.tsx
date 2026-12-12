// Repair 46 — Profile → "חיבור לאאוטלוק" (admin only). Shows whether Oren's Outlook (oren@banani-hr.com) is connected
// for sending the חשבון עסקה to clients, and starts the Microsoft sign-in. Never shows or receives a token.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { fetchMailConnection, OUTLOOK_ERROR_TEXT, startOutlookConnect } from '@/lib/outlookMail'

const dmy = (iso: string | null) => {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem' }).format(new Date(iso))
}

export function useMailConnection(enabled = true) {
  return useQuery({ queryKey: ['mail_connection'], queryFn: fetchMailConnection, enabled, staleTime: 0 })
}

export function ConnectOutlookButton({ reconnect, size = 'sm' }: { reconnect?: boolean; size?: 'sm' | 'default' }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setBusy(true); setErr(null)
    const e = await startOutlookConnect()
    if (e) { setErr(e); setBusy(false) }
  }
  return (
    <span className="inline-flex flex-col gap-1">
      <Button type="button" size={size} onClick={() => void go()} disabled={busy} data-testid="outlook-connect-btn" className="bg-purple-600 hover:bg-purple-700 text-white">
        {busy ? 'מעביר ל-Microsoft…' : reconnect ? 'חבר מחדש' : 'חבר את אאוטלוק'}
      </Button>
      {err && <span className="text-xs text-red-700" role="alert">{err}</span>}
    </span>
  )
}

export default function OutlookConnectionSection() {
  const { data: conn, isLoading, isError } = useMailConnection()
  const [params, setParams] = useSearchParams()
  const outlook = params.get('outlook')
  const reason = params.get('reason')
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!outlook) return
    setBanner(outlook === 'connected'
      ? { ok: true, text: 'אאוטלוק חובר בהצלחה' }
      : { ok: false, text: OUTLOOK_ERROR_TEXT[reason ?? ''] ?? 'החיבור נכשל — נסה שוב' })
    const next = new URLSearchParams(params)
    next.delete('outlook'); next.delete('reason')
    setParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outlook, reason])

  const broken = !!conn?.connected && !!conn.last_error
  return (
    <Card data-testid="outlook-section">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Mail className="h-4 w-4 text-purple-600" />חיבור לאאוטלוק</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">מאפשר לשלוח את חשבון העסקה ודוח החיוב ללקוח ישירות מתיבת הדואר של oren@banani-hr.com. המייל נשמר ב"פריטים שנשלחו".</p>
        {banner && (
          <div className={`rounded border p-2.5 ${banner.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-800'}`} role="status" data-testid="outlook-banner">{banner.text}</div>
        )}
        {isLoading && <p className="text-muted-foreground" data-testid="outlook-loading">טוען…</p>}
        {isError || (!isLoading && !conn) ? <p className="text-red-700" role="alert" data-testid="outlook-error">לא ניתן לטעון את מצב החיבור</p> : null}
        {conn && !broken && conn.connected && (
          <p className="font-medium text-emerald-800" data-testid="outlook-status">מחובר כ־{conn.ms_upn} מתאריך {dmy(conn.connected_at)}</p>
        )}
        {broken && <p className="font-medium text-red-700" role="alert" data-testid="outlook-status">החיבור לאאוטלוק פג — יש לחבר מחדש</p>}
        {conn && !conn.connected && <p className="font-medium text-muted-foreground" data-testid="outlook-status">לא מחובר</p>}
        {/* Repair 68: the bank / card sync of /cashflow needs a new consent (files + mail) */}
        {conn && conn.connected && !broken && !conn.files_ok && (
          <p className="rounded border border-amber-200 bg-amber-50 p-2.5 text-amber-900" data-testid="outlook-files-scope">
            חבר מחדש כדי לאשר הרשאת קריאת קבצים ומיילים — נדרש לסנכרון דפי הבנק והאשראי בתזרים. שליחת המיילים ממשיכה לעבוד גם בלי זה.
          </p>
        )}
        {conn && <ConnectOutlookButton reconnect={conn.connected} />}
      </CardContent>
    </Card>
  )
}
