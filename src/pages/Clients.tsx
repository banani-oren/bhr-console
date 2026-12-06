import { useState, useRef, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import * as XLSX from 'xlsx'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { parsePaymentTermSpec } from '@/lib/billingEvents'
import type { Client, PaymentSplit } from '@/lib/types'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { agreementTypeLabel } from '@/lib/clients'
import { Card } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { Separator } from '@/components/ui/separator'
import LabeledToggle from '@/components/LabeledToggle'
import { Plus, Upload, Search, Pencil, Trash2, X, Check } from 'lucide-react'
import AgreementUploader from '@/components/AgreementUploader'
import AdvanceEditor from '@/components/AdvanceEditor'
import PaperlessLinkSection from '@/components/PaperlessLinkSection'
import { useAuth } from '@/lib/auth'
import { useSafeMutation } from '@/hooks/useSafeMutation'
import {
  SortableHead,
  toggleSortKey,
  compareBySort,
  type SortState,
} from '@/components/SortableHead'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type ClientForm = {
  name: string
  company_id: string
  group_name: string
  address: string
  contact_name: string
  phone: string
  email: string
  status: string
  notes: string
  // Contract
  commission_percent: string
  warranty_days: string
  payment_terms: string
  payment_split_json: PaymentSplit[]
  advance_type: 'fixed' | 'percent' | ''
  advance_amount: string
  // Hours
  hourly_rate: string
  time_log_enabled: boolean
  time_log_permissions: string[]
  // Repair 43 — Paperless link; written to the DB only when paperless_dirty (the user changed it in this dialog)
  paperless_client_id: string | null
  paperless_client_name: string | null
  paperless_link_source: string | null
  paperless_dirty: boolean
}

const emptyForm: ClientForm = {
  name: '',
  company_id: '',
  group_name: '',
  address: '',
  contact_name: '',
  phone: '',
  email: '',
  status: 'פעיל',
  notes: '',
  commission_percent: '',
  warranty_days: '',
  payment_terms: '',
  payment_split_json: [],
  advance_type: '',
  advance_amount: '',
  hourly_rate: '',
  time_log_enabled: false,
  time_log_permissions: [],
  paperless_client_id: null,
  paperless_client_name: null,
  paperless_link_source: null,
  paperless_dirty: false,
}

function clientToForm(c: Client): ClientForm {
  return {
    name: c.name,
    company_id: c.company_id ?? '',
    group_name: c.group_name ?? '',
    address: c.address ?? '',
    contact_name: c.contact_name ?? '',
    phone: c.phone ?? '',
    email: c.email ?? '',
    status: c.status ?? 'פעיל',
    notes: c.notes ?? '',
    commission_percent: c.commission_percent != null ? String(c.commission_percent) : '',
    warranty_days: c.warranty_days != null ? String(c.warranty_days) : '',
    payment_terms: c.payment_terms ?? '',
    payment_split_json: Array.isArray(c.payment_split_json) ? c.payment_split_json : [],
    advance_type: c.advance_type ?? '',
    advance_amount: c.advance_amount != null ? String(c.advance_amount) : '',
    hourly_rate: c.hourly_rate != null ? String(c.hourly_rate) : '',
    time_log_enabled: c.time_log_enabled ?? false,
    time_log_permissions: [],
    paperless_client_id: c.paperless_client_id ?? null,
    paperless_client_name: c.paperless_client_name ?? null,
    paperless_link_source: c.paperless_link_source ?? null,
    paperless_dirty: false,
  }
}

function formToPayload(form: ClientForm) {
  return {
    name: form.name,
    company_id: form.company_id || null,
    group_name: form.group_name || null,
    address: form.address || null,
    contact_name: form.contact_name || null,
    phone: form.phone || null,
    email: form.email || null,
    status: form.status || 'פעיל',
    notes: form.notes || null,
    commission_percent: form.commission_percent ? Number(form.commission_percent) : null,
    warranty_days: form.warranty_days ? Number(form.warranty_days) : null,
    payment_terms: form.payment_terms || null,
    payment_split_json: form.payment_split_json ?? [],
    advance_type: form.advance_type || null,
    advance_amount: form.advance_amount ? Number(form.advance_amount) : null,
    hourly_rate: form.hourly_rate ? Number(form.hourly_rate) : null,
    time_log_enabled: form.time_log_enabled,
    // Repair 43: the four paperless_* columns are sent ONLY when the user changed the link in this dialog,
    // so an ordinary edit (or a stale form) can never overwrite or null an existing link.
    ...(form.paperless_dirty
      ? {
          paperless_client_id: form.paperless_client_id,
          paperless_client_name: form.paperless_client_id ? form.paperless_client_name : null,
          paperless_linked_at: form.paperless_client_id ? new Date().toISOString() : null,
          paperless_link_source: form.paperless_client_id ? ('manual' as const) : null,
        }
      : {}),
  }
}

function statusLabel(s: string) {
  return s === 'פעיל' || s === 'active' ? 'פעיל' : 'לא פעיל'
}

// ---------------------------------------------------------------------------
// PaymentSplitEditor — list of {percent, days} rows + sum indicator + presets
// ---------------------------------------------------------------------------
function PaymentSplitEditor({
  value,
  onChange,
}: {
  value: PaymentSplit[]
  onChange: (v: PaymentSplit[]) => void
}) {
  const total = value.reduce((s, r) => s + (Number(r.percent) || 0), 0)
  const sumOk = total === 100

  const updateRow = (idx: number, patch: Partial<PaymentSplit>) => {
    const next = value.map((r, i) => (i === idx ? { ...r, ...patch } : r))
    onChange(next)
  }
  const removeRow = (idx: number) => {
    onChange(value.filter((_, i) => i !== idx))
  }
  const addRow = () => {
    onChange([...value, { percent: 0, days: 0 }])
  }

  return (
    <div className="space-y-2 rounded border border-purple-100 bg-purple-50/40 p-3">
      {value.length === 0 ? (
        <p className="text-xs text-muted-foreground">לא הוגדר פיצול תשלום</p>
      ) : (
        <div className="space-y-2">
          {value.map((row, idx) => (
            <div key={idx} className="flex items-center gap-2 flex-wrap">
              <Input
                type="number"
                dir="ltr"
                className="w-20"
                value={row.percent}
                onChange={(e) => {
                  const raw = e.target.value === '' ? 0 : Number(e.target.value)
                  const clamped = Math.max(0, Math.min(100, raw))
                  updateRow(idx, { percent: clamped })
                }}
              />
              <span className="text-sm">%</span>
              <span className="text-sm text-muted-foreground">·</span>
              <Input
                type="number"
                dir="ltr"
                className="w-24"
                value={row.days}
                onChange={(e) => {
                  const raw = e.target.value === '' ? 0 : Number(e.target.value)
                  updateRow(idx, { days: Math.max(0, raw) })
                }}
              />
              <span className="text-sm">ימים מהמשמה</span>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => removeRow(idx)}
                title="הסר שורה"
                className="text-destructive hover:text-destructive ms-auto"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
        <div className="flex gap-2 flex-wrap">
          <Button type="button" size="sm" variant="outline" onClick={addRow}>
            הוסף פיצול +
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChange([{ percent: 100, days: 0 }])}
            className="text-purple-700"
          >
            100% ביום אחד
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() =>
              onChange([
                { percent: 30, days: 0 },
                { percent: 70, days: 90 },
              ])
            }
            className="text-purple-700"
          >
            30%+70% (90 יום)
          </Button>
        </div>
        {value.length > 0 && (
          <span
            className={`text-sm font-medium ${sumOk ? 'text-green-600' : 'text-red-600'}`}
          >
            סה״כ: {total}%
          </span>
        )}
      </div>
    </div>
  )
}

// AdvanceEditor moved to src/components/AdvanceEditor.tsx

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function Clients() {
  const queryClient = useQueryClient()
  const { profile } = useAuth()
  // Repair 43: the פייפרלס column + dialog section are for admin / administration only.
  const showPaperless = profile?.role === 'admin' || profile?.role === 'administration'

  // Repair 49: ?q=<name> pre-fills the search (the dashboard's client links).
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '')
  // Repair 35: the status filter lives in the URL (?status=active|inactive); default = all.
  const [searchParams, setSearchParams] = useSearchParams()
  const filterStatus = ((s) => (s === 'active' || s === 'inactive' ? s : 'all'))(searchParams.get('status'))
  const setFilterStatus = (v: string) =>
    setSearchParams((p) => { const n = new URLSearchParams(p); if (v === 'all') n.delete('status'); else n.set('status', v); return n }, { replace: true })
  const [togglingIds, setTogglingIds] = useState<Set<string>>(new Set())
  const [toggleError, setToggleError] = useState<string | null>(null)
  const [filterGroup, setFilterGroup] = useState('all')
  const [sort, setSort] = useState<SortState>({ key: 'name', dir: 'asc' })
  const toggleSort = (key: string) => setSort((prev) => toggleSortKey(prev, key))

  const { data: clients = [], isLoading } = useQuery<Client[]>({
    queryKey: ['clients'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clients')
        .select('*')
        .order('name', { ascending: true })
      if (error) throw error
      return data as Client[]
    },
  })

  // Time-log eligible profiles — Phase B includes admins too (admin is also
  // an employee).
  // Repair 54 (D3): the list shows ACTIVE employees; an inactive one appears only while still checked
  // (labelled "(לא פעיל)") so an existing permission is never silently dropped.
  const { data: eligibleProfiles = [] } = useQuery<{ id: string; full_name: string; role: string; status: string }[]>({
    queryKey: ['eligible-profiles'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, role, status')
        .in('role', ['admin', 'administration', 'recruiter'])
        .order('full_name', { ascending: true })
      if (error) throw error
      return data as { id: string; full_name: string; role: string; status: string }[]
    },
  })

  // Filter client-side
  const filtered = useMemo(() => {
    return clients.filter((c) => {
      if (search && !c.name.toLowerCase().includes(search.toLowerCase())) return false
      if (filterStatus === 'active' && statusLabel(c.status) !== 'פעיל') return false
      if (filterStatus === 'inactive' && statusLabel(c.status) !== 'לא פעיל') return false
      if (filterGroup !== 'all' && c.group_name !== filterGroup) return false
      return true
    })
  }, [clients, search, filterStatus, filterGroup])

  const sorted = useMemo(() => {
    const arr = [...filtered]
    arr.sort((a, b) => compareBySort(a, b, sort, (c, key) => (c as Record<string, unknown>)[key]))
    return arr
  }, [filtered, sort])

  const groups = useMemo(
    () => [...new Set(clients.map((c) => c.group_name).filter(Boolean))].sort() as string[],
    [clients],
  )

  // ---- Card dialog state ----
  const [cardOpen, setCardOpen] = useState(false)
  const [editingClient, setEditingClient] = useState<Client | null>(null)
  const [form, setForm] = useState<ClientForm>(emptyForm)

  // ---- Delete dialog state ----
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null)

  // ---- Import dialog state ----
  type ImportNewRow = {
    name: string
    company_id: string | null
    address: string | null
    contact_name: string | null
    phone: string | null
    email: string | null
    hourly_rate: number | null
  }
  type ImportUpdateRow = {
    existing: Client
    updates: Partial<ImportNewRow>
    incoming: ImportNewRow
  }
  type ImportSkipRow = { rowIndex: number; reason: string }
  type ImportAnalysis = {
    newRows: ImportNewRow[]
    updateRows: ImportUpdateRow[]
    skippedRows: ImportSkipRow[]
    fileName: string
  }

  const [importOpen, setImportOpen] = useState(false)
  const [importAnalysis, setImportAnalysis] = useState<ImportAnalysis | null>(null)
  const [isImporting, setIsImporting] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [importSummary, setImportSummary] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  function setField<K extends keyof ClientForm>(key: K, value: ClientForm[K]) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  const saveMutation = useSafeMutation<
    { editing: Client | null; payload: ReturnType<typeof formToPayload>; permissionIds: string[]; timeLogEnabled: boolean },
    string
  >({
    timeoutMs: 10000,
    mutationFn: async ({ editing, payload, permissionIds, timeLogEnabled }, signal) => {
      let clientId = editing?.id ?? null
      if (editing) {
        const { error } = await supabase.from('clients').update(payload).eq('id', editing.id).abortSignal(signal)
        if (error) throw error
      } else {
        const { data, error } = await supabase.from('clients').insert(payload).select('id').abortSignal(signal).single()
        if (error) throw error
        clientId = (data as { id: string } | null)?.id ?? null
      }
      if (clientId) {
        await supabase.from('client_time_log_permissions').delete().eq('client_id', clientId).abortSignal(signal)
        if (timeLogEnabled && permissionIds.length > 0) {
          const rows = permissionIds.map((profile_id) => ({ client_id: clientId, profile_id }))
          const { error: pErr } = await supabase.from('client_time_log_permissions').insert(rows).abortSignal(signal)
          if (pErr) throw pErr
        }
      }
      return clientId ?? ''
    },
    invalidate: [['clients']],
    successHoldMs: 1500,
    onSuccess: () => {
      setTimeout(() => closeCard(), 1500)
    },
  })
  const saveStatus = saveMutation.saveStatus
  const saveError = saveMutation.errorMessage

  function openCreate() {
    setEditingClient(null)
    setForm(emptyForm)
    saveMutation.resetStatus()
    setCardOpen(true)
  }

  async function openEdit(client: Client) {
    setEditingClient(client)
    setForm(clientToForm(client))
    saveMutation.resetStatus()
    setCardOpen(true)
    // Load existing time-log permissions for this client.
    try {
      const { data, error } = await supabase
        .from('client_time_log_permissions')
        .select('profile_id')
        .eq('client_id', client.id)
      if (error) throw error
      setForm((f) => ({
        ...f,
        time_log_permissions: (data ?? []).map((r) => r.profile_id as string),
      }))
    } catch (err) {
      console.error('load permissions error:', err)
    }
  }

  function closeCard() {
    setCardOpen(false)
    setEditingClient(null)
    saveMutation.resetStatus()
  }

  async function handleSave() {
    if (!form.name.trim()) return
    await saveMutation.mutate({
      editing: editingClient,
      payload: formToPayload(form),
      permissionIds: form.time_log_permissions,
      timeLogEnabled: form.time_log_enabled,
    })
  }

  async function handleDelete() {
    if (!deleteTarget) return
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
    try {
      const { error } = await supabase.from('clients').delete().eq('id', deleteTarget.id).abortSignal(controller.signal)
      if (error) throw error
      queryClient.invalidateQueries({ queryKey: ['clients'] })
      setDeleteTarget(null)
    } catch (err) {
      console.error('Delete error:', err)
    } finally {
      clearTimeout(timeoutId)
    }
  }

  // ---- Import ----
  // Field labels for diff preview
  const FIELD_LABELS: Record<keyof ImportNewRow, string> = {
    name: 'שם',
    company_id: 'מספר עסק',
    address: 'כתובת',
    contact_name: 'איש קשר',
    phone: 'נייד',
    email: 'דואל',
    hourly_rate: 'תעריף שעת עבודה',
  }

  function normalizeHeader(h: string): string {
    return h.replace(/\s+/g, '').trim().toLowerCase()
  }

  function collapseWs(s: string): string {
    return s.trim().replace(/\s+/g, ' ')
  }

  function normName(s: string): string {
    return collapseWs(s).toLowerCase()
  }

  function normCompanyId(s: string): string {
    return s.replace(/\s+/g, '').toLowerCase()
  }

  function normPhone(raw: string): string | null {
    const trimmed = String(raw ?? '').trim()
    if (!trimmed) return null
    const startsWithZero = trimmed.startsWith('0')
    const digits = trimmed.replace(/\D/g, '')
    if (!digits) return null
    if (startsWithZero && !digits.startsWith('0')) return '0' + digits
    return digits
  }

  function parseFile(file: File) {
    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer)
        const workbook = XLSX.read(data, { type: 'array' })

        // Prefer 'רשימת לקוחות - קבועים' then 'פרטי לקוחות' then first sheet.
        const sheet =
          workbook.Sheets['רשימת לקוחות - קבועים'] ??
          workbook.Sheets['פרטי לקוחות'] ??
          workbook.Sheets[workbook.SheetNames[0]]
        const jsonRows = XLSX.utils.sheet_to_json(sheet, {
          defval: '',
          raw: false,
        }) as Record<string, unknown>[]

        // Build normalized-header lookup
        const keyMap = new Map<string, keyof ImportNewRow>()
        const HEADERS: Array<[string, keyof ImportNewRow]> = [
          ['שם העסק', 'name'],
          ['שם איש הקשר', 'contact_name'],
          ['דואל', 'email'],
          ['נייד', 'phone'],
          ['מספר עסק', 'company_id'],
          ['כתובת', 'address'],
          ['תעריף שעת עבודה', 'hourly_rate'],
        ]
        for (const [label, field] of HEADERS) {
          keyMap.set(normalizeHeader(label), field)
        }

        const readCell = (row: Record<string, unknown>, field: keyof ImportNewRow): string => {
          for (const [k, v] of Object.entries(row)) {
            const normK = normalizeHeader(k)
            if (keyMap.get(normK) === field) {
              return v == null ? '' : String(v)
            }
          }
          return ''
        }

        // Build lookup maps from current clients
        const byCompanyId = new Map<string, Client>()
        const byName = new Map<string, Client>()
        for (const c of clients) {
          if (c.company_id) {
            byCompanyId.set(normCompanyId(String(c.company_id)), c)
          }
          if (c.name) {
            byName.set(normName(c.name), c)
          }
        }

        const newRows: ImportNewRow[] = []
        const updateRows: ImportUpdateRow[] = []
        const skippedRows: ImportSkipRow[] = []
        const seenInFile = new Set<string>()

        jsonRows.forEach((row, idx) => {
          const rawName = readCell(row, 'name')
          const nameTrimmed = collapseWs(rawName)
          if (!nameTrimmed) {
            // Skip entirely empty rows silently; otherwise warn.
            const anyValue = Object.values(row).some((v) => v != null && String(v).trim() !== '')
            if (anyValue) {
              skippedRows.push({ rowIndex: idx + 2, reason: 'חסר שם עסק' })
            }
            return
          }

          const companyIdRaw = readCell(row, 'company_id')
          const companyId = companyIdRaw.replace(/\s+/g, '').trim() || null

          const emailRaw = readCell(row, 'email').trim()
          const email = emailRaw ? emailRaw.toLowerCase() : null

          const phone = normPhone(readCell(row, 'phone'))

          const contact = readCell(row, 'contact_name').trim() || null
          const address = readCell(row, 'address').trim() || null
          const hourlyRateRaw = readCell(row, 'hourly_rate').trim()
          const hourlyRate = hourlyRateRaw ? Number(hourlyRateRaw.replace(/[^0-9.]/g, '')) : null

          const incoming: ImportNewRow = {
            name: nameTrimmed,
            company_id: companyId,
            address,
            contact_name: contact,
            phone,
            email,
            hourly_rate: Number.isFinite(hourlyRate) ? hourlyRate : null,
          }

          // De-dup within the upload itself: pick the first occurrence only.
          const fileKey = companyId ? 'cid:' + normCompanyId(companyId) : 'nm:' + normName(nameTrimmed)
          if (seenInFile.has(fileKey)) {
            skippedRows.push({ rowIndex: idx + 2, reason: 'שורה כפולה בקובץ' })
            return
          }
          seenInFile.add(fileKey)

          // Match existing
          let existing: Client | undefined
          if (companyId) {
            existing = byCompanyId.get(normCompanyId(companyId))
          }
          if (!existing) {
            existing = byName.get(normName(nameTrimmed))
          }

          if (!existing) {
            newRows.push(incoming)
            return
          }

          // Build diff: only fields where Excel has a non-empty value and it differs from DB.
          const updates: Partial<ImportNewRow> = {}
          const fields: Array<keyof ImportNewRow> = [
            'name',
            'company_id',
            'address',
            'contact_name',
            'phone',
            'email',
            'hourly_rate',
          ]
          for (const field of fields) {
            const incomingVal = incoming[field]
            if (incomingVal == null || incomingVal === '') continue
            const dbVal = (existing as Record<string, unknown>)[field]
            const dbStr = dbVal == null ? '' : String(dbVal)
            if (dbStr !== String(incomingVal)) {
              (updates as Record<string, unknown>)[field] = incomingVal
            }
          }

          if (Object.keys(updates).length === 0) {
            // No-op update — surface it as "update" with empty diff so the user sees it's a match.
            updateRows.push({ existing, updates, incoming })
          } else {
            updateRows.push({ existing, updates, incoming })
          }
        })

        setImportAnalysis({
          newRows,
          updateRows,
          skippedRows,
          fileName: file.name,
        })
      } catch (err) {
        console.error('parseFile error', err)
        setImportAnalysis({
          newRows: [],
          updateRows: [],
          skippedRows: [{ rowIndex: 0, reason: 'כשלון בקריאת הקובץ' }],
          fileName: file.name,
        })
      }
    }
    reader.readAsArrayBuffer(file)
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) parseFile(file)
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) parseFile(file)
  }

  async function handleConfirmImport() {
    if (!importAnalysis) return
    setIsImporting(true)
    let inserted = 0
    let updated = 0
    let failed = 0
    try {
      // Insert new rows
      for (const row of importAnalysis.newRows) {
        const payload = {
          name: row.name,
          company_id: row.company_id,
          address: row.address,
          contact_name: row.contact_name,
          phone: row.phone,
          email: row.email,
          hourly_rate: row.hourly_rate,
          status: 'פעיל',
        }
        const ac = new AbortController()
        const t = setTimeout(() => ac.abort(new DOMException('timeout', 'AbortError')), 10000)
        let insErr: unknown = null
        try {
          const res = await supabase.from('clients').insert(payload).abortSignal(ac.signal)
          insErr = res.error
        } catch (e) { insErr = e } finally { clearTimeout(t) }
        if (insErr) {
          console.error('Import insert error:', insErr, payload)
          failed += 1
        } else {
          inserted += 1
        }
      }

      // Apply updates — only fields in `updates`; never touches agreement fields.
      for (const u of importAnalysis.updateRows) {
        if (Object.keys(u.updates).length === 0) continue
        const ac = new AbortController()
        const t = setTimeout(() => ac.abort(new DOMException('timeout', 'AbortError')), 10000)
        let updErr: unknown = null
        try {
          const res = await supabase.from('clients').update(u.updates).eq('id', u.existing.id).abortSignal(ac.signal)
          updErr = res.error
        } catch (e) { updErr = e } finally { clearTimeout(t) }
        if (updErr) {
          console.error('Import update error:', updErr, u)
          failed += 1
        } else {
          updated += 1
        }
      }

      await queryClient.invalidateQueries({ queryKey: ['clients'] })
      const skipped = importAnalysis.skippedRows.length
      const summary = `נוספו ${inserted} • עודכנו ${updated} • דולגו ${skipped}${failed ? ` • שגיאות: ${failed}` : ''}`
      setImportSummary(summary)
      setImportAnalysis(null)
      setImportOpen(false)
      setTimeout(() => setImportSummary(null), 5000)
    } catch (err) {
      console.error('Import error:', err)
    } finally {
      setIsImporting(false)
    }
  }

  function closeImportDialog() {
    setImportOpen(false)
    setImportAnalysis(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  // Repair 35: inline active/inactive toggle — optimistic, 10s abort, rollback + inline error on failure.
  async function toggleStatus(client: Client, nextActive: boolean) {
    const next = nextActive ? 'פעיל' : 'לא פעיל'
    const prev = client.status
    setToggleError(null)
    setTogglingIds((s) => new Set(s).add(client.id))
    const patch = (status: string) =>
      queryClient.setQueryData<Client[]>(['clients'], (old) => (old ?? []).map((x) => (x.id === client.id ? { ...x, status } : x)))
    patch(next)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'AbortError')), 10000)
    try {
      const { error } = await supabase.from('clients').update({ status: next }).eq('id', client.id).abortSignal(controller.signal)
      if (error) throw error
    } catch {
      patch(prev)
      setToggleError(`עדכון הסטטוס של ${client.name} נכשל — השינוי בוטל. נסה שנית.`)
    } finally {
      clearTimeout(timer)
      setTogglingIds((s) => { const n = new Set(s); n.delete(client.id); return n })
      void queryClient.invalidateQueries({ queryKey: ['clients'] })
    }
  }

  // ---- Render ----
  return (
    <div dir="rtl" className="p-6 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">לקוחות</h1>
        <div className="flex gap-2">
          <AgreementUploader clients={clients} />
          <Button variant="outline" onClick={() => setImportOpen(true)} className="flex items-center gap-2">
            <Upload className="h-4 w-4" />
            ייבוא מאקסל
          </Button>
          <Button onClick={openCreate} className="flex items-center gap-2 bg-purple-600 hover:bg-purple-700 text-white">
            <Plus className="h-4 w-4" />
            לקוח חדש
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex gap-3 flex-wrap items-end">
        <div className="relative max-w-xs flex-1">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input placeholder="חיפוש לפי שם..." value={search} onChange={(e) => setSearch(e.target.value)} className="pr-9" />
        </div>
        <div className="flex items-center gap-2" data-testid="clients-status-filter">
          <span className="text-sm text-muted-foreground whitespace-nowrap">סטטוס:</span>
          <Select value={filterStatus} onValueChange={(v) => setFilterStatus(v ?? 'all')}>
            <SelectTrigger className="w-32">
              <span className="text-sm truncate">{filterStatus === 'active' ? 'פעילים' : filterStatus === 'inactive' ? 'לא פעילים' : 'הכל'}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">הכל</SelectItem>
              <SelectItem value="active">פעילים</SelectItem>
              <SelectItem value="inactive">לא פעילים</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {groups.length > 0 && (
          <Select value={filterGroup} onValueChange={(v) => setFilterGroup(v ?? 'all')}>
            <SelectTrigger className="w-36">
              <span className="text-sm truncate">{filterGroup === 'all' ? 'כל הקבוצות' : filterGroup}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">כל הקבוצות</SelectItem>
              {groups.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      {toggleError && (
        <p className="text-sm text-destructive" role="alert" data-testid="clients-toggle-error">{toggleError}</p>
      )}

      {/* Table */}
      <Card className="[&_th]:whitespace-normal [&_th]:px-1 [&_td]:px-1 [&_td]:whitespace-normal">
        {isLoading ? (
          <div className="p-8 text-center text-muted-foreground">טוען...</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead col="name" label="שם לקוח" sort={sort} onToggle={toggleSort} />
                <SortableHead col="contact_name" label="איש קשר" sort={sort} onToggle={toggleSort} />
                <SortableHead col="phone" label="נייד" sort={sort} onToggle={toggleSort} />
                <SortableHead col="commission_percent" label="עמלה %" sort={sort} onToggle={toggleSort} />
                <SortableHead col="warranty_days" label="ימי אחריות" sort={sort} onToggle={toggleSort} />
                <TableHead className="text-right">סוג הסכם</TableHead>
                <SortableHead col="hourly_rate" label="תעריף/שעה" sort={sort} onToggle={toggleSort} />
                <SortableHead col="status" label="סטטוס" sort={sort} onToggle={toggleSort} />
                {showPaperless && <TableHead className="text-right text-xs !px-0.5" data-testid="paperless-col-head">פייפרלס</TableHead>}
                <TableHead className="text-right">פעולות</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={showPaperless ? 10 : 9} className="text-center text-muted-foreground py-8">
                    לא נמצאו לקוחות
                  </TableCell>
                </TableRow>
              ) : (
                sorted.map((client) => (
                  <TableRow key={client.id} className="cursor-pointer hover:bg-purple-50/50" onClick={() => openEdit(client)}>
                    <TableCell className="font-medium whitespace-normal min-w-[110px] max-w-[250px]">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{client.name}</span>
                        {parsePaymentTermSpec(client.payment_terms) == null && (
                          <Badge
                            variant="outline"
                            className="bg-amber-50 text-amber-700 border-amber-300 text-[10px] whitespace-nowrap"
                            title="לא ניתן לחשב תאריך תשלום צפוי עבור חיובי לקוח זה — יש להגדיר תנאי תשלום תקינים"
                          >
                            תנאי תשלום חסרים
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>{client.contact_name ?? '—'}</TableCell>
                    <TableCell dir="ltr" className="text-right">{client.phone ?? '—'}</TableCell>
                    <TableCell dir="ltr" className="text-right">
                      {client.commission_percent != null ? `${client.commission_percent}%` : '—'}
                    </TableCell>
                    <TableCell>{client.warranty_days != null ? `${client.warranty_days} ימים` : '—'}</TableCell>
                    <TableCell data-testid="agreement-type" className="whitespace-normal min-w-[80px] max-w-[150px]">{agreementTypeLabel(client)}</TableCell>
                    <TableCell dir="ltr" className="text-right">
                      {client.hourly_rate != null
                        ? new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(client.hourly_rate)
                        : '—'}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <label
                        className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm"
                        title="לקוח לא פעיל לא יוצג לעובדים בפתיחת עסקה"
                      >
                        <Switch
                          checked={statusLabel(client.status) === 'פעיל'}
                          disabled={togglingIds.has(client.id)}
                          onCheckedChange={(v) => void toggleStatus(client, v)}
                          aria-label={`סטטוס ${client.name}`}
                          dir="ltr"
                          data-testid="client-status-switch"
                        />
                        <span data-testid="client-status-label">{statusLabel(client.status)}</span>
                      </label>
                    </TableCell>
                    {showPaperless && (
                      <TableCell data-testid="paperless-cell" className="!px-0.5 text-center">
                        {client.paperless_client_id ? (
                          <span
                            className="inline-flex items-center text-green-600"
                            title={client.paperless_client_name ?? client.paperless_client_id}
                            aria-label={`מקושר לפייפרלס: ${client.paperless_client_name ?? client.paperless_client_id}`}
                            data-testid="paperless-linked"
                          >
                            <Check className="h-4 w-4" />
                          </span>
                        ) : (
                          <Badge
                            variant="outline"
                            className="bg-amber-50 text-amber-700 border-amber-300 text-[10px] whitespace-normal text-center leading-tight h-auto px-1.5 py-0.5 w-11"
                            data-testid="paperless-unlinked"
                          >
                            לא מקושר
                          </Badge>
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                        <Button size="icon" variant="ghost" onClick={() => openEdit(client)} title="עריכה">
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button size="icon" variant="ghost" onClick={() => setDeleteTarget(client)} title="מחיקה" className="text-destructive hover:text-destructive">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        )}
      </Card>

      {/* ================================================================== */}
      {/* Unified Client Card Dialog                                         */}
      {/* ================================================================== */}
      <Dialog open={cardOpen} onOpenChange={(open) => { if (!open) closeCard() }}>
        <DialogContent dir="rtl" className="sm:max-w-5xl w-[90vw] max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingClient ? `עריכת ${editingClient.name}` : 'לקוח חדש'}</DialogTitle>
          </DialogHeader>

          <div className="space-y-6 py-2">
            {/* Section 1 — פרטי החברה */}
            <div>
              <h3 className="text-sm font-semibold text-purple-700 mb-3">פרטי החברה</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Row 1 */}
                <div className="space-y-1.5">
                  <Label>שם לקוח *</Label>
                  <Input value={form.name} onChange={(e) => setField('name', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>ח.פ.</Label>
                  <Input value={form.company_id} onChange={(e) => setField('company_id', e.target.value)} dir="ltr" />
                </div>
                <div className="space-y-1.5">
                  <Label>סטטוס</Label>
                  <Select value={form.status} onValueChange={(v) => setField('status', v ?? 'פעיל')}>
                    <SelectTrigger>
                      <span className="text-sm truncate">{form.status || 'בחר סטטוס'}</span>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="פעיל">פעיל</SelectItem>
                      <SelectItem value="לא פעיל">לא פעיל</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {/* Row 2 */}
                <div className="space-y-1.5">
                  <Label>כתובת</Label>
                  <Input value={form.address} onChange={(e) => setField('address', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>קבוצה</Label>
                  <Input value={form.group_name} onChange={(e) => setField('group_name', e.target.value)} />
                </div>
                <div className="hidden md:block" />
                {/* Row 3 */}
                <div className="space-y-1.5">
                  <Label>איש קשר</Label>
                  <Input value={form.contact_name} onChange={(e) => setField('contact_name', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>טלפון</Label>
                  <Input value={form.phone} onChange={(e) => setField('phone', e.target.value)} dir="ltr" />
                </div>
                <div className="space-y-1.5">
                  <Label>מייל</Label>
                  <Input type="email" value={form.email} onChange={(e) => setField('email', e.target.value)} dir="ltr" />
                </div>
                {/* Row 4 — full width */}
                <div className="space-y-1.5 md:col-span-3">
                  <Label>הערות</Label>
                  <Textarea value={form.notes} onChange={(e) => setField('notes', e.target.value)} rows={2} />
                </div>
              </div>
            </div>

            <Separator />

            {/* Section 2 — תנאי הסכם */}
            <div>
              <h3 className="text-sm font-semibold text-purple-700 mb-3">תנאי הסכם</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label>אחוז עמלה %</Label>
                  <Input
                    type="number"
                    dir="ltr"
                    value={form.commission_percent}
                    onChange={(e) => setField('commission_percent', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>תקופת אחריות (ימים)</Label>
                  <Input
                    type="number"
                    dir="ltr"
                    value={form.warranty_days}
                    onChange={(e) => setField('warranty_days', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>תנאי תשלום</Label>
                  <div className="flex items-center gap-1">
                    <span className="text-sm font-medium text-gray-700 bg-gray-100 border border-r-0 border-input rounded-r-md px-3 py-2 whitespace-nowrap select-none">
                      שוטף +
                    </span>
                    <Input
                      type="number"
                      min={0}
                      max={365}
                      dir="ltr"
                      className="rounded-r-none w-24 text-center"
                      value={(() => {
                        const s = (form.payment_terms ?? '').replace(/\s+/g, '')
                        if (!s || s === 'שוטף') return '0'
                        const m = s.match(/שוטף\+(\d+)/)
                        if (m) return m[1]
                        if (/^\d+$/.test(s)) return s
                        return '0'
                      })()}
                      onChange={(e) => {
                        const days = e.target.value === '' ? '0' : e.target.value
                        setField('payment_terms', `שוטף+${days}`)
                      }}
                    />
                    <span className="text-xs text-muted-foreground mr-1">ימים</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    שוטף = עד סוף חודש החשבון + הימים שהזנת
                  </p>
                </div>

                <div className="space-y-1.5 md:col-span-3">
                  <Label>פיצול תשלום</Label>
                  <PaymentSplitEditor
                    value={form.payment_split_json}
                    onChange={(v) => setField('payment_split_json', v)}
                  />
                </div>

                <div className="space-y-1.5 md:col-span-3">
                  <Label>מקדמה</Label>
                  <AdvanceEditor
                    advanceType={form.advance_type}
                    advanceAmount={form.advance_amount}
                    onTypeChange={(t) => setField('advance_type', t)}
                    onAmountChange={(v) => setField('advance_amount', v)}
                  />
                </div>
              </div>
            </div>

            <Separator />

            {/* Section 3 — דיווח שעות */}
            <div>
              <h3 className="text-sm font-semibold text-purple-700 mb-3">דיווח שעות</h3>
              <div className="space-y-3">
                <div className="space-y-1.5 max-w-xs">
                  <Label>תעריף שעת עבודה (₪)</Label>
                  <Input
                    type="number"
                    dir="ltr"
                    step={1}
                    value={form.hourly_rate}
                    onChange={(e) => setField('hourly_rate', e.target.value)}
                    placeholder="למשל 200"
                  />
                </div>
                <LabeledToggle
                  label="דיווח שעות ללקוח זה"
                  checked={form.time_log_enabled}
                  onCheckedChange={(v) => setField('time_log_enabled', v)}
                  offText="מבוטל"
                  onText="פעיל"
                />
                {form.time_log_enabled && (
                  <div className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                      דיווח השעות מתומחר לפי תעריף שעת העבודה של הלקוח.
                      {form.hourly_rate ? '' : ' שים לב: תעריף שעה עדיין לא הוגדר.'}
                    </p>
                    <div className="space-y-1.5">
                      <Label>עובדים מורשים לדיווח</Label>
                      <div className="border rounded p-2 max-h-48 overflow-y-auto space-y-1">
                        {eligibleProfiles.length === 0 ? (
                          <p className="text-xs text-muted-foreground">אין עובדים בתפקיד רכז/מנהלה.</p>
                        ) : (
                          eligibleProfiles.filter((p) => p.status !== 'inactive' || form.time_log_permissions.includes(p.id)).map((p) => {
                            const checked = form.time_log_permissions.includes(p.id)
                            return (
                              <label key={p.id} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-purple-50 rounded px-1">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    setField(
                                      'time_log_permissions',
                                      e.target.checked
                                        ? [...form.time_log_permissions, p.id]
                                        : form.time_log_permissions.filter((x) => x !== p.id),
                                    )
                                  }}
                                />
                                <span>{p.status === 'inactive' ? `${p.full_name} (לא פעיל)` : p.full_name}</span>
                                <span className="text-xs text-muted-foreground">
                                  ({p.role === 'admin'
                                    ? 'מנהל'
                                    : p.role === 'administration'
                                    ? 'מנהלה'
                                    : 'רכז/ת'})
                                </span>
                              </label>
                            )
                          })
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {showPaperless && (
              <>
                <Separator />
                <PaperlessLinkSection
                  linkedId={form.paperless_client_id}
                  linkedName={form.paperless_client_name}
                  linkSource={form.paperless_dirty ? (form.paperless_client_id ? 'manual' : null) : form.paperless_link_source}
                  companyId={form.company_id}
                  onChange={(sid, name) =>
                    setForm((f) => ({ ...f, paperless_client_id: sid, paperless_client_name: name, paperless_dirty: true }))
                  }
                />
              </>
            )}

          </div>

          <DialogFooter className="flex flex-col gap-2">
            {saveStatus === 'success' && (
              <p className="text-green-600 font-medium text-sm text-right">המידע נשמר ✓</p>
            )}
            {saveStatus === 'error' && (
              <p className="text-red-600 font-medium text-sm text-right">
                {saveError ?? 'שגיאה בשמירה, נסה שנית'}
              </p>
            )}
            {saveStatus === 'timeout' && (
              <p className="text-red-600 font-medium text-sm text-right">פג זמן השמירה. נסה שנית.</p>
            )}
            <div className="flex gap-2 flex-row-reverse">
              <Button onClick={handleSave} disabled={saveStatus === 'saving' || saveStatus === 'success' || !form.name.trim()} className="bg-purple-600 hover:bg-purple-700 text-white">
                {saveStatus === 'saving' ? 'שומר...' : 'שמור'}
              </Button>
              <Button variant="outline" onClick={closeCard} disabled={saveStatus === 'saving'}>ביטול</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}>
        <DialogContent dir="rtl" className="max-w-sm">
          <DialogHeader><DialogTitle>מחיקת לקוח</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            האם אתה בטוח שברצונך למחוק את <span className="font-semibold text-foreground">{deleteTarget?.name}</span>?
            פעולה זו אינה ניתנת לביטול.
          </p>
          <DialogFooter className="flex gap-2 flex-row-reverse">
            <Button variant="destructive" onClick={handleDelete}>מחק</Button>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>ביטול</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Import summary toast */}
      {importSummary && (
        <div className="fixed bottom-6 left-6 z-50 rounded-lg bg-foreground text-background px-4 py-3 shadow-lg text-sm">
          {importSummary}
        </div>
      )}

      {/* Import Dialog */}
      <Dialog open={importOpen} onOpenChange={(open) => { if (!open) closeImportDialog() }}>
        <DialogContent dir="rtl" className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>ייבוא לקוחות מאקסל</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div
              onDrop={handleDrop}
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
              onDragLeave={() => setIsDragging(false)}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${isDragging ? 'border-purple-500 bg-purple-50' : 'border-muted-foreground/30 hover:border-purple-400 hover:bg-muted/40'}`}
            >
              <Upload className="h-8 w-8 mx-auto mb-3 text-muted-foreground" />
              {importAnalysis?.fileName ? (
                <p className="text-sm font-medium">{importAnalysis.fileName}</p>
              ) : (
                <>
                  <p className="text-sm font-medium">גרור קובץ לכאן או לחץ לבחירה</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    קבצי Excel (.xlsx) — כותרות נתמכות: שם העסק, שם איש הקשר, דואל, נייד, מספר עסק, כתובת
                  </p>
                </>
              )}
              <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleFileInput} />
            </div>

            {importAnalysis && (
              <div className="space-y-4">
                {/* New rows section */}
                <section className="rounded-lg border border-green-200 bg-green-50/50">
                  <header className="flex items-center justify-between px-4 py-2 border-b border-green-200 bg-green-100/50">
                    <h3 className="text-sm font-semibold text-green-800">
                      חדשים ({importAnalysis.newRows.length})
                    </h3>
                  </header>
                  {importAnalysis.newRows.length === 0 ? (
                    <p className="p-4 text-xs text-muted-foreground">אין לקוחות חדשים</p>
                  ) : (
                    <div className="max-h-40 overflow-y-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-right">שם</TableHead>
                            <TableHead className="text-right">איש קשר</TableHead>
                            <TableHead className="text-right">נייד</TableHead>
                            <TableHead className="text-right">דואל</TableHead>
                            <TableHead className="text-right">מספר עסק</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {importAnalysis.newRows.slice(0, 20).map((row, i) => (
                            <TableRow key={i}>
                              <TableCell className="font-medium">{row.name}</TableCell>
                              <TableCell>{row.contact_name ?? '—'}</TableCell>
                              <TableCell dir="ltr" className="text-right">{row.phone ?? '—'}</TableCell>
                              <TableCell dir="ltr" className="text-right">{row.email ?? '—'}</TableCell>
                              <TableCell dir="ltr" className="text-right">{row.company_id ?? '—'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                      {importAnalysis.newRows.length > 20 && (
                        <p className="text-[11px] text-muted-foreground px-4 py-2">
                          ועוד {importAnalysis.newRows.length - 20} לקוחות חדשים...
                        </p>
                      )}
                    </div>
                  )}
                </section>

                {/* Update rows section */}
                <section className="rounded-lg border border-amber-200 bg-amber-50/50">
                  <header className="flex items-center justify-between px-4 py-2 border-b border-amber-200 bg-amber-100/50">
                    <h3 className="text-sm font-semibold text-amber-800">
                      עדכונים ({importAnalysis.updateRows.filter((u) => Object.keys(u.updates).length > 0).length})
                    </h3>
                  </header>
                  {importAnalysis.updateRows.filter((u) => Object.keys(u.updates).length > 0).length === 0 ? (
                    <p className="p-4 text-xs text-muted-foreground">אין שינויים בלקוחות קיימים</p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-right">לקוח קיים</TableHead>
                            <TableHead className="text-right">שדה</TableHead>
                            <TableHead className="text-right">ערך במערכת</TableHead>
                            <TableHead className="text-right">ערך חדש</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {importAnalysis.updateRows
                            .filter((u) => Object.keys(u.updates).length > 0)
                            .slice(0, 50)
                            .flatMap((u) =>
                              Object.entries(u.updates).map(([field, value]) => (
                                <TableRow key={u.existing.id + field}>
                                  <TableCell className="font-medium">{u.existing.name}</TableCell>
                                  <TableCell className="text-xs text-muted-foreground">
                                    {FIELD_LABELS[field as keyof ImportNewRow]}
                                  </TableCell>
                                  <TableCell className="text-xs" dir="ltr">
                                    {((u.existing as Record<string, unknown>)[field] as string) ?? '—'}
                                  </TableCell>
                                  <TableCell className="text-xs font-medium text-amber-900" dir="ltr">
                                    {String(value)}
                                  </TableCell>
                                </TableRow>
                              )),
                            )}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </section>

                {/* Skipped rows section */}
                {importAnalysis.skippedRows.length > 0 && (
                  <section className="rounded-lg border border-red-200 bg-red-50/50">
                    <header className="flex items-center justify-between px-4 py-2 border-b border-red-200 bg-red-100/50">
                      <h3 className="text-sm font-semibold text-red-800">
                        שגיאות ({importAnalysis.skippedRows.length})
                      </h3>
                    </header>
                    <div className="max-h-32 overflow-y-auto p-3 text-xs space-y-1">
                      {importAnalysis.skippedRows.slice(0, 40).map((s, i) => (
                        <div key={i} className="flex gap-2 text-red-800">
                          <span className="font-mono">שורה {s.rowIndex}:</span>
                          <span>{s.reason}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
          <DialogFooter className="flex gap-2 flex-row-reverse pt-2">
            <Button
              onClick={handleConfirmImport}
              disabled={
                !importAnalysis ||
                isImporting ||
                (importAnalysis.newRows.length === 0 &&
                  importAnalysis.updateRows.filter((u) => Object.keys(u.updates).length > 0).length === 0)
              }
              className="bg-purple-600 hover:bg-purple-700 text-white"
            >
              {isImporting
                ? 'מייבא...'
                : importAnalysis
                ? `אשר ייבוא של ${
                    importAnalysis.newRows.length +
                    importAnalysis.updateRows.filter((u) => Object.keys(u.updates).length > 0).length
                  } רשומות`
                : 'אשר ייבוא'}
            </Button>
            <Button variant="outline" onClick={closeImportDialog}>ביטול</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
