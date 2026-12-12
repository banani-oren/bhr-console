// Repair 72 — "הערה שלי" in the row panel of התאמת הוצאות: Oren writes a note (this row / every charge of the supplier),
// "בדוק" sends it to recon-note-check (Claude routes it to one intent; the console verifies it against its own sources),
// the answer + the evidence + exactly what was searched appear here, and "אשר והחל" executes the verified plan — only on his click.
// Notes are kept forever (newest first), editable (an edit resets the check), audited.
import { useState } from 'react'
import { Check, Loader2, Pencil, Search, StickyNote, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { NOTE_MAX, NOTE_STATUS_LABEL, shekel, dmy, type CheckResult } from '@/lib/noteChecks'
import type { ReconNote } from '@/lib/expenseReconData'

const stamp = (ts: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]))
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}
const TONE: Record<string, string> = {
  confirmed: 'border-green-300 bg-green-50 text-green-900', refuted: 'border-red-300 bg-red-50 text-red-900', unclear: 'border-amber-300 bg-amber-50 text-amber-900',
  unknown: 'border-slate-300 bg-slate-50 text-slate-800', error: 'border-red-300 bg-red-50 text-red-900', applied: 'border-green-300 bg-green-50 text-green-900',
}
const CHIP: Record<string, string> = {
  new: 'bg-slate-100 text-slate-700', checking: 'bg-sky-100 text-sky-800', confirmed: 'bg-green-100 text-green-800', refuted: 'bg-red-100 text-red-800',
  unclear: 'bg-amber-100 text-amber-800', unknown: 'bg-slate-100 text-slate-700', error: 'bg-red-100 text-red-800', applied: 'bg-green-100 text-green-800',
}
export const noteFailed = (n: ReconNote) => n.status === 'refuted' || n.status === 'unknown' || n.status === 'error'

function applyLabel(r: CheckResult): string {
  const a = r.apply
  if (!a) return ''
  if (a.kind === 'cover') return `אשר והחל — ${a.movementIds.length} חיובים מכוסים בחשבונית ${a.docNumber ?? ''}`.trim()
  if (a.kind === 'decision') return `אשר והחל — ${a.decision === 'private' ? 'פרטי' : 'לא דורש חשבונית'}${a.movementIds.length > 1 ? ` (${a.movementIds.length} חיובים)` : ''}`
  return 'אשר והחל — התאם את המסמך'
}

export function NoteIcon({ count, failed }: { count: number; failed: boolean }) {
  if (!count) return null
  return <span title={`${count} הערות${failed ? ' · בדיקה נכשלה' : ''}`} aria-label="יש הערה" data-testid="recon-note-icon"
    className={cn('ms-1 inline-flex items-center gap-0.5 align-middle text-[11px]', failed ? 'text-red-700' : 'text-amber-700')}><StickyNote className="size-3.5" />{count > 1 ? count : ''}</span>
}

export default function ReconNotes({ notes, supplierLabel, busy, onAdd, onEdit, onCheck, onApply }: {
  notes: ReconNote[]
  supplierLabel: string
  busy: string | null
  onAdd: (text: string, scope: 'row' | 'supplier') => Promise<string | null>
  onEdit: (id: string, text: string) => Promise<void>
  onCheck: (id: string) => Promise<void>
  onApply: (note: ReconNote, pickExpenseId?: string) => Promise<void>
}) {
  const [text, setText] = useState('')
  const [scope, setScope] = useState<'row' | 'supplier'>('row')
  const [editing, setEditing] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [pick, setPick] = useState<Record<string, string>>({})
  const anyBusy = busy != null
  const add = async (check: boolean) => {
    const t = text.trim()
    if (!t) return
    const id = await onAdd(t, scope)
    if (!id) return
    setText('')
    if (check) await onCheck(id)
  }
  return (
    <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50/40 p-2" data-testid="recon-notes" dir="rtl">
      <p className="flex items-center gap-1 text-xs font-semibold text-amber-900"><StickyNote className="size-3.5" /> הערה שלי</p>
      {/* new note */}
      <div className="space-y-1.5" data-testid="recon-note-new">
        <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, NOTE_MAX))} rows={2} maxLength={NOTE_MAX}
          placeholder='למשל: "יש חשבונית מס אחת על כל התשלומים לספק הזה" / "זה פרטי" / "החשבונית במייל מהספק"'
          aria-label="הערה שלי" className="w-full resize-y rounded-md border bg-background p-2 text-sm" data-testid="recon-note-input" />
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-md border text-xs" role="radiogroup" aria-label="היקף ההערה" data-testid="recon-note-scope">
            <button type="button" role="radio" aria-checked={scope === 'row'} onClick={() => setScope('row')} data-testid="recon-note-scope-row"
              className={cn('cursor-pointer px-2 py-1', scope === 'row' ? 'bg-amber-200 font-medium text-amber-950' : 'bg-background')}>רק לשורה הזו</button>
            <button type="button" role="radio" aria-checked={scope === 'supplier'} onClick={() => setScope('supplier')} data-testid="recon-note-scope-supplier"
              className={cn('cursor-pointer border-s px-2 py-1', scope === 'supplier' ? 'bg-amber-200 font-medium text-amber-950' : 'bg-background')}>לכל החיובים של {supplierLabel}</button>
          </div>
          <span className="text-[11px] text-muted-foreground tabular-nums">{text.length}/{NOTE_MAX}</span>
          <Button size="xs" disabled={anyBusy || !text.trim()} onClick={() => void add(true)} data-testid="recon-note-save-check">
            {busy === 'note-add' || (busy ?? '').startsWith('note-check:') ? <Loader2 className="size-3 animate-spin" /> : <Search className="size-3" />} בדוק
          </Button>
          <Button size="xs" variant="outline" disabled={anyBusy || !text.trim()} onClick={() => void add(false)} data-testid="recon-note-save">
            <Check className="size-3" /> שמור בלי לבדוק
          </Button>
        </div>
      </div>
      {/* history, newest first */}
      {notes.length === 0 && <p className="text-[11px] text-muted-foreground" data-testid="recon-notes-empty">אין עדיין הערות לשורה הזו</p>}
      {notes.map((n) => {
        const r = n.last_check_result
        const checking = busy === `note-check:${n.id}`
        return (
          <div key={n.id} className="space-y-1.5 rounded border bg-background p-2" data-testid="recon-note" data-status={n.status} data-id={n.id}>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              <span>{stamp(n.created_at)}</span>
              <span className="rounded bg-muted px-1">{n.scope === 'supplier' ? `לכל החיובים של ${supplierLabel}` : 'לשורה הזו'}</span>
              <span className={cn('rounded px-1.5 py-0.5', CHIP[n.status])} data-testid="recon-note-status">{NOTE_STATUS_LABEL[n.status] ?? n.status}</span>
              {n.checked_at && <span>נבדק {stamp(n.checked_at)}</span>}
            </div>
            {editing === n.id ? (
              <div className="space-y-1">
                <textarea value={editText} onChange={(e) => setEditText(e.target.value.slice(0, NOTE_MAX))} rows={2} maxLength={NOTE_MAX} aria-label="עריכת הערה"
                  className="w-full rounded-md border bg-background p-2 text-sm" data-testid="recon-note-edit-input" />
                <div className="flex gap-1">
                  <Button size="xs" disabled={anyBusy || !editText.trim()} onClick={() => void onEdit(n.id, editText).then(() => setEditing(null))} data-testid="recon-note-edit-save"><Check className="size-3" /> שמור</Button>
                  <Button size="xs" variant="ghost" onClick={() => setEditing(null)}><X className="size-3" /> ביטול</Button>
                </div>
                <p className="text-[11px] text-muted-foreground">שינוי הטקסט מאפס את הבדיקה — יש ללחוץ "בדוק" שוב</p>
              </div>
            ) : (
              <p className="whitespace-pre-wrap break-words text-sm" data-testid="recon-note-text">{n.text}</p>
            )}
            {/* the check result, above the buttons */}
            {r && n.status !== 'new' && n.status !== 'checking' && (
              <div className={cn('space-y-1 rounded border p-2 text-sm', TONE[n.status] ?? TONE.unknown)} data-testid="recon-note-result" data-verdict={r.verdict}>
                <p className="font-medium" data-testid="recon-note-answer">{r.answer}</p>
                {r.cover && (
                  <p className="text-xs tabular-nums" data-testid="recon-note-cover">מסמך {r.cover.docNumber} · {dmy(r.cover.docDate)} · {shekel(r.cover.total)} · שולם {shekel(r.cover.paid)} · נותר {shekel(r.cover.remaining)}</p>
                )}
                {r.lines.length > 0 && <ul className="list-inside list-disc text-xs" data-testid="recon-note-lines">{r.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
                <p className="text-[11px] opacity-80" data-testid="recon-note-searched">{r.searched}</p>
              </div>
            )}
            {n.status === 'error' && !r && <p className="text-xs text-red-700" data-testid="recon-note-error">הבדיקה נכשלה — נסה שוב</p>}
            {/* actions */}
            <div className="flex flex-wrap items-center gap-1">
              {n.status !== 'applied' && <>
                <Button size="xs" variant="outline" disabled={anyBusy} onClick={() => void onCheck(n.id)} data-testid="recon-note-check">
                  {checking ? <Loader2 className="size-3 animate-spin" /> : <Search className="size-3" />} {checking ? 'בודק…' : 'בדוק'}
                </Button>
                {editing !== n.id && <Button size="xs" variant="ghost" disabled={anyBusy} onClick={() => { setEditing(n.id); setEditText(n.text) }} data-testid="recon-note-edit"><Pencil className="size-3" /> ערוך</Button>}
              </>}
              {r?.apply?.kind === 'match' && n.status === 'confirmed' && r.apply.candidates.length > 1 && (
                <select value={pick[n.id] ?? r.apply.candidates[0].expenseId} onChange={(e) => setPick((p) => ({ ...p, [n.id]: e.target.value }))} aria-label="בחר מסמך"
                  className="h-7 rounded-md border bg-background px-1 text-xs" data-testid="recon-note-pick">
                  {r.apply.candidates.map((c) => <option key={c.expenseId} value={c.expenseId}>{c.supplier} · {c.docNumber ?? '—'} · {dmy(c.docDate)} · {shekel(c.amount)}</option>)}
                </select>
              )}
              {r?.apply && n.status !== 'applied' && (n.status === 'confirmed' || n.status === 'unclear') && (
                <Button size="xs" disabled={anyBusy} onClick={() => void onApply(n, pick[n.id])} data-testid="recon-note-apply">
                  {busy === `note-apply:${n.id}` ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />} {applyLabel(r)}
                </Button>
              )}
              {n.status === 'applied' && <span className="text-xs text-green-800" data-testid="recon-note-applied">הוחל {n.applied_at ? stamp(n.applied_at) : ''}</span>}
            </div>
          </div>
        )
      })}
    </div>
  )
}
