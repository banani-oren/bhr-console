// Repair 62 — the small editors of /cashflow: "עדכן יתרת בנק", the expense dialog (add / edit / duplicate) and the
// settings popover. All amounts are parsed to integer agorot without floating point (parseShekelsToAgorot).
import { useState } from 'react'
import { Settings2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { DateInput } from '@/components/ui/date-input'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import {
  CATEGORIES, CATEGORY_LABEL, FREQUENCIES, FREQUENCY_LABEL, agorotToInput, fmtAg, parseShekelsToAgorot,
  type CfBalance, type CfCategory, type CfExpense, type CfFrequency, type CfSettings,
} from '@/lib/cashflow'
import { TAG_LABEL } from '@/lib/cashflowPlan'
import { addBalance, cfErrorText, saveExpense, updateSettings, type CfSettingsRow, type ExpenseDraft } from '@/lib/cashflowData'

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

// ── bank balance ────────────────────────────────────────────────────────────
export function BankBalanceDialog({ open, onOpenChange, today, history, onSaved }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  today: string
  history: CfBalance[]
  onSaved: () => void
}) {
  const [asOf, setAsOf] = useState(today)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) { setWasOpen(open); if (open) { setAsOf(today); setAmount(''); setNote(''); setErr(null) } }

  const save = async () => {
    const ag = parseShekelsToAgorot(amount, true)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return setErr('יש לבחור תאריך')
    if (asOf > today) return setErr('לא ניתן להזין יתרה לתאריך עתידי')
    if (ag == null) return setErr('סכום לא תקין — מספר בשקלים, עד שתי ספרות אחרי הנקודה (מינוס ליתרת חובה)')
    setBusy(true); setErr(null)
    try { await addBalance(asOf, ag, note); onSaved(); onOpenChange(false) } catch (e) { setErr(cfErrorText(e)) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="sm:max-w-md" data-testid="bank-balance-dialog">
        <DialogHeader>
          <DialogTitle>עדכון יתרת בנק</DialogTitle>
          <DialogDescription>היתרה בחשבון העסק לפי האפליקציה של הבנק. התחזית מתחילה מהעדכון האחרון.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label htmlFor="bb-date">תאריך</Label>
            <DateInput id="bb-date" value={asOf} max={today} onChange={(e) => setAsOf(e.target.value)} data-testid="bb-date" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="bb-amount">יתרה (₪)</Label>
            <Input id="bb-amount" inputMode="decimal" dir="ltr" className="text-left" placeholder="0" value={amount}
              onChange={(e) => setAmount(e.target.value)} data-testid="bb-amount" />
            <p className="text-[11px] text-muted-foreground">יתרת חובה (מינוס) — עם סימן מינוס, למשל ‎-12,500</p>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="bb-note">הערה</Label>
            <Input id="bb-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} data-testid="bb-note" />
          </div>
          {err && <p className="text-sm text-destructive" role="alert" data-testid="bb-error">{err}</p>}
          {history.length > 0 && (
            <div className="rounded-md border bg-muted/30 p-2">
              <p className="mb-1 text-xs font-semibold text-muted-foreground">עדכונים אחרונים</p>
              <ul className="space-y-0.5 text-xs" data-testid="bb-history">
                {history.slice(0, 5).map((b) => (
                  <li key={b.id} className="flex justify-between gap-2">
                    <span dir="ltr">{dmy(b.as_of)}</span>
                    <span className="truncate text-muted-foreground">{b.note ?? ''}</span>
                    <span dir="ltr" className={Number(b.amount_agorot) < 0 ? 'tabular-nums text-red-600' : 'tabular-nums'}>{fmtAg(Number(b.amount_agorot))}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>ביטול</Button>
          <Button onClick={() => void save()} disabled={busy} data-testid="bb-save">{busy ? 'שומר…' : 'שמור יתרה'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── expense ─────────────────────────────────────────────────────────────────
export type ExpenseDialogMode = { kind: 'new' } | { kind: 'edit'; expense: CfExpense } | { kind: 'duplicate'; expense: CfExpense }

type Form = {
  name: string; category: CfCategory; amount: string; includes_vat: boolean; frequency: CfFrequency; day: string
  start: string; end: string; count: string; note: string; active: boolean
  /** Repair 63: optional tag ('' = none) */
  tag: string
}
const formOf = (mode: ExpenseDialogMode, todayYm: string): Form => {
  if (mode.kind === 'new') {
    return { name: '', category: 'business_fixed', amount: '', includes_vat: false, frequency: 'monthly', day: '1', start: todayYm, end: '', count: '', note: '', active: true, tag: '' }
  }
  const e = mode.expense
  return {
    name: mode.kind === 'duplicate' ? `${e.name} (עותק)` : e.name, category: e.category, amount: agorotToInput(Number(e.amount_agorot)),
    includes_vat: e.includes_vat, frequency: e.frequency, day: String(e.day_of_month), start: e.start_month.slice(0, 7),
    end: e.end_month ? e.end_month.slice(0, 7) : '', count: e.installments_count ? String(e.installments_count) : '', note: e.review_note ?? '',
    active: mode.kind === 'duplicate' ? true : e.active, tag: e.tag ?? '',
  }
}

export function ExpenseDialog({ mode, onClose, todayYm, onSaved }: {
  mode: ExpenseDialogMode | null
  onClose: () => void
  todayYm: string
  onSaved: () => void
}) {
  const [form, setForm] = useState<Form>(() => formOf({ kind: 'new' }, todayYm))
  const [lastMode, setLastMode] = useState<ExpenseDialogMode | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (mode !== lastMode) { setLastMode(mode); if (mode) { setForm(formOf(mode, todayYm)); setErr(null) } }
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }))

  const save = async () => {
    if (!mode) return
    const amount = parseShekelsToAgorot(form.amount)
    const day = Number(form.day)
    const count = form.frequency === 'installments' ? Number(form.count) : null
    if (!form.name.trim()) return setErr('יש להזין שם')
    if (amount == null) return setErr('סכום לא תקין — מספר בשקלים, עד שתי ספרות אחרי הנקודה')
    if (!Number.isInteger(day) || day < 1 || day > 31) return setErr('יום בחודש: 1 עד 31')
    if (!/^\d{4}-\d{2}$/.test(form.start)) return setErr('יש לבחור חודש התחלה')
    if (form.end && !/^\d{4}-\d{2}$/.test(form.end)) return setErr('חודש סיום לא תקין')
    if (form.end && form.end < form.start) return setErr('חודש הסיום לפני חודש ההתחלה')
    if (form.frequency === 'installments' && (!Number.isInteger(count) || count! < 1 || count! > 120)) return setErr('מספר תשלומים: 1 עד 120')
    const draft: ExpenseDraft = {
      name: form.name, category: form.category, amount_agorot: amount, includes_vat: form.includes_vat, frequency: form.frequency,
      day_of_month: day, start_month: `${form.start}-01`, end_month: form.end ? `${form.end}-01` : null,
      installments_count: count, review_note: form.note || null, active: form.active, tag: form.tag || null,
    }
    setBusy(true); setErr(null)
    try { await saveExpense(mode.kind === 'edit' ? mode.expense.id : null, draft); onSaved(); onClose() } catch (e) { setErr(cfErrorText(e)) } finally { setBusy(false) }
  }

  const title = mode?.kind === 'edit' ? 'עריכת הוצאה' : mode?.kind === 'duplicate' ? 'שכפול הוצאה' : 'הוצאה חדשה'
  return (
    <Dialog open={!!mode} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-lg" data-testid="expense-dialog">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2 grid gap-1">
            <Label htmlFor="ex-name">שם</Label>
            <Input id="ex-name" value={form.name} maxLength={120} onChange={(e) => set('name', e.target.value)} data-testid="ex-name" />
          </div>
          <div className="grid gap-1">
            <Label>קטגוריה</Label>
            <Select value={form.category} onValueChange={(v) => set('category', (v ?? 'business_fixed') as CfCategory)}>
              <SelectTrigger className="w-full" data-testid="ex-category"><span className="truncate text-sm">{CATEGORY_LABEL[form.category]}</span></SelectTrigger>
              <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{CATEGORY_LABEL[c]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="ex-amount">{form.frequency === 'installments' ? 'סכום כולל (₪)' : 'סכום לחיוב (₪)'}</Label>
            <Input id="ex-amount" inputMode="decimal" dir="ltr" className="text-left" value={form.amount} onChange={(e) => set('amount', e.target.value)} data-testid="ex-amount" />
          </div>
          <div className="grid gap-1">
            <Label>תדירות</Label>
            <Select value={form.frequency} onValueChange={(v) => set('frequency', (v ?? 'monthly') as CfFrequency)}>
              <SelectTrigger className="w-full" data-testid="ex-frequency"><span className="truncate text-sm">{FREQUENCY_LABEL[form.frequency]}</span></SelectTrigger>
              <SelectContent>{FREQUENCIES.map((f) => <SelectItem key={f} value={f}>{FREQUENCY_LABEL[f]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {form.frequency === 'installments' ? (
            <div className="grid gap-1">
              <Label htmlFor="ex-count">מספר תשלומים</Label>
              <Input id="ex-count" inputMode="numeric" dir="ltr" className="text-left" value={form.count} onChange={(e) => set('count', e.target.value)} data-testid="ex-count" />
            </div>
          ) : <div />}
          <div className="grid gap-1">
            <Label htmlFor="ex-day">יום בחודש</Label>
            <Input id="ex-day" inputMode="numeric" dir="ltr" className="text-left" value={form.day} onChange={(e) => set('day', e.target.value)} data-testid="ex-day" />
            <p className="text-[11px] text-muted-foreground">יום שאינו קיים בחודש (למשל 31) יחויב ביום האחרון</p>
          </div>
          <div className="flex items-center gap-2 self-start pt-6">
            <Checkbox id="ex-vat" checked={form.includes_vat} onCheckedChange={(v) => set('includes_vat', v === true)} data-testid="ex-vat" />
            <Label htmlFor="ex-vat" className="text-sm">כולל מע״מ (חשבונית מס ישראלית — מקוזז)</Label>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="ex-start">חודש התחלה</Label>
            <Input id="ex-start" type="month" dir="ltr" className="text-left" value={form.start} onChange={(e) => set('start', e.target.value)} data-testid="ex-start" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="ex-end">חודש סיום (רשות)</Label>
            <Input id="ex-end" type="month" dir="ltr" className="text-left" value={form.end} onChange={(e) => set('end', e.target.value)} data-testid="ex-end" />
          </div>
          <div className="col-span-2 grid gap-1">
            <Label htmlFor="ex-note">הערה לבדיקה (מסמן ״לבדיקה״)</Label>
            <Textarea id="ex-note" rows={2} maxLength={500} value={form.note} onChange={(e) => set('note', e.target.value)} data-testid="ex-note" />
          </div>
          <div className="col-span-2 grid gap-1">
            <Label>תגית (רשות — לזיהוי כלים כפולים)</Label>
            <Select value={form.tag || 'none'} onValueChange={(v) => set('tag', !v || v === 'none' ? '' : String(v))}>
              <SelectTrigger className="w-full" data-testid="ex-tag"><span className="truncate text-sm">{form.tag ? (TAG_LABEL[form.tag] ?? form.tag) : 'ללא'}</span></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">ללא</SelectItem>
                {Object.entries(TAG_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2 flex items-center gap-2">
            <Switch checked={form.active} onCheckedChange={(v) => set('active', v)} data-testid="ex-active" />
            <span className="text-sm">{form.active ? 'פעילה' : 'לא פעילה'}</span>
          </div>
        </div>
        {err && <p className="text-sm text-destructive" role="alert" data-testid="ex-error">{err}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>ביטול</Button>
          <Button onClick={() => void save()} disabled={busy} data-testid="ex-save">{busy ? 'שומר…' : 'שמור'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── settings ────────────────────────────────────────────────────────────────
const pct = (bp: number) => agorotToInput(bp) // basis points → "18" / "11.5"
/** Repair 77: `link` = a small link-style trigger ("שנה אחוזים" next to the computed tax rows); the popover is the same. */
export function CashflowSettingsPopover({ settings, onSaved, link }: { settings: CfSettingsRow; onSaved: () => void; link?: { label: string; testid: string } }) {
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ vat: '', adv: '', tax: '', sal: '' })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const onOpenChange = (o: boolean) => {
    setOpen(o)
    if (o) { setF({ vat: pct(settings.vat_rate_bp), adv: pct(settings.advance_tax_rate_bp), tax: String(settings.tax_payment_day), sal: String(settings.salary_payment_day) }); setErr(null) }
  }
  const save = async () => {
    const vat = parseShekelsToAgorot(f.vat), adv = parseShekelsToAgorot(f.adv)
    const tax = Number(f.tax), sal = Number(f.sal)
    if (vat == null || vat > 10000 || adv == null || adv > 10000) return setErr('אחוז לא תקין (0–100, עד שתי ספרות אחרי הנקודה)')
    if (![tax, sal].every((d) => Number.isInteger(d) && d >= 1 && d <= 31)) return setErr('יום בחודש: 1 עד 31')
    const patch: Partial<CfSettings> = { vat_rate_bp: vat, advance_tax_rate_bp: adv, tax_payment_day: tax, salary_payment_day: sal }
    setBusy(true); setErr(null)
    try { await updateSettings(settings.id, patch); onSaved(); setOpen(false) } catch (e) { setErr(cfErrorText(e)) } finally { setBusy(false) }
  }
  const field = (k: keyof typeof f, label: string, suffix: string) => (
    <label className="grid grid-cols-[1fr_5rem_1.5rem] items-center gap-2 text-sm">
      <span>{label}</span>
      <Input value={f[k]} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} inputMode="decimal" dir="ltr" className="h-8 text-left" data-testid={`cfs-${k}`} />
      <span className="text-muted-foreground">{suffix}</span>
    </label>
  )
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {link ? (
        <PopoverTrigger className="inline-flex items-center gap-1 text-xs text-purple-700 underline-offset-2 hover:underline cursor-pointer" data-testid={link.testid}>
          <Settings2 className="size-3.5" /> {link.label}
        </PopoverTrigger>
      ) : (
        <PopoverTrigger className="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm hover:bg-muted cursor-pointer" data-testid="cf-settings-btn">
          <Settings2 className="size-4" /> הגדרות
        </PopoverTrigger>
      )}
      <PopoverContent align="end" className="w-80" dir="rtl">
        <div className="grid gap-2" data-testid="cf-settings">
          <p className="font-semibold">הגדרות תזרים</p>
          {field('vat', 'מע״מ', '%')}
          {field('adv', 'מקדמות מס הכנסה (מהמחזור לפני מע״מ)', '%')}
          {field('tax', 'יום תשלום מע״מ ומקדמות', '')}
          {field('sal', 'יום תשלום משכורת (ובונוסים)', '')}
          {err && <p className="text-xs text-destructive" role="alert">{err}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={() => setOpen(false)} disabled={busy}>ביטול</Button>
            <Button size="sm" onClick={() => void save()} disabled={busy} data-testid="cfs-save">{busy ? 'שומר…' : 'שמור'}</Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
