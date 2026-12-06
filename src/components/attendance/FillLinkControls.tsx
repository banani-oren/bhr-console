import { useState } from 'react'
import { Copy, Link2, MessageCircle } from 'lucide-react'
import { fmtDateTimeIL, type MonthApproval } from '@/lib/attendanceApproval'
import { monthLabel } from '@/lib/attendanceMonth'
import {
  createFillLink, fillLinkState, fillLinkStatusText, revokeFillLink, whatsappHref, whatsappText, type FillLink,
} from '@/lib/attendanceFill'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

// Repair 55 — admin controls of the fill link in the month view's approval strip: "שלח קישור למילוי" (creates the link
// and shows the URL ONCE — only its hash is stored), the link's status line and "בטל קישור". Admin only (RLS too).

export function FillLinkButton({
  profileId, monthKey, employeeName, approval, monthEnded, busy, onCreated,
}: {
  profileId: string
  monthKey: string
  employeeName: string
  approval: MonthApproval | null
  monthEnded: boolean
  busy: boolean
  onCreated: () => void
}) {
  const [creating, setCreating] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [created, setCreated] = useState<{ url: string; expiresAt: string } | null>(null)
  const approved = approval?.status === 'approved'
  const title = !monthEnded ? 'ניתן לשלוח לאישור רק חודש שהסתיים'
    : approved ? 'החודש כבר אושר — כדי לשלוח קישור יש קודם ללחוץ "פתח מחדש לתיקון"' : undefined

  const create = async () => {
    setCreating(true); setErr(null)
    const r = await createFillLink(profileId, monthKey)
    setCreating(false)
    if ('error' in r) { setErr(r.error); return }
    setCreated(r)
    onCreated()
  }

  return (
    <>
      <span title={title} className="inline-flex" data-testid="fill-link-wrap">
        <Button size="sm" variant="outline" className="border-purple-400 text-purple-800" disabled={busy || creating || !monthEnded || approved}
          onClick={() => void create()} data-testid="fill-link-btn">
          <Link2 className="h-4 w-4 ml-1" /> {creating ? 'יוצר קישור...' : 'שלח קישור למילוי'}
        </Button>
      </span>
      {err && <span className="text-sm text-red-600" data-testid="fill-link-error">{err}</span>}
      {created && (
        <FillLinkDialog url={created.url} expiresAt={created.expiresAt} firstName={employeeName.trim().split(/\s+/)[0] ?? ''}
          monthKey={monthKey} employeeName={employeeName} onClose={() => setCreated(null)} />
      )}
    </>
  )
}

function FillLinkDialog({
  url, expiresAt, firstName, monthKey, employeeName, onClose,
}: { url: string; expiresAt: string; firstName: string; monthKey: string; employeeName: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const text = whatsappText(firstName, monthLabel(monthKey), url, expiresAt)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      const el = document.getElementById('fill-link-url') as HTMLInputElement | null
      el?.select()
    }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-lg" data-testid="fill-link-dialog">
        <DialogHeader><DialogTitle>קישור למילוי — {employeeName} · {monthLabel(monthKey)}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <input id="fill-link-url" readOnly dir="ltr" value={url} onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-md border bg-slate-50 px-2 py-1.5 font-mono text-xs" data-testid="fill-link-url" />
          <p className="text-xs text-amber-800">הקישור מוצג פעם אחת בלבד — העתק או שלח אותו עכשיו. אם יאבד, צור קישור חדש (הקודם יבוטל).</p>
          <p data-testid="fill-link-expiry">בתוקף עד {fmtDateTimeIL(expiresAt)}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void copy()} data-testid="fill-link-copy">
              <Copy className="h-4 w-4 ml-1" /> {copied ? 'הועתק' : 'העתק קישור'}
            </Button>
            <a href={whatsappHref(text)} target="_blank" rel="noopener noreferrer" data-testid="fill-link-whatsapp"
              className="inline-flex h-8 items-center rounded-md bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700">
              <MessageCircle className="h-4 w-4 ml-1" /> שלח בוואטסאפ
            </a>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function FillLinkStatus({
  link, approval, onChanged,
}: { link: FillLink | null | undefined; approval: MonthApproval | null; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!link) return null
  const state = fillLinkState(link)
  const revoke = async () => {
    setBusy(true); setErr(null)
    const e = await revokeFillLink(link.id)
    setBusy(false)
    if (e) setErr(e); else onChanged()
  }
  return (
    <p className="flex w-full flex-wrap items-center gap-2 text-xs text-slate-700" data-testid="fill-link-status" data-state={state}>
      <Link2 className="h-3.5 w-3.5 text-purple-700" />
      <span>קישור מילוי: {fillLinkStatusText(link, approval)}</span>
      {state === 'live' && (
        <button type="button" disabled={busy} onClick={() => void revoke()} className="text-red-700 underline" data-testid="fill-link-revoke">
          {busy ? 'מבטל...' : 'בטל קישור'}
        </button>
      )}
      {err && <span className="text-red-600">{err}</span>}
    </p>
  )
}
