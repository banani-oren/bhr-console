// Repair 46 — "בטל הפקה" (admin only): frees a row for re-issue after the document was cancelled / deleted in Paperless.
// It does NOT cancel anything in Paperless. Server: edge function release-paperless-issue → RPC bhr_release_paperless_issue
// (admin + confirmation + not paid), the stored PDF is moved to released/, never deleted. Logged by the audit trigger.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { releasePaperlessIssue } from '@/lib/outlookMail'

export default function ReleaseIssueDialog({
  open, onOpenChange, eventId, invoiceNumber, issueStatus, onReleased,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  eventId: string
  invoiceNumber: string | null
  issueStatus: string | null
  onReleased: () => void | Promise<unknown>
}) {
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ warning: string | null } | null>(null)

  const run = async () => {
    setBusy(true); setError(null)
    const r = await releasePaperlessIssue(eventId)
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setDone({ warning: r.data.warning })
    await onReleased()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && busy) return; if (!o) { setConfirmed(false); setError(null); setDone(null) } onOpenChange(o) }}>
      <DialogContent dir="rtl" className="max-w-md sm:max-w-md" data-testid="release-dialog">
        <DialogHeader>
          <DialogTitle>ביטול הפקה{invoiceNumber ? ` — חשבון עסקה ${invoiceNumber}` : ''}</DialogTitle>
          <DialogDescription>הפעולה מנקה את מספר חשבון העסקה מהשורה ומשחררת אותה להפקה חוזרת. היא לא מבטלת דבר בפייפרלס.</DialogDescription>
        </DialogHeader>
        {!done && (
          <div className="space-y-3 text-sm">
            {issueStatus === 'unknown' && (
              <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900" data-testid="release-unknown-warning">ודא בפייפרלס שלא הופק מסמך</div>
            )}
            <label className="flex cursor-pointer items-start gap-2">
              <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(!!v)} disabled={busy} data-testid="release-confirm" className="mt-0.5" />
              <span>ביטלתי / מחקתי את המסמך בפייפרלס</span>
            </label>
            {error && <div className="rounded border border-red-200 bg-red-50 p-2.5 text-red-800" role="alert" data-testid="release-error">{error}</div>}
          </div>
        )}
        {done && (
          <div className="space-y-2 text-sm" data-testid="release-done">
            <div className="rounded border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">ההפקה בוטלה — השורה שוחררה להפקה חוזרת</div>
            {done.warning && <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900">{done.warning}</div>}
          </div>
        )}
        <DialogFooter className="sm:justify-start gap-2">
          {!done && (
            <Button disabled={!confirmed || busy} onClick={() => void run()} data-testid="release-submit" className="bg-red-600 hover:bg-red-700 text-white">
              {busy ? 'מבטל…' : 'בטל הפקה'}
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)} data-testid="release-close">{done ? 'סגור' : 'ביטול'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
