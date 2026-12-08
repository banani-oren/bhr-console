export type UserRole = 'admin' | 'administration' | 'recruiter'

export type Supplier = {
  id: string
  first_name: string
  last_name: string
  email: string | null
  mobile: string | null
  created_at: string
}

export type Profile = {
  id: string
  full_name: string
  email: string
  role: UserRole
  bonus_model: BonusModel | null
  hours_category_enabled: boolean
  password_set: boolean
  phone: string | null
  /** Repair 54: 'inactive' = deactivated (cannot log in; every record kept). */
  status: 'active' | 'inactive'
  deactivated_at?: string | null
  deactivated_by?: string | null
  created_at: string
}

export type PaymentSplit = {
  percent: number
  days: number
}

export type Client = {
  id: string
  name: string
  company_id: string | null
  tax_id: string | null
  group_name: string | null
  address: string | null
  contact_name: string | null
  phone: string | null
  email: string | null
  status: string
  notes: string | null
  commission_percent: number | null
  warranty_days: number | null
  payment_terms: string | null
  payment_split_json: PaymentSplit[] | null
  advance_type: 'fixed' | 'percent' | null
  advance_amount: number | null
  hourly_rate: number | null
  time_log_enabled: boolean
  // Repair 43 — Paperless link (admin/administration only; written by the Clients dialog and the R43 backfill)
  paperless_client_id?: string | null
  paperless_client_name?: string | null
  paperless_linked_at?: string | null
  paperless_link_source?: 'auto_taxid' | 'auto_latest_doc' | 'manual' | null
  created_at: string
}

export type Agreement = {
  id: string
  client_id: string
  agreement_type: string | null
  commission_pct: number | null
  salary_base: number | null
  payment_split: string | null
  warranty_days: number | null
  payment_terms: string | null
  advance: string | null
  exclusivity: boolean
  contact_name: string | null
  contact_email: string | null
  contact_phone: string | null
  contract_file: string | null
  status: string
  notes: string | null
  created_at: string
  updated_at: string
}

export type ClientWithAgreement = Client & {
  agreements: Agreement[]
}

export type TransactionKind = 'service' | 'time_period'

export type BillingEventStatus = 'pending' | 'to_bill' | 'billed' | 'paid' | 'cancelled'

export type BillingEvent = {
  id: string
  transaction_id: string
  event_index: number
  amount: number
  description: string | null
  billing_date: string | null
  invoice_date: string | null
  status: BillingEventStatus
  invoice_number: string | null
  payment_date: string | null
  due_date: string | null
  due_date_is_manual: boolean
  /** Repair 36: נשלח ללקוח — set by a user only; cleared with the invoice number (DB trigger). */
  invoice_sent: boolean
  /** Repair 36: תאריך שליחה ללקוח — = invoice_date unless invoice_send_date_is_manual. */
  invoice_send_date: string | null
  invoice_send_date_is_manual: boolean
  receipt_number: string | null
  advance_applied: number
  supplier_amount: number
  /** Repair 40: 'placement_not_completed' = cancelled by set_placement_status() (restored by its reversal); null = cancelled by hand. */
  cancelled_reason?: string | null
  /** Repair 45 — Paperless issue state. Written ONLY by the claim RPC / paperless-invoice edge function (DB guard trigger). */
  paperless_issue_status?: 'issuing' | 'issued' | 'failed' | 'unknown' | null
  paperless_issue_started_at?: string | null
  paperless_document_id?: string | null
  paperless_pdf_path?: string | null
  paperless_issue_error?: string | null
  /** Repair 56 — the חשבונית מס/קבלה issued from the console. Written ONLY by the claim/release RPCs and the paperless-receipt edge function. */
  paperless_receipt_status?: 'issuing' | 'issued' | 'failed' | 'unknown' | null
  paperless_receipt_started_at?: string | null
  paperless_receipt_document_id?: string | null
  paperless_receipt_pdf_path?: string | null
  paperless_receipt_error?: string | null
  paperless_receipt_date?: string | null
  paperless_receipt_payments?: unknown
  /** Repair 56 — "סגרתי בפייפרלס": Oren closed the חשבון עסקה in Paperless by hand (RPC bhr_set_bill_closed_manually). */
  paperless_bill_closed_manually_at?: string | null
  /** Repair 58 — מספר הקצאה (Paperless sTaxConfirm) of the חשבון עסקה / the חשבונית מס/קבלה. Server-only (guard trigger); cleared by a trigger when the document number changes. */
  paperless_tax_confirm?: string | null
  paperless_receipt_tax_confirm?: string | null
  created_at: string
  updated_at: string
}

export type Transaction = {
  id: string
  kind: TransactionKind
  client_id: string | null
  client_name: string
  position_name: string
  candidate_name: string
  service_type: string
  service_type_id: string | null
  custom_fields: Record<string, unknown>
  salary: number
  commission_percent: number
  net_invoice_amount: number
  commission_amount: number
  service_lead: string
  entry_date: string
  billing_month: number
  billing_year: number
  close_date: string | null
  closing_month: number | null
  closing_year: number | null
  payment_date: string | null
  payment_status: string
  is_billable: boolean
  invoice_number: string | null
  work_start_date: string | null
  warranty_end_date: string | null
  period_start: string | null
  period_end: string | null
  hours_total: number | null
  hourly_rate_used: number | null
  time_sheet_pdf_path: string | null
  notes: string | null
  supplier_id: string | null
  supplier_percent: number | null
  work_end_date: string | null
  created_by: string | null
  approved_by: string | null
  approved_at: string | null
  needs_approval: boolean
  /** Repair 40 (גיוס only): changes ONLY through set_placement_status(). */
  placement_status?: 'active' | 'not_completed'
  placement_status_date?: string | null
  placement_original_net?: number | null
  created_at: string
}

export type AttendanceLog = {
  id: string
  profile_id: string
  action: 'check_in' | 'check_out'
  logged_at: string        // ISO timestamptz
  work_date: string        // YYYY-MM-DD (Israel timezone)
  notes: string | null
  created_at: string
}

export type AttendanceEditRequest = {
  id: string
  attendance_log_id: string
  profile_id: string
  requested_at: string
  proposed_logged_at: string
  proposed_notes: string | null
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  reviewed_by: string | null
  reviewed_at: string | null
}

export type HoursLog = {
  id: string
  team_member_id: string | null
  profile_id: string | null
  client_name: string
  client_id: string | null
  visit_date: string
  hours: number
  description: string | null
  hours_category: string | null
  start_time: string | null
  end_time: string | null
  billed_transaction_id: string | null
  month: number
  year: number
  created_at: string
}

export type BillingReport = {
  id: string
  client_id: string | null
  period_start: string | null
  period_end: string | null
  issued_at: string
  issued_by: string | null
  transaction_ids: string[]
  total_amount: number
  pdf_storage_path: string | null
  notes: string | null
  filter_client_id: string | null
  filter_period_start: string | null
  filter_period_end: string | null
  filter_payment_status: string | null
  filter_include_service: boolean
  filter_include_time_period: boolean
}

export type BonusTier = {
  min: number
  bonus: number
}

export type BonusModel = {
  type: string
  filter: {
    field: string
    contains: string
  }
  tiers: BonusTier[]
}
