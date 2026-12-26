# BHR Console — Codebase Map (Claude Code)

> This file is the authoritative reference for Claude Code. Read it at the start of every session.
> Root `CLAUDE.md` (one level up) defines the Cowork planning role and working method.

> ⚠️ **Standing rule (Repair 19, 2026-10-06):** Any claim that something is broken,
> expired, deprecated, blocked, or anomalous must carry the date it was last
> verified. Before relying on such a claim — or building a workaround for it —
> re-verify it. Two claims in this file (a 401 token and a billing anomaly)
> were false for months; one of them nearly caused a legitimate ₪7,560
> receivable to be deleted. A dated claim that fails re-verification is
> corrected in the same session it is found. The full phase-by-phase history
> (including historical rows that were true on the day they were written but
> are not current status) lives in `DOCS/PHASE-HISTORY.md` — never read a
> historical row as a live claim; re-verify first.

---

## Project

Internal financial and operational management system for **Banani HR**.  
Used daily by Oren (CEO) and the recruitment team.

**Live URL (production domain for QA/users):** `app.banani-hr.com` — HTTP 200, serves the app.  
**Vercel URL:** `bhr-console-banani-orens-projects.vercel.app` — ⚠ behind Vercel deployment protection (SSO), returns HTTP 401 to anonymous curl; use `app.banani-hr.com` to verify a live deploy, or match the served `/assets/index-*.js` hash to your local `dist/` build.  
**Repo:** `banani-oren/bhr-console` → Vercel auto-deploys on push to `main`  
**Supabase:** project ID `szunbwkmldepkwpxojma`, Frankfurt region

---

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 19 + Vite 8 + TypeScript 6 |
| Styling | TailwindCSS v4 + shadcn/ui (`components.json`) |
| Server state | @tanstack/react-query v5 |
| Routing | react-router-dom v6 |
| Backend/DB | Supabase (auth, Postgres + RLS, storage, edge functions) |
| Charts | Recharts |
| PDF export | jsPDF + jspdf-autotable |
| Excel export | xlsx |
| Email | Resend (via Supabase edge functions) |
| PWA | vite-plugin-pwa (auto-update, offline caching) |
| CI/CD | Vercel — auto-deploy on push to `main` |

---

## Critical Constraints — Never Break These

- **Hebrew RTL everywhere** — every component, dialog, table, form is `dir="rtl"`. Sidebar on the **right**.
- **Currency: ₪ ILS** — display with `₪` prefix. No floating-point arithmetic. Use Postgres `numeric`.
- **Israeli locale** — dates display as `dd/MM/yyyy`, timezone `Asia/Jerusalem`.
- **Roles**: `admin` | `administration` | `recruiter` — see route guards in `App.tsx`.
- **Build must pass** — `npm run build` before every commit. TypeScript errors = blocked.
- **No new dependencies** without explicit approval. Stack is fixed.
- **Live data** — never modify real records during testing. Only `[TEST-...]` tagged records.

### ⚠️ NO REGRESSION RULE — Enforced on Every Task

**Never remove, rename, or reorder any existing UI element, column, field, button, or component unless Oren explicitly asks for it.**

Before committing any edit to a page or component file:
1. List every column / field / section that existed before your edit
2. Confirm every one of them still exists in your output
3. If any is missing — put it back before continuing

This rule applies to all files. There are no exceptions.

---

## Canonical Column Orders (never change without explicit instruction)

### Transactions.tsx — table columns (in order)

Changed 2026-10-17 (Repair 21) — **authorized by Oren**: removed שירות + אישור, added עמלת ספק + הכנסה, relabelled סכום נטו → סכום חשבונית.

| # | Header | Source |
|---|---|---|
| 1 | לקוח (+ amber "ממתין לאישור" badge under the name when unapproved) | `t.client_name` |
| 2 | משרה / מועמד (+ Repair 40: muted-red chip "לא הושלמה · dd/MM/yy" when `placement_status='not_completed'` — no new column) | `t.position_name` + `t.candidate_name` |
| 3 | שכר — **Repair 83 (Oren 2026-12-20): גיוס → שכר סופי** (`custom_fields.final_salary`), else the expected salary greyed "(משוער)", else — ; sort by the displayed value | `dealSalaryDisplay(t, isGiyus)` |
| 4 | % עמלה | `t.commission_percent` |
| 5 | מוביל | `t.service_lead` |
| 6 | תאריך סגירה | `t.close_date` |
| 7 | תחילת עבודה | `t.work_start_date` |
| 8 | סכום חשבונית — **Repair 40 (Oren 2026-11-28): what has ACTUALLY been invoiced** = Σ amount of the deal's non-cancelled events with a חשבון עסקה/קבלה (`txInvoicedAgorot`, `finance.ts`); ₪0 until the first invoice is issued. The contracted deal value is **הכנסה** (col 10), not this column | `txInvoicedAgorot(t, events)` (sort key `net_invoice_amount` sorts by it) |
| 9 | עמלת ספק — **admin + administration only** (recruiters: header, cell and footer cell omitted) | `txSupplierAmount(t)` |
| 10 | הכנסה | `txIncome(t)` |
| 11 | חיובים | billing event status dots |
| 12 | פעולות | approve icon (✓, `canApprove && isUnapproved`) / edit / delete |

Recruiters therefore see 11 columns. Service type is no longer a column but stays searchable (`resolveServiceName` is in the search predicate).

Footer: totals row (Repair 20, extended Repair 21, Repair 40) — count in col 1; סכום חשבונית total (Σ invoiced) under col 8; the "מתוכם ממתין לאישור" amber sub-line is on the **expected (הכנסה) basis** and sits under col 10 since Repair 40 (an unapproved deal cannot have an invoice); עמלת ספק total (admin/administration) and הכנסה total — all derived from the visible (`sorted`) set via `finance.ts`. No footer in loading/empty states.

Filters (Repair 26, requested by Oren 2026-10-18 — do NOT "restore" Repair 8's removal of the old dropdowns; these are new and deliberate): search · **שנה** · **חודש סגירה** · **מוביל** (admin/administration only; `normalizeLead`) · **סוג שירות** (service_types names + "ללא סוג שירות"; matched through `resolveServiceName`) · **מועד תשלום** (toggle צפוי=`due_date` / בפועל=`payment_date`, from/to range, any non-cancelled event in range) · **סטטוס השמה** (Repair 40, URL `ps` = `active` | `not_completed`; all roles) · **חיובים header popover** (multi-select buckets: טרם חויב, לחיוב עכשיו, ממתין לתשלום, באיחור [`isOverduePayment`, no payment_date], שולם, מבוטל, ללא חיובים — a deal matches if ANY event is in ANY selected bucket). All filters combine; the totals row follows them. **State lives in the URL query string** (`q`, `year`, `month`, `lead`, `svc`, `ps`, `pm`, `from`, `to`, `bill` comma list; defaults are omitted) — no localStorage. "נקה סינונים" appears whenever any filter is active. Filter rows wrap (no horizontal scroll). Defaults: כל השנים + כל החודשים. *(The old "month filter has no year" limitation was resolved by Repair 25, 2026-10-17.)*

---|---|---|
| 1 | לקוח | `t.client_name` |
| 2 | שירות | `t.service_type` |
| 3 | משרה / מועמד | `t.position_name` + `t.candidate_name` |
| 4 | שכר | `t.salary` |
| 5 | % עמלה | `t.commission_percent` |
| 6 | מוביל | `t.service_lead` |
| 7 | תאריך סגירה | `t.close_date` |
| 8 | תחילת עבודה | `t.work_start_date` |
| 9 | סכום נטו | `t.net_invoice_amount` |
| 10 | חיובים | billing event status dots |
| 11 | אישור | approval button |
| 12 | פעולות | edit / delete buttons |

Footer: totals row (Repair 20) — count in col 1, סכום נטו total + ממתין לאישור sub-line in col 9, derived from the visible (`sorted`) set. No footer in loading/empty states.

(The old "חודש סגירה has no year" limitation was resolved by Repair 25's שנה filter, 2026-10-17. The table above is the pre-Repair 21 column list, kept for history only.)

---

## File Map

```
App Dev/
├── src/
│   ├── main.tsx                        # Entry — mounts App into #root. Repair 65: <html data-build> = deployed commit; a long-open tab reloads on return to the foreground only if the server has a newer bundle (never on open — the SW serves HTML network-only)
│   ├── App.tsx                         # Router + QueryClientProvider + AuthProvider + all routes
│   ├── index.css                       # Global styles, TailwindCSS v4 tokens, CSS variables
│   │
│   ├── lib/
│   │   ├── supabase.ts                 # Supabase client singleton (VITE_SUPABASE_URL + ANON_KEY)
│   │   ├── types.ts                    # All shared TypeScript types
│   │   ├── auth.tsx                    # AuthProvider + useAuth hook (user, profile, loading, recoveryMode)
│   │   ├── utils.ts                    # cn() helper (clsx + tailwind-merge)
│   │   ├── clients.ts                  # Client CRUD: getClients, getClientById, upsertClient, deleteClient
│   │   ├── finance.ts                  # Money definitions — single source of truth (Repair 21). Repair 65: isOpenRecruitment() = THE "placement not filled" predicate (row 6 + the cash-flow "בתהליך גיוס"): agorot math, event/tx invoice·supplier·income, isGiyus/isGiyusName, dealDate, paidEventsInRange (by payment_date), jerusalemYearMonth, and (Repair 28) `collectionMonth()` + `paidLastMonths()` for the collections dashboard, (Repair 38) `computeHoursInvoiceAmount(hours, rate)` = THE hours × rate function (agorot, null when hours or rate missing/≤0), and (Repair 29) `ungeneratedRemainderAgorot()`/`ungeneratedRemainder()` = net_invoice_amount − Σ non-cancelled events (floored at 0). See "Money terminology" and "Collections dashboard math (Repair 28)".
│   │   ├── auditLabels.ts              # Repair 24: Hebrew field-label map + value formatting + Jerusalem timestamp/boundary helpers for the audit log
│   │   ├── bonus.ts                    # Bonus engine — single source of truth for every bonus surface (Repair 16). fetchBonusEvents() → buildBonusDeals() → buildLedgerFromDeals(): a DEAL counts only when fully collected, at full value, in the month of its last payment (Repair 27); paymentIncomeByMonth() = per-payment INCOME (not bonus). See "Bonus Engine".
│   │   ├── moneyStateColors.ts         # Repair 67: THE colour per money state (נכנס · בפירעון · באיחור · חסר · בתהליך גיוס) + bar track — MONEY_STATE / stateFill / stateAccent; used by every dashboard card (desktop + /m)
│   │   ├── dashboardMoney.ts           # Repair 67: + inIncVat ("מה נכנס" incl. VAT) + monthCardsIncVat (month cards incl. VAT). Repair 65: THE incl.-VAT numbers of the dashboard — dueIncVat (צריך להיכנס החודש), grossItems (drills), targetBar (יעד החודש: 4 parts + gap); both cards read ONE object
│   │   ├── financeImport.ts            # Repair 68: THE bank / card parser (pure; shared by scripts/r68/import-local.mjs and the finance-sync edge fn via sync:edge): parseBankHtml (Mizrahi .xls = HTML; business account by suffix — fail closed), parseMax / parseCal / parseAmex, fileKind, categorize (rules by priority), buildImport (dedupe across files). `npm run test:finance-import`
│   │   ├── financeMoney.ts             # Repair 68: "לאן הלך הכסף החודש" + the engine's card inputs (pure, agorot): cardSchedules (day + cut-off per card, measured), upcomingSettlements (imported, charge date > today), monthSpending, reconcile, cardChargesNote, revenueEquivalent (× (1+VAT)/(1−advance) ≈ 1.33)
│   │   ├── expenseMatch.ts             # Repair 69: THE expense matcher (pure, agorot; `npm run test:expense-match`): reconcileExpenses({movements, expenses, decisions, aliases, coveredMonths}) → per movement documented · suggested · missing · pending_source · not_required · private (+ how: confirmed / amount_date_name / alias / unique_amount_date / installments) and per Paperless doc matched · suggested · no_payment · paid_private · cash · duplicate · removed; reconMonth(r, ym, vatBp) = the month header (business, documented, pct, missing, vatAtRisk = missing × vat/(1+vat), suggested, pending, noPayment); normName / nameSimilar / supplierKey / amountMatches / dateMatches, invoiceRequestText, EXCLUDED_CATEGORIES
│   │   ├── paperlessExpenses.ts        # Repair 69: mapExpenseDoc (documents.search expense doc → paperless_expenses row; total = iAmount100 + iVAT100), planExpenseSync (missing docs → removed_at, returned → restored), EXPENSE_SYNC_FROM. Shared with the paperless-expenses edge fn (sync:edge)
│   │   ├── paperlessCheck.ts           # Repair 86 (pure; `npm run test:paperless-check`): cooldownMinutes / cooldownText (7 min from the latest Paperless run), resultTitle, nothingNewText, checkErrorText (iCode 5), docOutcome (a document's "מצב" + link target, read off reconcileExpenses)
│   │   ├── movementEvidence.ts         # Repair 71: "למי?" (pure, agorot; `npm run test:movement-evidence`): ownerTransfers (B1, private-account credit fingerprints), noteRecipient (B2), paperlessCandidates (B3 ±₪10/±30d), recurrence (B4), chequeInfo (B5), payroll (B6), evidenceFor → lines with their source + who + suggestedLabel. Shared with invoice-mail-search (sync:edge)
│   │   ├── expenseReconData.ts         # Repair 69: useReconData() (movements + categories from cashflowData, paperless_expenses, decisions, aliases, syncs, closed months), addDecision / revokeDecision / addAlias / closeMonth, syncPaperlessExpenses() (ONE call, never throws), coveredMonths
│   │   ├── noteChecks.ts               # Repair 72: "בדוק" on Oren's note (pure; `npm run test:note-checks`): INTENTS (closed list), INTERPRET_SYSTEM / INTERPRET_SCHEMA / interpretUserText / parseInterpretation (the Claude contract), checkNote → per intent a verdict + Hebrew answer + evidence lines + "נבדק:" + an apply plan (cover / decision / match); 18-month look-back. Shared with recon-note-check (sync:edge)
│   │   ├── expenseReconPdf.ts          # Repair 69: "סיכום לעידית" — jsPDF + Noto Sans Hebrew + bidi.ts (numbers, missing list, private card charges, Paperless docs without payment); downloaded, never e-mailed
│   │   ├── invoiceMail.ts             # Repair 70: THE mail-search rules (pure, shared with invoice-mail-search via sync:edge; `npm run test:invoice-mail`): searchWindow (txn −30/+60 — Repair 85; was +45), termsFor + KNOWN_SENDERS (merchant → sender domains), buildKql, extractNumbers / amountInText (dates/times are not amounts; whole numbers only ≥ ₪20), scoreMessage (domain 45 / name-as-word 40 · amount 35 (also when the mailbox index found it in the PDF — `indexAmounts`, Repair 73 follow-up) · keyword 10 · document file 5 · date ≤3d 10 / ≤10d 6 / ≤30d 3; FOUND_SCORE 60; signature images are not documents), pickBest (one-to-one), working hours (isWorkingTime Sun–Thu 09:00–17:00 Asia/Jerusalem, nextWorkingSlot, monthlyRunAt = 5th 09:30 → next Sun–Thu, monthlyRunDue), suggestedAction, the two e-mail builders (missingSubject / missingListHtml, iditSubject / iditDraftHtml / iditPdfName), isKartessetFor
│   │   ├── invoiceMailData.ts         # Repair 70: useInvoiceMail(month) (invoice_candidates / forwards / settings / runs / outbox + get_my_mail_connection), callInvoiceMail (ONE call, never throws), msExpired (banner rule)
│   │   ├── paperlessFeedback.ts       # Repair 73 (pure, shared with invoice-mail-search via sync:edge; `npm run test:paperless-feedback`): classifyAttachment / documentStatus (PDF any size, image ≥ 70 KB not inline / not a signature), invoiceLink ("פתח באתר הספק"), normSubject + priorForward (already sent to the inbox), parseNotification (3 Paperless templates), correlate (file names first), forwardsSummary / summaryText, duplicateCandidates (±₪5 / ex-VAT, ±60 d) + SUPPLIER_EQUIV, RESULT_LABEL
│   │   ├── iditPnl.ts / pdfItems.ts    # Repair 78: עידית's P&L PDF parser + validation (layout-driven on pdfjs text items; pdfjs injected). Shared with pnl-sync (sync:edge). Repair 80: pdfItems.ts + pdfRuns (operator-list text runs: the מיכפל payslips draw MIRRORED text — getTextContent drops digits) + mirroredToLogical
│   │   ├── pnlIncome.ts                # Repair 78: Paperless income documents → paperless_income_docs (InvoiceReceipt + Invoice + Refund count; Bill / Receipt never)
│   │   ├── pnl.ts                      # Repair 78: THE P&L (pure, agorot; `npm run test:pnl`): buildConsolePnl · compareWithIdit · diffReasons · buildCashPnl. Repair 80: + input `payslips` (a month with payslips replaces the bank estimate of the 3 payroll lines; `payslipMonths`), PAYSLIP_LABEL, PAYROLL_MAPPING, missingPayslips, reason kind 'payslip'
│   │   ├── payslip.ts                  # Repair 80: עידית's payslip + "דוח לקופות גמל" parsers (pure, on pdfRuns; shared with pnl-sync): classifyPayrollPdf, parsePayslips (one per page; gross − deductions = net ±₪1), parsePensionReport, matchEmployee / employeeKey / isOwner, samePayslip. `npm run test:payroll`
│   │   ├── payroll.ts                  # Repair 80: payslips → cash flow (pure): salaryRowName ("משכורת נועה"), rowEmployee, salaryPayslips (→ CfInput.payslips), lastPayslipOf ("תלוש אחרון")
│   │   ├── pnlData.ts / pnlExport.ts   # Repair 78: usePnlData(year) + callPnlSync + saveAccountSection; PDF (landscape) + CSV export. Repair 80: usePayrollMonths / fetchPayrollMonths (agorot + display_name), employerRelated, loadPayslipsAll ("טען תלושים", loops while `more`, ≤25 calls)
│   │   ├── entryChecks.ts              # Repair 81: "בדיקת הזנות" (pure, agorot; `npm run test:entry-checks`): runEntryChecks (9 checks, EC_* thresholds), planEntryChecks (store plan), digestItems / digestDue / digestMail. Shared with entry-checks (sync:edge)
│   │   ├── supplierContact.ts          # Repair 82: who to ask for a missing invoice (pure; shared with invoice-mail-search): PORTALS, rankContacts, senderMatches, siteContacts, chooseContact, request subject/body he/en. `npm run test:supplier-contact`. Repair 87: name variants, two mail passes, two-way ranking, site links, web answer check, cache rule — see "Supplier contact search (Repair 87)"
│   │   ├── mailAutomation.ts           # Repair 85 (pure, shared with invoice-mail-search; `npm run test:mail-automation`): autoSearchDue (cron Sun–Thu every sync / ≥ 20 h; open tab ≥ 6 h; partial → next tick), autoSearchable (window open or never searched ≤ 12 months), senderMerchants, exactAmountIn (±₪1 with agorot), autoForwardCheck (ONLY under an approved rule: supplier + exact_amount + real PDF, never twice), notificationSender ("ממנה נשלחה ההודעה היא:"), inboxResultOf, originalKql / pickOriginal, chooseFix (forward_file · open_link · ask_pdf · not_found), ASK_PDF_HTML, rejectedOpen
│   │   ├── reconFocus.ts               # Repair 85 (pure; `npm run test:recon-focus`): "רק מה שחסר" — rowDone (documented / decided / forwarded+ingested; a suggestion is NOT done), focusCount / focusLine / applyView, portalOf / portalGroups / portalCsv
│   │   ├── entryChecksData.ts          # Repair 81: useEntryChecks / useEntryCheckRun, runEntryChecks (ONE edge call, never throws), dismissCheck / undismissCheck / reportFixed / unreportFixed
│   │   ├── hoursAmount.ts              # Repair 81: hoursByClient (THE hours × client rate grouping — dashboard row 7 + /m hours money line), hoursAmountTotal, formatIls
│   │   ├── taxRows.ts                  # Repair 77: the computed מע"מ / מקדמות rows of "הוצאות קבועות" (pure): computedTaxRows, taxRowLabel, expenseListWithTaxes (top of מסים). `npm run test:tax-rows`
│   │   ├── hoursForecast.ts            # Repair 66: pendingHours() — unbilled hours (not linked, not covered by an hours deal) → inflow on the 5th of the next month; THE rule for the engine + row 5
│   │   ├── statusPicture.ts            # Repair 49: buildPicture() — every number + list of the "תמונת מצב" section from the same arrays (agorot), on finance.ts / collectionMonth / isPlannedNotBilledBy
│   │   ├── cashflow.ts                 # Repair 77: + CfResult.taxes (CfTaxRow: the breakdown of every vat:/advance: line — info only). Repair 69.0: + settings.tax_card_ref → VAT / מקדמות lines leave on the card's settlement date (consumed when an imported settlement already holds them; TAX_VAT_RE / TAX_ADVANCE_RE); a patternless card expense is absorbed by a known settlement. Repair 62: THE cash-flow engine (pure, agorot): buildCashflow() → 12 months of line items (opening carried from the latest bank balance to today, inflows a/b/c incl. VAT, expense occurrences, bonus M→M+1, VAT + מקדמות M→M+1, closing chain, low balance), expandExpense / monthlyEquivalent / expenseUsed, bonusInputs (bonus.ts), grossOf / vatInside, parseShekelsToAgorot. `npm run test:cashflow`
│   │   ├── cashflowData.ts             # Repair 64: usePlanBasis() = THE plan shared by /cashflow + dashboard + /m/dashboard, saveRecoverMonths. Repair 62: react-query hooks (cashflow_* tables, billing sources, the /bonuses query keys) + the writes (saveExpense, setExpenseActive, deleteExpense, addBalance, updateSettings) + cfErrorText
│   │   ├── cashflowPlan.ts             # Repair 64: + recover_months helpers (clampRecover/recoverByMonth/planHorizon), collectedLines, currentMonthTarget, planSummary, planColumns. Repair 63: quarters, requiredRevenuePlan (glide path), breakEvenRevenue, historicalAverages, placementAverage, applyScenario (TS mirror of cashflow_apply_scenario) + scenarioMonthlySaving/scenarioText, savingsInsights. cashflowData.ts gains useCfScenario / saveScenarioItem / deleteScenarioItem / clearScenario / applyScenarioToExpenses
│   │   ├── billingBuckets.ts           # Repair 29: BILL_BUCKETS (טרם חויב · לחיוב עכשיו · ממתין לתשלום · באיחור · שולם · מבוטל) with `match(event, today)` — the ONE definition shared by Transactions (חיובים popover) and BillingReports (סטטוס popover)
│   │   ├── placement.ts                # Repair 40: PlacementResult types, PLACEMENT_LABEL, fmtIsoDate (dd/MM/yyyy by string slice), placementErrorMessage (RPC codes → Hebrew), (Repair 59) PLACEMENT_UNKNOWN_ISSUE_TEXT
│   │   ├── paperless.ts                # Repair 43: browser side of the Paperless client link — PaperlessCard type, fetchPaperlessCache() (reads public.paperless_clients), syncPaperlessClients() (ONE call to the paperless-clients edge function, on click only; Hebrew errors), fmtSyncTime() (dd/MM/yyyy HH:mm Asia/Jerusalem), normHe() Hebrew search normaliser, MSG_PAPERLESS_BUSY
│   │   ├── dealEvents.ts               # Repair 76: buildDealEvents → placementBlocked (גיוס without a candidate = advance only). Repair 74: + effectiveDealAdvance / dealAdvanceOverride / advanceCustomFields (per-deal advance in custom_fields), previewSaveOutcome (mirror of the save RPC for the live preview), feePreview. Repair 31: buildDealEvents() — the billing-event drafts of a deal save (extracted verbatim from TransactionDialog.handleSave); run in the browser for admin/administration and server-side by recruiter-save-deal
│   │   ├── bonusOverview.ts            # Repair 31: buildBonusOverview() — recruiter bonus payload (amounts + deal COUNTS only) on top of bonus.ts; runs in my-bonus-overview
│   │   ├── bonusMonth.ts               # Repair 53: buildMonthBonus(events, tiers, hasModel, month, todayKey) — the monthly attendance report's "בונוס החודש (לידיעה)" (the bonus + the deals that counted: client · position number/name · candidate — NO counted total, NO tier threshold, NO per-deal amount; Repair 53 follow-up) = buildBonusDeals → buildLedgerFromDeals of ONE employee + month, actual only (current month = "עד כה"); monthBonusDealLine(). Runs in the browser (admin) and in my-bonus-overview (employee)
│   │   ├── ilCalendar.ts               # Repair 32: THE Israeli working-day calendar — IL_NON_WORKING_DAYS (19 days, 2026–2027), isWorkday / isNonWorkingDay / isErevHoliday / addBusinessDays / workdaysBetween / expectedHours / workdaysLeftInMonth. Matched pair with il_non_working_days + bhr_is_workday + bhr_add_business_days; `npm run test:calendar` fails on any drift
│   │   ├── workHours.ts                # Repair 32 (D6): STANDARD_WORKDAY_HOURS = 8.4, EREV_HOLIDAY_HOURS = 7 — Oren to confirm
│   │   ├── bonusBar.ts                 # Repair 33: barGeometry() — counted / expected / estimate fractions of an upcoming-month bar (pure; runs in my-bonus-overview; npm run test:bonus-bar)
│   │   ├── attendanceMonth.ts          # Repair 32, extended Repair 52: THE monthly attendance model — buildMonthDays(month, entries, today, absences) = every calendar day ascending with type (workday|weekend|holiday|erev|future), pairs (open flagged), hours, absence, status (present|absence:<kind>|missing|open_pair|weekend|holiday|future); monthTotals() (hours, presentDays, presentWorkdays, workdays, workdaysToDate, expectedHours, vacation/sick/unexcused, missingDays, openPairs; identity presentWorkdays + absences + missing = workdaysToDate); approvalBlockers(); ABSENCE_LABEL; monthLabel. Feeds the dashboard card, the employee view, the admin month view and the PDF. `npm run test:attendance-month`
│   │   ├── attendanceApproval.ts       # Repair 52: data layer of the monthly approval — fetchMonthEntries/Absences/Approval, fetchMyPendingApprovals, RPC wrappers requestApproval/approveMonth/reopenMonth (Hebrew DB message passed through, 10s abort), saveAbsence/clearAbsence, employeeMonthOpen (UI mirror of bhr_attendance_month_open), approvalStatusText, fmtDateTimeIL
│   │   ├── attendanceFill.ts           # Repair 55: the fill link — newFillToken() (32 random bytes, base64url, generated in the ADMIN's browser) + sha256Hex, createFillLink (RPC create_attendance_fill_link with the HASH only; returns the URL once), fetchLatestFillLink / revokeFillLink / fillLinkState / fillLinkStatusText (strip line), approvedViaLink, whatsappText/whatsappHref, and the public caller callFill('load'|'save'|'approve') of the attendance-fill Edge Function (token in the POST body, 15s abort, never throws)
│   │   ├── attendanceReportPdf.ts      # Repair 52: "דוח נוכחות" PDF (jsPDF + Noto Sans Hebrew + bidi.ts, same model as the screen): header, every day, totals, "אושר על ידי {name} בתאריך dd/MM/yyyy HH:mm" / "טרם אושר", then (Repair 53, admin download) the "בונוס החודש (לידיעה)" block (בונוס ₪B + the deals) + "חושב נכון ל-dd/MM/yyyy HH:mm · הבונוס אינו חלק מאישור הנוכחות" — its only shekel figures; file `דוח נוכחות - <name> - <MM-yyyy>.pdf`. Fonts via `loadPdfFonts()` (billingReportPdf.ts)
│   │   ├── billingEvents.ts            # Billing event helpers — generation, status, שוטף+X calculation, (Repair 36) isUnsentInvoiceDue() + the send-state rules of buildBillingEventPatch, (Repair 83) splitSendPlan / guaranteeTiedSplitIndex / eventSplitIndex / daysBetween = THE recommended-send (planned) date rule
│   │   ├── sendDate.ts                 # Repair 83: texts + stored-event plan for the recommended send date (eventSendPlan, tooltip, countdown, confirm line, isWithinWarranty) — pure
│   │   ├── attendance.ts               # Attendance helpers — Israel-tz today/time, status, pair-matching hours (dayHours), dayPairs() (check_in→check_out AttendancePair[]), toLocalInputValue() (UTC→browser-local for datetime-local inputs)
│   │   ├── hoursService.ts             # Repair 25: HOURS_SERVICE_NAME ('שירות משאבי אנוש'), resolveHoursServiceTypeId/findHoursServiceTypeId, hoursCloseFields() (close_date = end of period_end's month + closing month/year). Both hours paths (MyHoursView, HoursReportDialog→TransactionDialog) use it. Repair 38: re-exports `computeHoursInvoiceAmount` (defined in finance.ts); used by the TransactionDialog דיווח שעות block (live, derived from hours_total × hourly_rate_used, shown with agorot), its save payload, and `generateTimePeriodBillingEvent` — no other place multiplies hours by rate. Missing rate → amber "תעריף לא מוגדר" + save blocked.
│   │   ├── dates.ts                    # Date/timezone utilities — Israeli locale helpers
│   │   ├── pdf.ts                      # PDF export helpers (jsPDF) — time sheet + billing-report PDFs (the performa PDF was removed in Repair 44)
│   │   ├── paperlessBill.ts            # Repair 74: + ADVANCE_CHARGE, missingNumbersReason (advance = position only), dealItemLine (no candidate → no candidate in the line). Repair 45: pure rules SHARED by the browser and the paperless-invoice edge function (copied by sync:edge) (+ Repair 58: ALLOCATION_THRESHOLD_AGOROT, cleanTaxConfirm, allocationMissing, MSG_NO_ALLOCATION; + Repair 60: REFRESH_ALLOCATION_LABEL, MSG_ALLOCATION_STILL_EMPTY, msgAllocationSaved, MSG_ALLOCATION_AFTER_ISSUE, PAPERLESS_WEB, paperlessDocumentUrl, allocationPdfPath, sameBytes): chargeTypeOf (moved here from billingReport — ONE derivation for the report and the Paperless item line), buildItemLine, billEligibility (D2, Hebrew reasons), buildBillPayload (notify 1/1, NO sCurrency), vatAgorot, pdfStoragePath/pdfDownloadName, isStaleIssuing
│   │   ├── paperlessReceipt.ts         # Repair 56 → Repair 61: pure חשבונית מס/קבלה rules SHARED with the paperless-receipt edge fn (sync:edge). Since Repair 61 the receipt is LINKED, never issued: MSG_RECEIPT_ISSUE_DISABLED, RECEIPT_CONTINUATION_TITLE, LINK_RECEIPT_LABEL, MSG_NO_NEW_RECEIPT, continuationSteps(bill), linkEligibility, rankLinkCandidates (card + InvoiceReceipt + unused number; exact amount → from_bill → newest), preselectCandidate. Kept: payment methods/labels, validatePaymentLines, totalWithVatAgorot, receiptEligibility, awaitsReceipt, billNotClosed, receiptPdfPath, receiptDownloadName, paperlessBillLink. The create payload builders (buildPaymentsPayload/buildReceiptPayload) were REMOVED
│   │   ├── paperlessReceiptClient.ts   # Repair 56 (Repair 61: actions link_search | link_confirm | fetch_pdf | release | refresh_allocation; LinkCandidateView / LinkSearchData): callPaperlessReceipt (never throws, one call per click), downloadStoredReceipt, setBillClosedManually (RPC), sendReceiptEmail (send-billing-email kind 'receipt')
│   │   ├── receiptEmail.ts             # Repair 56: the thank-you e-mail texts (shared with send-billing-email): receiptSubject, receiptAttachmentName, receiptLineKind, receiptLine (neutral wording when names are missing), buildReceiptBody
│   │   ├── paperlessInvoice.ts         # Repair 45: browser caller of the edge function (callPaperlessInvoice — never throws, one call per click, no retry) + downloadStoredInvoice (signed URL → blob link with the Hebrew file name)
│   │   ├── reminderEmail.ts            # Repair 50: THE payment-reminder rules, shared by the dialog, the buttons and the send-payment-reminder edge function (copied by sync:edge): `reminderEligibleFrom(due)` = `addBusinessDays(due, 3)`, `isReminderEligible(event, today)` = `isOverduePayment` (unchanged) + invoice number + unpaid + `today ≥ eligibleFrom`, `reminderPossibleFrom`, `defaultReminderLevel`, fixed Hebrew texts (`buildReminderBody` level 1 / 2 × one / several, `reminderSubject`, `reminderAmountText` = `₪X + מע"מ`), limits. `npm run test:reminder`
│   │   ├── clientRecipients.ts         # Repair 75: new recipient → client card (pure, shared with send-billing-email + send-payment-reminder via sync:edge; `npm run test:client-recipients`): isOwnAddress / isSavableAddress (D5), isOnCard, newRecipients, savableNewRecipients, appendToCardEmail (keeps the card text, ", " + new), filterSaveRequest, saveRecipientsOnCard (server write after 202), savedOnCardText
│   │   ├── emailLog.ts                 # Repair 50: reads of billing_event_emails (client passed in, so the app and QA run the SAME query): `fetchLastUpsell` (Repair 56: kind IN ('invoice','receipt') — the 60-day upsell rule; reminders never) + `fetchLastInvoiceSend` (kind='invoice'), Repair 56 `fetchLastReceiptSend` / `fetchReceiptSends` / `jerusalemDmy`, `fetchReminderStats` (count + last per event), `lastReminderText` ("תזכורת אחרונה: dd/MM/yyyy (n)")
│   │   ├── billingReportDownload.ts    # Repair 51: downloadBillingReport(events) — loadBillingReport + generateBillingReportPdf + Blob/<a download> (new-tab fallback); one function for the row action, the multi-select "הורד PDF" and the mobile באיחור drill
│   │   ├── billingReport.ts            # Repair 44: "דוח חיוב ללקוח" — loadBillingReport(selectedEvents) fetches the full deals + client + sibling events (10s abort), buildBillingReportHtml() builds the A4 RTL print document, openBillingReportWindow() opens it (auto window.print → Save as PDF). Never stored. Contains NO private email
│   │   ├── serviceTypes.ts             # ServiceType/ServiceField types + evalDerived() formula evaluator
│   │   ├── offlineQueue.ts             # idb-keyval offline mutation queue
│   │   └── excelExport.ts              # exportSheetsToExcel() — shared xlsx multi-sheet export helper (Batch 8 Phase 4)
│   │
│   ├── hooks/
│   │   ├── usePaperlessCheck.ts        # Repair 86: THE Paperless expense sync (header button, recon-sync-btn, onIngested): module-level busy/result shared by all callers, 7-minute guard on fresh data, run('click'|'auto')
│   │   ├── useReconResult.ts           # Repair 86: reconcileExpenses on useReconData() — one matcher input for the recon tab and the result dialog
│   │   ├── useSupabaseQuery.ts         # Generic hooks: useTable, useInsert, useUpdate, useDelete
│   │   ├── useSafeMutation.ts          # Mutation wrapper with offline queue support
│   │   └── useIsMobileDevice.ts        # detectMobileDevice()/useIsMobileDevice() — UA regex OR narrow-width+coarse-pointer, reactive. Single source of truth for the mobile hard lock (Batch 8 Phase 1)
│   │   └── useNarrow.ts               # Repair 55: true below 768px (matchMedia) — AttendanceMonthTable `cards`
│   │   └── useReceiptSends.ts         # Repair 56: react-query `['receipt-sends']` (admin) — last sent receipt e-mail per event ("נשלח ללקוח ב-…")
│   │   └── useReminderStats.ts        # Repair 50: react-query `['reminder-stats']` (admin) — sent reminders per billing event, used by the drill, דוחות חיוב rows and the deal dialog
│   │
│   ├── components/
│   │   ├── ui/                         # shadcn/ui primitives — regenerate via CLI, do not edit directly
│   │   ├── Layout.tsx                  # Desktop shell: RTL sidebar (right) + main content
│   │   ├── RequireRole.tsx             # Route guard — checks profile.role
│   │   ├── TransactionDialog.tsx       # Add/edit transaction (dynamic fields from ServiceType)
│   │   ├── PlacementStatus.tsx         # Repair 40: סטטוס השמה field (+ תאריך סטטוס) of TransactionDialog's תאריכים section and its dry-run confirmation dialog; ALL status changes go through set_placement_status
│   │   ├── DeleteTransactionDialog.tsx # Repair 26: deliberate deal delete — shows what is deleted with the deal (billed/paid warning), forces release/move choice for linked hours, calls delete_transaction RPC, inline Hebrew errors, 10s abort
│   │   ├── UnsentInvoicesDialog.tsx    # Repair 36: popup of חשבונות עסקה that should already have gone to the client (isUnsentInvoiceDue), once per full load for admin + administration; mounted in Layout.tsx
│   │   ├── AgreementUploader.tsx       # PDF upload + extract-agreement edge function
│   │   ├── DrillDownDialog.tsx         # Repair 49: THE reusable drill-down (sortable, totals row, group by client, deal/client links, empty/loading/error)
│   │   ├── cashflow/                   # Repair 62: CashflowTable (12 months, every cell → drill, sticky column, own scroll area) · CashflowChart (Recharts) · ExpensesTab ("הוצאות קבועות") · CashflowDialogs (BankBalanceDialog, ExpenseDialog new/edit/duplicate, CashflowSettingsPopover)
│   │   │                               #   + Repair 63: CashflowInsights ("איפה אפשר לחסוך"), ScenarioControls (ScenarioDialog, ScenarioBar) [CashflowHero + CashflowQuarterTable removed in Repair 64]
│   │   │                               #   + Repair 64: CashflowPlanBlocks (NowBlock · PlanBlock · MonthsBlock = the three blocks at the top of /cashflow)
│   │   │                               #   + Repair 68: WhereMoneyWent ("לאן הלך הכסף החודש", between Block 1 and Block 2; AssignDialog for "לא משויך")
│   │   │                               #   + Repair 69: ExpenseReconTab (tab "התאמת הוצאות": header numbers, lists, row actions, Reason/Request/ManualMatch dialogs, close month, PDF)
│   │   │                               #   + Repair 72: ReconNotes ("הערה שלי" in the row panel: input + scope + בדוק, history, result, "אשר והחל") + NoteIcon
│   │   │                               #   + Repair 70: InvoiceMailPanel ("חשבוניות במייל" in התאמת הוצאות: search / forward to Paperless with confirm / draft to עידית + IditDialog / missing list to Oren / ms-expired banner) + useMailRowStates (the mail line on missing rows)
│   │   │                               #   + Repair 82: ReconRequests (RequestDialog · BatchRequestDialog · ApprovedRulesSection "כללים שאישרת") + the proposal chip in ExpenseReconTab
│   │   │                               #   + Repair 85: ReconInbox (PaperlessRejectsCard "פייפרלס — נדחו לאחרונה" · PortalsCard "פורטלים") + the view switch / portal line / mail evidence / auto-forward toggle in ExpenseReconTab
│   │   │                               #   + Repair 86: PaperlessCheckButton (/cashflow header, all tabs: "בדוק מה חדש בפייפרלס" + result dialog)
│   │   │                               #   + Repair 81: EntryChecksSection ("בדיקת הזנות" in התאמת הוצאות) + the P&L error dot
│   │   │                               #   + Repair 78: PnlTab (tab "רווח והפסד": vs עידית, drill + reasons, תזרימי, mapping, PDF/CSV)
│   │   │                               #   + Repair 80: PnlTab "טען תלושים" + payroll note / mapping / PayslipsTable; ExpensesTab "תלוש אחרון" line on salary rows
│   │   │                               #   + Repair 77: ComputedTaxRows (the two locked computed tax rows + "קיזוז מע"מ תשומות (משוער)" + the "פירוט" dialog; "שנה אחוזים" = CashflowSettingsPopover `link` mode)
│   │   │                               #   + Repair 73: InvoiceMailPanel gains the no-document / already-sent lists, "הועברו היום" line, forwards log, the 1-minute feedback poll; ForwardResultChip (row + log chip)
│   │   ├── PaperlessEventActions.tsx   # Repair 46: THE shared admin-only row/deal-dialog actions (הפק/בדוק/PDF/הורד/שלח ללקוח/בטל הפקה). Also new: ReleaseIssueDialog, SendBillingEmailDialog, OutlookConnectionSection; lib: billingEmail.ts (rules, shared with the edge fn), billingReportPdf.ts + bidi.ts + billingReportShared.ts (real PDF), outlookMail.ts (callers); public/fonts/ (Noto Sans Hebrew, OFL)
│   │   ├── SendReminderDialog.tsx      # Repair 50: "שלח תזכורת" (admin only) — ONE reminder per client: the client's reminder-eligible invoices (checkboxes, all checked; at least one), recipients chips, level 1/2 (auto from the checked set, manual override), editable body + "אפס לנוסח המקורי", subject + attachment names preview, Outlook connect banner, empty/loading/error states; calls `sendPaymentReminder`. Mounted by the באיחור drill (desktop) and by PaperlessEventActions (דוחות חיוב row)
│   │   ├── PaperlessReceiptActions.tsx # Repair 56 (Repair 61): THE receipt actions of one event (דוחות חיוב receipt cell + deal dialog green block): "קשר חשבונית מס/קבלה" (Link2 icon, testid receipt-issue-btn kept) / בדוק (legacy unknown → same link dialog) / PDF / הורד / שלח ללקוח / "בטל קישור" + amber "לסגור בפייפרלס" marker (BillClosedDialog) + "נשלח ללקוח ב-…"; מנהלה: passive "ממתין להפקת חשבונית מס/קבלה"; `openIssueSignal` opens the dialog after a payment date is saved. Also ReleaseReceiptDialog
│   │   ├── AllocationNumber.tsx        # Repair 58: AllocationLine ("מספר הקצאה: N" / "לא נדרש" / amber R2 warning) + AllocationAck (confirm checkbox that unlocks "שלח ללקוח"). Repair 60: refreshAllocation(kind, eventId), AllocationLine `refresh` prop ("פתח בפייפרלס" + "רענן מספר הקצאה"), AllocationRowAction (דוחות חיוב cell, only while missing), AllocationRefreshControls (send dialogs)
│   │   ├── PaperlessReceiptDialog.tsx  # Repair 61 (rewritten): "חשבונית מס/קבלה — מסמך המשך בפייפרלס" — summary (card, bill, item line, before VAT / VAT / total incl. VAT, payment date), the 4 Paperless steps + "פתח בפייפרלס" (bill page), "קשר חשבונית מס/קבלה" → ONE search → candidates (exact amount first, "סכום שונה") → "זה המסמך" → success (download / שלח ללקוח / allocation line / close-the-bill notice only when the bill is not shown closed). No Paperless call on open
│   │   ├── SendReceiptEmailDialog.tsx  # Repair 56: the thank-you e-mail (chips, editable body + "אפס לנוסח המקורי", upsell 60-day rule, fixed subject + ONE attachment)
│   │   ├── NewRecipientsSave.tsx       # Repair 75: "חדש" chip marker + "שמור את … בכרטיס הלקוח" checkboxes + success line, used by the three send dialogs (see "New recipient → saved on the client card")
│   │   ├── PaperlessIssueDialog.tsx    # Repair 45 (Repair 46: success step gains "שלח ללקוח"): "הפקת חשבון עסקה בפייפרלס" (admin only). mode 'issue': console summary (card + ח.פ, item line, before VAT, 18% VAT, total, "המסמך יופק בפייפרלס ולא יישלח ללקוח") → Paperless PREVIEW requested once on open (image + "מספר צפוי: N", never shown as the real number; "הפק חשבון עסקה" disabled until it loads; iCode 5 → message + manual "נסה שוב") → issue → success (הורד חשבון עסקה · דוח חיוב ללקוח · "הורד PDF מפייפרלס" when no PDF). mode 'reconcile' (status unknown): "בדוק בפייפרלס" → matches → "זה המסמך" / "לא הופק מסמך — אפשר הפקה חוזרת"
│   │   ├── PaperlessLinkSection.tsx    # Repair 43: "כרטיס בפייפרלס" section of the Clients dialog (admin + administration only): searchable picker over the cached Paperless clients (name + ח.פ), "נקה קישור", "רענן רשימה מפייפרלס" + last-sync time, amber ח.פ-mismatch warning. Edits form state only — the link is saved by the dialog's normal save
│   │   ├── BonusWidget.tsx             # Compact per-employee bonus card (current month, actual + תחזית) on AdminDashboard — mounted there since Repair 16 (previously built but never wired in anywhere)
│   │   ├── ClientPicker.tsx            # Autocomplete client selector. Repair 31: for role recruiter it searches through the `search_clients_for_picker` RPC (clients has no recruiter SELECT). Repair 29: arrow-key/Enter navigation (Esc closes), optional `popoverClassName` (BillingReports passes `min-w-[16rem] max-h-72`); defaults unchanged — TransactionDialog still doesn't auto-open
│   │   ├── SortableHead.tsx            # Shared sortable <TableHead> + SortState/toggleSortKey/compareBySort (Repair 8). Repair 30: label + indicator sit at the RIGHT edge (`justify-start` in RTL; indicator aligned with the label's last line) on every table that uses it
│   │   ├── BrandLogo.tsx               # Repair 30: THE React placement of the company logo — `<BrandLogo variant="navy|white" size={px height} />` (navy on light, white on dark). Never draw/inline the mark any other way
│   │   ├── RecruiterAttendanceMonth.tsx # Repair 32 (Repair 52): an EMPLOYEE's own attendance by month — recruiter AND מנהלה (`?month=YYYY-MM&missing=1`); editable in the current month or a past month sent for approval until she approves it (RLS-enforced); approval panel (blockers that jump to their row, confirmation, "אושר ב-…")
│   │   ├── attendance/AttendanceMonthTable.tsx   # Repair 52: THE month view table (one row per day, date + weekday on every row, pairs stacked in their day, weekend/holiday/absence/missing/open styling, absence picker חופש/מחלה/היעדרות ללא אישור, "הוסף דיווח"); used by the employee view and the admin month view. Repair 55: optional `api` (MonthEditApi — absence writes), `mode` ('console'|'public'), `cards` (one card per day below 768px); exports AbsencePicker/DayActions. Without the new props it is unchanged
│   │   ├── attendance/monthEditApi.ts  # Repair 55: MonthEditApi {savePair, deletePair, saveAbsence, clearAbsence} → null | Hebrew error. consoleMonthApi(profileId) = the Repair 52 writes (consoleSavePair moved verbatim out of AttendanceReportDialog); the public page builds one on the Edge Function
│   │   ├── attendance/AttendanceCorrectionView.tsx # Repair 55 (C2): THE "השלמה ואישור" screen — summary (שעות · ימים מדווחים · ימים חסרים · כניסות ללא יציאה), "מה נשאר להשלים" (each missing workday / open pair fixable on its own line: reason picker, "הוסף דיווח", "השלם יציאה" / delete; a line vanishes when resolved), the full AttendanceMonthTable (cards on a phone), the bonus block, sticky approve bar (disabled with the blockers → confirm). Shared by the console dialog and /fill/:token
│   │   ├── attendance/AttendanceCorrectionDialog.tsx # Repair 55 (C2): full-height RTL dialog the banner opens (employee's own month, same query keys as RecruiterAttendanceMonth, approveMonth RPC); after approval "תודה, הדוח אושר" → closes → banner gone
│   │   ├── attendance/FillLinkControls.tsx # Repair 55: admin strip controls — FillLinkButton ("שלח קישור למילוי" → dialog: URL shown ONCE, "העתק קישור", "שלח בוואטסאפ" wa.me text, "בתוקף עד"), FillLinkStatus (link line + "בטל קישור"); useFillLink.ts = its query (['admin-month','fill-link',…])
│   │   ├── attendance/AttendanceReportDialog.tsx # Repair 52: the add/edit pair dialog (moved out of RecruiterAttendanceMonth; also the admin "הוסף דיווח" for an employee) + israelToIso()
│   │   ├── attendance/AttendanceApprovalBanner.tsx # Repair 52: "דוח הנוכחות של {חודש} ממתין לאישורך" — desktop (Repair 55: a button that opens AttendanceCorrectionDialog; it used to link to the month already on screen — a no-op) on the recruiter dashboard, מנהלה dashboard, /attendance; mobile (text + "היכנס/י מהמחשב כדי להשלים ולאשר") on /m and /m/attendance
│   │   ├── attendance/MonthBonusSection.tsx # Repair 53: "בונוס החודש (לידיעה)" card (בונוס · deal list · "חושב נכון ל-"; "עד כה" chip in the current month); employee: hidden without a bonus model; admin: "לא הוגדר מודל בונוס"
│   │   ├── attendance/useMonthBonus.ts # Repair 53: useMyMonthBonus (my-bonus-overview { month }) + useAdminMonthBonus (['bonus-events'] + the employee's bonus_model, admin only)
│   │   ├── recruiter/UpcomingBonusPanel.tsx # Repair 33: the recruiter's forward-looking bonus panel (month cards, deal list, CTA, legend) — reads only the my-bonus-overview payload
│   │   ├── LabeledToggle.tsx           # Labeled switch/toggle
│   │   ├── MobileAutoRoute.tsx         # Mobile hard lock: redirects any mobile device to /m on every navigation (re-evaluates via useIsMobileDevice, no one-shot guard, no bhr_force_desktop opt-out — Batch 8 Phase 1). Only exception: /fill/* (Repair 55 — also rendered outside it)
│   │   ├── ProfileEditor.tsx           # Inline profile edit form
│   │   └── UserEditDialog.tsx          # Admin dialog: edit user profiles + roles
│   │
│   ├── pages/
│   │   ├── FillPage.tsx                # Repair 55: PUBLIC /fill/:token — logo, "דוח נוכחות — {חודש yyyy}", "שלום {שם פרטי}, …", AttendanceCorrectionView on the Edge Function; fatal states = a message page with no data; noindex/no-referrer meta
│   │   ├── Login.tsx                   # Login form (email + password)
│   │   ├── SetPassword.tsx             # Password reset / first-login flow. ⚠ Routing gates on `recoveryMode` ONLY (arrived via reset/magic link), NOT on `profiles.password_set` (Repair 5b) — a normal login session always goes to the app, so a stale password_set=false can never trap a user. password_set is still written true on a successful set; it is not a routing gate. PKCE recovery detected via ?code/?type=recovery query params + #type=recovery hash (Repair 5).
│   │   ├── Dashboard.tsx               # Role-aware: loads correct dashboard per role
│   │   ├── Clients.tsx                 # Client list + ClientDialog (create/edit). Repair 35 columns: שם לקוח · איש קשר · נייד · עמלה % · ימי אחריות (sortable) · סוג הסכם (agreementTypeLabel, not sortable) · תעריף/שעה · סטטוס (inline Switch) · פעולות. Status filter "סטטוס:" פעילים/לא פעילים/הכל in the URL (?status=active|inactive). Admin + administration. **Repair 43: column פייפרלס inserted after סטטוס, before פעולות (green ✓ with the card name as tooltip / amber "לא מקושר" badge) and the dialog section "כרטיס בפייפרלס" (PaperlessLinkSection) as its last section; the four paperless_* columns are in the save payload ONLY when the user changed the link in the dialog (`paperless_dirty`).**
│   │   ├── Transactions.tsx            # Transaction table: filters, inline edit, export
│   │   ├── AuditLog.tsx                # Repair 24: /audit-log (admin) — filters (date/user/entity/search), 50-row pages, Hebrew field diffs via get_audit_log()
│   │   ├── Attendance.tsx              # Check-in/out + daily attendance report (report = admin/administration). V2: two-phase check-out with optional note (≤250); today's-log + report show check_in→check_out pairs (report = one TableRow per pair, name/date only on first); employee 'תיקון' edit-request form (insert into attendance_edit_requests); admin pencil direct-edit + 'בקשות תיקון ממתינות' approve/reject panel. Edit forms use toLocalInputValue() so datetime-local shows Israel local time. Repair 12: admin-only AdminDeleteButton (trash, two-step inline 'מחק? כן/ביטול') in the פעולות column deletes both pair entries; /attendance sidebar link now allows admin too (Layout.tsx).
│   │   ├── BillingReports.tsx          # דוחות חיוב (Repair 29). **Layout = Repair 57 (2026-12-09; replaces the Repair 30/36 width rules):** `table-fixed` + explicit `<colgroup>` (`COLS` in the file) — compact set below 1700px (☐ 2.25rem · לקוח 6.75 · שירות 5 · תיאור = the rest · סכום 5 · סטטוס 5 · תאריך חיוב מתוכנן 4.5 · מספר חשבון עסקה 8 · תאריך הפקה 5.25 · נשלח ללקוח 3.5 · תאריך תשלום צפוי 4.75 · מספר חשבונית מס קבלה 7 · תאריך תשלום 5.75 incl. 1rem card-edge padding), roomy set from 1700px (לקוח 10 · שירות 5.5 · סכום 6.5 · dates 5.5/6.5/7.5 · documents 8.5/7.5 · נשלח 4); measured at 1440 the table is 1106px in a 1106px wrapper (תיאור ≈ 6.4rem), at 1920 תיאור ≈ 26rem. Free space goes to תיאור (and לקוח in the roomy set). Headers: right-aligned, wrap to two lines (text unchanged), tinted; סטטוס + נשלח ללקוח headers centered over centered content. Cells: one padding (`CELL` px-1.5 py-2, document cells px-1), all `align-middle`, light row divider, row hover, min row height 4.25rem. סכום = left-aligned `tabular-nums`; סטטוס = chip(s) centered; לקוח / תיאור = 2-line clamp + `title`; שירות = text-xs, 2 lines ("שירות משאבי אנוש" wraps). Inline inputs h-8 text-xs: empty + editable = dashed box with "—"; dates via `InlineDate` = display dd/MM/yy (or "—") over the SAME native date input (transparent until focused; on focus it widens to 7.5rem, anchored to the cell's left edge); value/onChange/onBlur save logic untouched. Row actions (compact mode of PaperlessEventActions / PaperlessReceiptActions, used only here): ONE line of 24px icon buttons with Hebrew `aria-label` + tooltip (הפק / בדוק / PDF / הורד / שלח ללקוח / שלח תזכורת / בטל הפקה, then "הורד דוח" via the `extra` prop; מנהלה gets "הורד דוח" alone in `row-actions-plain`); "תזכורת אחרונה …", "נשלח ללקוח ב-…" and the amber "● לסגור בפייפרלס" marker = compact muted second line (one line, truncated + title). **Scroll area:** the table wrapper (`billing-table-wrap`, `overflow-auto`, max height `max(24rem, 100dvh − 15rem)`) is the table's own scroll area — header sticky at its top, totals `<tfoot>` sticky at its bottom (סה"כ under סכום, the buckets under סטטוס…תאריך תשלום; testids unchanged), and below ~1430px it scrolls sideways (table min width 69rem) with ☐ + לקוח sticky on the right. (Sticking to the PAGE is impossible: Layout's `<main>` is overflow-y-auto but the document scrolls.) Client picker uses `compact` to match the h-8 neighbours. Rows = billing events + one virtual "טרם חויב" row per deal with `ungeneratedRemainderAgorot` > 0 (read-only, not selectable, click opens TransactionDialog; hidden while a date range is set). Events of unapproved deals show an amber "ממתין לאישור" badge, inputs + checkbox disabled. סטטוס header = sort + BILL_BUCKETS popover (default = all but מבוטל; cancelled events fetched only when מבוטל selected). URL: `bill=` (comma list), `client=`. Totals in agorot: טרם חויב + ממתין לתשלום + שולם = סה"כ of visible rows. Column-fit rule: all 13 columns visible at ≥1440px with no horizontal scroll (Repair 57 widths above — before Repair 57 the table had drifted to 1235px in 1121px at 1440). Repair 36 order: ☐ · לקוח · שירות · תיאור · סכום · סטטוס · תאריך חיוב מתוכנן · מספר חשבון עסקה · תאריך הפקה · **נשלח ללקוח** (checkbox, optimistic + 10s abort + rollback, "—" without an invoice or on remainder rows, red dot + "היה צריך להישלח ב-dd/MM/yyyy" when unchecked and send date < today) · תאריך תשלום צפוי · מספר חשבונית מס קבלה · תאריך תשלום. Filter toggle "טרם נשלחו ללקוח" = URL `unsent=1` (isUnsentInvoiceDue); at 1024px the table scrolls inside its card with checkbox + לקוח sticky on the right (Repair 57: inside the same scroll area as the sticky header). Sidebar order: … עסקאות → דוחות חיוב → יומן שעות … **Repair 44: the selection-bar button "הפק חשבון עסקה" (jsPDF performa) was REPLACED, same position, by "דוח חיוב ללקוח" (FileText icon, `data-testid="billing-report-btn"`): one client only (existing "ניתן לייצא ללקוח אחד בלבד" guard), one block per selected event ordered by deal then event_index — גיוס: מספר משרה · שם המשרה · שם המועמד · תאריך תחילת עבודה · שכר (`custom_fields.final_salary`) or "שכר משוער" (`salary`) · אחוז עמלה · סוג החיוב (מקדמה = `advance_applied > 0`; otherwise the event's share of the deal's non-cancelled non-advance events, rounded: 30% / 70% / 100%) · סכום לפני מע"מ · מספר חשבון עסקה; non-גיוס: תיאור · סכום · מספר חשבון עסקה; missing = "—"; footer total (agorot) + "הסכומים אינם כוללים מע"מ". Header: logo, BANANI HR, מנחם בגין 44 תל אביב, 052-2331135, oren@banani-hr.com, banani-hr.com. Document `<title>` = default PDF file name. Fetch failure → inline Hebrew error, no window. Selection bar visible to admin + administration (the route's roles).** **Repair 41: the client name in a billing-event row is a `<button data-testid="open-deal-link">` that opens the deal in the in-place `TransactionDialog` (whole row NOT clickable — inline fields live there). Deal resolved from the `deals` query, by-id fallback fetch (10s abort, Hebrew inline row error) if absent; rows only render after `deals` loaded, so the fallback is a safety net. On dialog close: refetch events + deals and prune `selectedIds` of events that no longer exist. Remainder rows keep their whole-row click.**
│   │   ├── Cashflow.tsx                # Repair 64 layout: Blocks 1–3 (plan basis) + collapsed "כלים מתקדמים" (toggles, settings, 12-month chart + table, scenario, insights, ללא מועד); tab "הוצאות קבועות"; Repair 69: third tab "התאמת הוצאות" (`?tab=recon&rm=YYYY-MM`, own loading/error, never waits for the forecast); drill-downs via DrillDownDialog (Repair 62)
│   │   ├── FinanceReport.tsx           # Repair 23: דוח כספי שנתי body (sections A/B/C + Excel export), rendered by Reports.tsx
│   │   ├── Reports.tsx                 # Admin-only דוחות section — TWO reports behind a picker (דוח גיוסים default + דוח כספי שנתי, Repair 23; both stay mounted so each keeps its filters). דוח גיוסים: KPIs + לפי מוביל/לקוח/משרה breakdowns with drill-down + Excel export (Batch 8 Phase 4)
│   │   ├── Bonuses.tsx                 # Per-employee card: actual vs. forecast stats, two-layer progress bar, sortable per-month DEALS table (one row per deal, expandable payments; click a row → TransactionDialog; Repair 27) + partial-collection and ללא צפי השלמה sections, stacked 12-month chart (Repair 16 — tier table removed, moved to Team only)
│   │   ├── Team.tsx                    # Team member management
│   │   ├── Services.tsx                # Dynamic service type builder (admin only)
│   │   ├── Suppliers.tsx               # Supplier management
│   │   ├── Users.tsx                   # User management (admin only). Repair 54: status filter פעילים/לא פעילים/הכל (`?status=active|inactive|all`, default active), column סטטוס (+ תאריך השבתה in the inactive view), "השבת משתמש" (DeactivateUserDialog) / "הפעל מחדש", מחק disabled with tooltip when the user has records
│   │   ├── Profile.tsx                 # Current user's own profile
│   │   │
│   │   ├── dashboards/
│   │   │   ├── AdminDashboard.tsx          # Admin-only. Section order: PendingApprovalsCard · YtdKpiRow (מתחילת השנה) · לוח תשלומים צפוי · monthly הכנסה chart + חיובים קרובים · ServiceTypeBreakdown · lead card (הכנסה + deals per lead) · BonusWidget · חיובים אחרונים. **Repair 69.0 (Oren-approved): the 4-card KPI row (טרם חויב · ממתין לתשלום · תקבולים החודש · תקבולים YTD) was REMOVED** — do not restore it
│   │   │   ├── MonthTargetCard.tsx         # Repair 67: solid colours from moneyStateColors, swatch legend, segment tooltips. Repair 65: incl. VAT only, 4-part bar (נכנס · בפירעון · באיחור · חסר) from the host's `due` (= the due card's numbers), same formatter as the drills. Repair 64: "יעד החודש" at the top of תמונת מצב (desktop + /m) — usePlanBasis(), progress bar, status, link to /cashflow (desktop only)
│   │   │   ├── StatusPicture.tsx           # Repair 64: rows 2+3 merged into "צריך להיכנס החודש" (DueCard, combined drill r23). Repair 49: "תמונת מצב" — the admin dashboard's top section (rows, tiles, drill-down state, deal round-trip, shared הפק action, BonusLine); admin only
│   │   │   ├── YtdFinance.tsx              # Repair 22: YtdKpiRow + ServiceTypeBreakdown (own queries, per-section loading/error states)
│   │   │   ├── AdministrationDashboard.tsx # דשבורד גבייה (administration role + admin's גבייה tab). Repair 28: every number from finance.ts `collectionMonth()` on due_date / isOverduePayment (hero = C÷T, KPIs O · R_late · P · W, aging by days past due_date, top-10 late); selects invoice_date + due_date
│   │   │   └── RecruiterDashboard.tsx
│   │   │
│   │   ├── hours/
│   │   │   ├── HoursPage.tsx           # Thin header + renders unified MyHoursView (no tabs — Repair 7)
│   │   │   ├── MyHoursView.tsx         # Unified hours view. Role-aware: admin+administration see ALL employees' hours (עובד/ת filter via list_profiles_for_attendance RPC); recruiters see only their own. Admin-only הפק חיוב שעות billing + billed-row locking. (Repair 7)
│   │   │   ├── HoursEntryDialog.tsx    # Add/edit single hours entry — editable auto-calc hours field; client locked to read-only when preset from filter. Repair 84: `sm:max-w-lg` (a bare `max-w-lg` never applies — DialogContent's own `sm:max-w-sm` wins), תאריך on its own full-width row, then משעה | עד שעה | שעות in `grid-cols-3` (`min-w-0` cells, `w-full` inputs) — never put the date in the same row: DateInput has min-w 150px
│   │   │   ├── HoursReportDialog.tsx   # Hours report — browser-native print to styled RTL HTML (no jsPDF); + צור עסקה מהדוח
│   │   │   └── common.ts              # Shared types + utilities for hours module
│   │   │
│   │   └── mobile/
│   │       ├── MobileLanding.tsx       # /m index for NON-admin roles — full-screen section picker (שעות/נוכחות), zero chrome (no MobileShell wrapper). Admin's /m index redirects to /m/dashboard (`MobileIndex` in App.tsx)
│   │       ├── MobileDashboard.tsx     # Repair 50: /m/dashboard — admin only, READ-ONLY: `<StatusPicture variant="mobile" />` + a "רענן" button; any other role → <Navigate to="/m">
│   │       ├── MobileShell.tsx         # /m/dashboard|hours|attendance|profile layout — purple-950 header + safe-area bottom nav (no sidebar). Repair 50: admin gets a 4th tab "דשבורד" as the FIRST item (grid-cols-4); everyone else keeps the 3 tabs
│   │       ├── MobileHours.tsx         # Mobile hours: month stepper, summary card (Repair 81: + admin-only "סכום: ₪X (לפני מע"מ)" via hoursAmount.ts), tap-to-expand cards w/ edit+delete (billed rows locked), FAB add. Repair 79: day groups are plain blocks (not the flex Card), sheet has its own header (title right, ✕ left, no default absolute ✕), px-4 + bottom safe-area, date full-width row + משעה|עד שעה below 420px (`.m-native-dt` in index.css), save raced against a hard 10 s (Hebrew error, form kept)
│   │       ├── MobileAttendance.tsx    # Mobile check-in/out (no report). V2: two-phase check-out note + pair display in today's log. Redesign: in-page title+date header.
│   │       └── MobileProfile.tsx       # Mobile profile view
│   │
│   └── assets/
│       └── hero.png
│
├── supabase/
│   ├── functions/
│   │   ├── impersonate-user/index.ts   # Edge function: admin generates one-time magiclink to log in AS a target user ("התחבר בתור"). ✅ DEPLOYED 2026-06-01 via the Supabase dashboard in-browser editor, back when `SUPABASE_ACCESS_TOKEN` was expired (verified: it now works, HTTP 200 — see the standing rule at the top of this file; deploy via CLI/Management API normally). verify_jwt=true.
│   │   ├── delete-user/index.ts        # Edge function: delete auth user (active admin only). Repair 54: 409 `has_records` "למשתמש יש רשומות במערכת — ניתן רק להשבית אותו." when user_offboarding_summary.total_records > 0
│   │   ├── attendance-fill/            # Repair 55: PUBLIC (verify_jwt=false — the token is the credential). handler.ts (dependency-injected) + index.ts + generated lib/ (attendanceMonth, bonusMonth, …). POST {action:'load'|'save'|'approve', token, changes}; SHA-256 of the token → bhr_fill_link_* (service role); rate limit 30/min per token + 60/min per IP (bhr_fill_rate_hit) → 429; any wrong token → the same {ok:false, code:'invalid', 'הקישור אינו תקין'}. Deploy: npm run sync:edge && npm run deploy:edge -- attendance-fill --no-verify-jwt
│   │   ├── set-user-active/index.ts    # Repair 54: THE deactivate / reactivate path (verify_jwt=false, caller must be an ACTIVE admin; refuses self + the last active admin). Deactivate = optional reassign_open_deals under the admin's JWT → status inactive + deactivated_at/by → GoTrue ban 876000h → bhr_revoke_user_sessions; rollback on failure. Reactivate = unban → active, fields cleared
│   │   ├── paperless-clients/index.ts  # Repair 43: POST {action:'sync'} → clients.search(sName:"") → upsert public.paperless_clients (+ delete rows no longer in Paperless). JWT + profiles.role admin|administration (else 403). Returns {ok,count,synced_at} or {ok:false,error(Hebrew by iCode),iCode}. Never returns/logs the key or aParams. Deploy: npm run sync:edge && npm run deploy:edge -- paperless-clients
│   │   ├── paperless-invoice/          # Repair 45: ISSUE a חשבון עסקה in Paperless. index.ts (verify_jwt, wires the REAL Paperless helper only) + handler.ts (all logic, dependency-injected so scripts/r45/harness.mjs runs it with a MOCK Paperless — no env flag can swap the mock in production) + generated lib/. POST { action: 'preview'|'issue'|'reconcile'|'fetch_pdf', event_id, … }; admin only (403 for מנהלה/recruiter); every D2 rule re-checked from DB data; responses are HTTP 200 { ok:false, code, error(Hebrew), iCode } for Paperless/business errors. Deploy: npm run sync:edge && npm run deploy:edge -- paperless-invoice
│   │   ├── paperless-receipt/          # Repair 56 → Repair 61: LINKS a חשבונית מס/קבלה made in Paperless as "מסמך המשך" (never issues one). handler.ts (dependency-injected; scripts/r61/harness.mjs runs it with a MOCK Paperless) + index.ts + generated lib/. POST { action: 'link_search'|'link_confirm'|'fetch_pdf'|'release'|'refresh_allocation', event_id, token? }; preview / issue / reconcile → {ok:false, code:'receipt_issue_disabled'}; admin only (403). Deploy: npm run sync:edge && npm run deploy:edge -- paperless-receipt
│   │   ├── send-billing-email/         # (Repair 56: + kind 'receipt' — the thank-you e-mail with the receipt PDF only; never touches invoice_sent) Repair 46: POST {event_id,to[],body,upsell_key,report_pdf_b64}; admin only. handler.ts (dependency-injected, QA runs it against a MOCK Microsoft) + index.ts + generated lib/. Graph /me/sendMail from Oren's own mailbox. Repair 75: + save_to_client / save_client_id → appended to clients.email after 202 (wrong_client before sending on a mismatch), response saved_to_client
│   │   ├── send-payment-reminder/      # Repair 50: POST {client_id,event_ids[],to[],body,level}; admin only (403 otherwise). handler.ts (dependency-injected, QA runs it against a MOCK Microsoft) + index.ts + generated lib/. Re-validates everything server-side (see "Payment reminders"). Deploy: npm run sync:edge && npm run deploy:edge -- send-payment-reminder. Repair 75: + save_to_client (see send-billing-email)
│   │   ├── ms-oauth-start/ , ms-oauth-callback/  # Repair 46: Outlook connection (PKCE, encrypted state; callback is verify_jwt=false). Shared Deno code in _shared/{tokenCrypto,msGraph,msOauth}.ts (copied by sync:edge)
│   │   ├── finance-sync/               # Repair 68: POST {action:'sync'|'status'}, verify_jwt + admin (403 otherwise). handler.ts (dependency-injected store + fetch + xlsx reader; scripts/r68/qa-sync.mjs runs it against a MOCK Graph) + index.ts (npm:xlsx@0.18.5) + generated lib/ (financeImport, msGraph, tokenCrypto). GET-only on Graph; every item confined to the configured FINANCE folder. Deploy: npm run sync:edge && node scripts/deploy-edge.mjs finance-sync
│   │   ├── paperless-expenses/         # Repair 69: POST {action:'sync'|'status'}, verify_jwt + admin (403 otherwise). handler.ts (dependency-injected; scripts/r69/qa-sync.mjs runs it against a MOCK Paperless) + index.ts + generated lib/ (paperlessExpenses, paperless). sync = ONE documents.search {iDocType:1, 01/01/2026 → today}; refuses while a run < 2 min is running; an empty answer never removes anything; iCode 5 → busy. READ-ONLY on Paperless. Deploy: npm run sync:edge && node scripts/deploy-edge.mjs paperless-expenses
│   │   ├── invoice-mail-search/        # Repair 70: POST {action}; manual (JWT + admin, 403 otherwise): status · search (READ-ONLY on the mailbox) · feedback (Repair 73: Paperless's answers, READ-ONLY; preview:true writes nothing) · forward (ids, only to settings.paperless_inbox; Repair 73: refuses no_document / prior_forward) · find_idit · set_idit · draft_idit (pdf_b64) · send_missing; cron (header x-bhr-cron = R70_CRON_SECRET, constant-time) only 'tick' = dispatch the queue + the monthly state machine. handler.ts (dependency-injected; scripts/r70/harness.mjs runs it with a MOCK Microsoft) + index.ts + generated lib/ (expenseMatch, invoiceMail, tokenCrypto, msGraph, msMail, + Repair 85 mailAutomation). Repair 85 actions: auto_search · inbox_scan · inbox_fix · inbox_done; the cron tick also runs the inbox scan or the automatic search. Uses the NEWEST ms_mail_connections row (Oren's), refresh scope MAIL_RW_SCOPE. Deploy: npm run sync:edge && node scripts/deploy-edge.mjs invoice-mail-search
│   │   ├── entry-checks/               # Repair 81: POST {action}: run (admin) · status · digest (preview) · cron tick (R70_CRON_SECRET: run after a new sync / daily + the Sunday 09:30 digest via Resend to oren@ only). handler.ts (DI) + index.ts + generated lib/. Deploy: npm run sync:edge && node scripts/deploy-edge.mjs entry-checks
│   │   ├── pnl-sync/                   # Repair 78: POST {action}: status · load_idit (Graph GET only → bucket idit-reports → iditPnl parse) · sync_income (ONE read-only Paperless search) · cron tick (R70_CRON_SECRET; Repair 80: + one payroll batch) · load_payslips (Repair 80, payroll.ts: Graph GET only, ≤6 PDFs per call → `more`). handler.ts (DI) + index.ts (pdfjs lazy, DOMMatrix stub) + generated lib/. Deploy: npm run sync:edge && node scripts/deploy-edge.mjs pnl-sync
│   │   ├── recon-note-check/           # Repair 72: POST {action:'check', note_id}; verify_jwt + admin (403). handler.ts (dependency-injected Claude + mail search; scripts/r72/harness.mjs runs it with a MOCK Claude) + index.ts (the real Claude call + invoice-mail-search search_one under the caller's JWT) + generated lib/ (expenseMatch, movementEvidence, noteChecks). Deploy: npm run sync:edge && node scripts/deploy-edge.mjs recon-note-check
│   │   ├── release-paperless-issue/    # Repair 46: bhr_release_paperless_issue RPC under the caller's JWT + MOVE of the PDF to released/
│   │   ├── _shared/paperless.ts        # Repair 43 (+ Repair 45: PaperlessError.status/sMessage, paperlessIssueMessage(), isDefiniteRefusal(), MSG_ALLOCATION): THE Deno Paperless HTTP helper (PUT + X-API-KEY, PaperlessError, paperlessMessage(iCode): 5→"פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות", 1/4→"מפתח ה-API של פייפרלס לא תקין", else "שגיאה מפייפרלס (קוד N)", searchAllClients()). Source of truth; sync:edge copies it to <fn>/lib/paperless.ts (generated — never edit). Phase 3 reuses it
│   │   └── extract-agreement/          # Edge function: extract agreement fields from PDF via Claude
│   │       ├── index.ts
│   │       └── prompt.md               # Versioned system prompt for extraction
│   └── migrations/                     # Applied in order — true live schema state
│       ├── 20260418_1_rls_no_recursion.sql
│       ├── 20260418_2_improvements_batch2.sql    # service_types, client_time_log_permissions, hourly_rate
│       ├── 20260418_roles_and_rls.sql             # three-role model (admin/recruiter/administration)
│       ├── 20260422_refinements_batch3.sql        # transaction.kind, billing_reports
│       ├── 20260422_2_flexible_billing_reports.sql
│       ├── 20260426_suppliers.sql                 # suppliers table + transaction supplier fields
│       ├── 20260509_phase1_clients.sql            # Phase 1: client financial fields (payment_split_json, advance_*, payment_terms, etc.)
│       ├── 20260509_phase2_transactions.sql       # Phase 2: billing_events table, transaction approval fields
│       ├── 20260512_billing_events_paid_status.sql  # Repair 2: 'paid' status added to billing_events CHECK constraint
│       ├── 20260530_attendance_log.sql              # Feature: attendance_log table, work_date trigger, RLS, list_profiles_for_attendance()
│       ├── 20260531_hours_administration_read.sql   # Repair 7: additive SELECT RLS so administration reads all hours_log rows
│       ├── 20260601_attendance_edit_requests.sql    # Feature: Attendance V2 — attendance_edit_requests table + RLS (insert/select own, admin update)
│       ├── 20260712_atomic_save_transaction.sql     # Fix: save_transaction_with_events() SECURITY DEFINER RPC — atomic transaction+billing_events save (see Billing Events § Persistence)
│       ├── 20260913_due_date.sql                    # Feature: Expected Payment Date — billing_events.due_date/due_date_is_manual, trigger-maintained, retroactive backfill
│       ├── 20260913_2_due_date_freeze_paid.sql       # Same-day fix: freeze due_date against auto-recompute once an event is paid/cancelled (see Phase History)
│       ├── 20261003_hours_billing_rpc.sql            # Repair 15: save_transaction_with_events gains period_start/period_end/hours_total/hourly_rate_used; retroactive backfill
│       ├── 20261003_collection_model.sql             # Repair 17: billing_events.invoice_date (real חשבון עסקה date, distinct from the planned billing_date); due_date from COALESCE(invoice_date, billing_date) — superseded by Repair 19, invoice_date only; drops 4 dead transactions columns
│       ├── 20261004_payment_terms_integrity.sql      # Repair 18: due_date never invented — SECURITY DEFINER fix + strict terms parser (NULL, never a 30-day default)
│       ├── 20261006_business_days_and_event_index.sql # Repair 19: two-shape payment terms (eom/business — מיידי = 5 business days Sun-Thu), invoice_date-only due_date basis, event_index unique constraint
│       ├── 20261006_2_drop_billing_percent.sql       # Repair 19: drops the dead transactions.billing_percent column
│       ├── 20261017_audit_log.sql                    # Repair 24: audit_log table + bhr_audit_row triggers (transactions/billing_events/clients) + get_audit_log()
│       ├── 20261017_hr_service_hours.sql             # Repair 25: seeds service_types 'שירות משאבי אנוש' (no dynamic fields)
│       ├── 20261018_delete_transaction.sql           # Repair 26: delete_transaction(p_id, p_hours_action, p_target_transaction) SECURITY DEFINER; hours_log joins the audit log (bhr_audit_row hours_log branch + trigger + audit_log CHECK)
│       ├── 20261019_recruiter_portal.sql / 20261019_2_recruiter_lockdown.sql  # Repair 31
│       ├── 20261020_repair32_hebrew_literals_fix.sql # Repair 32 hotfix: re-creates search_clients_for_picker + delete_transaction whose Hebrew literals were corrupted (U+FFFD) by a shell-piped apply
│       ├── 20261020_il_working_days.sql              # Repair 32: il_non_working_days (19 rows) + bhr_is_workday + holiday-aware bhr_add_business_days (STABLE, SECURITY DEFINER, anon revoked)
│       ├── 20261020_2_attendance_recruiter_window.sql # Repair 32: recruiter attendance writes limited to the current month (RLS)
│       ├── 20261022_repair35_picker_and_client_status.sql # Repair 35: picker always returns p_id; clients.status CHECK/NOT NULL/default
│       ├── 20261023_repair36_invoice_sent.sql        # Repair 36: billing_events.invoice_sent / invoice_send_date / invoice_send_date_is_manual + trigger + save RPC INSERT list + backfill
│       ├── 20261128_repair40_placement_status.sql    # Repair 40: transactions.placement_status/_date/_original_net (+CHECKs, guard trigger), billing_events.cancelled_reason, set_placement_status() RPC (+dry-run), my_deals returns the status
│       ├── 20261204_2_repair45_paperless_issue.sql # Repair 45: billing_events.paperless_issue_status/_started_at/_document_id/_pdf_path/_error (+CHECK), bhr_claim_paperless_issue(), guard trigger trg_billing_events_guard_paperless, save_transaction_with_events + bhr_apply_placement_status protect issuing/unknown/issued events, private bucket paperless-invoices (+ pi_read_admin)
│       ├── 20261204_repair43_paperless_client_links.sql # Repair 43: clients.paperless_client_id/_name/_linked_at/_link_source (+CHECK) + paperless_clients cache table (RLS select admin|administration, no client writes)
│       ├── 20261205_2_repair48_fallen_net_sync.sql # Repair 48: bhr_sync_fallen_net + trigger trg_billing_events_sync_fallen_net; bhr_apply_placement_status same-date resync
│       ├── 20261205_repair46_release_and_outlook.sql # Repair 46: ms_mail_connections (no client access), billing_event_emails (admin SELECT), get_my_mail_connection(), bhr_release_paperless_issue()
│       ├── 20261206_2_repair52_attendance_month_approval.sql # Repair 52: attendance_absences + attendance_month_approvals (+CHECKs, guard/flag/clear triggers), bhr_attendance_month_open (edit window, replaces D5 in RLS), bhr_attendance_month_check (internal), RPCs request/approve/reopen, audit_log CHECK + bhr_audit_row branches
│       ├── 20261206_repair50_payment_reminders.sql # Repair 50: billing_event_emails.kind ('invoice'|'reminder', default 'invoice') + reminder_level (1|2), CHECKs (level required for a reminder and forbidden for an invoice; a reminder can never carry an upsell_key), index (client_id, kind, sent_at)
│       ├── 20261208_repair56_paperless_receipt.sql # Repair 56: billing_events.paperless_receipt_* + paperless_receipt_date/_payments + paperless_bill_closed_manually_at; guard trigger extended (receipt columns server-only, delete/re-amount blocked); bhr_claim_paperless_receipt, bhr_release_paperless_receipt (keeps payment_date), bhr_set_bill_closed_manually (EXECUTE authenticated only); billing_event_emails kind adds 'receipt' (upsell allowed, no reminder level)
│       ├── 20261212_4_repair69_expense_recon.sql # Repair 69: paperless_expenses, paperless_expense_syncs, supplier_aliases, expense_recon_decisions (+ guard: revoke once), expense_recon_months; admin-only RLS; audit CHECK + bhr_audit_row labels
│       ├── 20261213_repair76_no_candidate_no_placement.sql # Repair 76: trg_billing_events_no_candidate_placement + bhr_guard_no_candidate_placement / bhr_is_advance_event / bhr_deal_has_candidate
│       ├── 20261221_repair85_recon_focus_inbox.sql # Repair 85: paperless_inbox_events (admin SELECT), recon_user_prefs (own row), recon_rule_approvals.supplier_key + kind auto_forward, invoice_candidates.match_reasons/found_by, invoice_forwards.auto/digest_at, invoice_mail_settings.last_auto_search_at/last_mail_scan_at/last_inbox_scan_at, runs kind 'auto', decision portal_downloaded
│       ├── 20261226_repair87_supplier_contact_search.sql # Repair 87: supplier_contacts.automatic / candidates / checked / personal_area_url / contact_page_url
│       ├── 20261219_2_repair82_never_decide_alone.sql # Repair 82: recon_rule_approvals, supplier_contacts, invoice_requests, invoice_mail_settings.business_name/_tax_id, decision proposal_rejected
│       ├── 20261219_repair81_entry_checks.sql # Repair 81: entry_checks / entry_check_runs / entry_check_settings (admin SELECT; column-limited UPDATE + guard trigger), cron r81-entry-checks-tick
│       ├── 20261212_8_repair73_forward_feedback.sql # Repair 73: payroll_sources / payroll_months / payroll_pension   -- Repair 80, admin SELECT only, written by pnl-sync — see "שכר לפי תלושי עידית (Repair 80)"
invoice_candidates.attachments / doc_kind / supplier_link / prior_forward_at / prior_forward_subject; invoice_forwards.attachment_names / result / result_at / notification_id / notification_subject / result_detail (additive, RLS unchanged)
│       ├── 20261212_7_repair72_recon_notes.sql # Repair 72: recon_notes (+ stamp/reset trigger), recon_note_checks (admin SELECT; service-role writes), movement_document_links (one active per movement), recon_series_rules; admin RLS; audit CHECK + bhr_audit_row labels
│       ├── 20261212_6_repair71_row_details.sql # Repair 71: finance_movements detail columns (value_date, reference, balance_after, txn_type, provider_note, fx_rate, pay_method), finance_sync_settings.private_account_suffix, private_credit_fingerprints (admin SELECT; service-role writes), movement_labels (admin ALL)
│       ├── 20261212_5_repair70_invoice_mail.sql # Repair 70: invoice_mail_settings (singleton; paperless_inbox CHECK *@mail.paperless.tax, notify_email CHECK = oren@banani-hr.com, idit_*, last_monthly_run_month), invoice_mail_runs, invoice_candidates (references only), invoice_forwards (to_address CHECK paperless), invoice_mail_outbox; admin SELECT only (writes = the edge fn); pg_net + pg_cron job r70-invoice-mail-tick '*/10 5-15 * * 0-4' (secrets from Vault r70_cron_secret / r70_anon_key)
│       ├── 20261212_3_repair69_0_tax_card.sql  # Repair 69.0: cashflow_settings.tax_card_ref (+CHECK ^(max|cal|amex):[0-9]{4}$)
│       ├── 20261210_3_repair64_recover_months.sql # Repair 64: cashflow_settings.recover_months (1–24, default 6) + recover_months_set_at (trigger-stamped)
│       ├── 20261210_2_repair63_cashflow_scenarios.sql # Repair 63: cashflow_expenses.tag (+ seed), cashflow_scenario_items (admin RLS, guard, audit), cashflow_apply_scenario()
│       ├── 20261210_repair62_cashflow.sql # Repair 62: cashflow_expenses / cashflow_bank_balances / cashflow_settings (admin-only RLS, audit triggers + audit_log CHECK + bhr_audit_row label branches), seed of 35 expenses, settings row
│       ├── 20261209_repair59_protected_event_predicate.sql # Repair 59: bhr_billing_event_protected() (THE protected-event predicate) + bhr_apply_placement_status uses it (restores the Repair 45 guard Repair 48 dropped; warnings carry paperless_unknown)
│       ├── 20261208_2_repair58_allocation_number.sql # Repair 58: billing_events.paperless_tax_confirm / paperless_receipt_tax_confirm, guard trigger extended, trg_billing_events_tax_confirm_clear
│       ├── 20261206_5_repair55_attendance_fill_link.sql # Repair 55: attendance_fill_links (+guard trigger, admin RLS) + attendance_fill_rate, create_attendance_fill_link, bhr_fill_link_resolve/open/peek/write/approve (service role), bhr_fill_audit_attendance; audit_log CHECK + 'attendance_log'; bhr_audit_row actor = GUC bhr.audit_actor_name when auth.uid() is null
│       ├── 20261206_3_repair53_request_ended_months.sql # Repair 53: request_attendance_approval refuses the current and future months ("ניתן לשלוח לאישור רק חודש שהסתיים"); rest of the function verbatim
│       └── 20261017_2_hours_deals_backfill.sql       # Repair 25: fill-only, idempotent backfill of hours deals (service type, kind, period, rate, net, close date, closing month/year); excludes recruitment-signal rows and probable duplicates of a paid deal
│
├── scripts/
│   ├── generate-icons.mjs              # PWA icon generation
│   ├── test-reminder.mjs               # Repair 50: `npm run test:reminder` — eligibility (Thursday → Tuesday, Rosh Hashana / Yom Kippur / Pesach cases, not-eligible cases), level default, the exact fixed texts, content rules, SQL `bhr_add_business_days` == TS
│   ├── test-attendance-month.mjs       # Repair 52: `npm run test:attendance-month` — November 2026 (30 rows, ascending, Fri/Sat), a holiday month vs the LIVE il_non_working_days, two pairs + open pair, absences, totals identity, current-month cutoff
│   ├── r52/                            # Repair 52 QA: seed / seed-ui / qa-db (RLS matrix by REST with real JWTs, SQL check == TS model) / qa-ui (live headless Chrome: admin, recruiter, מנהלה, /m 375; PDF rasterized) / noa-november (READ-ONLY) / checksums / cleanup — [TEST-R52] only
│   ├── r53/                            # Repair 53 QA: seed (users + 4 deals A/B/C/D + attendance) / qa-db (engine parity vs /bonuses, payload content, REST, Noa read-only, RPC rule) / qa-ui (live: 1440 + 1024 + מנהלה + recruiter + /m 375, PDF rasterized) / reset / checksums / cleanup — [TEST-R53] only
│   ├── r55/                            # Repair 55 QA: seed / prep-c2 / qa-edge (RLS matrix, payload, confinement, validations, approve gate, used/expired/revoked/random, deactivated) / qa-rate / qa-c2-old (original no-op on the pre-55 build) / qa-c2 / qa-admin / qa-public (375 iPhone+Android, 1440, 1024) / qa-opencount (+ raw token in DB, logs, bundle) / nadia (Part E) / checksums / cleanup — [TEST-R55] only
│   ├── r54/                            # Repair 54 QA: seed / qa-pre (RPC + edge gates) / qa-ui1 (deactivate from /users, 1440 + 1024, dialog states) / qa-post (DB, checksums, audit, old token + refresh token useless, ban, refusals) / qa-ui2 (login message 1440 + /m 375, banned link, mid-session, pickers, history labels, reactivate, delete) / bonus-snap / nadia (the real deactivation) / nadia-picker / cleanup — [TEST-R54] only
│   ├── r57/                            # Repair 57 QA (layout): seed / qa-seed (every row state) / shots (before/after 1920·1440·1024 + header list + column widths, R57_BASE=… for a local preview) / qa-ui (76 checks: live, guarded, admin 1440 + 1024 + מנהלה; cdp.mjs enables focus emulation — without it headless Chrome fires no focus events) / checksums / cleanup — [TEST-R57] only
│   ├── r68/                            # Repair 68: import-local (dry by default; --apply) / fin (bundle + local folder parse) / dry / merchants / apply-migration / gen-audit-fn / apply-data (settings via env R68_SUFFIX, R68_PRIVATE — never in code) / map-expenses / fix-tax-card / engine + report + parity (vs 4353299, 61) + summary (reconciliation, categories) / qa-sync (26, mock Graph) / qa-db (45, RLS by role + deployed gates) / qa (live, 48) + cdp + seed + seed-data — [TEST-R68] only; out/ git-ignored (holds real numbers)
│   ├── r69/                            # Repair 69: apply-0 / map-0 (69.0 payment methods, --apply) / shot-dash · apply-migration / gen-audit-fn · a-probe + load-expenses (--fetch = ONE Paperless call → out/, --apply = upsert) · first-run (Part E, read-only) + peek · qa-sync (13, mock Paperless) / qa-db (51, RLS by role + deployed gates) / qa (live, 59) + cdp (guard mocks paperless-expenses: localStorage r69_sync busy|ok) + seed + seed-data (03/2025 synthetic month) — [TEST-R69] only; out/ git-ignored
│   ├── r79/                            # Repair 79 QA (/m hours layout): seed (create | entries N | wipe-entries | delete | count) / shots (before/after 375·390·430, R79_BASE=… for a local preview) / qa (151 live: 1/5/30 entries, sheet geometry, mocked 500 + mocked hang, real save, empty, other /m pages) / live (build stamp via headless Chrome — curl gets Vercel's checkpoint page) — [TEST-R79] only
│   ├── r85/                            # Repair 85: see "רק מה שחסר + automatic mail search + every Paperless rejection (Repair 85)" — QA tooling line
│   ├── r87/                            # Repair 87: see "Supplier contact search (Repair 87)" — QA tooling line
│   ├── r86/                            # Repair 86: see "בדוק מה חדש בפייפרלס (Repair 86)" — QA tooling line
│   ├── r84/                            # Repair 84 QA (desktop hours dialog layout): seed (create | count | delete) / qa (live, 143 checks at 1440·1280·1024: geometry, no overlap, icon points inside their own input, values, auto-calc, real save + edit of a [TEST-R84] row; R84_LANG=he-IL|en-US) / cdp (guard: only [TEST-R84] hours_log writes + read RPCs) — [TEST-R84] only; out/ git-ignored
│   ├── r83/                            # Repair 83: see "Recommended send date + שכר = final salary (Repair 83)" — QA tooling line
│   ├── r82/                            # Repair 82: see "Never decide alone + real invoice requests (Repair 82)" — QA tooling line
│   ├── r81/                            # Repair 81: see "בדיקת הזנות + /m hours amount (Repair 81)" — QA tooling line
│   ├── r80/                            # Repair 80: see "שכר לפי תלושי עידית (Repair 80)" — QA tooling line
│   ├── r78/                            # Repair 78: see "רווח והפסד (Repair 78)" — QA tooling line
│   ├── r77/                            # Repair 77: see "Taxes in the expenses (Repair 77)" — QA tooling line
│   ├── r76/                            # Repair 76: see "No candidate → no placement events (Repair 76)" — QA tooling line
│   ├── r75/                            # Repair 75: see "New recipient → saved on the client card (Repair 75)" — QA tooling line
│   ├── r73/                            # Repair 73: see "Forward to Paperless — what Paperless answered (Repair 73)" — QA tooling line
│   ├── r72/                            # Repair 72: see "התאמת הוצאות — הערה שלי + בדוק (Repair 72)" — QA tooling line
│   ├── r71/                            # Repair 71: apply-migration / backfill (R71_PRIVATE_SUFFIX env; dry by default, --apply) / report (Part D, read-only) / edge-check (invoice-mail-search loadRecon, read-only) / bundle / qa (live, 45) + cdp + seed + seed-data (05/2025 synthetic — not 03/2025) — [TEST-R71] only; out/ git-ignored. Also: r68/qa-sync +6 (private .xlsx → fingerprints only)
│   ├── r70/                            # Repair 70: apply-migration / set-cron-secret (edge secret + Vault, never printed) / apply-data (last_monthly_run_month) / peek + missing (read-only) / bundle + ../test-invoice-mail.mjs (74) / harness (real handler + real DB + MOCK Microsoft, 97) / qa-deployed (40: gates, cron secret, the real pg_net tick on a Saturday, RLS by REST) / qa + cdp (live, guard mocks invoice-mail-search) / first-run (Part F, read-only) / seed + seed-data (03/2025 synthetic) — [TEST-R70] only; out/ git-ignored
│   ├── r67/                            # Repair 67 QA: report / parity (vs 6bd9a10, 58) / contrast / qa (live, 190) + cdp + seed / checksums / inspect-egged (read-only) / apply-f2 (אגד delete) — [TEST-R67] only; out/ git-ignored
│   ├── r66/                            # Repair 66 QA: inspect / overdue / inspect-efg / inspect-hours (read-only) / report (before/after; --deployed) / parity (vs 542eeee, 40) / apply-migration / apply-data (A + D) / apply-g (G2–G4, --dry) / qa-ui (89) + qa-efg (E/F/G) + cdp (live; r66_inject synthetic rows client-side) / checksums / seed — [TEST-R66] only; out/ git-ignored
│   ├── r65/                            # Repair 65 QA: parity (vs d159f68, 59) / report / unplaced / shape + inspect (read-only) / noflash (warm-profile no-flash proof + frames) / qa-ui (live 1440 + 1024 + 375 + states + roles) / checksums / seed — [TEST-R65] only; out/ git-ignored
│   ├── r64/                            # Repair 64 QA: parity (vs 49d1466) / qa-db (20) / qa-ui (live, 134 incl. sync + mobile + states) / report / checksums / seed — [TEST-R64] only; out/ git-ignored
│   ├── r63/                            # Repair 63 QA: apply-migration / gen-audit-fn / engine (current + Repair 62 engine, real data read-only) / report / qa-db (59) / qa-ui + cdp (live, 97) / checksums / seed — [TEST-R63] only; out/ git-ignored
│   ├── r62/                            # Repair 62 QA: apply-migration / gen-audit-fn / qa-db (60) / reconcile (read-only, real data vs תמונת מצב + /bonuses) / qa-ui + cdp (live, 94; writes only cashflow_* [TEST-R62] rows) / checksums / seed — [TEST-R62] only; out/ git-ignored. Unit: scripts/test-cashflow.mjs
│   ├── r61/                            # Repair 61 QA: harness (real handler + real DB + MOCK Paperless, 79) / link.mjs (shared mock search+confirm, used by r56/r58/r60 harnesses) / qa-deployed (14 refusals + gates on the deployed fn) / qa-seed + qa-ui + cdp (live, guarded, 60) / d1-search (the ONE real read-only search) — [TEST-R56] users; out/ git-ignored
│   └── r50/                            # Repair 50 QA: seed / seed-ui / qa-edge (real handler + real DB + MOCK Microsoft) / qa-ui-desktop / qa-ui-mobile (headless Chrome over CDP, fetch-guarded) / checksums / cleanup — [TEST-R50] only
│
├── public/                             # Static assets + PWA icons
├── EMPLOYEE_MOBILE_INSTALL_GUIDE.md    # iPhone PWA install guide for team (Hebrew)
├── vite.config.ts
├── components.json                     # shadcn/ui config
├── vercel.json                         # SPA rewrite rules
├── package.json
└── .env.local                          # VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (never commit)
```

**Prompts directory** (sibling of App Dev, at `C:\Users\Oren\BHR Console\prompts\`):
- Active Claude Code prompts follow the pattern `repair{N}-*.md` or `feature-*.md`
- Paperless API verified facts (endpoints, shapes, **inverted notify flags**, rate limit, PDF URL): `DOCS/PAPERLESS-API.md` (Repair 42)
- Completed prompts are deleted after the task is live (full history: `DOCS/PHASE-HISTORY.md`)
- **`prompts/` is empty — this is the normal resting state** (verified: 2026-10-06). A prompt file that survives its own phase is a bug: delete it as the final step of every phase, right after it's live and verified. (`cleanup-d141e376-billing-event.md`, once listed here as a pending open item, was deleted 2026-10-06 — it encoded a destructive instruction derived from a stale reading of the d141e376 transaction; see Billing Events → event_index integrity below for what that transaction actually is.)

---

## Routes

| Route | Page | Roles |
|---|---|---|
| `/` | Dashboard | admin, administration, recruiter |
| `/clients` | Clients | admin, administration |
| `/transactions` | Transactions | admin, administration, recruiter |
| `/hours` | Hours | admin, administration, recruiter |
| `/attendance` | Attendance (check-in/out + report; employees: own reports by month + approval) | admin, administration, recruiter (report section: admin, administration only; "הדיווחים שלי לפי חודש": recruiter + administration since Repair 52) |
| `/billing-reports` | Billing Reports | admin, administration |
| `/cashflow` | תזרים — Repair 78: + tab "רווח והפסד" (`?tab=pnl&py=YYYY&pv=cash&pmo=N`) · Repair 64: "איפה אני עומד היום" · "התוכנית שלי" (recover_months) · "החודשים הקרובים" + collapsed "כלים מתקדמים" (`scn=1`); "הוצאות קבועות" (`?tab=expenses`); "התאמת הוצאות" (`?tab=recon&rm=YYYY-MM`, Repair 69) | admin |
| `/reports` | Reports (דוח גיוסים) | admin |
| `/bonuses` | Bonuses | admin |
| `/team` | Team | admin |
| `/services` | Services | admin |
| `/suppliers` | Suppliers | admin |
| `/users` | Users | admin |
| `/audit-log` | יומן שינויים (Audit log) | admin |
| `/profile` | Profile | all |
| `/fill/:token` | Attendance fill link (Repair 55) — rendered OUTSIDE AuthProvider / RequireRole / MobileAutoRoute | public (token) |
| `/login` | Login | public |
| `/set-password` | Set Password | public |
| `/m/dashboard` | Mobile dashboard — read-only "תמונת מצב" (Repair 50) | admin only (others → `/m`); admin's `/m` index opens here |
| `/m/hours` | Mobile Hours | all authenticated |
| `/m/attendance` | Mobile Attendance (check-in/out) | all authenticated |
| `/m/profile` | Mobile Profile | all authenticated |

---

## Database Schema (live — all migrations applied as of May 2026)

```
profiles
  id uuid PK → auth.users
  full_name text
  email text
  role text CHECK IN ('admin', 'recruiter', 'administration')
  bonus_model jsonb
  hours_category_enabled bool DEFAULT false
  password_set bool DEFAULT false
  phone text
  status text NOT NULL DEFAULT 'active' CHECK IN ('active','inactive')   -- Repair 54 (was free text, every row 'פעיל' → normalised to 'active'). Changed ONLY by the set-user-active edge function (service role) — guard trigger
  deactivated_at timestamptz NULL      -- Repair 54
  deactivated_by uuid NULL → profiles ON DELETE SET NULL   -- Repair 54
  created_at timestamptz

clients
  id uuid PK
  name text NOT NULL
  company_id text
  tax_id text
  group_name text
  address text
  contact_name text
  phone text
  email text
  status text DEFAULT 'active'
  notes text
  -- Financial fields (added Phase 1 — 20260509_phase1_clients.sql)
  commission_percent numeric
  warranty_days int
  payment_terms text               -- stored as "שוטף+X" format (e.g. "שוטף+30")
  payment_split_json jsonb         -- array of {percent, days} — drives billing event splits
  advance_type text CHECK IN ('fixed', 'percent')
  advance_amount numeric
  hourly_rate numeric
  time_log_enabled bool DEFAULT false
  -- Paperless link (Repair 43, 20261204_repair43_paperless_client_links.sql) — admin/administration only (clients has no recruiter SELECT)
  paperless_client_id text NULL          -- Paperless card sID (10-char lowercase alnum). No unique constraint: two console clients may share one card
  paperless_client_name text NULL        -- snapshot of the card name at link time (tooltip of the ✓ in the Clients table)
  paperless_linked_at timestamptz NULL
  paperless_link_source text NULL CHECK IN ('auto_taxid','auto_latest_doc','manual')
  created_at timestamptz

paperless_clients                  -- Repair 43: cache of the Paperless client list (business "אורן בנני" only)
  sid text PK, name text, tax_digits text (digits of sNumber), email text, raw jsonb, synced_at timestamptz NOT NULL
  -- RLS: SELECT admin + administration only (current_user_role()); NO client-side writes — only the paperless-clients edge function (service role) writes it.

agreements
  ⚠️ DEPRECATED — DO NOT WRITE. verified 2026-10-06: table exists, 0 rows
  (always has — not "legacy data", there never was any). The only code that
  reads it (`getClients`/`getClientById` in `lib/clients.ts`, via a join,
  feeding the `ClientWithAgreement`/`Agreement` types) has zero callers
  anywhere in the app — dead code reading a dead table. Recommend DROPPING
  the table and deleting `getClients`/`getClientById`/`ClientWithAgreement`/
  `Agreement` — nothing would break (grep-confirmed zero call sites); not
  executed this phase since Repair 19 only explicitly authorized dropping
  `billing_percent`. The real, actively-used client-agreement feature is
  unrelated: the `client-agreements` Storage bucket + `AgreementUploader.tsx`
  + the `extract-agreement` edge function — do not confuse the two.

transactions
  id uuid PK
  kind text CHECK IN ('service', 'time_period')
  client_id uuid → clients
  client_name text NOT NULL
  position_name text
  candidate_name text
  service_type text
  service_type_id uuid → service_types
  custom_fields jsonb DEFAULT '{}'      -- גיוס also carries final_salary, position_number, candidate_number: hardcoded TransactionDialog renders keyed off isGiyus, NOT entries in service_types.fields jsonb (Batch 8 Phase 2)
  salary numeric
  commission_percent numeric
  net_invoice_amount numeric
  commission_amount numeric
  service_lead text
  entry_date date
  billing_month int
  billing_year int
  close_date date                  -- added back (Repair 1) after Phase 2 removal
  closing_month int
  closing_year int
  payment_date date
  payment_status text
  is_billable bool
  invoice_number text              -- legacy field, do not use for new logic
  work_start_date date
  warranty_end_date date
  period_start date
  period_end date
  hours_total numeric
  hourly_rate_used numeric
  time_sheet_pdf_path text
  notes text
  supplier_id uuid → suppliers
  supplier_percent numeric
  work_end_date date
  -- Approval fields (added Phase 2 — 20260509_phase2_transactions.sql)
  created_by uuid → profiles
  approved_by uuid → profiles
  approved_at timestamptz
  needs_approval bool DEFAULT false
  -- Repair 40 (גיוס placement status; written ONLY by set_placement_status(), guarded by trigger trg_transactions_guard_placement)
  placement_status text NOT NULL DEFAULT 'active' CHECK IN ('active','not_completed')
  placement_status_date date          -- CHECK: set iff placement_status = 'not_completed'
  placement_original_net numeric      -- net_invoice_amount captured when marked; restored on reversal
  created_at timestamptz

billing_events                     -- Source of truth for all money events (added Phase 2)
  id uuid PK
  transaction_id uuid → transactions NOT NULL
  event_index int NOT NULL         -- 1-based, order within transaction
  amount numeric NOT NULL          -- gross amount minus advance
  description text                 -- auto-generated label
  billing_date date                -- תאריך חיוב מתוכנן — the SYSTEM'S internal PLANNING field only, never shown as a document date (Repair 19 removed its last UI slot in TransactionDialog). Still drives the pending→to_bill transition and every "not yet invoiced" worklist. Set by generators only.
  invoice_date date                -- תאריך הפקה (relabelled from תאריך חיוב, Repair 19) — the REAL חשבון עסקה issue date, user-entered. Added 20261003_collection_model.sql (Repair 17). Defaults to today when invoice_number is entered with none set; cleared together with invoice_number.
  status text CHECK IN ('pending', 'to_bill', 'billed', 'paid', 'cancelled')
  invoice_number text              -- חשבון עסקה number (entered manually)
  payment_date date                -- תאריך תשלום (relabelled from תאריך תשלום בפועל, Repair 19) — ACTUAL receipt date only (when money arrived). Auto-set to today when receipt_number is entered and it was empty. Repair 17: must be NULL on every non-paid row — enforced by buildBillingEventPatch() going forward.
  due_date date                    -- תאריך תשלום צפוי (relabelled from תאריך פירעון, Repair 19) — EXPECTED payment date, trigger-maintained from invoice_date ONLY (Repair 19, Part B3.1 — no more COALESCE with billing_date: before a חשבון עסקה is issued there is no expected payment date, full stop). See below.
  due_date_is_manual bool DEFAULT false  -- true = an admin typed an explicit due_date override; the trigger leaves it alone until reset. Added 20260913_due_date.sql.
  receipt_number text              -- חשבונית מס קבלה number (entered manually → triggers paid)
  advance_applied numeric DEFAULT 0
  supplier_amount numeric DEFAULT 0
  paperless_issue_status text NULL CHECK IN ('issuing','issued','failed','unknown')   -- Repair 45 — the duplicate guard. Written ONLY by bhr_claim_paperless_issue / the paperless-invoice edge function (service role); a trigger rejects any other writer (42501 paperless_columns_server_only)
  paperless_issue_started_at timestamptz NULL, paperless_document_id text NULL, paperless_pdf_path text NULL, paperless_issue_error text NULL
  paperless_receipt_status text NULL CHECK IN ('issuing','issued','failed','unknown')   -- Repair 56 — the חשבונית מס/קבלה duplicate guard (claim RPC / paperless-receipt edge fn only; guard trigger)
  paperless_receipt_started_at timestamptz NULL, paperless_receipt_document_id text NULL, paperless_receipt_pdf_path text NULL, paperless_receipt_error text NULL
  paperless_receipt_date date NULL        -- Repair 56: the receipt DOCUMENT date (issue day); payment_date stays the day the money arrived
  paperless_receipt_payments jsonb NULL   -- Repair 56: the payment lines it was issued with (agorot, VAT included)
  paperless_bill_closed_manually_at timestamptz NULL   -- Repair 56: "סגרתי בפייפרלס" (RPC bhr_set_bill_closed_manually)
  paperless_tax_confirm text NULL, paperless_receipt_tax_confirm text NULL   -- Repair 58: מספר הקצאה (Paperless sTaxConfirm) of the bill / the receipt; server-only; cleared by trg_billing_events_tax_confirm_clear when the document number changes
  cancelled_reason text              -- Repair 40: 'placement_not_completed' = cancelled by set_placement_status() and restored by its reversal; NULL = cancelled by hand / work_end_date
  invoice_sent bool NOT NULL DEFAULT false           -- נשלח ללקוח (Repair 36, 20261023_repair36_invoice_sent.sql) — set by a user only; trigger clears it with the invoice number
  invoice_send_date date                              -- תאריך שליחה ללקוח — = invoice_date unless invoice_send_date_is_manual (trigger bhr_billing_events_set_send_date)
  invoice_send_date_is_manual bool NOT NULL DEFAULT false
  created_at timestamptz
  updated_at timestamptz

attendance_log                     -- Employee check-in/out log (Feature: Attendance)
  id uuid PK
  profile_id uuid → profiles NOT NULL (ON DELETE CASCADE)
  action text CHECK IN ('check_in', 'check_out')
  logged_at timestamptz DEFAULT now()
  work_date date NOT NULL           -- derived from logged_at AT TIME ZONE 'Asia/Jerusalem' by BEFORE trigger
  notes text
  created_at timestamptz
  -- RLS: insert own (profile_id = auth.uid()); select own OR admin/administration (current_user_role());
  --      update/delete admin (attendance_admin_update/delete) — PLUS (Repair 52, replaces Repair 32's D5 policies attendance_recruiter_update/delete):
  --      attendance_insert_own (own row; admin any date, others only inside bhr_attendance_month_open(auth.uid(), work_date) and logged_at ≤ now()+5min),
  --      attendance_admin_insert (admin inserts for any employee), attendance_employee_update / attendance_employee_delete (recruiter + administration, own rows, inside the window).
  --      Triggers (Repair 52): trg_attendance_log_clears_absence (a report on an absence day deletes the absence), trg_attendance_log_flag_changed (change in an approved month → changed_after_approval).
  --      Report names come from SECURITY DEFINER public.list_profiles_for_attendance(). bhr_in_current_month_il() still exists but no policy uses it.

attendance_absences                -- Repair 52: חופש / מחלה / היעדרות ללא אישור on a workday with no report
  id uuid PK, profile_id → profiles (cascade), work_date date, kind text CHECK IN ('vacation','sick','unexcused'), note text (≤250),
  created_by/created_at/updated_by/updated_at (stamped by the trigger), UNIQUE (profile_id, work_date)
  -- trg_attendance_absences_guard (SECURITY DEFINER): refuses a non-workday (bhr_is_workday: Fri/Sat/il_non_working_days) and a day that has attendance_log rows — Hebrew messages
  -- RLS: SELECT own OR admin/administration; admin ALL; recruiter/administration insert/update/delete own rows inside bhr_attendance_month_open; anon nothing (privileges revoked)

attendance_month_approvals         -- Repair 52: one row per employee × month once admin sends the month for approval
  id uuid PK, profile_id → profiles (cascade), month date (1st of month, CHECK), status IN ('requested','approved'), requested_by, requested_at,
  approved_at (NOT NULL ⇔ approved), approved_snapshot jsonb (bhr_attendance_month_check totals + approved_by_name), changed_after_approval bool, changed_at, updated_at; UNIQUE (profile_id, month)
  -- RLS: SELECT own OR admin/administration; admin ALL; employees write ONLY via approve_attendance_month(); anon nothing
  -- RPCs (SECURITY DEFINER, audited through the table trigger): request_attendance_approval(p_profile_id, p_month) admin, month ≤ current, refuses an approved month;
  --   approve_attendance_month(p_month) caller's own month, needs a 'requested' row, refused with the dates unless every workday up to month end (current month: yesterday) has a complete pair or an absence and no open pair;
  --   reopen_attendance_month(p_profile_id, p_month) admin, approved → requested (approval cleared)

attendance_edit_requests           -- Employee-submitted correction requests (Feature: Attendance V2)
  id uuid PK
  attendance_log_id uuid → attendance_log NOT NULL (ON DELETE CASCADE)
  profile_id uuid → profiles NOT NULL (ON DELETE CASCADE)
  requested_at timestamptz DEFAULT now()
  proposed_logged_at timestamptz NOT NULL
  proposed_notes text
  reason text NOT NULL
  status text DEFAULT 'pending' CHECK IN ('pending','approved','rejected')
  reviewed_by uuid → profiles
  reviewed_at timestamptz
  -- RLS: insert own (profile_id = auth.uid()); select own OR admin/administration;
  --      UPDATE admin only (approve/reject). Approve copies proposed_logged_at/proposed_notes onto the attendance_log row.
  -- NOTE: two FKs to profiles (profile_id, reviewed_by) → embeds must disambiguate:
  --       profiles!attendance_edit_requests_profile_id_fkey(full_name)

team_members
  id uuid PK
  name text
  role text
  email text
  status text
  bonus_model jsonb
  hours_category_enabled bool
  portal_token text

hours_log
  id uuid PK
  team_member_id uuid → team_members
  profile_id uuid → profiles
  client_name text
  client_id uuid → clients
  visit_date date
  hours numeric
  description text
  hours_category text
  start_time time
  end_time time
  billed_transaction_id uuid → transactions
  month int
  year int
  created_at timestamptz

service_types
  id uuid PK
  name text NOT NULL
  display_order int
  fields jsonb                     -- array of ServiceField — drives dynamic fields in TransactionDialog

client_time_log_permissions
  client_id uuid → clients
  profile_id uuid → profiles

suppliers
  id uuid PK
  first_name text
  last_name text
  email text
  mobile text
  created_at timestamptz

audit_log                          -- Repair 24, append-only, admin SELECT only (RLS policy admin_audit_log_read; no insert/update/delete policies; service_role keeps table privileges for maintenance)
  id bigserial PK, occurred_at, txid, actor_id uuid (auth.uid(); null = system), actor_name (snapshot)
  table_name IN ('transactions','billing_events','clients','hours_log'), row_id, parent_id, business_key, action IN ('insert','update','delete')
  row_label text, changes jsonb       -- update: {col:{old,new}} changed cols only (custom_fields diffed one level deeper); insert/delete: full snapshot
  -- Written ONLY by trigger bhr_audit_row() (SECURITY DEFINER, EXECUTE revoked from everyone; exception guard — a logging failure never rolls back a save).
  -- Read ONLY via get_audit_log(p_from,p_to,p_actor,p_table,p_search,p_limit,p_offset) (SECURITY DEFINER, admin check inside), which collapses the save RPC's delete+reinsert of unchanged events (same txid + business_key; identical snapshots → dropped, differing → ONE update).

billing_reports
  id uuid PK
  client_id uuid → clients
  period_start date
  period_end date
  issued_at timestamptz
  issued_by uuid → profiles
  transaction_ids uuid[]
  total_amount numeric
  pdf_storage_path text
  notes text
  filter_client_id uuid
  filter_period_start date
  filter_period_end date
  filter_payment_status text
  filter_include_service bool
  filter_include_time_period bool

cashflow_expenses / cashflow_bank_balances / cashflow_settings   -- Repair 62, admin-only RLS, audited — see "תזרים (Repair 62)"
cashflow_expenses.tag / cashflow_scenario_items                   -- Repair 63, admin-only RLS, audited — see "תזרים — יעד הכנסות … (Repair 63)"
cashflow_settings.recover_months / recover_months_set_at          -- Repair 64: THE plan decision (1–24, default 6), single source of truth for /cashflow + dashboard target
finance_movements / finance_categories / finance_category_rules / finance_sync_runs / finance_sync_files / finance_sync_settings   -- Repair 68, admin-only RLS — see "בנק ואשראי (Repair 68)"
cashflow_expenses.payment_method / card_ref / match_pattern       -- Repair 68: 'bank' | 'card' ('max|cal|amex:NNNN'); ms_mail_connections.granted_scopes
cashflow_settings.tax_card_ref                                    -- Repair 69.0: 'max|cal|amex:NNNN' — the engine's VAT + מקדמות lines leave on that card's settlement date (cal:7002)
paperless_expenses / paperless_expense_syncs / supplier_aliases / expense_recon_decisions / expense_recon_months   -- Repair 69, admin-only RLS — see "התאמת הוצאות (Repair 69)"
invoice_mail_settings / invoice_mail_runs / invoice_candidates / invoice_forwards / invoice_mail_outbox   -- Repair 70, admin SELECT only, written by invoice-mail-search — see "חשבוניות חסרות במייל (Repair 70)"
finance_movements.value_date / reference / balance_after / txn_type / provider_note / fx_rate / pay_method   -- Repair 71 row details (not in dedupe_key)
finance_sync_settings.private_account_suffix / private_credit_fingerprints (date, amount, reference only; admin SELECT) / movement_labels (admin ALL)   -- Repair 71 — see "התאמת הוצאות — every detail per row (Repair 71)"
recon_notes (movement_id | supplier_key, scope row|supplier, text ≤1000, status, intent, last_check_result jsonb, checked_at, applied_at, author) / recon_note_checks (log; admin SELECT) / movement_document_links (movement → paperless_expense, one active per movement) / recon_series_rules (merchant_norms[], paperless_expense_id, payment_amount)   -- Repair 72, admin RLS, audited — see "הערה שלי + בדוק (Repair 72)"
invoice_candidates.attachments / doc_kind / supplier_link / prior_forward_at / prior_forward_subject · invoice_forwards.attachment_names / result / result_at / notification_id / notification_subject / result_detail   -- Repair 73 — see "Forward to Paperless — what Paperless answered (Repair 73)"
```

---

## Paperless client linking (Repair 43, 2026-12-04)

Every console client BHR invoices from Paperless points to exactly one Paperless card (`clients.paperless_client_id`), so Phase 3 knows whom to bill. **Phase 1 only reads Paperless** — it never writes to it, never creates a card, never issues a document. Facts about the API: `DOCS/PAPERLESS-API.md`. Plan + Oren's decisions: `plans/paperless-integration.md`.

- **Business:** only "אורן בנני" (BANANI HR). ~~שיבומי אסטרטגיה is billed from the other business~~ — **corrected by Oren 2026-12-12 (Repair 67): שיבומי hours ARE BHR income** (rate and forecast kept). Its client is still unlinked in Paperless (no matching card) — a linking gap, not a different business.
- **Link rules (backfill, `scripts/r43/backfill.mjs`, backup `backups/R43-clients-before.json`):** D1 exact ח.פ match (`company_id`, then `tax_id`, digits only) → `auto_taxid`; D2 a ח.פ with two Paperless cards → the card of the most recent document (ONE documents.search, 2024-01-01 → today; ambiguous/rate-limited → left unlinked for Oren) → `auto_latest_doc`; D3 BSH → `ow2rm66y7d` (+ ח.פ 513102178 only if empty), האוניברסיטה הפתוחה → `ow2rm69z4z` → `manual`. Never overwrites an existing link. Everything else is unlinked on purpose (D4: clients without ח.פ incl. אלדר מגורים [Oren links it in the screen; likely card "אלדר שיווק- ליה/אנה" `p9zk0vsxdn`], דלויט, טנא הון צמיחה, פז, הפניקס בית השקעות — their ח.פ has no card in Paperless —, שיבומי). Paperless-only cards are not imported.
- **Cache:** `paperless_clients` is refreshed ONLY by the button "רענן רשימה מפייפרלס" (edge function `paperless-clients`, one `clients.search` call). No polling, retries or background refresh anywhere (D6: the API allows ≈1 call / 7 min, iCode 5 → "פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות").
- **Dialog save:** a link changed in the dialog writes `paperless_client_id`, `paperless_client_name`, `paperless_linked_at = now`, `paperless_link_source = 'manual'`; "נקה קישור" nulls all four. A card whose ח.פ differs from the console ח.פ (both non-empty) shows the amber warning "הח.פ בפייפרלס שונה מהח.פ בקונסול".
- **Write-path audit (verified 2026-12-04):** `Clients.tsx` update/insert payloads, the Excel-import insert/update, the status toggle, `AgreementUploader` patch and `lib/clients.ts upsertClient` all name their columns explicitly and never contain `paperless_*` (except the dialog payload when `paperless_dirty`) — an ordinary edit cannot overwrite or null a link. The audit trigger `bhr_audit_clients` diffs every column generically, so link changes are logged (labels in `auditLabels.ts`).
- **Phase 3 note:** issuing is built (Repair 45, next section). Inline creation of a Paperless card for an unlinked client (e.g. הפניקס בית השקעות) is still NOT built — the issue action is disabled for it with "יש לקשר את הלקוח לפייפרלס (עמוד הלקוחות)".

---

## Issue a חשבון עסקה in Paperless (Repair 45, 2026-12-04)

From **דוחות חיוב** Oren (admin only) issues a real חשבון עסקה (Paperless `iType 0`, business "אורן בנני"). The console then writes the number + date on the row exactly as if typed by hand and stores the PDF. **The document is never sent to the client by Paperless** — Oren sends it from Outlook together with the "דוח חיוב ללקוח".

**Decisions (Oren 2026-12-04):**
- **D1 admin only** — UI hides the action for מנהלה/recruiters AND the edge function returns 403 (verified for both roles).
- **D2 eligibility** (`billEligibility`, the same function in the browser tooltip and the server re-check): גיוס · no `invoice_number` and not cancelled · deal approved · client linked (`clients.paperless_client_id`) · `custom_fields.position_number` and `candidate_number` · amount > 0 · charge type derivable · no issue in progress/unknown/issued. Otherwise the button is disabled with the exact Hebrew reason as its tooltip.
- **D3 content:** one item "גיוס · משרה <position_number> · מועמד <candidate_number> · <מקדמה | 30% | 70% | 100%>" (`chargeTypeOf`, shared with the Repair 44 report), `dCount 1`, `dPrice` = event amount before VAT, `bVAT0 false`, client = `{ sPaperlessID }` only, `sUniqueID = BHR-EV-<event id>` (preview: `…-PREVIEW`), no remark, no date, **`iNotifyClientByEmail: 1, iNotifyClientBySMS: 1` (1 = DON'T notify)**, **no `sCurrency`** (⚠ sending `sCurrency:'ILS'` made Paperless demand a currency rate — iCode 17 "שער מטבע חסר" — verified live; ILS is the default). No position name / candidate name ever leaves the console (unit-tested).
- **D4 preview first:** the dialog requests a Paperless preview (`bIsPreview:true`) when it opens: JPG + "מספר צפוי: N" (the real next number, shown only as expected). "הפק חשבון עסקה" is disabled until it loads. iCode 5 → "פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות" + manual "נסה שוב" (no automatic retry). Can be removed later by dropping the preview step in `PaperlessIssueDialog`.
- **D5 after issuing:** `buildBillingEventPatch(event,'invoice_number',N)` (the ONE status/pairing logic, shared into the edge function by sync:edge) + `invoice_date` = today in Asia/Jerusalem → status `billed`, the due_date trigger fires, `invoice_sent` stays false. The PDF is downloaded **immediately** (presigned S3 link valid 2h) to the private bucket `paperless-invoices` at `<console client id>/<invoice number>.pdf` — the S3 URL is never stored. No URL in the create response → ONE `documents.search` (Bill + number, client-side filter). Still no PDF → the number is written anyway and the row shows "הורד" (= action `fetch_pdf`). Row UI lives INSIDE the existing מספר חשבון עסקה cell (no new column; column width unchanged — measured 84px with and without it): "הפק" / "בדוק" / "PDF" / "הורד". Download = signed URL (120s) → blob link named `חשבון עסקה <N> - <client>.pdf`.
- **D6 no duplicates (Paperless `sUniqueID` only guards 60s):** RPC `bhr_claim_paperless_issue(event_id)` (SECURITY DEFINER, admin only, `SELECT … FOR UPDATE`) sets `issuing` only if no invoice number and status is NULL or `failed`; otherwise it raises. The edge function claims BEFORE the Paperless call. Outcomes: success → `issued`; a definite refusal (HTTP 400/200 carrying an iCode) → `failed` + error (retry needs a new claim); **timeout / network / 5xx / no document number / unexpected exception → `unknown`** (never retried, blocks issue AND preview). DB guard trigger: the `paperless_*` columns change only via the claim RPC or the service role; an `issuing`/`unknown` event cannot be deleted or re-amounted. `save_transaction_with_events` (DELETE and work_end_date cancel), `bhr_apply_placement_status` (kept + warning code `issued_after_status_date` — the **protected billing event** (see "Protected billing event (Repair 59)")) and `reconcileFinalSalaryBillingEvents` (locked set) all protect `issuing`/`unknown`/`issued` events; a `failed` event is an ordinary pending event again (a deal save may regenerate it — its paperless_* columns reset to NULL, equivalent for the claim). An `issuing` claim older than 5 minutes is "stale" and handled like `unknown`.
- **D7 reconcile an `unknown` row** ("בדוק בפייפרלס"): ONE `documents.search` (client, today−1 … today+1), client-side Bills whose `iAmount100` equals the event amount and whose number is not already on another event. 1 match → "זה המסמך"; several → Oren picks; none → warning "ודא בפייפרלס שלא הופק מסמך לפני הפקה חוזרת" + "לא הופק מסמך — אפשר הפקה חוזרת" (→ `failed`). Confirming makes **no second Paperless call** (the candidate comes from the search result; the server re-checks amount, number reuse and that the PDF URL is an `*.amazonaws.com` https link). ⚠ The prompt asked to also match the item line text — `documents.search` returns NO line items, so that match is impossible (amount + client + window only).
- **D8 rate limit:** every Paperless-calling action is one user click; no polling, no background jobs, no automatic retry. iCode 5 → busy message; iCode 11 → "שגיאת מספר הקצאה — יש לחדש את החיבור לחשבונית ישראל בפייפרלס"; other → "שגיאה מפייפרלס (קוד N): <sMessage>"; `aParams` never echoed. ⚠ A real issue right after the preview may itself hit iCode 5 (the limit is shared and tight): the row goes `failed`, Oren waits and clicks again.
- **D9 edge function `paperless-invoice`:** see the file map. Reuses `_shared/paperless.ts`; the key only ever comes from the `PAPERLESS_API_KEY` secret.
- **Audit:** the claim runs under the admin's own JWT (the audit log names them); the finalizing writes run as the service role ("מערכת"). New columns have Hebrew labels in `auditLabels.ts`.
- **Known limits (dated 2026-12-04):** (1) if Oren clears the invoice number of an `issued` row (e.g. after cancelling the document in Paperless) the row stays `issued` and cannot be issued again from the console — a deliberate safety; resetting needs a DB update. (2) A bucket-filtered list (e.g. only "טרם חויב") drops the row after issuing, which closes the dialog's success screen (the data is saved). (3) Inline Paperless card creation for unlinked clients is not built.
- **QA tooling:** `scripts/r45/` — `harness.mjs` (real handler + real DB + MOCK Paperless: 90+ checks), `qa-setup.mjs` + `qa45.mjs` (headless Chrome over CDP; `cdp.mjs` wraps fetch so `issue`/`reconcile`/`fetch_pdf` can NEVER reach the real function), `cleanup.mjs`. Real Paperless calls in the phase: 3 `invoices.create` previews (one rejected with iCode 17 before the currency fix), 0 searches, **0 real documents** — Oren does the first real issuance himself.

---

## Issue from the deal dialog, בטל הפקה, Outlook + send to client (Repair 46, 2026-12-05)

Oren (admin — the only user who issues) completes the whole flow from one place: issue the חשבון עסקה → send it from **his own Outlook mailbox** to the client with two PDFs → the row is marked "נשלח ללקוח" automatically. Plan + decisions: `plans/paperless-integration.md` (section "תוצאת Repair 46").

- **Part A — issue also in the deal dialog.** ONE shared component `PaperlessEventActions` (הפק/בדוק, PDF, הורד, שלח ללקוח, בטל הפקה + the three dialogs) is rendered inside the מספר חשבון עסקה cell of דוחות חיוב AND under the invoice-number input of every billing event in `TransactionDialog` (`BillingEventsPanel` → `BillingEventRow`, prop `paperless`, `showLabels`). Same `billEligibility` reasons, same dialog / RPC / edge function. After an issue/release/send both the dialog's event list (`onChanged`) and the queries `billing_events_dashboard`, `billing_reports_deals`, `billing_events` refresh. Admin only (hidden for מנהלה/recruiter; verified).
- **Part B — "בטל הפקה"** (admin only, both places). Confirmation dialog: "הפעולה מנקה את מספר חשבון העסקה מהשורה ומשחררת אותה להפקה חוזרת. היא לא מבטלת דבר בפייפרלס." + required checkbox "ביטלתי / מחקתי את המסמך בפייפרלס" (+ warning "ודא בפייפרלס שלא הופק מסמך" for `unknown`). RPC `bhr_release_paperless_issue(event_id, confirmed)` (SECURITY DEFINER, admin only, EXECUTE authenticated): refuses a paid event ("לא ניתן לבטל הפקה של חיוב ששולם"; also on receipt number / payment date), requires status issued/unknown/failed or a stale (>5 min) issuing, and clears invoice_number / invoice_date / invoice_sent / invoice_send_date / invoice_send_date_is_manual / status + every `paperless_*` column — the result equals clearing the number by hand (`buildBillingEventPatch`; proven against it for approved, cancelled and future-billing-date rows). Edge function `release-paperless-issue` calls the RPC under the caller's JWT, then MOVES (never deletes) the PDF to `paperless-invoices/released/<client_id>/<old_number>-<yyyymmddhhmmss>.pdf` (a failed move is a warning, the release stands). The audit trigger records it under the admin's name (verified: invoice_number old→null, paperless_issue_status old→null). **Nothing is cancelled in Paperless** — Oren cancels/deletes the document there himself.
- **Part C — Outlook connection (Microsoft Graph, delegated).** App "BHR Console - Mail": tenant `a8400b6e-c40e-4dee-be1e-f01bbf2f2039`, client id `cdbf64a3-99dc-40a1-b721-28b50586b607`, scopes `Mail.Send offline_access User.Read`, redirect `https://szunbwkmldepkwpxojma.supabase.co/functions/v1/ms-oauth-callback`. Secrets (Supabase edge secrets, never in git): `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` (valid to 12/2028 — **renew before it expires**), `TOKEN_ENC_KEY` (random 32 bytes, AES-GCM). Table `ms_mail_connections` (RLS on, **no policy, all privileges revoked from anon/authenticated** — verified unreadable/unwritable for admin, מנהלה, recruiter, anon); status only via RPC `get_my_mail_connection()` (admin) → `{connected, ms_upn, connected_at, last_error}`. `ms-oauth-start` (verify_jwt, admin) returns the Microsoft URL (PKCE S256, `prompt=select_account`, `login_hint=oren@banani-hr.com`, AES-GCM-encrypted state carrying profile id + verifier + nonce, 10-minute TTL). `ms-oauth-callback` (**verify_jwt=false** — Microsoft redirects the browser; protected by the encrypted state) accepts only oren@banani-hr.com (UPN **or** primary mail), stores the refresh token encrypted, always answers 302 to `https://app.banani-hr.com/profile?outlook=connected` or `?outlook=error&reason=<state|denied|code|forbidden|token|no_refresh|me|wrong_account|store>`. The refresh token **rotates on every use** (the new one is stored). `invalid_grant` → `last_error` set → "החיבור לאאוטלוק פג — יש לחבר מחדש". UI: Profile card "חיבור לאאוטלוק" (admin only) + the same connect button inside the send dialog.
- **Part D — "שלח ללקוח".** Entry points: success step of `PaperlessIssueDialog` and the row action (both places). `SendBillingEmailDialog`: recipient chips (prefilled from `clients.email` split on , ; whitespace + the Paperless card email, validated, de-duplicated case-insensitively, ≥1 required, ≤10, no CC/BCC), fixed subject `BANANI HR | חשבון עסקה <N>`, attachments `חשבון עסקה <N> - BANANI HR.pdf` (the stored Paperless PDF) + `דוח חיוב - <N>.pdf` (the דוח חיוב ללקוח generated **in the browser** by jsPDF with the embedded OFL font Noto Sans Hebrew in `public/fonts/` + `src/lib/bidi.ts`; ⚠ jsPDF always runs its own bidi, so the code passes `{isInputVisual:true,isOutputVisual:true}` after its own visual reordering — the print-window report of Repair 44 is unchanged and both share `billingReportShared.ts`). Body variants (`billingEmail.ts`, fixed texts, no emoji): **A** advance (`advance_applied > 0`), **B** the first/single non-advance split, **C** the last of ≥2 non-advance splits (a middle split of a 3+ split deal reads as B). "הוסף הצעה": checked by default only if no e-mail with an upsell went to the client in the last 60 days; two fixed options (משרות נוספות / הדרכות), default = the one NOT used last. Body is editable; "אפס לנוסח המקורי". Edge function `send-billing-email` (verify_jwt, admin 403 otherwise; `handler.ts` dependency-injected like `paperless-invoice`) **re-validates everything server-side** (event has a number + stored PDF, recipients, body ≤ 6000, report ≤ 2 MB and `%PDF-`; the subject and attachment names are built by the server — the client cannot choose them), 30-second double-click guard (`too_soon`), refreshes the token, `POST /me/sendMail` with `saveToSentItems:true` (202 = success). **Success:** log row in `billing_event_emails` (`graph_status='sent'`), `invoice_sent=true`, `invoice_send_date` = today (Asia/Jerusalem) through `buildBillingEventPatch` (manual flag set when today ≠ invoice_date). **Failure:** Hebrew error, nothing marked, a log row `failed:<status>`. No automatic retry. "נשלח כבר ב־dd/MM/yyyy" appears when a send is already logged. **Repair 75:** a typed recipient not on the card is offered "שמור את … בכרטיס הלקוח" (ticked) and saved after the send succeeds — see "New recipient → saved on the client card". `billing_event_emails`: admin SELECT only, inserts only by the service role.
- **Deviations / decisions to remember (2026-12-05):** the callback accepts UPN or primary `mail` = oren@banani-hr.com (tenant aliases); the release RPC computes the recomputed status with the Asia/Jerusalem date (the browser manual clear uses the UTC date — differs only in the 00:00–03:00 window); the subject prefix `[TEST-R46] ` is accepted server-side **only** when the single recipient is oren@banani-hr.com (QA sends); the Mail app secret is a delegated-flow client secret, not a certificate.
- **Known limits (dated 2026-12-05):** (1) the real Outlook consent and a real send were NOT performed in the phase (needs Oren's own Microsoft login) — verified instead against a mock Microsoft with the real handlers + real DB, and the deployed functions for role gates and the authorize URL; first real send is Oren's (see plan doc). (2) A `[TEST]` real send goes only to oren@banani-hr.com. (3) The report PDF is generated from the rows as loaded in the browser; if two admins edit at once the PDF reflects the sender's view.
- **QA tooling:** `scripts/r46/` — `qa-release.mjs` (RPC + deployed edge function vs real DB), `qa-mail.mjs` (real OAuth + send handlers, real DB, MOCK Microsoft; 70+ checks), `qa-deployed.mjs` (role gates, authorize URL, REST/RPC access by role), `qa-ui.mjs` (headless Chrome over CDP on the live app; `cdp.mjs` wraps fetch so `paperless-invoice`, `send-billing-email` and `ms-oauth-start` can NEVER reach the real functions), `pdf-sample.mjs` + `raster.mjs` (render the PDF and look at it), `seed.mjs`/`qa-seed.mjs`/`cleanup.mjs` ([TEST-R46] data only; all cleaned, verified 0).

## חשבונית מס/קבלה from the console (Repair 56, Oren 2026-12-08)

> ⚠️ **SUPERSEDED IN PART by Repair 61 (2026-12-09):** the console no longer ISSUES a חשבונית מס/קבלה — preview / issue / reconcile are refused (`receipt_issue_disabled`) and the payment-lines editor + preview are gone. The receipt is made in Paperless as "מסמך המשך" and LINKED (next sections). Still valid below: trigger, payment-date rules, columns, claim/release RPCs + guard trigger, close-the-bill marker, send after a receipt, texts.

After a client pays, Oren (admin only) issues the **חשבונית מס/קבלה** (Paperless `iType 2`, business "אורן בנני") from the console and sends a thank-you e-mail from his Outlook. Nothing is issued or sent automatically.

- **Trigger:** entering a payment date on an INVOICED event (דוחות חיוב row or the deal dialog's green "חשבונית מס קבלה" block) saves it, then opens "הפקת חשבונית מס/קבלה" (admin only; host bumps `openIssueSignal` of `PaperlessReceiptActions`). Closing the dialog keeps the payment date. Row action "הפק" (in the receipt cell / block) when the event has an invoice number + payment date and no receipt. **The payment date is now editable on a row with a חשבון עסקה number even without a receipt** (deliberate change of the Repair 17 "payment_date only with receipt" UI rule; a row with neither keeps it disabled, title "יש להפיק חשבון עסקה תחילה"). A future payment date is refused (`future_payment_date`). מנהלה can enter payment dates (no dialog) and sees the passive line "ממתין להפקת חשבונית מס/קבלה"; recruiters see nothing (no route, no RLS).
- **Content (D1/D2):** same client card and item line as the bill (`buildItemLine` + `chargeTypeOf`); payment lines carry the amount received INCLUDING VAT: prefill = amount × 1.18 (agorot, `totalWithVatAgorot`), default method העברה בנקאית (2); also צ'ק 1 (check/bank/branch/account digits), אשראי 3 (card type + last 4), מזומן 4, אפליקציה 5 (app type), מס"ב 9, אחר 8; optional ניכוי במקור line (iType 6). **The lines must sum to the total** (Hebrew error with both ₪ amounts) — `validatePaymentLines`, the same function in the dialog and the server. `dtDue` = the payment date. Notify 1/1, no `sCurrency`, never `sBasedOnDocID`, `sUniqueID = BHR-RC-<event id>` (preview `…-PREVIEW`). Issuance is limited to גיוס (same rules as the bill: approved deal, linked client, position + candidate numbers, amount > 0).
- **Dialog (`PaperlessReceiptDialog`):** summary (card + ח.פ, item line, חשבון עסקה, תאריך תשלום, before VAT / 18% / total) + payment-lines editor; ONE preview requested on open (image + "מספר צפוי: N"); "הפק חשבונית מס/קבלה" disabled until it loads; iCode 5 → busy message + manual "נסה שוב". Lines edited after the preview → amber note + optional "רענן תצוגה מקדימה" (issue uses the form's lines). Success: "הורד חשבונית מס/קבלה" + "שלח ללקוח" + **"נשאר לסגור את חשבון העסקה N בפייפרלס"** + link + checkbox "סגרתי בפייפרלס".
- **After issue (D4):** `buildBillingEventPatch(event,'receipt_number',N)` → status `paid`; the payment date Oren entered is kept; `paperless_receipt_date` = today (Asia/Jerusalem); payment lines stored in `paperless_receipt_payments`; PDF downloaded at once to `paperless-invoices/receipts/<client_id>/<N>.pdf`. No URL → ONE documents.search; still none → "הורד" (fetch_pdf). Dashboards/bonus need nothing new: the row is `paid` with a `payment_date` exactly as a hand-typed receipt (verified: "נגבה החודש" P includes it).
- **Duplicates (D5):** RPC `bhr_claim_paperless_receipt` (admin, FOR UPDATE; refuses cancelled / no invoice / has receipt / no payment date / busy) before the Paperless call; outcomes issued / failed (definite refusal) / **unknown** (timeout, 5xx, no number) exactly as Repair 45 D6; unknown blocks issue AND preview; "בדוק בפייפרלס" = ONE documents.search (client, today ±1, `sInvoiceType==='InvoiceReceipt'`, `iAmount100` = amount, number unused, and when `aItems` is returned the item text must match) → "זה המסמך" (no second call) / "לא הופק מסמך — אפשר הפקה חוזרת". Guard trigger: receipt columns are server-only; an event whose receipt is issuing/unknown/issued cannot be deleted or re-amounted (`paperless_receipt_locked`). UI locks the receipt number + payment date on such rows ("לשינוי השתמש ב"בטל הפקה"").
- **"בטל הפקה" of a receipt:** `ReleaseReceiptDialog` → edge action `release` → RPC `bhr_release_paperless_receipt(event, confirmed)` under the admin's JWT: clears receipt_number + every receipt column + the bill-closed flag, status recomputed (billed; cancelled stays), **the payment date is KEPT** (deliberate deviation from the Repair 46 mirror: the money did arrive); PDF MOVED to `released/receipts/<client>/<N>-<ts>.pdf`. Nothing is cancelled in Paperless.
- **Closing the bill in Paperless (Phase 0, read-only):** the public API has no update/close endpoint and `sBasedOnDocID` is cancellation-only (it ignores items and payments) → a console receipt does NOT close the bill. Bills closed by receipts made inside Paperless show `bClosed:true` in documents.search. Fallback approved by Oren: the success step notice + link (`https://www.paperless.tax/admin/document;sDocumentID=<id>` — from the Paperless SPA bundle, **unverified by a real click**; without a document id → the documents list) + "סגרתי בפייפרלס" (RPC `bhr_set_bill_closed_manually`, admin, needs an issued receipt) → `paperless_bill_closed_manually_at`. Until then the row shows the amber marker "לסגור בפייפרלס" (opens the same link + button).
- **Send after a receipt (D7):** `SendReceiptEmailDialog` → `send-billing-email` with `kind:'receipt'` (admin 403 otherwise): fixed subject `BANANI HR | חשבונית מס/קבלה N`, ONE attachment `חשבונית מס-קבלה N - BANANI HR.pdf` (the stored receipt PDF; any report PDF in the body is ignored), same recipient rules, body ≤ 6000, 30-second guard per kind, log row `kind='receipt'`; **never touches invoice_sent / invoice_send_date**. Row line "נשלח ללקוח ב-dd/MM/yyyy" from the log (`useReceiptSends`).
- **Texts (D8, `receiptEmail.ts`):** "שלום, / תודה, התשלום התקבל. מצורפת חשבונית מס/קבלה {N}. / {line} / {upsell} / {SIGNATURE}". Line: גיוס first/single/advance "אנחנו ממשיכים במלוא המרץ בתהליך הגיוס[ למשרה X]."; גיוס last "שמחים שהשלמנו יחד את תהליך הגיוס[ למשרה X], ומאחלים[ ל<מועמד>] הצלחה בתפקיד."; hours "תודה על שיתוף הפעולה[ בחודש <month yyyy>]."; הדרכה "שמחנו לקיים את <שם|ההדרכה>, ותודה על שיתוף הפעולה."; other → no line. First/last = Repair 46 `chooseVariant` (C = last); a single 100% split therefore reads as "first". **Upsell 60-day rule now counts kind invoice + receipt** (`fetchLastUpsell`), reminders never.
- **Edge function `paperless-receipt`** (sibling of `paperless-invoice`, chosen so the bill function stays untouched): actions preview / issue / reconcile / fetch_pdf / release; dependency-injected `handler.ts` + `index.ts` (real Paperless only) + generated `lib/` (sync target added). Deploy: `npm run sync:edge && npm run deploy:edge -- paperless-receipt`.
- **Known limits (dated 2026-12-08):** (1) no real חשבונית מס/קבלה was issued and no real e-mail sent in the phase — the first real issue + send is Oren's. (2) The Paperless deep link is unverified (needs Oren's login). (3) A bucket-filtered דוחות חיוב list may drop the row after the payment date is saved, closing the dialog (data saved). (4) Hours / הדרכה receipts are not issuable yet (bill rules are גיוס-only); their thank-you lines exist for when they are.
- **QA tooling:** `scripts/r56/` — `harness.mjs` (real handler + DB + MOCK Paperless, 99 checks), `qa-send.mjs` (real send handler + MOCK Microsoft, 43 checks, prints every body variant), `qa-deployed.mjs` (deployed gates), `qa-ui.mjs` + `cdp.mjs` (live app, guard blocks every Paperless/Microsoft call except the TEST-row release), `qa-seed.mjs`, `checksums.mjs`, `cleanup.mjs`; `p0-search.mjs` / `p0-preview.mjs` = the two real Phase 0 calls.

## מספר הקצאה — Israel Invoices allocation number (Repair 58, Oren 2026-12-08)

Oren: "חשוב מאוד שנפיק את חשבונית העסקה כבר עם מספר הקצאה". Facts (Part A, read-only, `DOCS/PAPERLESS-API.md` § מספר הקצאה): Paperless requests the allocation number **automatically at create** for every Bill and InvoiceReceipt **above ₪5,000 before VAT** created in its own UI (= the legal threshold since 2026-06-01) and returns it as `sTaxConfirm`; ≤ ₪5,000 → none (incl. exactly 5,000). A receipt gets its own new number. No API field/endpoint requests one. ⚠️ **Corrected by Repair 60 (verified 2026-12-09):** an API-created bill (10184, ₪10,080) got NO allocation at create, while an API receipt (30125) did — see the next section.
- **Columns:** `billing_events.paperless_tax_confirm` (bill) / `paperless_receipt_tax_confirm` (receipt), text. Server-only (in the `bhr_guard_paperless_event` set). Trigger `trg_billing_events_tax_confirm_clear` (BEFORE UPDATE, named to run after the guard) nulls the value when its document number changes and the same statement did not set a new value → a hand edit and both "בטל הפקה" RPCs clear it with no RPC change.
- **Written by:** `paperless-invoice` / `paperless-receipt` on issue (create response `sTaxConfirm`; if absent, from the ONE PDF-fallback search), `fetch_pdf` (fills an empty value), reconcile (the search match carries `tax_confirm`; confirm stores it — digits only, `cleanTaxConfirm`). Responses carry `tax_confirm` + `allocation_missing`.
- **Rule (one function, shared by sync:edge):** `allocationMissing(beforeVatAgorot, value)` = amount > `ALLOCATION_THRESHOLD_AGOROT` (500,000) and no clean value; `cleanTaxConfirm` treats the preview's all-zeros placeholder as empty. Threshold is **strictly above** ₪5,000 (verified on bill 10181 = ₪5,000.00 with none) — deliberate deviation from the prompt's "at or above".
- **UI (admin only):** `AllocationNumber.tsx` — `AllocationLine` ("מספר הקצאה: N" / "מספר הקצאה: לא נדרש (סכום עד ₪5,000 לפני מע"מ)" / amber "לא התקבל מספר הקצאה — יש לבדוק בפייפרלס לפני שליחה ללקוח") + `AllocationAck` ("בדקתי בפייפרלס — לשלוח ללקוח ללא מספר הקצאה"). Shown in the success steps of `PaperlessIssueDialog` / `PaperlessReceiptDialog` (warning → "שלח ללקוח" disabled until ticked), in `SendBillingEmailDialog` / `SendReceiptEmailDialog` when opened from a row for a console-issued document (`paperless_*_status = 'issued'`) with the value missing (prop `allocationMissing`; not asked again when confirmed in the success step), in TransactionDialog's חשבון עסקה / חשבונית מס קבלה blocks (value, or the state line for a console-issued document), and as the `title` of the two document-number inputs in דוחות חיוב (`data-testid=row-invoice-number|row-receipt-number`, `data-allocation`). The gate is UI-only (send-billing-email unchanged).
- **iCode 11** unchanged: definite refusal → `failed` + "שגיאת מספר הקצאה — יש לחדש את החיבור לחשבונית ישראל בפייפרלס".
- **Backfill (2026-12-08):** 49 values (23 bills, 26 receipts) from the Part A search only, matched by document type + number + the SAME Paperless card (amount not required: roundings of +17 agorot and multi-event documents). Skipped: 10176 on שמן מרוקאי (the Paperless 10176 belongs to שילב — probable typo on the real row, NOT changed, reported to Oren), IDEEZ (client not linked), 30118 (different card).
- **QA tooling:** `scripts/r58/` — `a-search.mjs` (the ONE real call), `backfill-plan.mjs` / `backfill.mjs`, `apply-migration.mjs`, `harness.mjs` (both real handlers + real DB + MOCK Paperless, 31 checks), `qa-deployed.mjs`, `qa-seed.mjs` + `qa-ui.mjs` + `cdp.mjs` (live app, guard scripts every Paperless/Microsoft call; 42 checks), `checksums.mjs`, `seed.mjs` / `cleanup.mjs`, `dbg-r45-placement.mjs` (see the open issue below). Output (real search JSON, real PDFs) is git-ignored (`scripts/r58/out/`).
- ✅ **CLOSED by Repair 59 (2026-12-09)** — was: **Open issue found during Repair 58 QA (verified 2026-12-08):** `bhr_apply_placement_status` / `set_placement_status` no longer protect an `unknown`/`issuing` Paperless bill event: marking the deal "לא הושלמה" CANCELS it (the Repair 45 "kept + issued_after_status_date" rule). The live function text contains no `paperless_issue_status` reference; the Repair 48 migration (`20261205_2_repair48_fallen_net_sync.sql`) re-created it without the guard. Reproduce: `node scripts/r58/dbg-r45-placement.mjs` (needs `seed.mjs create`); the Repair 45 harness check "placement לא הושלמה keeps an unknown event" fails. Unrelated to Repair 58 (neither function references the new columns). Fixed by the one predicate `bhr_billing_event_protected` — see "Protected billing event (Repair 59)"; the Repair 45 harness passes in full again (92/92, 2026-12-09).

## Request + refresh the מספר הקצאה (Repair 60, Oren 2026-12-09)

Bill 10184 (API, ₪10,080) came back without an allocation; Oren requested it in Paperless by hand. The console now tells him how, links there, and reads the value back. Facts: `DOCS/PAPERLESS-API.md` § Repair 60.
- **Texts (`paperlessBill.ts`):** `MSG_NO_ALLOCATION` = "לא התקבל מספר הקצאה. יש לבקש אותו בפייפרלס: פתח את המסמך ← תפריט הפעולות ← 'שיוך מספר הקצאה' ← 'לקבל מרשות המיסים', ואז ללחוץ כאן 'רענן מספר הקצאה'."; still empty = "פייפרלס עדיין לא החזיר מספר הקצאה — נסה שוב בעוד כמה דקות"; success = "מספר הקצאה {N} נשמר"; issue-dialog hint above the threshold = "מעל ₪5,000 לפני מע"מ — אחרי ההפקה יש לבקש מספר הקצאה בפייפרלס".
- **Deep link:** `paperlessDocumentUrl(id)` = `https://www.paperless.tax/admin/document;sDocumentID=<id>` (bill: `paperless_document_id`, receipt: `paperless_receipt_document_id`; null id → no link). "פתח בפייפרלס" opens it in a new tab. The Repair 56 close-the-bill notice and the amber "לסגור בפייפרלס" dialog link to the BILL page + hint "תפריט הפעולות ← 'סגירת עסקה'". Issue/reconcile responses of both edge fns now carry `document_id`.
- **Action `refresh_allocation`** (`paperless-invoice` + `paperless-receipt`, admin only): requires an issued document with a number and a linked client; a value already stored → `already:true`, no call. ONE `documents.search` {sClientID, sDocNumber, dtStart = min(document date, today) − 1, dtEnd = today + 1}, client-side filter on `sInvoiceType` (Bill / InvoiceReceipt). Not found → `not_found_in_paperless`; iCode → the usual Hebrew message (5 = busy), nothing changes; no `sTaxConfirm` → ok + still-empty message; value → stored (`cleanTaxConfirm`) then the PDF is downloaded from `sURL` and compared with the stored file: identical → kept; different → uploaded to `<pdf path without .pdf>-alloc-<yyyymmddhhmmss>.pdf` (`upsert:false`), the event points to it, the old file is kept. A known value is never overwritten.
- **Where (admin only):** success steps of both issue dialogs (`AllocationLine refresh`), `SendBillingEmailDialog` / `SendReceiptEmailDialog` (controls inside the warning; after a value arrives the warning and the gate disappear and "שלח" is enabled without the confirm), TransactionDialog's two blocks (status issued), דוחות חיוב: compact "הקצאה" button + link icon inside the document cell, ONLY while the value is missing (`allocationRow` prop of PaperlessEventActions / PaperlessReceiptActions; testids `row-bill-allocation-*`, `row-receipt-allocation-*`); the row message wraps inside the cell (13-column fit at 1440 kept). The R2 send gate is unchanged. No migration.
- **QA tooling:** `scripts/r60/` — `harness.mjs` (both real handlers + real DB + MOCK Paperless, 29 checks), `qa-deployed.mjs` (6), `qa-seed.mjs` + `qa-ui.mjs` + `cdp.mjs` (live app, guard scripts every Paperless/Microsoft call, 60 checks at 1440 + 1024 + מנהלה), `checksums.mjs`, `cleanup.mjs`, `b1-refresh.mjs` (the ONE real refresh of 10184), `b1-ui-check.mjs` (read-only), `measure.mjs`. Output git-ignored (`scripts/r60/out/`).
- **Open (dated 2026-12-09):** the refreshed PDF from the API is still the original without the number — to send a PDF that shows it, download the "העתק" from Paperless. 10182 / 10172 decision is Oren's (see `plans/paperless-integration.md` "תוצאת Repair 60").

## חשבונית מס/קבלה = "מסמך המשך" in Paperless, linked by the console (Repair 61, Oren 2026-12-09)

**Rule (Oren, not negotiable):** a חשבונית מס/קבלה is ALWAYS a "מסמך המשך" of its חשבון עסקה, made in the Paperless web UI (bill page → floating actions menu → "מסמך המשך" → חשבונית מס/קבלה). It closes the bill and gets the allocation. **The console never issues one through the API** (receipt 30125, issued by the Repair 56 API path for bill 10172, was standalone: it did not close the bill — it stays as a legacy record). **Never create a "מסמך המשך" for a bill that already has a receipt — that duplicates income.**
- **Removed:** every API issue path (UI buttons, preview, the payment-lines editor, the issue step). The server refuses `preview` / `issue` / `reconcile` with `{ok:false, code:'receipt_issue_disabled', error:'חשבונית מס/קבלה מופקת רק כמסמך המשך בפייפרלס'}` (no claim, no Paperless call). No code path sends iType 2 to `invoices/create` (grep-verified in the functions and the live bundle). Kept: the receipt DB columns, `bhr_claim_paperless_receipt` / `bhr_release_paperless_receipt`, the guard trigger (no migration in this phase).
- **Trigger unchanged:** payment date entered on an invoiced event (דוחות חיוב / deal dialog) → the dialog; row action "קשר חשבונית מס/קבלה" while no receipt exists; legacy `unknown` rows → "בדוק" opens the same dialog. מנהלה unchanged (passive label), recruiters nothing.
- **Dialog:** summary + 4 steps (`continuationSteps`) + "פתח בפייפרלס" (bill page `paperless_document_id`; without one → documents list + hint with the bill number). Nothing is called on open.
- **link_search** (ONE `documents.search`): window = min(invoice_date, today) − 1 … today + 1 (no invoice_date → today − 365). ⚠️ **`documents.search` IGNORES `sClientID` and `aInvoiceTypes`** (verified 2026-12-09: a search for card t6l68jqzda returned 61 documents of 18 cards) → the server filters by card + `InvoiceReceipt` + number not used on any event. Ranking: exact total (= amount × 1.18) first, then documents carrying the bill's `aItems[].sProductID` (a continuation copies the bill's product — "נוצרה מחשבון העסקה"), then newest. One clear match is preselected. None → "לא נמצאה חשבונית מס/קבלה חדשה בפייפרלס ללקוח הזה — ודא שהפקת מסמך המשך ונסה שוב בעוד כמה דקות"; iCode 5 → busy. Each candidate carries an **HMAC-SHA256 token** (key = service-role key, prefix 'bhr-r61-link:', TTL 2h = the S3 URL lifetime) over the search data, so **link_confirm makes no second Paperless call**.
- **link_confirm** re-validates: eligibility (`linkEligibility`), token (signature, expiry, same event), same client card, InvoiceReceipt, number format, number unused, `*.amazonaws.com` https PDF URL. Then: `buildBillingEventPatch(…,'receipt_number',N)` → paid; payment date kept (empty → the document date); `paperless_receipt_status='issued'`, document id, receipt date, tax_confirm, `paperless_receipt_payments=null`; conditional update (`receipt_number is null`) → 0 rows = `has_receipt`; PDF under `receipts/<client>/<N>.pdf`; bill marked closed (`paperless_bill_closed_manually_at`) when the search showed `bClosed=true`, otherwise the amber notice stays. A link search on an event that already has a receipt is refused (`has_receipt`).
- **Labels:** "קשר חשבונית מס/קבלה", "חשבונית מס/קבלה — מסמך המשך בפייפרלס", receipt release = "בטל קישור" (it never cancels anything in Paperless); locked receipt title 'חשבונית המס/קבלה מקושרת מפייפרלס — לשינוי השתמש ב"בטל קישור"'.
- **fetch_pdf / refresh_allocation** of a receipt now also filter the search by card.
- **Real data (Part D, 2026-12-09):** ONE read-only search (21:41:01Z): 10172 `bClosed:true`, 30125 present → 10172's closed marker was already set by Oren at 21:35Z (no write by the console). 30125 is the only API-issued receipt. Also seen: 10182 (same 70% item, ₪14,868 incl. VAT) is closed in Paperless — reported to Oren, not touched.
- **QA:** `scripts/r61/` (see the file map); r56/r58/r60 harnesses rewritten to assert the refusal and to reach the issued state through the link flow (78/31/29), qa-send 43/43.

## תזרים (Repair 62, Oren 2026-12-09)

Oren: *"עכשיו אני רוצה להתחיל לנהל תזרים עם הקונסול."* Page `/cashflow` "תזרים" — **admin only**, desktop only (a phone is sent to `/m` by the hard lock; nothing on `/m`), sidebar item right after "דוחות חיוב".

**Schema (migration `20261210_repair62_cashflow.sql`; RLS: admin ALL via `current_user_role()`; מנהלה / recruiter read and write nothing; anon privileges revoked; all three audited by `bhr_audit_row` — audit_log CHECK extended, label branches "יתרת בנק · dd/MM/yyyy" / "הגדרות תזרים", expenses labelled by name):**
- `cashflow_expenses`: `name`, `category` (business_fixed עסקי קבוע · payroll שכר · taxes מסים · subscriptions מינויים ותוכנות · job_boards לוחות דרושים · vehicle רכב ונסיעות · private פרטי), `amount_agorot` bigint ≥ 0 (cash out as charged), `includes_vat` (input VAT deductible — Israeli VAT invoices only), `frequency` (monthly · bimonthly · quarterly · annual · one_time · installments), `day_of_month` **1–31** (a day past the month's end = its last day — deviation from the prompt's 1–28: the seed has Claude on the 30th), `start_month` / `end_month` (1st of month, end inclusive, nullable), `installments_count` (required iff installments: total ÷ n, remainder agorot on the LAST), `review_note` (amber "לבדיקה" badge, note as tooltip), `active`, timestamps (`update_updated_at` trigger).
- `cashflow_bank_balances`: `as_of`, `amount_agorot` (signed), `note`, `created_by` (default `auth.uid()`), `created_at`. Never seeded — Oren types it.
- `cashflow_settings`: ONE row (`singleton` unique): `vat_rate_bp` 1800, `advance_tax_rate_bp` 1100, `tax_payment_day` 15, `salary_payment_day` 9, `include_overdue_in_current_month` true, `include_planned_not_invoiced` true. The two header toggles "כולל באיחור" / "כולל צפי (טרם הופק)" write these columns; "כולל פרטי" is per screen (default on).
- **Seed (Part D):** 35 rows, idempotent by name (₪107,857 total as entered, 8 flagged — incl. מס הכנסה ₪14,000 "לבדוק עם עידית: ניכויים משכר או הסדר"). Oren refines them in the "הוצאות קבועות" tab.

**Engine `src/lib/cashflow.ts` (pure; integer agorot; months are Jerusalem 'YYYY-MM' strings; returns LINE ITEMS for every cell; `npm run test:cashflow`, 62 checks):**
- Horizon = current Jerusalem month + 11. **The timeline is anchored at TODAY:** opening of month 1 = latest bank balance (by `as_of`, then `created_at`) + every flow dated in (as_of, today] (payments received × 1.18, expense occurrences, VAT / מקדמות / bonus payments); no entry → ₪0 + red "לא הוזנה יתרת בנק". In the current month only OUTFLOWS dated after today remain; every expected inflow of the month counts. Later months: opening = previous closing. Closing = opening + inflows − outflows (red when < 0); low-balance ⚠ when closing < next month's outflows.
- **Inflows (incl. VAT = round(amount × (10000+vat_bp)/10000))**: (a) **חשבונות שהופקו** = status billed + invoice number, by `due_date` month (due ≥ today); (b) **באיחור** = the same with due < today → the current month when the toggle is on, always listed (= `isOverduePayment` set); (c) **צפי שטרם הופק** = `isPlannedNotBilledBy` (pending / to_bill with a planned date), deal approved and not fallen; expected payment = `calculateTaxInvoiceDate(max(billing_date, today), parsePaymentTermSpec(client terms))`; no terms → the planned date itself, flagged. **Not placed (listed in the amber "ללא מועד" notice + drill, never guessed):** billed invoices without `due_date`, open events without `billing_date`, and deal remainders (`ungeneratedRemainderAgorot`, approved deals) — deviation from the prompt, which asked to place remainders by planned date: they have none (on 2026-12-10: 6 deals, ₪84,195.01 incl. VAT, e.g. contguard ₪54,000 before VAT).
- **Outflows:** expense occurrences (`expandExpense`); **bonus** of work month W paid on `salary_payment_day` of W+1 as "בונוס {name}" under שכר, for every ACTIVE profile with a bonus model, from `bonus.ts` (`buildBonusLedger`, same query keys as /bonuses): W < current month = actual, W ≥ current = **תחזית** (deviation: the prompt said actual for the current month too — the cash that leaves next month is the full month's bonus, which the forecast estimates); **VAT of W** on `tax_payment_day` of W+1 = `vatInside(collected W)` − Σ `vatInside` of W's `includes_vat` expense occurrences, `vatInside(x) = round(x × vat_bp / (10000+vat_bp))` (may be negative → "החזר מע"מ", never hidden); **מקדמות of W** = round((collected − VAT inside) × advance_bp / 10000). "Collected in W" = actual payments (`payment_date` in W) × 1.18 for past months; the current month = actual so far + the inflows still expected this month (deviation: the prompt said actual only for the current month); future months = the forecast inflows (respecting the toggles). Worked example: ₪11,800 collected → VAT ₪1,800, מקדמות ₪1,100; a ₪118 VAT expense → input VAT ₪18.
- `expenseUsed(e, today)` = an occurrence on or before today → **delete disabled, deactivate only** (UI rule; a used expense is in the balance's past). `monthlyEquivalent`: bimonthly ÷2, quarterly ÷3, annual ÷12, installments ÷n, one-time —. `parseShekelsToAgorot` parses typed amounts without floating point.

**UI (`src/pages/Cashflow.tsx` + `src/components/cashflow/*`, data `src/lib/cashflowData.ts`):** header (latest balance + date, "משוער להיום" when flows were carried, "עדכן יתרת בנק" dialog: date default today / no future, amount (minus = overdraft), note, last 5 entries; three toggles; "הגדרות" popover: VAT %, מקדמות %, tax day, salary day); notices (no balance, negative months, overdue excluded, "ללא מועד"); Recharts chart (bars inflow/outflow, closing line, X reversed so the current month is on the right, axis = month names); 12-month table (`table-fixed`-free `w-max`, wrapper `cashflow-table-wrap` = its own scroll area, sticky header + sticky first column on the right; rows יתרת פתיחה · כניסות (שהופקו / באיחור / צפי / סה"כ) · יציאות by category, each collapsible to its items · סה"כ יציאות · יתרת סגירה); **every cell is a button → `DrillDownDialog`** (lines: client/expense, detail, invoice, date, flag, amount; deal lines keep "פתח עסקה" → TransactionDialog in place; non-client lines use the new `DrillItem.plainClient` so they don't link to /clients). Tab "הוצאות קבועות" (`?tab=expenses`): per-category monthly totals (click = filter), category chips, "הצג לא פעילות", table (שם + לבדיקה · קטגוריה · סכום · תדירות · יום · מע"מ · מחודש · עד חודש · שווה ערך חודשי · פעולות: עריכה / שכפול "(עותק)" / השבת-הפעל / מחיקה only if never used, inline confirm), footer total. Loading "טוען תזרים…", error + "נסה שוב", empty states.

**Reconciliation (verified live 2026-12-10, read-only):** current month "חשבונות שהופקו" ÷ 1.18 = תמונת מצב R_upcoming (₪10,080) and "באיחור" ÷ 1.18 = R_late (₪5,000), same event ids; נועה's bonus rows = /bonuses (November actual ₪1,200 paid 09/12; December תחזית ₪2,100 paid 09/01).

**QA tooling:** `scripts/r62/` — `apply-migration.mjs`, `gen-audit-fn.mjs` (appends the live `bhr_audit_row` + branches to the migration), `qa-db.mjs` (schema, seed, constraints, RLS matrix by REST, audit — 60), `reconcile.mjs` (read-only, real data), `qa-ui.mjs` + `cdp.mjs` (live: 1024 + 1440 + loading/error + מנהלה + recruiter + /m 375; the guard blocks every write outside `cashflow_*` and every edge-function call — 94), `checksums.mjs` (every public table before/after), `seed.mjs` ([TEST-R62] users). `npm run test:cashflow`.

## תזרים — יעד הכנסות, תרחיש חיסכון, תובנות, תצוגה רגועה (Repair 63, Oren 2026-12-10)

Oren wanted the page to answer one question calmly: *how much must come in to get the account to plus, by when* — and where to save. Everything below is **additive**: with "הצג יעד" off and "פירוט חודשי" on the page is exactly Repair 62 (engine parity proven on real data against the Repair 62 engine from commit `ea8fc39`, 4 setting combinations, identical).

**Engine (`src/lib/cashflow.ts`, additive):** optional `CfInput.extraRevenue: Map<ym, agorot before VAT>` = hypothetical new revenue. It enters month M as a line `target:<ym>` "הכנסה חדשה נדרשת" (dated the month's last day) at ×(1+VAT) and counts in "collected in M", so its VAT and מקדמות leave in M+1 like any revenue. `CfMonth.target` exists only when `extraRevenue` is given. Without it the output is byte-identical to Repair 62 (unit-tested).

**Plan (`src/lib/cashflowPlan.ts`):**
- **Glide path** `requiredRevenuePlan(input, {recoverByMonth: T})`: horizon = `horizonToQuarter(today)` (to the end of the last selectable quarter; 13 months on 2026-12-10). Floor of month i (0-based) before T = `-floor(-start × (T−i) / (T+1))` with start = min(0, opening of month 1); from T on, floor = 0. Solved month by month by re-running the engine (`netForGross`: the smallest net whose gross covers the shortfall, in agorot). The result per month: required = forecast net (`forecastNet` = the inflows ÷ 1.18) + extra; `closingWithTarget`. **W** = average required per month up to T.
- **Hero numbers:** X (per quarter) = 3 × W; gap per quarter = X − 3 × avg6; N placements = ceil(X ÷ placement average). "אתם בקצב" when gap ≤ 0.
- **Break-even** `breakEvenRevenue` = ceil((fixed − input VAT) × 10000 / (10000 − advance_bp)), fixed = Σ `monthlyEquivalent` of active, non-one-time expenses (private per the "כולל פרטי" toggle), input VAT = Σ vatInside of the `includes_vat` ones. Tooltip shows the formula ("÷ 0.89").
- **Historical averages** `historicalAverages` = Σ paid events (before VAT) by `payment_date` over the last 6 / 12 COMPLETE Jerusalem months ÷ 6 / 12.
- **Placement average** `placementAverage` = mean `net_invoice_amount` of approved, not-fallen גיוס deals with `close_date` in the last 12 complete months.
- **Quarters:** `quarterOf`, `quarterEnd`, `nextQuarters(today)` (the target choices = the next 4 quarters; default = the 2nd = end of Q2 2027 on 2026-12-10), `toQuarters` (opening of the first month, Σ flows, closing of the last), `sumByQuarter`. The quarter view shows the current quarter + 3, plus the target's quarter when it lies beyond them (5th column). A month target can be picked in "פרטים" (`cf-target-month`); URL `target=YYYY-MM` (omitted at the default).
- **Scenario** `applyScenario(expenses, items)` — the TS mirror of `cashflow_apply_scenario()`: pause from X → `end_month = X−1` (X ≤ start → inactive); amount from X ≤ start → the amount itself; otherwise the row ends at X−1 and a copy starts at the first phase-aligned occurrence ≥ X with the new amount. Amount changes only for monthly / bimonthly / quarterly / annual (DB guard trigger + disabled UI). `scenarioMonthlySaving` per month.
- **Insights** `savingsInsights` (card "איפה אפשר לחסוך", collapsed): (1) transfers to savings (names with חיסכון / גמל / השקעה) while the balance is negative; (2) top 5 expenses + category shares of outflow; (3) overlap = ≥2 active expenses with the same `tag` (TAG_LABEL); (4) taxes: מס הכנסה expense (6 months) vs expected מקדמות on avg6 → "בדוק עם עידית הקטנת מקדמות" + every לבדיקה tax item; (5) collections: "ללא מועד", overdue, invoices issued but not sent (link `/billing-reports?unsent=1`) — gross incl. VAT. Every line: monthly + annual and "הוסף לתרחיש" (pause from next month; turns the scenario on).

**DB (migration `20261210_2_repair63_cashflow_scenarios.sql`):** `cashflow_expenses.tag` text NULL, CHECK `^[a-z_]{1,30}$`, seed: ai = Claude / OpenAI / Perplexity, video = Zoom, office = Microsoft 365, telecom = סלקום / HOT / פלאפון, job_board = AllJobs / דרושים (10 rows). `cashflow_scenario_items` (a DRAFT — never changes an expense until applied): `expense_id` UNIQUE FK cascade, `action` pause|amount, `from_month` (1st), `new_amount_agorot` (iff amount), `created_by`, timestamps; guard trigger `bhr_cashflow_scenario_guard` (amount only for recurring expenses, Hebrew); RLS admin ALL, anon revoked; audited (label "תרחיש · <expense name>", parent = the expense). RPC `cashflow_apply_scenario()` SECURITY INVOKER (RLS applies) + admin check, FOR UPDATE, returns `{paused, changed, new_rows}` and clears the draft; EXECUTE authenticated only.

**UI:** quarter view default (`view=month` = "פירוט חודשי"); `goal=0` = "הצג יעד" off; `scn=1` = "הצג תרחיש חיסכון" (disabled while the draft is empty). Layout (quarter view): hero (`CashflowHero`: sentence, Q chips, tiles ₪X ברבעון / ≈ N השמות / gap or "אתם בקצב", scenario line, CIVI placeholder, "פרטים" expander) → chart (calm: green tint inflow, red tint outflow, grey closing, green dashed "יתרה עם יעד ההכנסות", grey dashed "יתרה בתרחיש" — at most 3 colors) → notices → "טבלה לפי רבעון" (collapsed) → scenario bar → insights (collapsed). Monthly view: Repair 62 order + the hero; table rows "הכנסה נדרשת (לפני מע"מ)" (green) and "פער מול הצפי" (amber) after סה"כ כניסות, "חיסכון חודשי בתרחיש" after סה"כ יציאות, "יתרת סגירה עם היעד" (green, ₪0 shown) **after** יתרת סגירה (deviation: the prompt listed it with the target rows; placed under the closing it compares to). Expenses tab: column "תרחיש" before פעולות (כרגיל / מושהית מ-MM/yyyy / ₪Y מ-MM/yyyy → `ScenarioDialog`), `ScenarioBar` ("החל את התרחיש על ההוצאות" with confirmation, "נקה תרחיש"). Expense dialog: optional "תגית". "לא כולל בונוס על הכנסה חדשה" stated under the chart and in "פרטים".

**Real numbers (2026-12-10, read-only):** opening −₪47,500; break-even ₪92,747 / month (incl. private; ₪85,331 without); avg6 ₪78,527, avg12 ₪53,323; placement average ₪14,565 (27 deals); W to plus in 3 / 6 / 12 months = ₪91,020 / ₪90,005 / ₪87,876; hero for Q2 2027: ₪270,014 per quarter, ≈ 19 placements, gap ₪34,433 per quarter.

**QA tooling:** `scripts/r63/` — `apply-migration.mjs`, `gen-audit-fn.mjs`, `engine.mjs` (bundles the current engine + the Repair 62 engine; `loadReal()` read-only), `report.mjs` (Part D numbers), `qa-db.mjs` (59: schema, tag seed, constraints + guard, RLS by REST for admin / מנהלה / recruiter / anon, audit, RPC == TS mirror on [TEST-R63] rows), `qa-ui.mjs` + `cdp.mjs` (97, live: 1440 full flow + 1024, loading / error, מנהלה + recruiter; guard allows writes only to `cashflow_*` incl. `rpc/cashflow_*`), `checksums.mjs`, `seed.mjs` ([TEST-R63] users), `lib.mjs`. Unit: `npm run test:cashflow` (104, incl. Repair 62 parity).

## תזרים — one decision, one result + "יעד החודש" on the dashboard (Repair 64, Oren 2026-12-10)

Oren after using the live pages: *"התזרים צריך להיות מודולרי… שתהיה לי האפשרות להחליט איך אני בוחר לנהל את הפריסה של ההתחייבויות. אני לא מבין כל כך מה אני רואה"* · *"בדשבורד, אני רוצה שיהיה יעד חודשי שיסתנכרן עם ההחלטה בתזרים"* · rows "נותר לגבות" + "באיחור" *"צריכים להיות יחד — בצורה שניתן להפריד"*. **Decisions:** פריסה = **in how many months to close the overdraft** (the ONE decision); the target's performance = **money that entered the bank this month** (paid by `payment_date`, incl. VAT); timeline = **3 months in detail, then 3-month blocks**.

**`cashflow_settings.recover_months` is THE single source of truth** (int NOT NULL default 6, CHECK 1–24; `recover_months_set_at` stamped by trigger `trg_cashflow_settings_recover_stamp` only when the value changes — a client-sent stamp is ignored; migration `20261210_3_repair64_recover_months.sql`). RLS unchanged (admin ALL); the existing audit trigger logs every change ("הגדרות תזרים", old → new). No URL / localStorage target anymore (Repair 63's `view` / `goal` / `target` params and quarter chips are gone; `scn=` and `tab=` stay).

**Plan basis (`usePlanBasis()` in `cashflowData.ts`) — the one computation /cashflow Blocks 1–3, the dashboard and /m/dashboard all read:** input = persisted settings (incl. the persisted "כולל באיחור" / "כולל צפי" toggles), **private expenses always included** (the default of the per-screen "כולל פרטי" switch, which now only affects the advanced tools), bonuses to month +30; horizon = `planHorizon(N)` = max(12, N); plan = `requiredRevenuePlan` (unchanged) to `recoverByMonth(today, N)` = current month + N − 1. **No engine math changed** (parity on real data vs commit 49d1466: buildCashflow × 8 toggle combos × horizons 12/13/24 and requiredRevenuePlan × N 1/3/6/12/24 byte-identical — `scripts/r64/parity.mjs`, 67/67).

**New pure functions (`cashflowPlan.ts`, additive):** `clampRecover`, `recoverByMonth`, `planHorizon`, `RECOVER_*`; `collectedLines(input, ym)` (paid events by payment_date, incl. VAT — the engine's own "collected" lines); `currentMonthTarget(input, plan, N)` → `targetCashIn` = collected so far + the plan's inflow of the current month (forecast incl. overdue + planned + new revenue, incl. VAT); `targetRevenueBeforeVat` (tooltip); `collectedSoFar`; `expectedRestOfMonth` = the engine's "חשבונות שהופקו" of the month = R_upcoming × 1.18; `gap` = target − collected − expected (≤ 0 → "היעד מכוסה"). Tie (unit-tested): the plan's מקדמות for the current month = 11% × (targetCashIn − VAT inside) — i.e. targetCashIn IS the engine's "collected in M". `planSummary` (X = average money in per month up to the target month, the current month counting what already entered; ≈ placements = ceil(avg before VAT ÷ placement average); recent = avg6 incl. VAT; gap); `planColumns` (months 0, 1, 2, then 3-month blocks to month 11; the current column's inflow and target ADD what already entered this month, so its target cell = the dashboard target — its opening is the balance today, so that column is deliberately not opening + in − out; table note + tooltips say so).

**/cashflow layout (`Cashflow.tsx` + `components/cashflow/CashflowPlanBlocks.tsx`):** Block 1 "איפה אני עומד היום" (יתרה בבנק היום + date + "עדכן" · ייכנס עוד החודש · ייצא עוד החודש · צפי לסוף החודש red when < 0; no balance → "לא הוזנה" + primary "עדכן"; ONE amber line "N חיובים (₪X) בלי מועד — לא נכללים בצפי · לקבוע מועד" → the ללא מועד drill; each number drills) → Block 2 "התוכנית שלי" (segmented 3 / 6 / 9 / 12 + "אחר" 1–24, saved on change, "נשמר ✓", "נקבע לאחרונה: … · משמש גם את יעד החודש בדשבורד", Hebrew error outside 1–24; sentence "כדי לחזור לפלוס תוך N חודשים (עד סוף …) צריך להכניס בממוצע ₪X בחודש (כולל מע״מ) — כ-n השמות בחודש" — "כדי להישאר בפלוס…" when the balance today is ≥ 0; comparison "בחצי השנה האחרונה נכנסו בממוצע ₪Y בחודש" → amber "פער של ₪Z בחודש" / green "אתם בקצב") → Block 3 "החודשים הקרובים" (table: יתרת פתיחה · נכנס/צפוי להיכנס · יוצא · יעד הכנסה לפי התוכנית (green) · יתרת סגירה לפי הצפי · יתרת סגירה אם עומדים ביעד; columns in time order, current month on the RIGHT; every cell drills; chart under it with the SAME columns in the same order: two lines only, "לפי הצפי" grey + "לפי התוכנית" green dashed, the zero line, no bars) → **"כלים מתקדמים" (collapsed)**: the three toggles + "הצג תרחיש חיסכון" + "הגדרות" (persistence as before), negative-months / overdue-excluded notices, background numbers (break-even, avg 6/12, placement average, required before VAT, scenario line), the Repair 62 chart + 12-month table with the Repair 63 plan rows (target month = recover_months), "ללא מועד" button, ScenarioBar, insights. Tab "הוצאות קבועות" unchanged. "לפני מע״מ" appears in Blocks 1–3 only in tooltips (asserted). Repair 63's `CashflowHero` + `CashflowQuarterTable` were removed (replaced by Blocks 2 + 3; the quarter helpers stay in cashflowPlan.ts).

**Dashboard (`StatusPicture.tsx`, desktop + /m):** (1) `MonthTargetCard` at the top of תמונת מצב: "יעד החודש: ₪target" (tooltip: before VAT), bar = "נכנס עד כה" solid green + "צפוי עד סוף החודש" striped + grey rest, status "חסרים ₪gap כדי לעמוד ביעד" (amber) / "היעד מכוסה" (green), "לפי התוכנית: סגירת המינוס תוך N חודשים · שנה בתזרים" (link desktop only; mobile read-only). Own loading / error states — the rest of תמונת מצב renders regardless. (2) **Rows 2 + 3 merged** (Oren-approved layout change; numbers and definitions unchanged) into ONE row "צריך להיכנס החודש" / "חיובים שהופקו — בפירעון החודש ובאיחור" with ONE card (`DueCard`): big total = R_upcoming + R_late (`m-due` → combined drill `r23`, column "סטטוס" בפירעון / באיחור, grouped by client, link "פתח בדוחות חיוב") and two lines "בפירעון עד סוף החודש ₪X · n חיובים" (`m-r2` → the unchanged r2 drill) and "באיחור ₪Y · n חיובים" (`m-r3` → the unchanged r3 drill with the Repair 50 reminder action / the Repair 51 mobile "הורד דוח"). "פתח בדוחות חיוב" stays beside it (desktop). Testids `row-upcoming` / `row-late` no longer exist (→ `row-due`). /m "רענן" also invalidates the `cashflow` queries.

**Real numbers (2026-12-11, N = 6):** target ₪116,687 (before VAT ₪98,887) · collected ₪66,861 · expected ₪11,894 · gap ₪37,931. Average needed ₪117,646 / month incl. VAT (≈ 7 placements) vs last 6 months ₪92,662 → gap ₪24,984 / month. Targets this month for N = 3 / 9 / 12 / 24: ₪124,604 / ₪114,048 / ₪112,729 / ₪110,750.

**QA tooling:** `scripts/r64/` — `parity.mjs` (67), `qa-db.mjs` (20: schema, CHECK, stamp, RLS by REST per role, audit), `qa-ui.mjs` (live: desktop 1440 + 1024 = 100, mobile 375 = 8, sync = 14, states + roles = 12; cdp guard + new `r64_empty` hook), `report.mjs`, `look.mjs`, `shots-before.mjs`, `engine.mjs` (BASE = commit 49d1466), `apply-migration.mjs`, `checksums.mjs`, `seed.mjs`. Unit: `npm run test:cashflow` 122.

## Dashboard money incl. VAT · "על העץ" out of the forecast · never paint the old version (Repair 65, Oren 2026-12-12)

**Rule 1 — the dashboard shows ONLY money INCLUDING VAT** (what actually reaches the bank). Oren: *"אני לא מצליח להבין את הגרף הירוק — מה הכוונה צפוי עד סוף החודש? 11,894? כאשר יש חלונית 'צריך להכנס החודש' והסכומים בה אחרים."* He does not manage the business in before-VAT terms: **no before-VAT tooltips, no "לפני מע"מ" columns on the dashboard cards or their drills** (desktop + /m). VAT rule = the engine's `grossOf` **per line** (agorot), rate = `cashflow_settings.vat_rate_bp` (default 1800).
- `src/lib/dashboardMoney.ts` (pure): `dueIncVat(pic, vatBp)` → `{upcoming, late, total, counts}` from תמונת מצב rows 2 + 3; `grossItems(items, vatBp)` for the drills; `targetBar(target, due)` → `{target, collected, upcoming, late, gap = target − collected − בפירעון − באיחור, missing = max(0, gap), covered, scale}`. **StatusPicture computes `due` ONCE and hands the same object to `DueCard` and `MonthTargetCard`** → the two cards cannot disagree (unit-tested + asserted in the live DOM via `data-upcoming` / `data-late` on both cards).
- "צריך להיכנס החודש": title note "(כולל מע״מ)" (`row-due-note`), total "סה״כ החודש (כולל מע״מ)", בפירעון / באיחור incl. VAT; drills r23 / r2 / r3 have ONE amount column "כולל מע״מ" (`COLS.dueVat/openVat/lateVat`), totals row = headline; r2's drill title is now "בפירעון עד סוף החודש" (same words as the card). Reminder action / mobile "הורד דוח" unchanged (they read the event, not the amount).
- "יעד החודש": title "(כולל מע״מ)", no tooltip; bar = **four parts in order** נכנס עד כה (green solid) · בפירעון עד סוף החודש (green striped) · באיחור (amber striped) · חסר (grey); legend = same words + numbers as the due card; status "אם כל מה שבפירעון ובאיחור ייכנס, חסרים ₪X" (amber) / "היעד מכוסה" (green). "צפוי עד סוף החודש" and the before-VAT tooltip were removed (requested). Testids: `month-target-bar-{collected,upcoming,late,missing}`, `month-target-{collected,upcoming,late,missing}` (`…-expected` no longer exist). Loading = plan basis OR תמונת מצב loading; error = either failed (never a half bar).
- /cashflow Block 1: label "ייכנס עוד החודש (כולל באיחור)" / "(לא כולל באיחור)" per the persisted toggle, sub "בפירעון עד סוף החודש, באיחור וצפוי · כולל מע״מ". Engine math unchanged. ⚠️ Row 1 "נגבה החודש" (before VAT) and the rest of תמונת מצב were NOT in scope and are unchanged.

**Rule 2 — "על העץ": the remainder of an open recruitment is pipeline money, not money owed.** Oren: *"זה כסף שצריך להסגר באיוש, לא בגבייה… מקדמה היא תשלום על ביצוע תהליך הגיוס לא על השלמת התהליך ולכן הכסף הזה עדיין 'על העץ'."*
- **One predicate `isOpenRecruitment(deal, resolvedName)` (`finance.ts`)** = גיוס ∧ not fallen ∧ (**no close_date** ∨ (**no candidate** ∧ **no work_start_date**)). Deviation from the prompt (which said "no close_date", the Repair 49 row-6 rule): verified 2026-12-12 that EVERY real גיוס deal carries a close_date — a new deal gets one at entry (contguard: entry = close = 28/11/2026, no candidate, no start, advance billed) — so "no close_date" found 0 open placements. A placement is filled once a candidate or a start date exists. Used by תמונת מצב row 6 "פתוחות" (sub-label "טרם אוישו", drill subtitle states the rule; "נסגרו החודש" excludes open deals) and by the engine.
- **Engine (`cashflow.ts`):** `CfInput.serviceNames` (service_type_id → name; usePlanBasis + Cashflow pass it); an approved deal's `ungeneratedRemainderAgorot` goes to the new `CfResult.pipeline` (kind `pipeline`, incl. VAT, `flag` = `advanceStatus(events)`: ללא מקדמה / מקדמה שולמה dd/MM/yyyy / מקדמה חויבה — טרם שולמה / מקדמה מתוכננת dd/MM/yyyy) instead of `unplaced` when `isOpenRecruitment`. `pipeline` is never summed into a month, an inflow, the taxes, the target, "ללא מועד" or the insights (unit-tested). Existing billing events (a planned / billed advance) keep their behaviour. CfDeal / PicDeal gain `work_start_date` (selected by useCfSources).
- **UI:** Block 1 calm slate line "בתהליך גיוס — ייכנס רק באיוש: ₪X · n משרות (לא נכלל בצפי ובסכומים)" (`cf-now-pipeline`) → drill `pipeline` (לקוח · משרה · יתרה (כולל מע״מ) · מצב המקדמה, total "סה״כ על העץ"); same line in "כלים מתקדמים" (`cf-advanced-pipeline`). The "ללא מועד" line now shows only real money owed with no date (hidden when none).
- **Parity:** real data vs commit d159f68 — buildCashflow × 8 toggle combos × horizons 12/13/24 identical except `unplaced`/`pipeline`, and unplaced(before) = unplaced(after) ∪ pipeline; requiredRevenuePlan + currentMonthTarget × N 1/3/6/12/24 identical (`scripts/r65/parity.mjs`, 59/59).

**Rule 3 — never paint the old version (service worker strategy).** Oren, on the dashboard starting from the old version for <1 s after an update: *"לא רוצה בכלל"*. **Diagnosis (recorded live 2026-12-12, `scripts/r65/noflash.mjs`):** the Workbox precache answered every navigation (`navigateFallback` + the precache's default `directoryIndex` mapping `/` → `index.html`), so after a deploy the OLD index.html + OLD bundle painted (~250 ms), then the new worker took control and Repair 47's reload painted the new bundle (~1.3 s). **Strategy now (`vite.config.ts` + `main.tsx`):**
- Navigations (HTML) = **NetworkOnly** with `PrecacheFallbackPlugin('index.html')` — the precached shell (this worker's own build, assets precached with it) is used **only when the network fails** (offline). `navigateFallback: null` (explicit — vite-plugin-pwa re-adds it when omitted) and `directoryIndex: '__no-directory-index__'` (so `/` never maps to the precached HTML). ⚠️ No network timeout: Workbox allows one only with NetworkFirst, whose cache would answer a slow network with an OLD page — so a slow network waits for the server instead of showing an old version.
- JS/CSS hashed + precached (cache-first) as before; `skipWaiting` + `clientsClaim`; Supabase API runtime caching unchanged; PWA installable; `/m` offline-tolerant (precached shell).
- Repair 47's reload-on-`controllerchange` is **removed**. A tab left open across a deploy: when it returns to the foreground, `main.tsx` fetches `/` (no-store, never the precache), compares the main bundle and reloads only if the server's is newer (+ `registration.update()`). A freshly opened page never reloads.
- **Proof (live, 2026-12-12, warm profiles, desktop `/` + `/m/dashboard`):** deploy #1 (6bfc9b0) under the OLD worker → old bundle index-CBZNHdKV painted at ~250 ms, new one at ~1.3 s (the bug, recorded). Deploy #2 (a4a28dd) under the NEW worker → the document came from the network through the worker, ONE paint only, bundle index-CWLAQ9Ym = the server's, build a4a28dd (desktop 678 ms, mobile 552 ms). Frames: `scripts/r65/out/noflash-*`.
- Build id: `vite.config.ts` defines `import.meta.env.VITE_BUILD_ID` = the Vercel commit (7 chars; "local" locally) → `<html data-build>`; every deploy has its own bundle hash; QA reads which build painted.

**Real numbers (2026-12-12, N = 6, incl. VAT):** target ₪116,654 · נכנס ₪66,861 · בפירעון ₪11,894 · באיחור ₪5,900 · חסר ₪31,998. "ללא מועד" ₪84,195.01 (6) → ₪14,811.01 (4: אגד ₪4,720 · האוניברסיטה הפתוחה ₪2.01 · אלדר ×2 ₪10,089). "בתהליך גיוס" ₪69,384 · 2 משרות: contguard VP Operations & Support ₪57,820 (מקדמה חויבה — טרם שולמה) · גרואו פיימנטס QA ₪11,564 (מקדמה חויבה — טרם שולמה). Row 6 "פתוחות": 0 → 3 (contguard, גרואו QA, דיבור מדיה — a 2025 row with no position / net).

**QA tooling:** `scripts/r65/` — `parity.mjs` (59), `report.mjs`, `unplaced.mjs`, `shape.mjs` / `inspect.mjs` (read-only deal shapes), `noflash.mjs` (warm persistent profiles, desktop `/` + mobile `/m/dashboard`; per document: fromServiceWorker, bundle, build, first paint; screencast frames → `out/noflash-<label>-<surface>/`), `qa-ui.mjs` (live 1440 + 1024 + 375 + states + roles), `cdp.mjs` (+ `opts.profile` / `noLogin`, CDP events), `checksums.mjs`, `seed.mjs` ([TEST-R65] users). Unit: `npm run test:cashflow` 149.

## תזרים — real bank balance, advances are receivables, the ₪30,000 loan, the credit line (Repair 66, Oren 2026-12-12)

**Bank accounts (Oren 2026-12-12):** the business cash position is the Mizrahi business account ending **…769** ONLY. The account ending **…390 is PRIVATE** — it is never part of the business cash position and **must never be added** to `cashflow_bank_balances` (also by the bank/credit import — renumbered Repair 68). Money that arrived in the private account (e.g. ₪5,900 on 31/07/2026) is not business cash.
- **Balance:** `cashflow_bank_balances` row −₪87,269.62 as of 10/12/2026 (Mizrahi statement of 12/12/2026, after that day's card debits: Cal ₪28,783.05 + Amex ₪4,225.15 + pension …). The old −₪47,500 row (same date) stays as history; `latestBalance` takes the newest `as_of`, then the newest `created_at` → the statement row (verified + unit-tested).
- **Credit line:** `cashflow_settings.credit_limit_agorot` bigint NULL, CHECK ≥ 0 (migration `20261212_repair66_credit_limit.sql`; deviation: the prompt said `credit_limit numeric` — agorot keeps the cash-flow tables' integer-money rule) = 9,000,000 (₪90,000). /cashflow Block 1, under "יתרה בבנק היום": ONE quiet line "מסגרת: ₪90,000 · נותרו ₪X" (`cf-now-credit`, `creditLine()` in `cashflowPlan.ts`: remaining = limit + balance today; red when remaining < 10% of the limit; no line when the limit is NULL). No editor in the UI (set by script; Oren asks to change it). Nothing else changed in Block 1.
- **No rolling credit (אשראי מתגלגל) liability:** the MAX card rolling balance (₪39,504.85 on 15/09/2026) was cleared in the 15/10/2026 debit (₪55,114.73); no rolling line exists after it. Do not model one.

**Advances are independent receivables (business rule, Oren 2026-12-12):** *"מקדמה היא חלק בעסקה שאינה תלויה בהשלמת העסקה הגדולה. כשהעסקה הגדולה תושלם, נקזז את סכום המקדמה."*
- An advance billing event that is billed and unpaid is an ordinary receivable: due in the future → **בפירעון**, past due → **באיחור**; planned → the forecast like any planned event. It is NEVER "בתהליך גיוס" and `isOpenRecruitment` never excludes it.
- "בתהליך גיוס" = only the **remainder** of an unfilled position = deal total − Σ non-cancelled events (i.e. − the advance; it is offset when the position is filled). No double count, nothing dropped.
- **Verified 2026-12-12: the Repair 65 engine already did exactly this** (advances go through the billed/planned event path; `isOpenRecruitment` only routes `ungeneratedRemainderAgorot` to `pipeline`) — no engine change was needed; now locked by unit tests (`npm run test:cashflow`, "R66 …"). Real deals (incl. VAT): contguard VP Operations & Support — total ₪54,000, advance ₪5,000 billed (10181) due 30/11/2026 → **באיחור ₪5,900**, remainder ₪49,000 → בתהליך גיוס ₪57,820; גרואו פיימנטס QA — total ₪14,000, advance ₪4,200 billed (10177) due 14/01/2027 → **בפירעון (January) ₪4,956**, remainder ₪9,800 → בתהליך גיוס ₪11,564. The prompt's premise that the advances sat inside "בתהליך גיוס" (₪69,384) was a misreading: ₪69,384 = the two remainders only.
- ⚠️ The dashboard "באיחור ₪5,900" is **contguard's advance**, not דיבור מדיה (whose only deal is a 2025 row, net NULL, one paid ₪4,500 event, nothing open). Part C of the Repair 66 prompt (a standalone ₪5,900 collected deal for דיבור מדיה + removing an open ₪5,900 event) was **NOT applied** — its premise does not match the data; waiting for Oren's decision. דיבור מדיה still appears in תמונת מצב row 6 "פתוחות" (no candidate, no start date — Repair 65 rule), with no money attached.

**The ₪30,000 loan:** received 18/11/2026 into the business account (already inside the bank balance). Repayment = `cashflow_expenses` row "החזר הלוואה ₪30,000 (התקבלה 18/11/2026)" — the AllJobs installments pattern: `installments` × 3 of ₪3,000,000 total from 2027-01, day 18, no VAT, no interest, category עסקי קבוע, tag `loan` (TAG_LABEL "הלוואה"), `review_note` "מועד משוער — יעודכן מקליטת דף הבנק" (→ "לבדיקה"). Occurrences 18/01, 18/02, 18/03/2027 ₪10,000 each — in Block 3 and the advanced tools.

**Effect (real data, 2026-12-12, N = 6, incl. VAT):**

| | before | after |
|---|---|---|
| Balance (entered) | −₪47,500 | −₪87,269.62 |
| Balance today (carried) | −₪47,540 | −₪87,309.62 |
| יעד החודש | ₪116,653.73 | ₪123,281.99 |
| נכנס | ₪66,861.16 | ₪66,861.16 |
| בפירעון | ₪11,894.40 | ₪11,894.40 |
| באיחור | ₪5,900 | ₪5,900 |
| חסר | ₪31,998.17 | ₪38,626.43 |
| בתהליך גיוס | ₪69,384 (2) | ₪69,384 (2) |
| Average needed / month | ₪117,645 | ₪132,543 |

target = נכנס + בפירעון + באיחור + חסר **exactly, to the agora** (0.00 before and after — the "₪34 gap" of Repair 65 was display rounding of whole-shekel numbers, not math). Credit line remaining ≈ ₪2,690 → red.

**Parity:** no engine math changed — buildCashflow × 8 toggle combos × horizons 12/13/24 + requiredRevenuePlan / currentMonthTarget × N 1/3/6/12/24 byte-identical to commit 542eeee on the same real inputs (`scripts/r66/parity.mjs`, 34/34).

**QA tooling:** `scripts/r66/` — `inspect.mjs` / `overdue.mjs` (read-only), `report.mjs <label>` (the before/after numbers), `parity.mjs`, `apply-migration.mjs`, `apply-data.mjs` (A + D, idempotent, before/after snapshot + audit rows; the balance note is taken from `R66_BALANCE_NOTE` or defaults to "דף חשבון מזרחי 12/12/2026"). `qa-ui.mjs` (live, 89: real data 1440 + 1024 + /m/dashboard 375, synthetic advance cases, states, roles) + `cdp.mjs` (guard; new hook `r66_inject` = JSON {table: rows} appended CLIENT-SIDE to that table's array GETs — synthetic [TEST-R66] deals/events without touching production tables), `seed.mjs` ([TEST-R66] users), `checksums.mjs` (27 tables incl. cashflow_*). Output `scripts/r66/out/` (gitignored — real data). Unit: `npm run test:cashflow` 165.

**Live (2026-12-12):** commit cfbe2b8, bundle index-CMx8C8vy.js, `<html data-build="cfbe2b8">` on app.banani-hr.com. QA 89/89: credit line "מסגרת: ₪90,000 · נותרו ₪2,690" red, inside the balance card above "עדכן"; loan in Block 3 January drill (18/01/2027 ₪10,000) and the advanced table (3 × ₪10,000); dashboard target ₪123,281.99 = נכנס + בפירעון + באיחור + חסר; באיחור drill = contguard's advance; synthetic cases: future advance → בפירעון +₪3,540, overdue advance → באיחור +₪4,720, בתהליך גיוס grows by the remainders only (+₪34,220); states (settings / events error, no balance, empty, loading) and מנהלה / recruiter gates. Guard: 0 writes, 0 edge calls; [TEST-R66] users deleted (0 left); checksums of all 27 tables identical before/after. ⚠️ Vercel API token in `.env.local` is invalid (verified 2026-12-12, `invalidToken`) — deploy confirmed via the served bundle's build id instead.

### Repair 66 E/F/G — month cards vs target, unbilled hours = next month's inflow, the remainder list cleaned (2026-12-12)

**F — unbilled hours are a future inflow (`src/lib/hoursForecast.ts` `pendingHours`, pure, THE rule for the engine and the dashboard).** Logged שירות משאבי אנוש hours of work month M that are not billed yet come in on the **5th of M+1** (a past date → today). Only logged hours — never a projection. Amount = `computeHoursInvoiceAmount(hours, client rate)` before VAT; incl. VAT per line via `grossOf`. A client without a rate is skipped (the "שעות שלא חויבו" row still says "ללא תעריף"). **"Billed" = the hours row is linked (`billed_transaction_id`) OR a live (not fallen) hours deal of the same client — `kind='time_period'` or service "שירות משאבי אנוש" — covers the work month (period_start month ≤ M ≤ period_end month).** Why the second arm (verified 2026-12-12): every past work month (Jan, Apr–Nov 2026) has a PAID hours deal while ~400 of its hours rows were never linked — without it ≈ ₪190,000 would have been counted twice. Real effect: only December — שיבומי אסטרטגיה 21.91 h × ₪400 = **₪8,764 before VAT / ₪10,341.52 incl. VAT → 05/01/2027**. ✅ Decided by Oren 2026-12-12 (Repair 67): שיבומי hours ARE BHR income — the rate and the ₪10,341.52 in January stay. The ~400 unlinked historical rows were reported, not changed.
- Engine: `CfInput.hours` (rows not linked) → `plannedAll` lines `hours:<ym>:<client>` (kind `planned`, under "כולל צפי", flag "שעות שלא חויבו", desc "שעות דצמבר — <client> · ייגבה בתחילת ינואר · n שעות × ₪rate"). They count in the plan, Block 3, VAT + מקדמות of M+1. Without `hours` the output is byte-identical (parity 40/40 vs 542eeee: no-hours identical; with hours the ONLY difference = the hours lines). `useCfSources` loads the unbilled rows + `clients.hourly_rate` + deals' `kind / period_start / period_end`.
- Dashboard: `buildPicture({ pendingHoursRows })` adds the hours to row 5 "צפוי לחיוב" of M+1 (before VAT like the row; `months[i].hours`); StatusPicture loads all unbilled rows in a 6th select. Row 7 "שעות שלא חויבו" (current month query) unchanged.

**E — each "צפי לשלושה החודשים הבאים" card vs its target.** Amount + "חויב … · צפוי לחיוב …" unchanged; added (`MonthVsTargetLine`): "יעד ₪X (כולל מע״מ)", a 6px bar expected ÷ target capped at 100% (amber / green), "Y% מהיעד · חסר ₪Z" (amber) or "מעל היעד ב-₪Z" (green). Target = `monthTargets(plan)` = `plan.result.months[k].inflow` (incl. VAT — the same as Block 3's "יעד הכנסה לפי התוכנית"); expected = the card's lines incl. VAT (`grossItems`); `monthVsTarget` in `dashboardMoney.ts`. A month beyond the plan → amount only. Plan loading → "טוען יעד…", plan error → "היעד לא זמין" (the amounts stay). The drill shows `DrillSpec.topNote` (new, additive): "יעד החודש לפי התוכנית ₪X · צפוי ₪Y (כולל מע״מ) · …". StatusPicture calls `usePlanBasis()` ONCE and hands it to `MonthTargetCard` (new prop `basis`). Testids `m-m{k}-target|bar|gap|target-loading|target-error`, `drill-top-note`.
- ✅ Both resolved by Repair 67 (2026-12-12): the card's number is incl. VAT and the cards are bucketed by the expected PAYMENT month (the engine's `plannedPaymentDate`).

**G1 — `billableRemainderAgorot(deal, events, serviceName)` (`finance.ts`)** = 0 for an unfilled position (`isOpenRecruitment`), else `ungeneratedRemainderAgorot`. Used by תמונת מצב "יתרות שטרם נוצר להן חיוב" (card + drill), the admin dashboard "טרם חויב" card and the virtual "טרם חויב" rows of דוחות חיוב. The unfilled remainder lives only in "בתהליך גיוס" (contguard ₪57,820, גרואו QA ₪11,564 — unchanged); the advance stays a receivable. The forecast dialog (`CollectionForecastDialog`) reads events only — nothing to change.
**G2–G4 — data (`scripts/r66/apply-g.mjs`, dry run first, one transaction, actor "Repair 66 · ניקוי יתרות (אורן 12/12/2026)" via `bhr.audit_actor_name`, 4 audit rows, billing events byte-identical, snapshots in `scripts/r66/out/data-G.json`):**
- G2 אלדר · עוזרת אישית לרוני (נויה מלכה) → `bhr_apply_placement_status(…,'not_completed','2026-12-12')` (the `set_placement_status` body; date = the day Oren marked it, the real fall date is unknown): kept the paid ₪3,510 event, net 11,700 → 3,510, `placement_original_net` 11,700; shows in "לא הושלמו השנה". `commission_amount` stays 11,700 (the RPC's own behaviour).
- G3 אגד · CANVA מתקדמים: no billing events at all (imported row "[IMPORT-2026-04-23-row-14] מיידי", custom_fields net 5,000 vs column 4,000) → net, commission and the custom_fields mirror → 0 + note "יושר מול החיובים בפועל — אורן 12/12/2026". ⚠️ For Oren: if this הדרכה was billed outside the console, its income is now ₪0 in the reports.
- G4 אלדר · מנהל מכירות (גלעד) 12,000 → 11,640 (Σ paid events); האוניברסיטה הפתוחה 3,003 → 3,001.30 — same note. No bonus effect (the lead מיכל רוקר has no bonus model).
- **Live (2026-12-12):** commit fe7c6af, bundle index-yS2ZjoiF.js (`data-build="fe7c6af"`). `scripts/r66/qa-efg.mjs` 147/147: real data at 1440 + 1024 + /m/dashboard 375 (each card's target / expected / % / gap / bar = the plan, January drill note + hours line, /cashflow January inflow + drill, "יתרות" ₪0 + empty drill, נויה in "לא הושלמו", 0 remainder rows in דוחות חיוב, no horizontal scroll, RTL); synthetic (client-side `r66_inject`): A = unbilled [TEST-R66] hours → January +₪5,000 / /cashflow +₪5,900, an unfilled [TEST-R66] position with an advance → not in יתרות / דוחות חיוב, its advance in בפירעון, its remainder in בתהליך גיוס; February ABOVE target (green, bar 100%, drill "מעל היעד ב-…") while January / March below; B = the same hours billed → counted once (the event); states: plan loading "טוען יעד…", plan error "היעד לא זמין" ×3 with amounts kept, empty events. Repair 66 QA rerun 89/89. Guard: 0 writes, 0 edge calls; [TEST-R66] users deleted (0); checksums of 27 tables identical before/after QA. Unit `npm run test:cashflow` 184; parity 40/40.
- **Result:** drill 4 items / ₪12,551.70 before VAT (6 / ₪71,351.70 before G1) → **0 / ₪0**; "ללא מועד" ₪14,811.01 → ₪0. חסר / target of the current month unchanged (₪38,626.43 / ₪123,281.99 — remainders were never in the plan); January card ₪35,490 → ₪44,254 (+ hours) = 37% of its target ₪139,642.89, חסר ₪87,423.17; February 0% (₪143,168.08), March 10% (₪137,261.77).


## Dashboard — one colour per money state · "מה נכנס" incl. VAT · month cards by payment month (Repair 67, Oren 2026-12-12)

Oren, on the live dashboard: *"תסמן את הצבעוניות הזו גם בחלוניות שאבין בקלות מה מסמן מה. לא ברור לי מה זה הצהוב והירוק המקווקווים, והאפור שחסר ליעד צריך להיות בצבע אחר."* Plus: יעד החודש said "נכנס עד כה ₪66,861.16" while "נגבה החודש" said ₪56,662 (= before VAT) — the Repair 65 rule is **incl. VAT only**.

**The colour map — `src/lib/moneyStateColors.ts` is THE one place (`MONEY_STATE`, `BAR_TRACK`, `stateFill`, `stateAccent`). Never hard-code these colours elsewhere; no stripes anywhere.**

| State | Meaning (segment tooltip) | Bar / swatch fill | Text |
|---|---|---|---|
| נכנס (collected) | כבר נכנס לבנק | green-800 `#166534` | `text-green-800` |
| בפירעון (upcoming) | חויב, ייפרע בהמשך החודש | green-600 `#16a34a` | `text-green-700` |
| באיחור (late) | חויב, מועד הפירעון עבר | orange-600 `#ea580c` | `text-orange-700` |
| חסר (missing) | טרם חויב — צריך עוד לסגור | rose-500 `#f43f5e` | `text-rose-700` |
| בתהליך גיוס (pipeline) | ייכנס רק באיוש | transparent + dashed slate-400 outline — never inside a target bar | `text-slate-600` |
| track (empty part) | — | slate-100 `#f1f5f9` | — |

Contrast (`node scripts/r67/contrast.mjs`, also asserted in the live DOM): every fill ≥ 3:1 vs the track, white and the target card (נכנס 6.51 · בפירעון 3.01 · באיחור 3.25 · חסר 3.35 vs the track). **Deviations from the prompt (forced by the 3:1 rule):** a "light green" lighter than green-600 cannot reach 3:1 on the light track, so נכנס moved from green-600 to green-800 and בפירעון = green-600; amber-600 fails on the track (2.91) → באיחור = orange-600.
- **Where:** `MonthTargetCard` (4 solid segments in RTL order נכנס → בפירעון → באיחור → חסר, `title` "<label>: ₪X — <meaning>", legend `month-target-legend` = 10×10 swatches identical to the segments + label + amount in the same order; status "חסרים ₪X" in rose, "היעד מכוסה" in green; testids `month-target-bar-{state}` / `month-target-{state}` unchanged + `month-target-swatch-{state}`); StatusPicture `Metric` prop `state` → 3px start-side (right in RTL) accent + value colour (the three "מה נכנס" cards = collected); `DueCard` lines get swatches (`m-r2-swatch` / `m-r3-swatch`) and בפירעון green / באיחור orange text (they were amber / red — inverted); the total stays neutral; month cards' bar = expected (בפירעון green, `m-m{k}-bar-expected`) + gap (חסר rose, `m-m{k}-bar-missing`), gap text rose / "מעל היעד" green. Desktop + /m (same components).

**"מה נכנס" incl. VAT — `dashboardMoney.inIncVat(pic, vatBp)`:** P / ytd / C / T / % and the three drills (one amount column "כולל מע״מ", `COLS.incVat` / `COLS.tVat`) per line with `grossOf`. "נגבה החודש" = "נכנס עד כה" of יעד החודש **to the agora** (unit-tested + live). Row title note "(כולל מע״מ)" (`row-in-note`). Before → after (real data 12/12/2026): נגבה החודש ₪56,662 → **₪66,861.16**; נגבה מתחילת השנה ₪696,533.30 → **₪821,909.30**; "מתוך…" ₪56,662 מתוך ₪71,742 → **₪66,861.16 מתוך ₪84,655.56** (79% unchanged). No other page changed (reports keep their own basis — דוחות / דוח כספי / דשבורד גבייה / the 4 KPI cards of AdminDashboard are before VAT, by design, not touched).

**Month cards ("צפי לשלושה החודשים הבאים") — same basis and the same month as the plan.** `plannedPaymentDate(billingDate, terms, today)` was extracted **verbatim** from `buildCashflow` (cashflow.ts) and is now used by both: a planned (not invoiced) charge is in the month its money is expected (invoiced on max(planned date, today), paid per the client's terms; no terms → the invoicing date). `buildPicture` row 5 = billed (status billed + invoice number, due in the month) + planned by payment month + unbilled hours by line date — exactly the engine's `invoiced + planned` lines of that month; items carry `due` = the payment date; `months[k].billedItems / plannedItems`. `dashboardMoney.monthCardsIncVat` → card amount, "חויב · צפוי לחיוב" and drill incl. VAT (`COLS.fcVat`, subtitle "לפי חודש התשלום הצפוי"); `monthVsTarget(card.total, target)`. Row hint "חויב לפי מועד פירעון + צפוי לחיוב לפי מועד התשלום הצפוי", title note "(כולל מע״מ)". Note: a `to_bill` charge (row 4 "לחייב עכשיו") whose payment falls next month now also appears in that month's card — as in the plan. **Every card = the engine's inflow of that month to the agora** (unit test + `scripts/r67/report.mjs` + live). Before → after (N = 6, 12/12/2026): ינואר ₪44,254 (before VAT) → **₪52,219.72**, target ₪139,642.89, 37%, חסר ₪87,423.17 (unchanged — the target always compared the incl.-VAT lines); פברואר ₪0 → ₪0 (0%, ₪143,168.08); מרץ ₪11,900 → **₪14,042** (10%, חסר ₪123,219.77). On real data the bucketing change moved nothing (no planned charge crosses a month today); proven on a synthetic charge (billed 10/01/2027, שוטף+30 → March card, not January; /cashflow's March–May block grows by the same ₪23,600). ⚠️ At 15:10 UTC Oren himself changed recover_months 6 → 3 → 12 (audit log), so the live targets now read the N = 12 plan (יעד החודש ₪116,006.19, ינואר ₪130,578.97).

**Parity:** `scripts/r67/parity.mjs` — buildCashflow × (hours on/off) × 8 toggle combos × horizons 12/13/24 + requiredRevenuePlan / currentMonthTarget × N 1/3/6/12/24 byte-identical to commit 6bd9a10 (58/58). Unit `npm run test:cashflow` 191 (+7: plannedPaymentDate, payment-month bucketing, card = engine, P = collectedSoFar, C/T/%, drills).

**Data (F, Oren 12/12/2026):** F1 שיבומי hours ARE BHR income (rate + ₪10,341.52 in January kept; docs corrected). F2 אגד חברה לתחבורה had ONE deal, "CANVA מתקדמים" (b27403ef…, הדרכה, net ₪0 after Repair 66 G3, **no billing events, no payment, no Paperless link, no linked hours**) → deleted through `delete_transaction` (the RPC DeleteTransactionDialog calls) as Oren's admin profile (request.jwt.claims), `scripts/r67/apply-f2.mjs` (dry run first; snapshot `scripts/r67/out/data-F2.json`); audit row "אגד חברה לתחבורה בע"מ · CANVA מתקדמים" delete. No money figure changed (it had no events). F3 נויה מלכה fall date stays 12/12/2026.

**Live (2026-12-12):** commit 54244d3, bundle index-Bwos4iYJ.js (build 54244d3) on app.banani-hr.com. `scripts/r67/qa.mjs` 190/190: 1440 + 1024 + /m/dashboard 375 (segment colours + order + RTL position + tooltips, legend swatches 10×10 = segments, contrast in the DOM, accents, due-card colours, month-card bars, no stripes, every row / card / link present — "שנה בתזרים" + "פתח בדוחות חיוב" desktop only as before, drills incl. VAT, no horizontal scroll, RTL); synthetic payment-month case (client-side `r66_inject`); states (loading both messages, events error → "לא ניתן לטעון…" + no half bar, empty events); מנהלה + recruiter see none of it. Guard: 0 writes, 0 edge calls; [TEST-R67] users deleted (0); checksums of 27 tables identical except `ms_mail_connections` (Oren reconnected Outlook at 15:15 UTC, `connected_at`). No migration. ⚠️ The Vercel token in `.env.local` is still invalid (verified 2026-12-12) — deploy verified from the served bundle.

**QA tooling:** `scripts/r67/` — `report.mjs <label>` (before/after numbers), `parity.mjs` + `engine.mjs` (BASE = 6bd9a10), `contrast.mjs`, `qa.mjs` + `cdp.mjs` + `lib.mjs` + `seed.mjs` ([TEST-R67] users), `checksums.mjs`, `inspect-egged*.mjs` (read-only), `apply-f2.mjs`. Output `scripts/r67/out/` (git-ignored).

## בנק ואשראי — "לאן הלך הכסף החודש" + card expenses leave the bank on the settlement date (Repair 68, Oren 2026-12-12)

Oren: a view of where the money of a month went, by category, with a place of honour for what can be saved. **A view only — no caps, limits, commitments or alerts.**

**Privacy (non-negotiable):** the source folder is the SharePoint-synced `…\BANANI HR\BHR OFFICE\FINANCE` and is **read-only** (local import and Graph both only read). Only the **business** account (suffix in `finance_sync_settings.business_account_suffix`) and the business cards are imported; a file of the private account is skipped whole (`status 'private'`, nothing stored), private cards (`private_cards`; Cal cards whose A1 names another account are skipped by the parser) are dropped row by row. **Never commit a real file, extract, account number or full card number; only the last 4 digits of a card are stored/shown** (`account_ref` CHECK = `mizrahi-business` or 4 digits). Before every commit: grep the staged diff for the account-number prefix (see the prompt history — never write it here), the account numbers and 12–16-digit runs (the nil UUID `00000000-0000-…` is the only allowed hit). Test fixtures are synthetic (`999-000xxx`, cards 9xxx).

**Data (migration `20261212_2_repair68_finance_movements.sql`):** `finance_movements` (source bank|max|cal|amex, account_ref, txn_date, **charge_date = the day it left the bank**, description, merchant_norm, amount numeric(14,2) — > 0 out, < 0 refund/credit, currency, original_amount/currency, provider_category, kind spend|income|card_settlement|transfer|balance_row, category_id, dedupe_key UNIQUE = source|account|txn|charge|description|amount|n-th occurrence in the file, sync_run_id). `finance_categories` (16; 9 savable: מסעדות וכיבוד, פרטי בכרטיס העסקי, מנויים ותוכנה, לוחות דרושים ומערכות גיוס, ביטוחים (לבדיקת כפילויות), ריבית ועמלות בנק, נסיעות טיסות ובילוי, ציוד ורכישות, חיסכון/קרן כספית; "לא משויך" sort 99). `finance_category_rules` (pattern · match_field description|provider_category|merchant · source · from_date · priority; 87 seeded; higher priority wins, provider_category rules last at equal priority). `finance_sync_runs` / `finance_sync_files` (path, eTag, sha1, status) / `finance_sync_settings` (singleton: suffix, private cards, folder path + url, drive/item ids, last_synced_at). RLS: admin only (movements/categories/rules/settings ALL; runs/files SELECT); מנהלה/recruiter/anon nothing (verified by REST). Categories + rules are audited (`bhr_audit_row`, label "כלל סיווג · <pattern>"); movements are bulk imports (not audited) — their category changes only through a rule. RPC `finance_assign_merchant(p_merchant, p_category)` (SECURITY INVOKER, admin) = upsert a merchant rule (priority 100) + recategorise that merchant's spend/transfer rows.

**Parser rules (`financeImport.ts`):** bank: "יתרה בחשבון" + its date → the newest becomes a `cashflow_bank_balances` row if newer than the latest ("סנכרון דף חשבון · dd/MM/yyyy"); rows stop at "תנועות היום"; kinds: card debits (`הרשאה מקס/כאל/אמריקן…`) = `card_settlement` (never spending — the card rows are), credits = income, `קניית/מכירת הראל כס` = transfer (a fund purchase counts as money out, a redemption never). MAX: the "טרם נקלטו" sheet is skipped; "יתרת עסקות מצטברת" / "יתרת אשראי מתגלגל" = `balance_row` (excluded from spending, kept for the settlement total). Cal: "עסקה בחיוב מיידי" leaves the bank purchase + 2 days (verified to the agora). Amex: day from "לחיוב ב-DD.MM", month/year from the file name; "פירוט נוסף" is not a category. PDFs ignored.

**Sync:** Microsoft consent now asks `offline_access Mail.Send Mail.ReadWrite Files.Read.All User.Read` (`SCOPE`); **each refresh asks only for its own scopes** — mail sending refreshes with exactly the Repair 46 `MAIL_SCOPE` (so it keeps working before Oren reconnects), `finance-sync` with `FILES_SCOPE`. A consent error (AADSTS65001) is `needs_consent` and never sets `last_error`. The callback stores `granted_scopes`; `get_my_mail_connection()` returns it + `files_ok`. Profile's Outlook card gains one amber line when connected without file permission (texts/flow otherwise unchanged). `finance-sync`: refresh → folder (stored ids, else `/shares/u!<base64url(folder_url)>/driveItem`, which must end with `folder_path`) → recursive children (every item's drive + parent path must be inside the folder, else rejected and never downloaded) → download only new/changed eTags → `buildImport` → upsert (dedupe) → files + run row → balance row. No schedule: "סנכרן" in the block. The initial load (1,003 movements, 12/12/2026) came from the local folder through the same parser (`scripts/r68/import-local.mjs --apply`).

**Engine (`cashflow.ts`, Part F):** `CfInput.cards = { schedules, settlements }` (from `financeMoney.cardSchedules` / `upcomingSettlements`; usePlanBasis + the advanced tools pass it). An expense with `payment_method='card'` leaves the bank on `nextSettlementDate(card, purchase)` = the first `day` of the card on/after purchase + `lagDays` (measured: MAX 8425 day 15 cut-off 3 · Cal 7002 day 10 / 2 · Cal 1580 day 15 / 2 · Amex 3956 day 10 / 14). An imported settlement still ahead (charge date > today) enters ONCE as line "חיוב <card> dd/MM" with its actual total (category `cards` = "חיובי אשראי (בפועל)", a row in the 12-month table); an expense occurrence already inside it (same card + date, `match_pattern` in a row's description, amount within max(₪5, 30%)) is not counted again. Input VAT keeps the purchase date. **Without `cards` the output is byte-identical to Repair 67** (parity vs 4353299, 61/61, incl. "with cards every inflow identical").
- Block 1 "ייצא עוד החודש" keeps title/amount/subtitle and gains "מהבנק ישירות ₪X · חיובי אשראי ₪Y (מקס 8425 15/12 ₪…)" (each part drills; the main drill lists both). Block 3 + the dashboard target read the same engine.
- Expense mapping (`scripts/r68/map-expenses.mjs`, audited): card max:8425 = Claude, HOT, iCloud, Microsoft 365, Perplexity, ארנונה (אשראי), ביטוח לאומי, דרושים (שקנאי), סלקום, פלאפון; cal:7002 = LinkedIn Recruiter, דלק וחניה, **מס הכנסה** (corrected in QA from max:8425 — paid on Cal 7002 since 10/2026); everything else bank. The expense dialog does not edit these fields (no UI regression); a duplicated expense starts as 'bank'.

**UI (`WhereMoneyWent.tsx`, between Block 1 and Block 2, collapsible, open by default, desktop only):** month picker (charge-date months), note "לפי מועד החיוב בבנק · כרטיסים: עד החיוב האחרון שנקלט" + this month's card charges not yet out ("מקס 8425 — חיוב 15/12 טרם ירד מהבנק" / "טרם נקלט"); "הוצאות שניתן לשפר החודש: ₪N (P% מכלל ההוצאות)"; **איפה אפשר לשפר** (savable, by amount: amount · 6-month average over months with data · Δ ↑ red / ↓ green · top 3 merchants · "חיסכון של 20% כאן ≈ ₪X בחודש ≈ ₪Y פחות ביעד ההכנסות", tooltip with the factor from 18% / 11%) → drill of every movement (שולם מ · תאריך עסקה · יורד מהבנק, sortable); horizontal bar chart (violet = savable, slate = fixed — not the Repair 67 money-state colours); **הוצאות קבועות וחובה** compact; "לא משויך · n תנועות" → assign dialog (one category per merchant → rule + recategorise, audited); reconciliation line per card ("תואם" / "פער ₪X" / "טרם ירד מהבנק" / "חיוב בבנק בלי קובץ כרטיס"); sync line "עודכן לאחרונה: dd/MM/yyyy HH:mm · סנכרן"; without file permission the amber "כדי לסנכרן דפי בנק ואשראי — חבר מחדש את חשבון מיקרוסופט (הרשאת קריאת קבצים)" + "חבר מחדש". Amounts are what left the account (incl. VAT).

**Real numbers (12/12/2026):** reconciliation Cal + Amex match the bank to the agora every month; MAX matches from 08/2026 except months with the rolling credit (fixed ₪10,890 / ₪14,940 debits, 07 + 09). 11/2026: total ₪100,710.83, savable ₪22,682.03 (23%). 12/2026 (so far): ₪122,077.79, savable ₪18,653.92 (15%), "לא משויך" ₪58,178 (mostly "העברה באינטרנט" — Oren assigns). Before → after: ייצא עוד החודש ₪41,869.22 → ₪38,367.79 (bank ₪18,009.22 + cards ₪20,358.57); צפי לסוף החודש −₪111,384.44 → −₪107,843.01 (−₪40 of it = the balance date); Jan–Mar outflows unchanged (₪115,598.35 / ₪107,131.12 / ₪87,524.78; closings +₪3,541.43 each); יעד החודש ₪116,006.19 → ₪112,501.42.

**Open (dated 2026-12-12):** (1) the real Graph sync is untested until Oren reconnects Microsoft in Profile (consent with Files.Read.All) — verified against a mock Graph + the deployed gates. (2) MAX card **3227** is treated as private (never debited from the business account: the bank's MAX debits equal card 8425 alone) — Oren to confirm. (3) Reported, not acted on: the monthly "קניית הראל כס…" ≈ ₪3,000 still runs (last 08/12/2026; redemptions ₪9,992 in 11 and ₪9,001 in 12); two life insurers — מגדל ≈ ₪2,130/month + הראל-ביטוח חיים ≈ ₪620 + הראל-ביטוח בריאות ≈ ₪580 → check for duplicate cover. (4) Vercel token in .env.local invalid → deploys verified through the live bundle.

## התאמת הוצאות — bank + business cards ↔ Paperless expense documents (Repair 69, Oren 2026-12-12)

Once a month Oren checks that every business payment has an expense document in Paperless (and every Paperless expense has a real payment), BEFORE the VAT report on the 15th — a payment without a document = input VAT not claimed. Tab "התאמת הוצאות" in /cashflow (`?tab=recon&rm=YYYY-MM`, admin only, desktop only; the other tabs are unchanged).

**Repair 69.0 (own commit 0d1562d) — payment methods:** Oren: "רק שכירות יורדת מהחשבון ישירות". Every fixed expense + the engine's VAT / מקדמות / ביטוח לאומי is paid by card, except rent, salaries, pension / insurance standing orders, loans, bank interest / fees (and, as found in the bank data: the עידית standing order, savings transfers, הו"ק לרואי). Card = the card the item appears on; not found → MAX 8425 + review note "כרטיס משוער — לא נמצא בתנועות". **Taxes: `cashflow_settings.tax_card_ref = 'cal:7002'`** (deviation: the prompt said MAX — VAT "גביית מעמ אינטרנט שע"מ" and "נציבות מס הכנסה" are on Cal 7002 in the 10/2026 + 11/2026 settlements; MAX was used until 09/2026). Engine: a tax line moves to `nextSettlementDate(card, date)` and is consumed when an imported known settlement on that date already carries a matching tax row (`TAX_VAT_RE` / `TAX_ADVANCE_RE`); a card expense with no `match_pattern` (guessed card) is absorbed by a known settlement, never added on top. Refunds stay on the bank. Before → after: "ייצא עוד החודש" ₪38,367.79 → ₪20,398.57 (bank ₪0), צפי לסוף החודש −₪107,843.01 → −₪89,873.79. AdminDashboard: the 4-card KPI row removed (approved exception).

**Source:** Paperless `documents.search {iDocType:1}` (verified 2026-12-12): `iAmount100` before VAT + `iVAT100` (total = sum), supplier name/id, `sTagName` (= the account), doc number, `sURL`; no ח"פ and no account code. The API is the source — the monthly כרטסת PDF was NOT parsed (deviation, decided by the probe: the API has amounts and is more complete; the 10/2026 כרטסת was a partial snapshot, and its one extra line — חניון מגדל שלום 601, 12/10/2026, ₪100 — is missing from the API → told to Oren). Sync = the button "סנכרן מפייפרלס" (one call, window 01/01/2026 → today; ≈1 call / 7 min limit; no polling). A doc no longer returned gets `removed_at` (never deleted); an empty answer removes nothing. Initial load: 313 documents (01–11/2026).

**Matcher (`expenseMatch.ts`, pure, 42 unit tests):** a match needs amount (charged ILS within ₪1; foreign currency within 3%), date (doc date −20…+10 days from txn_date) and a signal: similar names (normalised, noise words dropped, a shared word ≥ 2 letters or containment), a learned alias, or — only in ILS and to the agora — the ONLY amount+date candidate on both sides. One-to-one globally; N charges ↔ 1 doc (same merchant, name signal, within 60 days, Σ within ₪1). Below the bar → "התאמה מוצעת". Not business: categories of taxes, salary, pension, loans, interest/fees, savings (`not_required`) and "פרטי בכרטיס העסקי" (`private`). A month with no successful sync covering it → `pending_source` ("ממתין לנתוני פייפרלס", not counted in the VAT at risk).

**Decisions (`expense_recon_decisions`, append-only, audited, "undo" = `revoked_at` once — guard trigger):** per charge confirm_match (+ learns a `supplier_aliases` row) / reject_match ("לא זה" — the pair is never offered again) / private / no_invoice (reason required) / invoice_requested (draft text to copy — nothing is sent) / uploaded ("ייבדק בסנכרון הבא"); per Paperless doc paid_private / cash / duplicate, and manual match (= confirm_match). Undoing a confirm keeps the alias, so the same pair then matches automatically "לפי כינוי ספק" — use "לא זה" to break it.

**UI:** header "חיובים עסקיים · מתועדים (P%) · חסרה חשבונית · מע״מ תשומות בסיכון" (the last one prominent, = missing × 18/118), quiet line "סגירה מומלצת עד ה-10 בחודש העוקב (לפני דיווח המע״מ ב-15)", last sync line; lists in order חסרה חשבונית → התאמה מוצעת → הוצאה בפייפרלס בלי תשלום → מתועד / לא דורש חשבונית / פרטי (collapsed); row = date · merchant · card last 4 / "בנק" · amount · category · status chip · actions; sort by date / merchant / amount, filter by card. "סגור חודש" = snapshot in `expense_recon_months` (one row per month; re-closing updates it); a closed month shows a banner and stays editable. "סיכום לעידית" = Hebrew PDF download.

**DB (migration `20261212_4_repair69_expense_recon.sql`):** 5 tables, RLS admin only (`current_user_role()`); paperless_expenses + syncs are SELECT-only for clients (written by the edge fn / service role); audit_log CHECK + `bhr_audit_row` labels ("התאמת הוצאות · <decision> · <merchant> · <date> · <amount>", "כינוי ספק · …", "התאמת הוצאות · סגירת חודש MM/yyyy"). Migration `20261212_3_repair69_0_tax_card.sql` = `cashflow_settings.tax_card_ref`.

**First run (2026-12-12, real data, read-only — no decision written):** matched 4%–56% per month; most "missing" money is uncategorised bank transfers / cheques (e.g. rent cheques ₪3,211 vs Paperless קרסו נדל"ן ₪3,217 — ₪6 apart, so not auto-matched) and insurance; these are Oren's to classify in the tab.

## חשבוניות חסרות במייל — search, forward to Paperless, draft to עידית, one message to Oren (Repair 70, Oren 2026-12-12)

Oren: *"חיפוש והכנת מייל מוכן כבר לעידית עם הכל, והודעה אליי לדברים שלא מצאת."* For every Repair 69 charge with status **missing** in a month, the console looks in Oren's own mailbox for the invoice, lets him forward the found ones to Paperless's expense inbox, prepares (never sends) the monthly mail to עידית, and sends Oren ONE list of what is still missing. Edge function `invoice-mail-search`; UI = the "חשבוניות במייל" panel in התאמת הוצאות (additive — the Repair 69 tab is unchanged).

- **A — search (READ-ONLY on the mailbox):** Graph `GET /me/messages?$search="<KQL>"` per merchant group (largest first), KQL = supplier words OR known sender domains (`KNOWN_SENDERS`), or — for a generic merchant (העברה, cafés…) — the amount strings AND invoice words; always `hasattachment:true AND received>=txn−30 AND received<=txn+45`. Attachment NAMES are listed for the best pre-scored messages (≥ 40). Score ≥ 60 → found. One message ↔ one charge, also across months (a stronger claim takes it over, a forwarded message is never offered again). Only references are stored (`invoice_candidates`: sender, subject, date, file names, webLink) — never attachment content. A group searched in the last 2 hours is skipped unless `fresh` (the UI button always sends fresh); 110-second budget → `partial` (the next click / tick continues). Graph 429 → partial; 401/403 → needs_consent; refresh `invalid_grant` → `last_error` + "החיבור למיקרוסופט פג — חבר מחדש".
- **B — forward (only on Oren's click):** checkbox list "נמצאו במייל" + "העבר לפייפרלס (N)" → confirm dialog (supplier · date · amount · subject + the inbox address) → `POST /me/messages/{id}/forward` with an empty comment, ONE recipient = `invoice_mail_settings.paperless_inbox` (DB CHECK + server regex `*@mail.paperless.tax`; a stored address that fails is refused, `bad_inbox`). ≤ 40 per click, 30-second guard, one attempt, no retry; every forward logged in `invoice_forwards` (sent / failed:<status>). The row then reads "הועבר לפייפרלס — ממתין לקליטה" until the next Paperless sync matches it (it stays counted as missing until then). Never automatic, never to another address.
- **C — draft to עידית:** first click → IditDialog: `find_idit` ranks the senders of mails with "כרטסת" (boost עידית / גולריז, Oren excluded) → Oren picks / types → `set_idit` (stored, `idit_confirmed_at`). Then `draft_idit` with the Repair 69 PDF (built in the browser by `reconPdfBytes`, `%PDF-`, ≤ 2 MB) → `POST /me/messages` = a DRAFT: subject `BANANI HR | התאמת הוצאות MM/YYYY`, RTL body without emoji (totals, documented %, VAT at risk before / after today's forwards, "הועברו היום לפייפרלס: N" + table, private card charges, Paperless docs without payment, "עדיין חסרות N חשבוניות — אני מטפל", "אשמח לכרטסת ההוצאות של MM/YYYY" when no כרטסת from עידית arrived for that month), attachment `התאמת הוצאות MM-YYYY - סיכום לעידית.pdf`. UI: "הטיוטה מחכה בתיבת הטיוטות באאוטלוק" + link. Nothing is sent by the console.
- **D — one message to Oren:** "שלח לי רשימת חוסרים" (enabled after a search) → `sendMail` to oren@banani-hr.com only (DB CHECK), `saveToSentItems:false`, subject `חשבוניות חסרות — MM/YYYY (N · מע"מ בסיכון ₪X)` (N / X = the NOT-found lines), table ספק · תאריך · כרטיס/בנק · סכום · קטגוריה · פעולה מוצעת (בקש מהספק / סמן פרטי / לא דורש חשבונית) sorted by amount, deep link per line (`/cashflow?tab=recon&rm=…&row=<id>` → the row is scrolled to and highlighted), request text for suppliers that send invoices by mail, + "N חשבוניות נמצאו במייל — מחכות לאישור שלך להעברה לפייפרלס". Sun–Thu 09:00–17:00 Asia/Jerusalem; otherwise queued (`invoice_mail_outbox`, send_after = next working slot) and sent by the next tick. 30-second guard, one attempt.
- **E — monthly run:** pg_cron `r70-invoice-mail-tick` every 10 minutes Sun–Thu UTC 05–15 → `tick` (cron path only). The function decides the time itself (DST-safe): due when now ≥ `monthlyRunAt` (5th 09:30, shifted to the next Sun–Thu), in working hours, and `last_monthly_run_month` < this month (claimed conditionally). A multi-tick state machine in `invoice_mail_runs` (kind monthly): sync (finance-sync + paperless-expenses via their new cron path) → search the PREVIOUS month (resumes on partial) → notify (D). Microsoft expired (finance-sync reconnect / needs_consent / not_connected or the search) → status `ms_expired`, the match summary is still stored, NO mail → the panel shows the banner "החיבור למיקרוסופט פג — חבר מחדש" (also when the caller's connection has `last_error`; gone after a reconnect). B and C are never automatic. `last_monthly_run_month` was set to 2026-12 → **the first automatic run is Tuesday 05/01/2027 09:30 for 12/2026** (no catch-up mail).
- **Secrets:** edge secret `R70_CRON_SECRET` (48 random bytes) = Vault `r70_cron_secret`; Vault `r70_anon_key` (the cron calls with the anon key + header `x-bhr-cron`). finance-sync / paperless-expenses accept the cron path (secret checked, action sync only, user = the newest Microsoft connection's profile) — their user path is unchanged.
- **Deviations (2026-12-12):** cron tick + state machine instead of one cron at 09:30 (edge time limit, DST); one Microsoft connection for everything = the newest `ms_mail_connections` row (Oren's) whichever admin clicks; settings written only by the function; no audit trigger on the new tables (they are logs themselves); the forward / draft guard is global (30 s), not per row.
- **First run (Part F, 2026-12-12, real mailbox, read-only — nothing forwarded, drafted or sent):** 10/2026: missing 59 · ₪36,642.01 → found 2 · ₪312.66 (CalendarBridge, HOT), not found 57 · ₪36,329.35, VAT at risk ₪5,589.46 (of the not found ₪5,541.77). 11/2026: missing 114 · ₪44,010.45 → found 5 · ₪835.70 (2 × Anthropic, Bunny, סלקום, HOT), not found 109 · ₪43,174.75, VAT at risk ₪6,713.46 (of the not found ₪6,585.98). Most of the missing money is bank transfers / cheques / insurance / cafés with no mail invoice; KSP, Apple, Microsoft, LinkedIn, IKEA, Higgsfield, Perplexity, Wolt had no matching mail with an attachment in the window.

## התאמת הוצאות — every detail per row + "למי?" (Repair 71, Oren 2026-12-12)

Oren: *"אני צריך שתכתוב לי את המקסימום אינפורמציה שיש לך כדי שאדע לאשר… אם מופיע לך למי זה — תרשום."* Additive to Repair 69/70 (columns, sections, actions unchanged).

- **A — row details:** every row of the tab has a chevron on its description → a panel (`RowDetails` in `ExpenseReconTab.tsx`) with what we have: תאריך עסקה · תאריך ערך · תאריך בבנק / יורד מהבנק · full description · אסמכתא (Amex: מס' שובר) + copy · amount · bank balance after the movement · source (בנק / card + last 4) · סוג עסקה · original amount + currency + שער · provider category (MAX קטגוריה / Cal ענף) · **הערות** (MAX/Cal; Amex פירוט נוסף) · אופן ביצוע · category. Fields shown only when present. The Repair 68 drill ("לאן הלך הכסף") gains the note / non-ordinary type / אסמכתא in its הערה column. Mizrahi fills יתרה on some rows only (154 of 384) and תאריך ערך rarely (18).
- **New columns** `finance_movements.value_date, reference, balance_after, txn_type, provider_note, fx_rate, pay_method` — written by the parser, **not part of dedupe_key** (keys unchanged). Backfill 2026-12-12 (`scripts/r71/backfill.mjs`, same parser over the local folder): 1,003 rows updated, 0 file rows missing from the DB.
- **Parser:** `parseBankBytes` reads both Mizrahi formats — HTML-as-.xls and a real .xlsx (zip "PK" → `parseBankSheets`, Excel serial dates) — for either account, identified by the account suffix.
- **B1 owner withdrawal (Oren-approved exception, "כן" 12/12/2026):** `finance_sync_settings.private_account_suffix` (last digits, set from env `R71_PRIVATE_SUFFIX`, never in code). A file of that account yields ONLY `privateCredits` = credit fingerprints {date, amount, אסמכתא} → `private_credit_fingerprints` (admin SELECT, writes = service role: finance-sync / the backfill). No description, balance, debit or account number is kept; the file's balance never reaches `cashflow_bank_balances`; nothing of it is listed in the UI. `ownerTransfers()` pairs business bank debits one-to-one: same date + amount + אסמכתא → same date + amount → same אסמכתא ±1 day. Matched rows are **"לא דורש חשבונית" automatically** (`reconcileExpenses({ownerTransferIds})`, why "העברה לחשבון הפרטי (משיכת בעלים)", `auto:'owner'`, chip line "אוטומטי · דף החשבון הפרטי"); Oren's own פרטי / לא דורש / confirmed document still win. The same rule runs in `invoice-mail-search` (the monthly missing list). Real: 19 of 2026's transfers (18 in 01–11 · ₪143,000 + 1 in 12 → ₪149,500, matching Cowork's check).
- **B2** "למי: X" / "הועבר ל: X" (+ "עבור:") from the provider note. On real data only 1 business row (the BIT rows are on MAX 3227 = private card, dropped at import).
- **B3** Paperless expense within ₪10 and ±30 days (not already matched; ≤ 3, closest first) → "ייתכן: ספק · ₪ · מסמך N מ-dd/MM/yyyy" + **"זה זה"** (= confirm_match + alias, like a manual match; undo = "בטל אישור").
- **B4** recurrence: same source + account + merchant_norm, amount ±₪1, day of month ±3 (circular), ≥ 3 → "חוזר: N פעמים מאז MM/YYYY, בדרך כלל ב-D לחודש" + "בעבר סימנת: <label>" from an earlier occurrence (offered as "השתמש: …", never applied).
- **B5** cheque (bank description שיק / צ'ק / המחאה): number = אסמכתא; series = cheques of the same amount (±₪1) with numbers within 30 → "שיק N · סדרה A–B: k שיקים של ₪X מ-MM/YYYY".
- **B6** "משכורת/משכורות" on a bank row → "משכורות", not required (auto; normally already the category שכר).
- **B7** `movement_labels` (one per movement, admin ALL, not audited — like the Repair 70 tables): "מי זה?" input in the panel; empty text = "מחק". The row shows "למי: <who>" = label > owner > note > payroll.
- Every evidence line carries "מקור: …". Pure module `src/lib/movementEvidence.ts` (`npm run test:movement-evidence`, 32).
- **First run (Part D, 2026-12-12, read-only):** 01–11/2026 missing ₪454,955.68 → ₪311,955.68 after B1 + B6; input VAT at risk ₪69,400.02 → ₪47,586.46 (per month in `scripts/r71/report.mjs`). Rows with evidence (of 739 charges): B1 18 · B2 1 · B3 373 (₪10 is wide for small amounts) · B4 243 · B5 9 · B6 12 · B7 0.
- **Deviation:** the prompt said "the last two columns of the Mizrahi export are always empty" — יתרה and אסמכתא are filled (on many rows); the two trailing empty columns are after them.

## התאמת הוצאות — "הערה שלי" + "בדוק" (Repair 72, Oren 2026-12-12)

Oren: *"אני צריך שיהיה לי מקום לכתוב תגובה כדי שהקונסול יוכל לחפש בחזרה את התגובה שלי במקורות שלו. לדוגמה, שקנאי נט — צריך לראות אם כבר הוזנה חשבונית מס על כל הסכום…"* Additive to Repairs 69–71 (columns, sections, actions, evidence, PDFs unchanged).

- **Notes (`recon_notes`, admin ALL, audited):** every row's panel (`RowDetails`) gets `ReconNotes` between the evidence and the actions: textarea ≤ 1,000 chars, scope "רק לשורה הזו" / "לכל החיובים של <ספק>" (`supplier_key` = merchant_norm), "בדוק" (save + check) / "שמור בלי לבדוק", history newest first, "ערוך" (DB trigger `trg_recon_note_stamp`: a text change resets status/result unless applied). Statuses new · checking · confirmed · refuted · unclear · unknown · error · applied. Row icon (amber; red when the last check failed) + filter "כל השורות / עם הערה / בדיקה נכשלה" (local state, not in the URL). A supplier note shows on every row of that merchant.
- **"בדוק" = edge fn `recon-note-check`** (verify_jwt + admin, 403 otherwise). (1) **Interpret:** ONE Claude call (same `ANTHROPIC_API_KEY` secret as extract-agreement; model `RECON_NOTE_MODEL`, default `claude-opus-5-5`, effort low, structured output `INTERPRET_SCHEMA`, server-side refusal fallback `fallbacks: "default"` + beta header) → ONE intent of the closed list `covered_by_one_invoice · invoice_in_paperless_other_name · invoice_in_mail · private · no_invoice_needed · paid_by_other_party · refund_or_reversal · unknown` + parameters. The model never decides a status; off-list → unknown ("לא הבנתי מה לבדוק — נסה לנסח: …" + 2 examples). The row is sent with the card's last 4 digits only. Every call logged in `recon_note_checks` (request text, response JSON, model, ok/error, duration; no secrets; admin SELECT, service-role writes). (2) **Verify in code** — `src/lib/noteChecks.ts` (pure, `npm run test:note-checks`, 41) against paperless_expenses (look-back 18 months), finance_movements (every card + the bank), supplier_aliases, the current matcher result (taken documents / statuses), and for "במייל" a fresh read-only mailbox search (`invoice-mail-search` action `search_one` under the caller's JWT; stores a found reference in invoice_candidates like the monthly search). covered_by_one_invoice: the supplier's docs; equal payments k × amount = doc ±₪1·k inside −6/+12 months of the doc date, else the whole look-back ("החיפוש הורחב ל-18 חודשים"); "על כל הסכום" → all supplier payments; fewer → partial (נותר ₪X); more → the first k covered + "שולם יותר מהחשבונית — ייתכן שחסרה חשבונית נוספת". other_name: amount ±₪1, date ±45 days, any supplier. (3) The Hebrew answer + evidence lines + "נבדק: <sources> — מ-MM/YYYY עד dd/MM/yyyy" stored in `last_check_result` (+ intent, status, checked_at).
- **"אשר והחל" — Oren's click only** (`applyNotePlan`, browser, his JWT → RLS + audit): cover → `movement_document_links` (one active link per movement, many → one doc) + `recon_series_rules` {merchant_norms, doc, payment_amount} + note applied; decision → private / no_invoice decisions; match → confirm_match (+ alias). Undo on the row: "בטל כיסוי" (revoke the link) / "בטל כלל הספק" (revoke the rule).
- **Matcher (`expenseMatch.ts`, additive):** 2b links → documented, how `covered_series` (chip "✅ מכוסה בחשבונית מרוכזת N", counts as documented → not in מע"מ בסיכון); 2c rule → a later payment of the same merchant, amount ±₪1, is covered (`covered: 'rule'`, "· לפי כלל הספק") while doc − Σ linked − Σ covered > 0, else it stays missing with "התשלומים עברו את סכום חשבונית N" (`seriesNote`); 4b N payments ↔ 1 doc within 366 days, contiguous, Σ ±₪1 → **suggested only** (how `series`). Approved behaviour change: the old test "installments beyond 60 days are not combined" now expects the series suggestion. `normName` + the name signal are memoised (real data: 920 → 575 ms — the deployed invoice-mail-search `status` had hit WORKER_RESOURCE_LIMIT with the unoptimised step).
- **Server lists:** invoice-mail-search `loadRecon` passes links + rules too (covered rows leave the missing mail / עידית lists); the עידית draft gets a "הערות שלי" table (`IditDraft.notes`, `monthNotes`); the "סיכום לעידית" PDF gets "הערות שלי" (`ReconPdfData.notes`: date · name · amount, הערה, בדיקה; emoji stripped — the font has none).
- **Real data (2026-12-12):** שקנאי נט — doc 9340 (14/09/2026, ₪16,248.60) = 5 × ₪3,249.72, but the payments are 07/01 (**on a different card — Cal**), 17/02, 16/09, 18/10, 18/11 (MAX) — not 22/03 as the prompt said; two are > 6 months before the doc → found through the 18-month widening. Oren's sentence is stored as HIS note (scope supplier) on the 18/11 row. Parity vs the pre-72 matcher: only 7 rows change (missing → series suggestion: 5 שקנאי + 2 LinkedIn).
- ⚠️ **Open (verified 2026-12-12 21:01 UTC):** the Anthropic API account behind `ANTHROPIC_API_KEY` answers **400 "Your credit balance is too low"** — every "בדוק" (and extract-agreement) fails with "לא הצלחתי לפענח את ההערה כרגע" until credits are added. Re-verify before relying on this.
- **QA tooling:** `scripts/r72/` — apply-migration / gen-audit-fn · harness (real handler + real DB + MOCK Claude + MOCK mail, 37) · qa-deployed (10) · qa + qa-edit + cdp (live, guard answers recon-note-check, 45 + 2) · parity (vs the pre-72 matcher) · first-run (Part D: `check` = the one real call, `list` = candidates) · preview-check (read-only verification on the real note) · seed + seed-data (07–11/2025 synthetic) — [TEST-R72] only; out/ git-ignored.

## Forward to Paperless — what Paperless answered, and only what it can read (Repair 73, Oren 2026-12-12)

Oren's first real forwards (12/12/2026 ~22:32) were answered by **notifications@paperless.tax**. Additive to Repair 70 (panel, buttons, confirm dialog, row lines unchanged; never automatic, only the Paperless inbox).

- **A — before forwarding (`invoice-mail-search` search / search_one):** each found message's attachments are listed as METADATA only (`attachmentMeta`: name, contentType, size, isInline — never bytes) and classified by `classifyAttachment` (`src/lib/paperlessFeedback.ts`, pure, shared by sync:edge): a document = a PDF of any size, or a non-inline image ≥ **70 KB** not named like a signature (`image0…`, `~WRD…`, `Outlook-…`, logo / signature / social icons). ⚠️ Deviation: the prompt said 30 KB — Paperless's own answer says "רק מסמכים מסוג JPG או PDF שגודלם מעל KB70"; PDFs below 70 KB (Anthropic, bunny) WERE ingested, so the size rule applies to images only. None → `invoice_candidates.doc_kind = 'no_document'` → "נמצא מייל, אבל החשבונית לא מצורפת" + "פתח באתר הספק" (`invoiceLink`: an https link in the body on the supplier's / sender's domain whose text or URL says invoice / receipt / חשבונית / קבלה / לצפייה; one body GET, only for such messages). **Already sent:** Sent Items searched once per run (`to:<inbox>`) — same conversation, same subject without FW:/RE:/הועבר:, or a document attachment with the same name + size (≤ 20 attachment listings per run), or the found message itself is Oren's own forward to the inbox → `prior_forward_at` → "כבר הועבר לפייפרלס ב-dd/MM/yyyy". Both are listed apart in the panel and **refused by `forward`** (`no_document` / `prior_forward`; a mixed selection is refused as a whole). In the counts / Oren's missing list a no-document mail counts as NOT found; an already-sent one is neither.
- **B — after forwarding (action `feedback`, READ-ONLY on the mailbox, never marks read):** forwards with `result='pending'` of the last 7 days → ONE Graph search `from:notifications@paperless.tax AND received>=…` + one body GET per unused notification → `parseNotification`: "אישור קבלת N מסמכים בדואל" → `ingested`; "אף מסמך לא התקבל במערכת" + a file under "זוהו ככפילות" → `duplicate`; only "חתימות או נספחים שלא קשורים" → `no_document`; else `unknown`. Files are read per section (received / signature / duplicate). **Correlation (`correlate`):** by the attachment file names the notification lists (stored on the forward: `invoice_forwards.attachment_names`), within 6 h after the forward; time order only when the forward's names are unknown or the notification names none — Paperless answers OUT of order (seen 12/12) and Oren's own manual forwards also get answers, so names always win. Update is conditional (`result = 'pending'`) → a second poller never overwrites. Polling: the panel calls `feedback` ~20 s after load and then once a minute while a forward of the last 15 minutes is pending; the cron tick (`r70-invoice-mail-tick`) and the "סנכרן מפייפרלס" button check again (no Graph call when nothing is pending). An ingest → one Paperless sync: cron path through `callFn`, browser path `onIngested` (skipped when a sync started < 7 minutes ago — Paperless ≈ 1 call / 7 min). ⚠️ Deviation: the prompt asked for a `dtModifiedSince` incremental sync — no such parameter is documented; the full-window sync is one call anyway.
- **UI:** row chip (`ForwardResultChip`): pending keeps "הועבר לפייפרלס — ממתין לקליטה", ingested "נקלט בפייפרלס", duplicate "כבר קיים בפייפרלס", no_document "פייפרלס לא מצא מסמך במייל — הורד את החשבונית מאתר הספק". Duplicate → `duplicateCandidates` (same supplier by name signal / Oren's alias / `SUPPLIER_EQUIV` Hebrew↔Latin, total ±₪5 or ex-VAT ±₪5, ±60 days, not taken) → "התאמה מוצעת: … + זה זה" (= Repair 71 thisIsIt: confirm_match + alias); none → "המסמך כבר בפייפרלס אבל לא נמצא בסנכרון — ייתכן שהוא עוד ממתין לטיפול בפייפרלס". Panel: counts line gains "(מתוכם N בלי קובץ מצורף) · כבר בפייפרלס N", "הועברו היום N · נקלטו X · כפילות Y · ללא מסמך Z" (Jerusalem day, all months) + "בודק את תשובת פייפרלס", sections "נמצא מייל, אבל החשבונית לא מצורפת" and "כבר הועברו לפייפרלס בעבר", collapsible "יומן העברות לפייפרלס" (this month's forwards: time · charge · subject · result chip + the received / duplicate file names).
- **DB (migration `20261212_8_repair73_forward_feedback.sql`, additive, RLS unchanged — admin SELECT, writes = the edge fn):** `invoice_candidates.attachments jsonb, doc_kind, supplier_link, prior_forward_at, prior_forward_subject`; `invoice_forwards.attachment_names text[], result (pending|ingested|no_document|duplicate|unknown), result_at, notification_id, notification_subject, result_detail jsonb`; existing sent forwards → pending + names backfilled from their candidate.
- **Real data (Part C, 2026-12-12):** Paperless's actual answers — Anthropic 30/11 ₪335.47 **ingested**, Anthropic 03/11 ₪207.00 **ingested**, bunny 07/11 ₪32.90 **ingested**, HOT 26/11 ₪160.49 **duplicate** (`64109601.pdf`; the found mail was Oren's own "FW:" of 18/11 to the inbox — the signature images were skipped too), סלקום 28/11 ₪99.84 **duplicate** (`11367C25-….pdf`). ⚠️ The prompt had it differently: no forward was "no document" (bunny was ingested), and the 11367C25 file is Cellcom's, not HOT's. One Paperless sync (313 docs, 0 new): none of the 5 documents is returned by `documents.search` yet — November has only 8 expense documents in the API; the ingested files AND the originals of both duplicates sit in Paperless's **pending queue** ("המסמכים הממתינים") until processed. So the matcher did not miss them (no general matcher change made). Side finding (not changed): the HOT ₪160.49 MAX charge has never matched in 12 months — Paperless HOT documents are other amounts under "הוט מובייל / מערכות / טלקום".
- **Fixed on the way:** the 30-second double-click guards (forward, missing list, draft) are bounded to `≤ now` — the Repair 70 harness clock is in 2025, and after the first real forwards it read them as "just now".
- **HOT internet + amounts inside the PDF (follow-up, Oren 2026-12-13):** the MAX "HOT" ₪160.49 charge every month = HOT's home internet bill (account 63538990, הוט טלקום שותפות מוגבלת: 800Mb ₪119 + modem ₪17.01 = ₪136.01 + VAT), mailed by **service@hot-info.net.il** as "פירוט החשבון החודשי שלך" with an empty body + `63538990_YYYYMM.pdf` — the total is only inside the PDF. The search had matched Oren's FW of the HOT **mobile** bill (that bill = the Cal "הוט מובייל" charges, already in Paperless → "duplicate"). Fix: `hot-info.net.il` added to HOT in `KNOWN_SENDERS`; new `buildAmountKql` / `amountSearchAmounts` + `MailMessage.indexAmounts` — after the supplier search, ONE more Graph search per distinct amount that no found message already shows (≤ 3 per merchant), the supplier query narrowed to the amount (decimals); the mailbox index reads PDF text, so a returned message counts "amount" (+35) for that charge only. Read-only, best effort (a failed call = no index amount). Both `runSearch` and `search_one`. Tests: test:invoice-mail 83 (+9, the real HOT case), r70 harness 98 (mock answers an amount query only with messages carrying it), r73 harness 36.
- **QA tooling:** `scripts/r73/` — apply-migration · peek / peek2 (read-only) · preview (deployed `feedback` with `preview:true`, writes nothing) · part-c (the real run) · harness (real handler + real DB + MOCK Microsoft, 34) · qa + cdp (live; guard mocks invoice-mail-search incl. `feedback`; r73_feedback hook) · seed (TEST-R73 users) · lib; out/ git-ignored. Unit: `npm run test:paperless-feedback` (52).

## Advance (מקדמה) deal for an unfilled position (Repair 74, Oren 2026-12-13)

Oren could not bill the ₪5,000 advance of contguard · VP marketing. **Why it failed (verified 2026-12-13 from the audit log):** the deal was entered without שכר משוער → `resolveAdvanceAmount` capped the advance at the commission (₪0) → no advance event; the per-deal "סכום קבוע" lived only in component state (lost on reopen); and `billEligibility` demanded a candidate number the advance cannot have. A start date (10/12) had been typed for "work on the position started", creating two ₪0 30%/70% events + a warranty date. Not a second-computer problem — everything lives in Supabase.

**Rules (business rules, not code accidents):**
- **An advance needs no candidate.** `missingNumbersReason(cf, chargeType)` (`paperlessBill.ts`) — for `chargeType === ADVANCE_CHARGE` ('מקדמה') only `position_number` is required ("חסר מספר משרה בעסקה"); placement charges still need both numbers. The same rule in the browser tooltip, the server re-check (`paperless-invoice`) and `receiptEligibility` (`paperless-receipt`). Item line without a candidate = `גיוס · משרה <pos> · מקדמה` (`buildItemLine(pos, null, type)` / `dealItemLine(cf, type)`); a candidate is never invented. All other D2 rules unchanged (admin, linked client, approved, amount > 0, notify 1/1, no sCurrency).
- **"Work on the position started" = תאריך פתיחה (`entry_date`).** תאריך התחלת עבודה = the CANDIDATE's first day; it alone creates the placement splits and the warranty. Hint under it (גיוס): "תאריך שבו המועמד מתחיל לעבוד — לעסקת מקדמה לפני איוש השאירו ריק; תחילת העבודה על המשרה = תאריך פתיחה". Clearing it also clears תקופת אחריות.
- **Advance event** on save: "גיוס · מקדמה", amount = advance, `billing_date = entry_date`, to_bill once that date has passed (RPC). `resolveAdvanceAmount`: when the commission is unknown (no salary) a FIXED advance is used as is; a percent advance stays 0; otherwise capped at the commission as before.
- **Per-deal advance is persisted** in `custom_fields.advance_type` ('fixed'|'percent'|'none') + `advance_amount` (written only when the admin changed it — `advanceCustomFields`); `effectiveDealAdvance(custom, client)` = override, else the client default (pre-selected on a new deal). `recruiter-save-deal` always reads it from the stored deal (a recruiter cannot change it). No migration.
- **Remainder** of an advance deal with no candidate/start stays "על העץ" (`isOpenRecruitment` / `billableRemainderAgorot` — cash-flow "בתהליך גיוס", never a dated event). When candidate + start arrive later: the splits carry fee − advance by the client split.
- **Live amounts in the dialog** (admin/מנהלה, גיוס): fee card `data-testid=fee-preview` (עמלה כוללת · מקדמה · יתרה לאחר המקדמה, "מתעדכן בזמן אמת · נשמר בלחיצה על שמור") and the billing panel previews what a save will do (`previewSaveOutcome` mirrors the RPC: kept / "בשמירה הסכום יתעדכן ל־₪X" / "השורה תוסר בשמירה" / "ייווצר בשמירה:"). Recruiters see neither.
- **Real data (D5, 2026-12-13, audited "Repair 74 · עסקת מקדמה contguard VP marketing (אורן 13/12/2026)"):** deal 6b02dfc5 — salary 45,000, net 54,000, opening 10/12/2026, start/close/warranty cleared, advance fixed ₪5,000, the two ₪0 events removed (no invoice/Paperless), ONE event "גיוס · מקדמה" ₪5,000 to_bill 10/12/2026; its "הפק חשבון עסקה" verified ENABLED on the live site (not clicked — Oren issues it). VP Operations & Support (69537845) untouched: modelled differently (close date = opening 28/11/2026, advance billed 10181) — reported, not changed.
- **Tests / QA:** `npm run test:advance-deal` (48). `scripts/r74/` — seed (create|delete, LEFT counts), qa (live, guarded: only TEST saves, no edge function), qa-error, real-check (read-only), apply-d5 (dry by default), inspect/peek (read-only); out/ git-ignored.

## No candidate → no placement events (Repair 76, Oren 2026-12-13)

**Why (verified 2026-12-13 from the audit log):** at 15:00:38Z Oren re-saved contguard · VP marketing (6b02dfc5) with תאריך התחלת עבודה + תאריך סגירה = 10/12/2026 typed in (no default fills them — the dialog has no auto-fill); with a start date `buildDealEvents` regenerated 30% ₪14,700 + 70% ₪34,300 next to the issued advance 10185. Repair 74 D5 had persisted correctly (14:11Z). The Repair 74 hint alone was not enough.

**Rule:** placement billing events (any non-advance event of a גיוס deal) exist only when the deal has a candidate — `candidate_name` (column or custom_fields) OR `custom_fields.candidate_number`. Advance = `advance_applied > 0` OR description contains "מקדמה" (גרואו QA's hand-entered advance has advance_applied 0).
- **finance.ts (THE predicates):** `dealHasCandidate`, `isAdvanceEvent` / `isPlacementEvent`, `isTreeEvent(e, deal, name)` = גיוס, not fallen, no candidate, placement event, pending/to_bill, no invoice number, no Paperless issue → "על העץ". `isOpenRecruitment(t, name, events?)` gains a third arm when events are passed: no candidate AND no billed/paid placement event (historic filled deals typed without a candidate — שבט הנובה, דיבור מדיה — stay as before). `billableRemainderAgorot` ignores tree events.
- **Save engine (`buildDealEvents`, browser + recruiter-save-deal + live preview):** `placementBlocked` = גיוס service deal without a candidate → the start date is ignored (advance-only path); the save RPC removes any un-issued placement row; the לא הושלמה carry-forward never re-inserts one. recruiter-save-deal also passes the stored/payload `candidate_name`.
- **DB guard** (`20261213_repair76_no_candidate_no_placement.sql`): `trg_billing_events_no_candidate_placement` (BEFORE INSERT OR UPDATE) → `bhr_guard_no_candidate_placement()` raises `placement_event_needs_candidate` (P0001, Hebrew hint) on INSERT of a non-cancelled placement event, cancelled → active, or advance → placement, for a `kind='service'` deal whose service type is גיוס and `bhr_deal_has_candidate(candidate_name, custom_fields)` is false. Applies to every role incl. the service role. Updates of already-active events (status, numbers, Paperless, payments) are never blocked. Helpers `bhr_is_advance_event`, `bhr_deal_has_candidate`.
- **Dialog (`TransactionDialog`, `noCandidate`):** "תאריך התחלת עבודה" (`work-start-input`) + "תקופת אחריות מסתיימת" (`warranty-end-input`) + its recalc button disabled, hint `no-candidate-hint` "יוזנו כשיש מועמד — תחילת העבודה על המשרה = תאריך פתיחה" (the Repair 74 `start-date-hint` + "בעת שמירה — נוצרים אירועי חיוב…" show when a candidate exists); read-only `tree-remainder` "יתרה על העץ: ₪X — תחויב באיוש" (admin/מנהלה, when the fee is known); "+ הוסף אירוע" (`add-event-btn`) and "צור אירועי חיוב" disabled with the reason; the DB error maps to Hebrew. תאריך סגירה untouched. A stale stored start date is shown (disabled), not cleared by a save.
- **Engines:** `buildCashflow` and `buildPicture` drop tree events before computing (their amount stays in the remainder → "בתהליך גיוס"); cashflowData / BillingReports selects carry advance_applied / description / custom_fields for it.
- **Paperless issue / receipt:** unchanged — a placement charge already needs a candidate number (`missingNumbersReason`).
- **Data (Step 3, audited "Repair 76 · אין מועמד → אין אירועי השמה · contguard VP marketing (אורן 13/12/2026)"):** VP marketing start / close / warranty / closing month+year / sign_date cleared; 30% + 70% removed (verified: no number, no Paperless, no receipt, no e-mail log); advance 10185 byte-identical (incl. its e-mail log). D4 list (not changed): VP Operations & Support (advance 10181 only), גרואו QA ("מקדמה" 10177 only), שבט הנובה (paid 100%, no candidate name), דיבור מדיה ("תשלום ידני" paid).
- **Tests / QA:** `npm run test:no-candidate` (50); `scripts/r76/` — audit / d4-list / impact (read-only), apply-migration, apply-step3 (dry by default, `--apply`), engine + report (`--base` = HEAD 71d4057) + parity (real data, 43), qa-db (guard: SQL + admin REST + RPC atomicity, 13), seed + cdp + qa (live, guarded, [TEST-R76]); out/ git-ignored.

## New recipient → saved on the client card (Repair 75, Oren 2026-12-13)

Oren: *"If I already type an e-mail address to send to a client from the console, the system should save it on the client — or at least ask whether to save, and then save it."* (Receipt 30125 bounced: the card had `nofar@moroccanoil.com`, the right address is `nofarh@`.)

**Business rule: a new recipient → ask (ticked by default) → saved on the card only after a successful send.**
- **Where:** the three send-to-client dialogs — `SendBillingEmailDialog` (חשבון עסקה), `SendReceiptEmailDialog` (חשבונית מס/קבלה), `SendReminderDialog` (תזכורת תשלום). Grep-verified 2026-12-13: no other dialog sends to a client address (invoice-mail-search sends only to the Paperless inbox / עידית / Oren; send-approval-email to staff).
- **UI** (`src/components/NewRecipientsSave.tsx`: `useNewRecipients`, `NewChipMark`, `SaveRecipientsLine`, `SavedOnCard`): a chip whose address is not in `clients.email` (case-insensitive, trimmed; the card is split like the prefill, on `, ; whitespace`) carries an amber "חדש" pill (`<prefix>-chip-new`). Under the recipients, one checkbox per new savable address "שמור את <address> בכרטיס הלקוח" (`<prefix>-save-check`, `data-address`), **ticked by default**; untick = one-off. A Paperless-card address that is not in `clients.email` is also "חדש" and offered. Success step: "נשמר בכרטיס הלקוח: <addresses>" (`<prefix>-saved`) + `['clients']` invalidated. Prefixes: `send` · `receipt-send` · `reminder`.
- **D5:** Oren's own addresses — `bananioren@gmail.com` and any address @`banani-hr.com` / @`recruiters.co.il` (incl. sub-domains) — are "חדש" but get NO checkbox and are never saved (`NEVER_SAVE_*` in `clientRecipients.ts`). The Paperless card e-mail (`paperless_clients`) is never written.
- **D4:** removing a chip for one send never removes anything from the card; editing/deleting addresses stays in the client dialog.
- **Server (D2):** request fields `save_to_client: string[]` + `save_client_id`. `send-billing-email` (both kinds): a save request whose `save_client_id` ≠ the deal's client (or missing) → `wrong_client` **before anything is sent**. `send-payment-reminder`: the reminder's `client_id` is the card (already checked against every event); a different `save_client_id` → `wrong_client`. `filterSaveRequest` keeps only addresses that are recipients of THIS send, valid and not Oren's own. Only after Graph returned 202: `saveRecipientsOnCard` re-reads `clients.email` and `appendToCardEmail` appends with ", " — the existing text is kept exactly (order, spelling, separators), already-present addresses (any case) and duplicates skipped. A failed send/validation/guard (`too_soon`) saves nothing. Response: `saved_to_client: string[]`, `save_warning` (the e-mail went out but the card write failed). Audit: the write runs as the service role → audit log "מערכת".
- Unchanged: subject, attachments, upsell rule, body variants, 30-second guards, logging, `invoice_sent` / `invoice_send_date`, the reminder rules. No migration.
- **D6 (2026-12-13):** שמן מרוקאי ישראל בע"מ (`15989afa…`): `clients.email` "nofar@moroccanoil.com" → "nofarh@moroccanoil.com" (`scripts/r75/d6-moroccanoil.mjs`, dry run by default). Receipt 30125 was NOT resent — Oren decides.
- **Tests / QA:** `npm run test:client-recipients` (41, the edge copies). `scripts/r75/` — `seed.mjs` (TEST admin + מנהלה, a mock Outlook row encrypted with a QA-only key, two TEST clients), `harness.mjs` (34: both real handlers + real DB + MOCK Microsoft — saved after 202, unticked not, failed Graph 500/403/network → nothing, client mismatch refused before sending, own addresses, not-in-to, duplicates, never removes, `paperless_clients` checksum), `qa-deployed.mjs` (10: 401/403 gates, mismatch, impossible send → nothing saved), `qa-ui.mjs` (46, live app at 1440 + 1024: every edge-function call of the page is bridged over a CDP binding to the REAL handler code with a mock Microsoft — the real functions are never reached), `cleanup.mjs` (0 left; append-only audit rows reported).

## Taxes in the expenses — computed מע"מ 18% + מקדמות 11% from actual income (Repair 77, Oren 2026-12-15)

**Business rules (Oren 15/12/2026 after talking to עידית; verified in the code 2026-12-16):**
- **מקדמות מס הכנסה = 11% of the month's actual income (collected) before VAT**, paid on the tax day (15th) of the next month. עידית's 14/12 e-mail used 10% — Oren confirmed **11%** (`cashflow_settings.advance_tax_rate_bp = 1100`).
- **מע"מ = 18% of the month's actual income before VAT** (= 18/118 of the money collected incl. VAT), minus the **estimated** input VAT of that month's expenses marked "כולל מע"מ", paid on the 15th of the next month. The offset may be overstated (Repair 69: many expense invoices missing in Paperless) — shown separately as "קיזוז מע"מ תשומות (משוער)"; the math is unchanged.
- **Taxes are paid by card** (`tax_card_ref`, Repair 69.0): the computed lines leave the bank on that card's settlement date.
- **No manual duplicates:** the computed מע"מ / מקדמות are the ONLY income-tax / VAT outflows. Manual `cashflow_expenses` rows for them must stay inactive (the manual "מס הכנסה" row — ₪9,000 on 16/12/2026, the prompt said ₪14,000 from the Repair 62 seed — was deactivated: it double-counted the computed מקדמות).
- **ביטוח לאומי** stays manual: "ביטוח לאומי" ₪7,913 monthly (מקדמות ב.ל, עידית 14/12; its own card, unchanged) + "ניכויים ביטוח לאומי (עובדים)" ₪1,057 monthly, 15th, no VAT, on the tax card.
- **Known, NOT a cash-flow row (no date yet):** עידית expects an annual settlement of ≈ ₪30k income-tax debt vs ≈ ₪27.8k ביטוח לאומי refund (net ≈ ₪2k to pay). Add a one-time row only when it has a date.

**Code:**
- `cashflow.ts`: `CfResult.taxes: CfTaxRow[]` — per work month and kind: `collectedGross`, `before`, `rateBp`, `gross` (18% / 11%), `inputVat` (VAT only), `net` (= the vat:/advance: line amount), `payDate`, `source`, `card` + `bankDate` (tax card), `inSettlement` (the actual payment is inside an imported card settlement). Built BEFORE the card move, also for payments already made. Information only — every amount / line is unchanged (parity vs 10653b5 on real data).
- `taxRows.ts` (pure, `npm run test:tax-rows`, 29): `computedTaxRows(result, rates)` (current = paid this month, next two), `taxRowLabel` (follows the rates), `expenseListWithTaxes(rows, cat)` = the two computed rows inserted ONCE at the top of מסים (filter הכל / מסים).
- `ComputedTaxRows.tsx`: "הוצאות קבועות" rows `ex-tax-row` (`data-kind` vat|advance, `data-current`) — lock icon, "מחושב אוטומטית" badge with tooltip, no edit / duplicate / deactivate / delete / scenario; amount = this month's 18% / 11%; months line (this + next two); "פירוט" → `ex-tax-dialog` (one line per month: income before VAT · rate · tax · offset · net · pay date · card + bank date · source); "שנה אחוזים" = `CashflowSettingsPopover` in link mode (`ex-tax-rates-<kind>`). VAT row followed by `ex-tax-offset` "קיזוז מע"מ תשומות (משוער)" −₪X + "נטו לתשלום". **Never in the category totals / footer / monthly equivalents** (they are not expense rows). Data = `usePlanBasis().base` (the plan's result).
- **Data change** (`scripts/r77/apply-data.mjs`, dry by default, audited "Repair 77 · מיסים מחושבים מההכנסה בפועל (אורן 15/12/2026, עידית 14/12)"): the 3 rows above.
- **Tests / QA:** `scripts/r77/` — peek (read-only), engine + report (C report, read-only) + parity (real data, 22: code vs 10653b5 × 5 inputs + plan + target; data: reverting the 3 rows reproduces the before numbers; nothing else moved), seed (one [TEST-R77] admin) + cdp (READ-ONLY guard; `r77_delay_mov` / `r77_fail_mov`) + qa (live, 56: 1440 + 1024, RTL, totals, drill, rates, filters, loading, error); out/ git-ignored.

## רווח והפסד — monthly P&L side by side with עידית (Repair 78, Oren 2026-12-16)

Tab **"רווח והפסד"** of `/cashflow` (`?tab=pnl`; `py` = year, `pv=cash` = תזרימי, `pmo` = selected month 0–11). Admin only, desktop. Additive: the other three tabs, the recon tab and the dashboard are unchanged.

**A — עידית's report (edge fn `pnl-sync`, verify_jwt, admin 403 otherwise; cron = `R70_CRON_SECRET` header, only `tick`):**
- `load_idit` = Oren's mailbox (newest `ms_mail_connections`, `refreshMailRwTokens`), **GET only**: `$search from:idit@idit-cpa.com` + `from:office@idit-cpa.com`, newest 15 messages, attachments named `*רווח*הפסד*BANANI HR*.pdf` → bytes stored in the private bucket `idit-reports` (`<year>/<received>-<rand>.pdf`) → parsed → `idit_pnl_reports` (+ `idit_pnl_lines`). A message+attachment already parsed by this `PARSER_VERSION` is skipped; a `parse_error` is retried (old row + file removed). New accounts of an ok report → `pnl_account_map` (`ignoreDuplicates`, never overwrites Oren's edits). Nothing is ever sent, moved or marked.
- **Parser `iditPnl.ts`** (layout-driven on pdfjs text items, `pdfItems.ts`; pdfjs is injected — Node: `pdfjs-dist`, Deno: `npm:pdfjs-dist@5.4.296` loaded lazily with a `DOMMatrix`/`Path2D`/`ImageData` stub + the fake worker `globalThis.pdfjsWorker`): the header row gives each month column's x-centre + סה"כ; every number goes to the nearest column. Real layout (verified on the 14/12/2026 report, 2 pages): letter-spaced section titles ("ה כ נ ס ו ת", "ש כ ר ע ב ו ד ה" → "שכר עבודה"), **unlabelled** section-total rows (expenses negative), a "רווח גולמי" row with only a total (skipped), "רווח )הפסד( נקי", page header (business "(172)" would parse as −172 — rows above the column header are furniture) and a footer repeated on every page. **Validation:** each line Σ months = its total (±₪6), Σ lines of a section = the printed section total per month and year (±n/2 rounding), income − Σ expense sections = the printed net (per month + year). Any failure → `status 'mismatch'`, `error` "לא נקלט — סכומים לא תואמים: …" (first 3 checks) — shown as an amber banner; the newest **ok** report of the year is the one compared (history kept).
- **The real report (14/12/2026):** ok, 123/123 checks, 51 rows (45 accounts), net ₪120,363.

**B — the console's P&L (`pnl.ts`, pure, agorot; `npm run test:pnl` 55):**
- **Income** = `paperless_income_docs` (filled by `sync_income` = ONE read-only `documents.search` 01/01/2026 → today; client documents only, `documents.search` ignores type filters) of type **InvoiceReceipt + Invoice + Refund (negative)** by document date, `iAmount100` before VAT; **Bill and Receipt are stored but never counted**. Verified 2026-12-16: equals עידית's "הכנסות ממתן שירותים" every month 01–12/2026 (₪476,390.65 vs ₪476,391).
- **Expenses** = `paperless_expenses` (not removed) by `doc_date`, `amount_total − vat`; account = the Paperless tag, or `"tag - X"` when עידית has that suffix and X matches the supplier (`supplierMatches`: a ≥3-letter word of one inside the other), or the ONE suffixed account when עידית never shows the bare tag ("שכירות" → "שכירות - נכסים"). Section = `pnl_account_map` (account, else tag) — none → section **"לא ממופה"** (amber, editable in "מיפוי חשבונות").
- **Payroll (משוער, "לפי התזרים")** from `finance_movements`: category שכר → "שכר עבודה", פנסיה וקופות → "נלוות לשכר עבודה", ביטוח לאומי charges other than the year's most common amount (= the self-employed advance) → "ביטוח לאומי מעביד"; work month = payment month − 1. Net amounts, not עידית's gross — the main source of differences.
- Private account / private cards never enter (they are not imported, Repair 68); the cash view also drops `פרטי בכרטיס העסקי`.
- **Compare** (`compareWithIdit`): rows = עידית's accounts in her order + console-only accounts; a cell is flagged when |Δ| ≥ ₪1 and (|Δ| > ₪50 or > 5%); section totals and net use her printed figures. **Reasons** (`diffReasons`): timing (opposite Δ in a neighbouring month), mapping (another non-estimated account offsets it — same tag preferred — or the account exists on one side only), estimated source (payroll), pending queue (`invoice_forwards.result='ingested'` of the month), missing invoice (a recon `missing` movement of the month ≈ |Δ| incl./excl. VAT, with a link `/cashflow?tab=recon&rm=YYYY-MM`; the SAME `reconcileExpenses` as the recon tab), "יש בקונסול מסמך שעדיין לא נרשם אצל עידית", else "לא נמצא הסבר אוטומטי".
- **תזרימי** (`buildCashPnl`): income = paid billing events (before VAT) by `payment_date`; payments = `finance_movements` spend by category (bank by txn date, card by charge date) excluding card settlements, transfers, הלוואות (החזר קרן), חיסכון, פרטי, owner withdrawals (`ownerTransfers`) and VAT payments (income is before VAT). No comparison.

**C — UI (`PnlTab.tsx`, data `pnlData.ts`, export `pnlExport.ts`):** year picker (this year and the two before) · "לפי מסמכים (כמו עידית)" / "תזרימי" · "השווה לדוח עידית" (on by default when a report exists) · month picker (default = last month) · "טען דוח מעידית" · "סנכרן הכנסות מפייפרלס" (each = ONE call, buttons disabled while running, Hebrew errors, never throws) · "מיפוי חשבונות" (dialog; writes `pnl_account_map` source manual) · PDF (landscape, Noto Sans Hebrew + bidi.ts, עידית's value line under flagged rows) · CSV (UTF-8 BOM). Status line: "דוח עידית מ-dd/MM/yyyy" + "הורד" (signed URL) / "אין דוח מעידית לשנת N", last syncs, legend. Summary cards (compare only): הכנסות · הוצאות · רווח נקי — "קונסול ₪X · עידית ₪Y · פער ₪Z" YTD to the selected month + the month. Table: own scroll area, sticky header + sticky account column (right), sections collapsible, subtotal per section, net row; flagged cell = amber tint + amber pill with עידית's value; estimated rows badge "משוער". Every cell → `pnl-drill` (documents, comparison, reasons). States: `pnl-loading`, `pnl-error` (+ נסה שוב), `pnl-empty` ("אין נתונים לשנת N"), `pnl-no-idit`, `pnl-idit-bad`.

**DB (`20261216_repair78_pnl.sql`, `20261216_2_repair78_cron.sql`):** `idit_pnl_reports` (tax_year, as_of, received_at, message_id, attachment_name, pdf_path, status ok|mismatch|parse_error, error, checks, parser_version; unique message+attachment+version), `idit_pnl_lines` (section, account, kind line|section_total|net, amounts numeric[12], total), `paperless_income_docs` (paperless_doc_id unique, doc_type, doc_number, doc_date, client, amount_ex_vat, vat, items, removed_at), `pnl_account_map` (account PK → section, source idit|manual|seed; seeded with עידית's 26 accounts + "שכירות"), `pnl_syncs` (kind income|idit, trigger, status, detail). RLS: admin SELECT on all, admin ALL on the map only; writes = the edge fn; anon revoked; מנהלה / recruiter see nothing (verified by REST). Bucket `idit-reports` private, admin read. Cron `r78-pnl-tick` `20 5 * * 0-4` (Vault r70_anon_key / r70_cron_secret): `load_idit` + `sync_income` when the last ok income run is > 20 h old.

**Tests / QA:** `scripts/test-pnl.mjs` (55, synthetic 2-page fixture in the real layout; mismatch; parse errors; income rule; mapping; payroll; compare flags; reasons; cash). `scripts/r78/` — bundle (rolldown of the libs) · data (real inputs, read-only) · first-run (Part D) · parse-local / dump-pdf (the stored PDF → out/, git-ignored) · call (the deployed fn as the TEST admin) · logs · apply-migration · seed (3 [TEST-R78] users + a [TEST-R78] 2025 parse_error report) · qa-db (45: schema, RLS by role, writes, storage, edge gates, cron, the real report + income) · cdp (pnl-sync MOCKED via `r78_fn`, writes blocked except a captured map save, `r78_delay` / `r78_fail`) · qa (live, 1440 + 1024, states, roles, exports) · shots. Deploy: `npm run sync:edge && node scripts/deploy-edge.mjs pnl-sync`.

**Known limits (2026-12-16):** ~~payroll is net from the bank~~ — since Repair 80 the payroll lines come from עידית's payslips in every month that has one (next section); only months without a payslip stay משוער; עידית books some bank-only items (arnona, rent) that are not in Paperless; the parser is tuned to ארדני's layout — a different template fails closed (mismatch / parse_error, never wrong numbers). ⚠ Running `npm run sync:edge` also rewrites older functions' generated `lib/` copies whose source changed after their last deploy (drift from earlier phases; Repair 78 restored them, nothing redeployed).

## שכר לפי תלושי עידית (Repair 80, Oren 2026-12-16)

Oren: "עידית עושה את המשכורות". Around the 8th עידית (idit@idit-cpa.com / office@) mails the payslips ("תלוש נועה", "נדיה 10.26", "תלושים 9.26 - מתוקנים", "… תלוש שכר לחודש 11 לעובדים מרשימה" = one page per employee) and "פנסיה MM.YY" (דוח לקופות גמל, one page per fund). The console reads them and uses the numbers in the P&L and the cash flow. Additive: income / expenses / recon / mail features unchanged.

**A — import (`pnl-sync` action `load_payslips`, also one batch on every cron tick; `supabase/functions/pnl-sync/payroll.ts`):** read-only Graph search `from:<sender>` (paged), messages with attachments since 01/01/2026, oldest first; PDFs only (never the P&L report), ≤ 3 MB, `%PDF-`; **≤ 6 PDFs per call (edge CPU) → `more:true`**; an attachment already in `payroll_sources` (same parser_version, not error) is skipped. `pdfRuns` → `classifyPayrollPdf`: payslip → `payroll_months`, pension → `payroll_pension`, other → source `skipped`. Refuses while a payroll run < 2 min is running.
- **Parser facts (verified on 33 real payslips, 2026-12-16):** the מיכפל PDFs draw every run with a NEGATIVE font size (mirrored) — pdfjs `getTextContent` loses digits ("148.51" → "."), so `pdfRuns` walks the operator list (CTM, text matrix, showText) and un-mirrors (word order reversed, Hebrew words' letters reversed). Gross = "סה"כ תשלומים" value nearest the "התשלום" column (the same row may carry the "שווי למס" total — e.g. a gift — which is ignored). Employer: "ב.לאומי מעסיק", "גמל מעסיק" (pension incl. severance), "לפיצ. לא חויב מס" (severance part); study fund / other employer lines kept separately. Final payslip = פדיון חופש / תאריך עזיבה / פיצויי פיטורין / מענק פרישה.
- **Stored per employee × month:** printed name (1–80) + console profile (`matchEmployee`: all words of the console name in the printed name, else a unique first name; unmatched = `n:<words>` key, "לא משויך"), payroll number (≤6 digits), work month, gross, deductions, net (לתשלום), employer ב"ל / pension / severance / study fund / other (+ labels), final_payslip, received_at, message id via the source. **Privacy: never the ID number, bank, address or the PDF; nothing in git or logs.** Oren (אורן בנני) is never payroll (self-employed) — skipped.
- **Validation:** |gross − deductions − net| ≤ ₪1 and שכר נטו − רשות = לתשלום; otherwise stored `status='mismatch'`, never current, error "לא נקלט — סכומים לא תואמים: …".
- **Versions:** newest RECEIVED wins per employee_key + work month (unique partial index on is_current); identical numbers = a duplicate (not stored); an older copy read later = history only (`superseded_at`).

**B1 — P&L:** `buildConsolePnl({ …, payslips })` — a month with ≥ 1 current payslip: שכר עבודה = Σ gross, ביטוח לאומי מעביד = Σ employer ב"ל, נלוות לשכר עבודה = Σ (pension + severance + study fund + other) = עידית's mapping (verified: 9 of 11 months = her report to the shekel); the bank movements of that month are skipped; other months stay משוער. Rows carry `payslipMonths`; the UI shows a green "תלושים" badge, the line "שכר עבודה לפי תלושי עידית (months)", the mapping (`PAYROLL_MAPPING`), "הצג תלושים" (PayslipsTable: month × employee gross / deductions / net / employer costs / versions / final), "חסר תלוש מעידית" (gap inside an employee's span) and "תלושים שלא נקלטו". A flagged payslip cell gets the reason "תלוש מתוקן שעוד לא נרשם אצל עידית" (never "משוער"). Button "טען תלושים" (loops while `more`). A payslip query failure never blocks the P&L (warning, payroll falls back to משוער).

**B2 — cash flow:** `CfInput.payslips` (`salaryPayslips`): a payroll expense row named "משכורת|שכר <name>" whose name words are all in the employee's name gets, for each current payslip of work month W, the payslip NET on its occurrence in W+1 (desc "לפי תלוש MM/YYYY …", flag "לפי תלוש"); the employee's bonus line paid in W+1 is dropped (inside the net); a final payslip ends the row after its pay month. Pension rows keep their own amounts; "משכורת אורן" never matches. No input → byte-identical output. "הוצאות קבועות": "תלוש אחרון: ₪X נטו (MM/YYYY)" under the salary row (amber when ≠ the fixed amount). Future months keep the fixed amount. Nadia has no salary row (her 11/2026 payslip is final).

**DB (`20261216_3_repair80_payroll.sql`):** `payroll_sources` (message_id, attachment_name, received_at, subject, kind payslip|pension|other|error, status ok|partial|error|skipped, error, pages, parser_version; unique message+attachment+version), `payroll_months` (above; FK source cascade, profile set null; check not is_current or ok), `payroll_pension` (employee, month, fund, salary, employee / employer / severance / total). RLS: one admin SELECT policy each; anon nothing; authenticated no writes (edge fn = service role). `pnl_syncs.kind` adds 'payroll'.

**First run (2026-12-16):** 33 payslips + 15 pension reports read, 0 mismatches, all matched; 1 unparsed: "נדיה - חוב פנסיה" 05/05 `1-4.26.pdf` (a pension-debt report, "מבנה עמודות לא מוכר"). Payroll YTD 01–11 vs עידית: ₪23,429 → ₪6,293; the rest = April (Nadia's 10/08 yearly reprint ₪6,315 vs the original ₪5,769.56 עידית booked) and September ("תלושים 9.26 - מתוקנים" of 10/08 that עידית has not booked: gross ₪19,391 vs ₪14,126).

**Tests / QA:** `npm run test:payroll` (66, synthetic fixtures only: pdfRuns, payslip RTL layout + gift column + mismatch + final + 2 pages, pension, matching + owner, handler on an in-memory DB — replace / duplicate / older / privacy / batching —, P&L, cash flow). `scripts/r80/`: seed ([TEST-R80] users) · apply-migration · call (the deployed fn as the TEST admin) · peek · report (Part C, read-only) · qa-db (52: RLS by role, privacy, deployed gates) · qa + cdp (live, pnl-sync mocked, writes blocked). `out/` git-ignored.

## בדיקת הזנות + /m hours amount (Repair 81, Oren 2026-12-19)

**Part A — "בדיקת הזנות":** quality checks on the expense documents Oren types into Paperless. **Paperless stays read-only** — the checks read the console's own copy (`paperless_expenses`) after every sync; fixes are made in Paperless by Oren.
- **Checks (`src/lib/entryChecks.ts`, pure, agorot, thresholds = named `EC_*` constants; `npm run test:entry-checks`, 70):** `amount_payment` (matched doc: Σ linked payments vs total > ₪1; unmatched doc: a NEAR open payment — Δ > ₪1 and ≤ max(₪10, 3%) (foreign: 3% only, and a foreign near-payment = FX noise → no finding), named within txn−doc −10..+20 days or a generic cheque/transfer description within −20..+45, one movement → one doc, closest first; e.g. rent קרסו 26018 ₪3,217 vs cheque ₪3,211) · `no_payment` (status no_payment, amount > 0, > 45 days; Oren's "מזומן"/"פרטי" decisions suppress it) · `vat` (origin by name: Hebrew → Israeli, Latin / FOREIGN_HEB_RE → foreign, unknown → currency; foreign VAT > 0 = **error** unless only a Latin name with exactly 18% → warning; Israeli: 18/118 ±₪1 ok, car/scooter/fuel/phone accounts 2/3 ok, municipal/insurance/licence accounts must be 0, gifts/refreshments 0 ok, VAT 0 elsewhere → warning) · `doc_type` (receipt → warning, **inactive: Paperless documents.search exposes no document type** — code path runs only when `doc_type` is present; suppliers with a Repair 72 series rule exempt) · `duplicate` (same supplier + same number or same total ≤ 7 days → error; same number, other amount → warning; unknown supplier never) · `account_supplier` (supplier in ≥ 2 accounts in 2026 → warning on the minority docs, suggests the most common) · `account_category` (matched payment category vs account, `CATEGORY_ACCOUNTS`, only clear mismatches) · `date` (future; > 60 days from the payment; previous tax year for a payment this year) · `private` (doc linked to / matching a movement Oren marked "פרטי" → error "הוצאה פרטית הוזנה כעסקית"). Docs from 2026-01-01 (`EC_FROM`). Matching = the SAME `reconcileExpenses` as the recon tab.
- **DB (`20261219_repair81_entry_checks.sql`):** `entry_checks` (one row per doc × check, unique; severity, message, fix, evidence jsonb, status open|dismissed|fixed, dismissed_reason/by/at, fix_reported_at/by, recheck_failed_at, first_seen/last_seen/closed_at, notified_at), `entry_check_runs` (trigger manual|sync|cron, counts), `entry_check_settings` (singleton: last digest week). RLS admin SELECT only; the browser may UPDATE only `status`, `dismissed_reason`, `fix_reported_at` (column grants) and the guard trigger `bhr_entry_checks_guard` allows only open → dismissed (reason required), dismissed → open, and "תוקן" on an open row — who/when are stamped server-side; "fixed" is set only by a run. Everything else = the service role.
- **Store plan (`planEntryChecks`):** new failing check → insert; still failing → refreshed (dismissed stays dismissed — "לא בעיה" is remembered per document + check; a "fixed" one that fails again reopens as new; reported-fixed but still failing → `recheck_failed_at`); open but now passing → `fixed`.
- **Edge fn `entry-checks`** (verify_jwt; handler.ts DI + generated lib expenseMatch/movementEvidence/entryChecks): `run` (admin; ≈ 2 s on real data, 60 s running-guard) · `status` · `digest` (preview only) · cron `tick` (header x-bhr-cron = R70_CRON_SECRET): runs when a Paperless sync finished after the last run or the last run is > 20 h old, then the weekly digest. pg_cron `r81-entry-checks-tick` `*/10 5-15 * * 0-4` (Vault r70_anon_key / r70_cron_secret).
- **Digest:** Sunday from 09:30 Asia/Jerusalem (DST-safe in code, before 17:00), once per week (week claimed before sending), ONE e-mail via Resend to oren@banani-hr.com only: "בדיקת הזנות — N חדשות[ (E שגיאות)]" with the open findings first seen in the last 7 days and not yet sent + link `/cashflow?tab=recon&rm=…&ec=1`; nothing new → no e-mail. **The 174 first-run findings were marked notified on 2026-12-19** (reported in the phase output instead of a 174-row mail); Oren decided (19/12) to keep them marked as sent — the digest carries only new findings.
- **UI:** `EntryChecksSection` in התאמת הוצאות between "הוצאה בפייפרלס בלי תשלום" and "מתועד": header "בדיקת הזנות · N שגיאות · M אזהרות" (+ last run, "בדוק שוב"), docs of the tab's month (`?rm=`), rows (date · supplier · doc no. · total · VAT · account [VAT/account under the supplier below 1280px] · chip + issue + "תקן בפייפרלס: …" · actions "תוקן בפייפרלס" (undo) / "לא בעיה" (dialog, reason ≤ 300)), filter by check, "סומנו 'לא בעיה'" list with "החזר". Collapsed when the month has no findings; a load error opens it ("לא נטען" in the header). `?ec=1` scrolls to it. After every successful "סנכרן מפייפרלס" the tab calls `run` (trigger sync). **P&L (Repair 78):** a cell whose documents have an OPEN ERROR shows a small red dot (`pnl-entry-error`) linking to the section (month of the newest such doc).
- **First run (2026-12-19, 313 docs 01–11/2026):** 7 errors · 167 warnings — סכום מול תשלום 5 · אין תשלום תואם 126 · מע"מ 9 · סוג מסמך 0 · כפילות 5 err + 4 warn · סעיף ספק 22 · סעיף קטגוריה 1 · תאריך 0 · פרטי 2 err.

**Part B — /m/hours amount:** under the month summary (סה"כ שעות · דיווחים) an admin-only line "סכום: ₪X (לפני מע"מ)" = Σ hours × the client's `hourly_rate` (`src/lib/hoursAmount.ts` `hoursByClient` — the dashboard row 7 "שעות שלא חויבו — לפי תעריף הלקוח" now uses the same function; parity on real data byte-identical); per-client line when ≥ 2 priced clients; "לא כולל N שעות של לקוח ללא תעריף"; no priced client → no money line. Recruiters / מנהלה: never (their client list has no rate; verified at 375/390/430).

**QA tooling:** `scripts/r81/` — bundle + data + first-run (read-only, `--all`; out/ git-ignored) · apply-migration · call (deployed fn as the test admin) · parity-picture (dashboard vs HEAD) · seed (users) + seed-data ([TEST-R81] clients, hours, one 05/2025 doc + findings) · qa + cdp (live, 110: RLS / column grants / guard / fn gates / cron, section at 1024 + 1440 incl. actions, filter, empty / loading / error, P&L dot, real "בדוק שוב" auto-close, /m 375/390/430 admin vs recruiter vs מנהלה).

## Never decide alone + real invoice requests (Repair 82, Oren 2026-12-19)

> ⚠️ **Business rule (Oren 19/12/2026): "אל תחליט לבד אף פעם".** A judgement about a movement — **פרטי** or **לא דורש חשבונית** — is applied by the console ONLY by a rule Oren approved: the two built-in rules he approved on 12/12/2026 (משיכות בעלים = העברה לחשבון הפרטי, משכורות), a category rule he approved with "אשר ככלל" (`recon_rule_approvals`), a merchant rule he made himself (priority ≥ 100 — "לאן הלך הכסף" assign, `OREN_RULE_PRIORITY`), "אשר והחל" series rules, "זה זה" aliases, and his per-row decisions. Anything else (the 87 seed category rules) is only a **suggestion**: "הצעה: …?" + אשר / לא / אשר ככלל on the row; the row counts as **missing** (never private, never not-required) and is kept OUT of automatic amount-only matching (it pairs only by alias/name). Never add an auto-status path that bypasses this.

**Part A (`expenseMatch.ts`):** step 1 records `proposal` (status, ruleKey, ruleLabel, why) instead of deciding when the rule is not approved (`autoApproved` / `categoryApproved`); decision `proposal_rejected` = Oren's "לא" (the proposal disappears). `unapprovedPrivate` + `PRIVATE_SUGGESTION` = the same rule for PnlTab and WhereMoneyWent (unapproved "פרטי" → "לא משויך" + suggestion badge in AssignDialog). Entry check #7 (private) fires only on charges Oren marked private; check "near payment" ignores proposal rows; duplicates = exact document numbers only. UI: chip `recon-proposal`, "לפי כלל שאישרת", section "כללים שאישרת" (`ApprovedRulesSection`: approvals, Oren merchant rules, series rules, aliases — date + "בטל כלל"). Data fix: "א. זגורי אביזרי תאורה" → merchant rule priority 100 → ציוד ורכישות (business), its 2 private findings dismissed "לא בעיה — עסקי (אורן 19/12/2026)". Audit (scripts/r82/audit.mjs): 170 judgements · ₪652,838.31 were applied without Oren in 2026; 32 · ₪321,246 remain (owner + payroll); 138 · ₪331,592.31 became proposals.

**Part B — "בקש חשבונית מהספק" = a real DRAFT in Oren's Outlook (never sent by the console):** `src/lib/supplierContact.ts` (pure, synced to invoice-mail-search; `npm run test:supplier-contact`): PORTALS (Apple, Microsoft, Google, LinkedIn, OpenAI, Anthropic, Wolt, IKEA, KSP, Meta, Amazon, bunny.net, Perplexity, Telegram, Canva, Zoom, Higgsfield, CalendarBridge, Airalo, Wix, monday.com → "הורד מהאזור האישי" + URL + steps), rankContacts (invoice sender 90 > Reply-To 80 > billing@ 70 > support@ 55; never no-reply; −10 older than 12 months), senderMatches (domain, or the supplier's FIRST name word — any word matched Migdal for "הראל-ביטוח"), site pages via plain fetch (Claude API has no credits; Paperless exposes no e-mail), request subject/body he (RTL) / en, batch table. Edge `invoice-mail-search` actions: `contacts` (≤40 keys, cached in `supplier_contacts` 30 days, manual addresses kept; `preview` writes nothing) · `draft_request` (≤30 groups; Graph `POST /me/messages` = Drafts; business name + עוסק מורשה from `invoice_mail_settings.business_name / business_tax_id` — DB only, never in git; 30 s per-supplier guard; portal refused without an address; logged in `invoice_requests`) · `delete_test_draft` (only a `[TEST-R82] ` draft to oren@). UI (`ReconRequests.tsx`): RequestDialog (rows of the supplier, source line "נמצא במייל מ-dd/MM/yyyy" / "מהאתר: …", editable address, lang, "חפש שוב", "צור טיוטה באאוטלוק" → "טיוטה מחכה באאוטלוק" + link; copy text kept), BatchRequestDialog ("הכן בקשות לכל החסרות (N ספקים)", freezes its rows on open), row chip "טיוטה מחכה באאוטלוק", flag "התבקשה חשבונית dd/MM".

**DB (`20261219_2_repair82_never_decide_alone.sql`):** `recon_rule_approvals` (kind owner_transfer | payroll | category_rule, rule_id, label, approved_by/at, revoked_at; admin RLS), `supplier_contacts` (supplier_key unique, channel, address/url/steps, source, source_detail/date, confidence, manual; admin SELECT, server writes), `invoice_requests` (admin SELECT, server writes), `invoice_mail_settings.business_name / business_tax_id`, decision `proposal_rejected`. Also fixed: the entry-checks run upsert now carries `dismissed_*` (Postgres checks CHECK constraints on the PROPOSED row of INSERT … ON CONFLICT — a dismissed finding broke every run).

**First run (19/12/2026, read-only on the mailbox, no drafts):** missing rows 10–11/2026 without a proposal: 169 rows · 102 suppliers → e-mail 11 · portal 16 · none 75 (mostly cafés/shops/bank transfers — "הוסף ידנית").

**QA tooling:** `scripts/r82/` — q / apply-migration / biz-id / audit (+ audit-load) / fix-zagouri / close-c / first-run / bundle / harness (real handler + real DB + MOCK Microsoft/web, 33) / call / logs / seed (users) + seed-data ([TEST-R82] 08/2025 rows + one TEST rule) / qa + cdp (live, 39) / qa-wm (12) / qa-db (RLS + gates + P&L, 24) / live (build stamp). out/ git-ignored.

## Recommended send date + "שכר" = final salary (Repair 83, Oren 2026-12-20)

> **Business rule (Oren 20/12/2026):** the payment that depends on the guarantee is sent **10 days before the guarantee ends**; the first payment of a split by the agreement. **The recommended date IS the planned `billing_date`** (לחיוב עכשיו / forecast / cash flow / dashboard follow it). See BHR-CONSOLE-MEMORY §9.21.

- **THE rule — `splitSendPlan({ split, splitIndex, workStartDate, warrantyEndDate, warrantyDays })` (`billingEvents.ts`)**, used by `generateServiceBillingEvents` (→ `reconcileFinalSalaryBillingEvents`, `buildDealEvents`, the dialog save + live preview, "צור אירועי חיוב", `recruiter-save-deal`). Guarantee-tied entry = `guaranteeTiedSplitIndex(split, warrantyDays)`: the LAST entry of a multi-entry split with days > 0 (the Repair 40 / D8 condition), or a **single-entry** agreement whose days === the client's `warranty_days` (no flag exists in the agreement model; live: ניוטון 100%/60, פמינה 70%/60). With a valid `warranty_end_date` ≥ start: `max(warranty_end − SEND_BEFORE_WARRANTY_END_DAYS (10), first payment date [start + split[0].days, multi-entry only], start)`; `clamped` when the floor won. Everything else: start + days (unchanged). Callers pass `warrantyDays` only for גיוס (like `warrantyEndDate`). **Supersedes Repair 40 / D8's "last split = warranty_end_date".**
- **Warranty end** — unchanged computation: the dialog effect sets `warranty_end_date = work_start_date + client.warranty_days` whenever the service type / custom fields / start date / client warranty days change (incl. on open); the ↻ button recomputes; a typed value is saved as typed but is recomputed on the next open (⚠ existing behaviour, verified live 2026-12-20, kept per the prompt — reported to Oren).
- **Never moved:** billed / paid / cancelled / Paperless-issued rows (the RPC only replaces pending/to_bill rows; reconcile skips locked indices). Advance = `entry_date` (unchanged). No SQL holds the rule → no migration.
- **Display (`src/lib/sendDate.ts`, pure):** `eventSendPlan(event, siblings, deal, split, warrantyDays, isGiyus)` maps a STORED event to its split entry (`eventSplitIndex`: index after an advance at #1 AND the description's "N%" must agree — manual rows / advance get none); texts `recommendedLabel`, `sendPlanTooltip`, `warrantyCountdown` ("נותרו N ימים" / "מסתיימת היום" / "הסתיימה לפני N ימים"), `warrantyConfirmLine`, `isWithinWarranty` (today < end).
  - TransactionDialog: `send-plan-{event_index}` next to each non-cancelled placement event (amber when clamped) — computed from the SAVED deal; `warranty-countdown` under תקופת אחריות מסתיימת (live state; hidden without a candidate / date).
  - BillingReports: un-invoiced גיוס placement events → `planned-send-tip` (title on the planned date) + `within-warranty-badge` "בתוך תקופת האחריות". The events select now embeds `work_start_date, warranty_end_date, clients(payment_split_json, warranty_days)`; no tooltip while the deal list is not loaded (it tells whether an advance holds #1).
  - Paperless issue dialog (`PaperlessEventActions` prop `sendPlan` → `PaperlessIssueDialog` prop `warrantyLine`): `paperless-warranty-line` "תום אחריות: dd/MM/yyyy (בעוד N ימים)" in the summary, issue mode, guarantee-tied events only.
- **Transactions "שכר" (col 3) — source changed (Oren):** `dealSalaryDisplay(t, isGiyus)` (`finance.ts`): גיוס → `custom_fields.final_salary`; else the expected salary (`t.salary` / `custom_fields.salary`) greyed with "(משוער)" (`salary-estimated`); else "—". Non-גיוס service deals unchanged (`t.salary`), hours "—". Sort key `salary` = the displayed value. Footer still does not sum שכר. Recruiters: `my_deals` already returns custom_fields → same cell.
- **Data (20/12/2026):** `scripts/r83/recompute.mjs` (dry by default, `--apply`, audit actor "Repair 83 · תאריך שליחה מומלץ (אורן 20/12/2026)") → **0 open גיוס events** in production (all 60: 47 paid · 12 billed · 1 cancelled — Oren issues the 30% and 70% invoices early) → nothing moved, cash flow identical. Reported, not changed: stored warranty ≠ start + days on 3 deals (אלדר שיווק 0e714285, קרייזי ליין ba128e16 + 99073bb2 — all events paid/billed); an hours deal (שיבומי f097ee5a) has warranty_end_date 22056-10-31 (typo, ignored by the rule); פמינה's agreement is a single 70% entry (sums to 70%). Filled deals without a final salary: `scripts/r83/missing-final.mjs`.
- **Tests / QA:** `npm run test:send-date` (48); test:advance-deal / test:no-candidate expectations moved to the −10 date. `scripts/r83/` — q, open-events.sql, embed-check, recompute, missing-final, seed (create|delete, [TEST-R83] users/clients/deals built by the engine), qa-db (9: DEPLOYED recruiter-save-deal v12 30/70 + single entry + warranty edit; real data unchanged), cdp (strict guard: no edge function, only the TEST save RPC), qa (57 live: 1440 + 1024, שכר + sort, dialog recommendations + countdown, clamp, single entry, issue confirm line, דוחות חיוב tooltip + badge, RTL, no h-scroll, save flow incl. forced 500 + delayed save + empty state); out/ git-ignored.

## רק מה שחסר + automatic mail search + every Paperless rejection (Repair 85, Oren 2026-12-21)

> **Rule kept (Oren 19/12/2026 "אל תחליט לבד אף פעם"):** the console searches and suggests; anything that sends an e-mail or changes a status is Oren's click or a rule he approved. **Nothing is forwarded automatically unless Oren switched on the per-supplier rule.**

- **A — "רק מה שחסר" / "הכל"** (switch next to the title, `recon-view-*`; default `missing`, saved per user in `recon_user_prefs`, RLS own row). Hidden in "רק מה שחסר" (`reconFocus.rowDone`): documented (incl. covered by a rule / series), not_required / private (= Oren's decision or an approved rule — a proposal is NOT done), forwarded to Paperless and **ingested**; Paperless docs that are resolved; settled entry-check findings (`EntryChecksSection focus`). Kept: missing, pending_source, suggestions, forwarded-not-yet-ingested, rejected, portal "הורדתי והעברתי" (open until Paperless has it), request drafted. Sections מתועד / לא דורש / פרטי are not rendered in focus mode (note + "הצג הכל"). Header `recon-focus-line` "מוצגים N מתוך M · הוסתרו K שטופלו" (M = the month's charges). Month picker "· N פתוחים" uses the same rule (ingested forwards are global); the card filter lists only cards with open rows.
- **B — automatic mailbox search** (`invoice-mail-search` action `auto_search` + cron tick): due on every sync (finance / Paperless finished after the last run), at least every 20 h Sun–Thu, and when the tab opens and the last full run is > 6 h old (one call per page load). Scope: missing charges whose −30/+60 window is open, or never searched and ≤ 12 months old; newest month first; recon loaded ONCE. **15 supplier groups per invocation** (`AUTO_GROUPS_PER_CALL`, measured 21/12/2026: all months in one call → "CPU Time exceeded"), status `partial` → the next tick resumes (groups searched in the last 20 h are skipped); a run the worker killed is closed `error/worker_stopped` and still counts as "resume". A tick does the inbox scan OR the search, never both. When a pass completes: new-mail scan (`hasattachment` since `last_mail_scan_at`, sender's base domain → a known supplier's open charge, `found_by='scan'`), then the auto-forward rule. Evidence stored per find: `match_reasons` (domain / supplier / amount / keyword / document / **exact_amount** = ±₪1 with agorot), `found_by` manual|auto|scan; row line `recon-mail-evidence` "מאת · תאריך · קובץ · סכום תואם · נמצא אוטומטית". Forwarding stays one click.
- **Per-supplier rule "העבר אוטומטית חשבוניות מ-<ספק>"** (`recon-af-enable` → explanation → "הפעל"): `recon_rule_approvals` kind `auto_forward`, `supplier_key` = merchant_norm (one active per supplier, CHECK supplier iff auto_forward), listed in "כללים שאישרת" as "העברה אוטומטית לפייפרלס" with "בטל כלל". Default OFF for every supplier. Only `autoForwardCheck` ok (domain|supplier + exact_amount + doc_kind document + a PDF, no prior forward) → forwarded to `settings.paperless_inbox` only, `invoice_forwards.auto=true` (created_by null), ≤ 10 per run; the Sunday entry-checks digest lists the week's automatic forwards (`digestMail(lines, link, autoForwards)`; sent even with no new findings) and stamps `digest_at`.
- **C — every Paperless answer** (`inbox_scan`, cron every 30 min / tab open, 5-minute guard; READ-ONLY): every `notifications@paperless.tax` message (14 days, dedup by `notification_id`) → `paperless_inbox_events` (result ingested / no_document / duplicate / other, files, original sender from "כתובת הדואל ממנה נשלחה ההודעה היא:", link; linked to the forward + charge when it answers a console forward). no_document → the original found (sender / file names / time ≤ 3 days before) → `chooseFix`: **forward_file** (a real PDF or big image Paperless skipped), **open_link** (invoice link on the sender's domain), **ask_pdf** (inline images / nothing), not_found. Card `recon-rejects` "פייפרלס — נדחו לאחרונה: N" (30 days, open only): "העבר רק את הקובץ" (`inbox_fix` forward_file: a NEW message with that one file, ≤ 3 MB, only to the Paperless inbox, Sent Items kept), "פתח את הקישור להורדה", "בקש PDF מהספק" (`inbox_fix` ask_pdf: a reply DRAFT via createReply — never sent), "טופל" / "לא רלוונטי" (`inbox_done`); 30-second guard; duplicate → "כבר בפייפרלס" (the ±₪5 / ±60 d suggestion stays on the row, Repair 73); "נקלט לא טוב" → link to בדיקת הזנות.
- **D — portals:** row line `recon-portal-line` (portal from `supplier_contacts` channel portal, else `PORTALS`) + "הורדתי והעברתי" (decision `portal_downloaded`, flag "הורד מהאזור האישי והועבר — ממתין לקליטה בפייפרלס"; the row closes when the charge is matched). Card `recon-portals` "פורטלים — N חשבוניות להורדה" (all months, per supplier: date · amount · card last 4) + CSV (BOM). No password stored, no server login.
- **Tests / QA:** `npm run test:recon-focus` (42), `npm run test:mail-automation` (59), test:entry-checks +4 (90), test:invoice-mail window +60 (83). `scripts/r85/` — q, apply-migration, seed (create|delete users), harness (real handler + real DB + MOCK Microsoft, `deps.autoScope` = TEST charges only; 42), qa-deployed (12 gates), cpu (local CPU probe, writes swallowed), seed-data (06/2025 synthetic, create|delete), qa + cdp (live, guard scripts every invoice-mail-search call; 58 at 1440 + 1024, error state, recruiter), first-run (read-only report).
- **85b — logins only by invite (Oren approved 21/12/2026):** public sign-up is OFF (Auth `disable_signup=true`, Management API); `handle_new_user` (migration `20261221_2_repair85b_no_open_signup.sql`) never reads a role/status from the sign-up metadata — every new auth user starts `recruiter` + `inactive`, and **`invite-user` (v18) upserts the given role + `status: 'active'`** (any new user-creation path MUST set both itself, like the r-seeds do). Admin invites (`generateLink` type invite) still work with sign-up off. The two strangers who used the open sign-up (11/12/2026, never confirmed, no session) are deactivated + banned (`scripts/r85/deactivate-strangers.mjs`). Live check `scripts/r85/signup-live.mjs` (7: sign-up and OTP from the live bundle's key → 422 signup_disabled, no user created); `invite-check.mjs`; `user-logs.mjs` (platform logs keep ~1 day).
- **85b, same day (Oren):** the two strangers were then **hard-deleted** (auth + profile; `scripts/r85/delete-strangers.mjs` re-scans all 522 uuid/text/jsonb columns of public + storage first and refuses if any row is owned; audit logs untouched, `audit_log` has no FK to profiles). **`team_members` is login-only** (`20261221_3_repair85b_team_members_no_anon.sql`: dropped policy "Anon can read team_members" + `revoke all … from anon`; nothing logged-out reads it — checked src, edge functions, pg_proc, views). Logged-out REST → 401; logged-in staff still read it (`team-lock-check.mjs`, 7/0).

## בדוק מה חדש בפייפרלס — an active, visible Paperless check (Repair 86, Oren 2026-12-26)

Why: a document uploaded straight into Paperless triggers nothing in the console, and the old tiny "סנכרן מפייפרלס" answered only with a count.

- **Rules:** one click = ONE read-only Paperless call; no polling, no retry, no cron. Nothing is approved, matched or sent by it (Repair 82 stays). Admin + desktop only (route).
- **Button** (`PaperlessCheckButton`, /cashflow header, all four tabs): `paperless-check-btn`, "עודכן לאחרונה …" (last OK run) / "טרם סונכרן", "בודק בפייפרלס…". `recon-sync-btn`, its line and message stay where they were.
- **One implementation** — `usePaperlessCheck()`: the state lives at module level, so header, recon tab and `onIngested` share busy + last result (also across navigation). A click (either button) opens the dialog; `run('auto')` never does. After a run: recon queries invalidated → `runEntryChecks('sync')` → mail `feedback`, as before.
- **7-minute wait:** from the latest `started_at` of ANY run in `paperless_expense_syncs` and `pnl_syncs` kind income (one key). Buttons disabled + "אפשר לבדוק שוב בעוד N דק׳", counts down and re-enables itself; re-read from the DB at click time, so another tab cannot cause a second call. It also applies to the automatic sync (before: expense syncs only). The server and the cron path are unchanged. Not counted: paperless-clients / -invoice / -receipt calls → iCode 5 gets "פייפרלס עמוסה כרגע. אפשר לנסות שוב בעוד כ-7 דקות".
- **Edge `paperless-expenses` (v5):** the `sync` answer gained `new_documents` (`planExpenseSync().newDocuments`: not stored before the run, newest first, ≤ 100; a restored document is not new). `inserted` = the true total. Not stored on the run row.
- **Dialog** (`paperless-check-result`): תאריך · ספק · מספר מסמך · סכום (כולל מע״מ) · מצב. "מצב" = `docOutcome` on the matcher's own result (`useReconResult`, shared with the tab); "מחשב…" until documents + syncs were re-read after the run. Deleted documents get a line; nothing new / errors use the same dialog.
- **Row click** → `?tab=recon&rm=` (payment month, else document month) + `row=<movement>` or `doc=<paperless_expenses.id>` (highlight). A matched charge adds `show=all`: "הכל" for this visit only (never saved; touching the switch or the tabs drops it) and its section starts open.
- **Real check 2026-12-26 20:42 (Israel):** previous OK sync 21/12/2026 21:44 → 321 documents returned, **0 new**, 0 removed. ⚠ **OPEN:** the API may not return documents that were uploaded but not yet processed: compare with one specific invoice from Oren. Cause not known — do not state it as a fact in the UI.
- **Tests / QA:** `npm run test:paperless-check` (31). `scripts/r86/` — qa-sync (real handler, MOCK Paperless; 10) · seed / seed-data (01–02/2025, before the sync window) · cdp (NO edge function reachable; `r86_clock` fakes the last call) · qa (live 72: 1440 + 1024, timing, roles, phone; `R86_BASE` for a local preview; `node qa.mjs a1440` = one part) · parity (before / after / diff of all four tabs) · real-sync (ONE real call, refuses < 7.5 min).

## Supplier contact search (Repair 87, Oren 2026-12-26)

Why: "בקשת חשבונית מהספק" said "לא מצאתי כתובת" for תמי 4 although Oren had written with support@strauss-water.com. Causes (proved on 40cab10): the number was dropped from the name, 24 months only, a no-reply mail taught nothing (its domain was not used), quotes were deleted from the Graph query, and a `none` row (saved with source 'manual') was reused forever.

- **Unchanged rules:** the console only prepares a draft; the mailbox is GET-only; a typed address (`isManualContact` = source manual AND channel email) always wins, also over "חפש שוב"; a no-reply is never a recipient; no guessed address.
- **Order (`resolveContacts`):** saved → portal list → mail pass 1 (every way to write the name, 24 months, `NOT from:banani-hr.com`) → pass 2 when nothing usable (from / to every learned domain + the name as a sender, no date limit) → site (≤ 5 pages, same site, https, links found on the home page) → web → none.
- **Who is the supplier (`senderMatches`):** whole words; a name with a number needs the number ("תמי 4" ≠ תמיר / תמי כהן); a generic first word (`GENERIC_FIRST`: בית, הום, עיריית …) needs a second word; only the first word of a longer name counts with a role mailbox / newsletter / invoice subject — a no-reply is NOT a sign (recruiting systems send in the candidate's name).
- **Ranking (`rankContacts`):** two-way 100 (it answered, or Oren wrote TO it; a forwarded mail is not a talk) · invoice sender 90 · Reply-To 80 · billing@ 70 · support@ 55 · other 40; −10 over 12 months. Never above 30: automatic sender (labelled), a private person silent for 24 months, a private person at a company that is also OUR client (`clients.email` domains; labelled — פז, עיריית תל אביב). Mails about what BHR sells (candidate / job / workshop) are ignored, except for a job board. Invoicing platforms and `@mail.paperless.tax` (Oren's own inbox) are never offered.
- **Web (`index.ts` webSearch):** one Messages API call per supplier (`SUPPLIER_WEB_MODEL`, default claude-opus-5-6, web_search max 3 searches), ≤ 10 suppliers per click; sends ONLY the name (`webName`: no digit runs, nothing for a transfer / cheque / Bit) + domain. The answer is a pointer: the server opens `page_url` and accepts only that exact address on it. No credit → silent, retried after 6 h or on "חפש שוב". ⚠ **OPEN (verified 2026-12-26): the Anthropic account has no credit, so this step finds nothing yet; its real answers are untested (mock only).**
- **Saved row:** `candidates` (≤ 3), `checked` {mail, site, web, web_off, domains, next}. Reuse (`contactFresh`): typed always · found 30 days · none 1 day · unfinished (`next`) or pre-87 (`checked` null) never. A mailbox failure never saves a none.
- **API:** `stage` 'mail' | 'site' | 'web' = one supplier, one stage (the dialog shows only what runs; `checked.next` = what is left); without it all stages, 8 suppliers per call → `remaining`, the batch dialog asks again. `web_budget` = web searches left in the click. Edge CPU max 883 ms (limit ≈ 2,000).
- **UI (`ReconRequests.tsx`):** candidates as radio rows with source + date, amber notes (old address, automatic, client's contact), "לספק הזה יש אזור אישי" / contact page link, `notFoundText` (only what was searched), "חפש שוב" also for none; the batch has the same texts + "או: …" candidates.
- **Real run (preview, 157 suppliers / 366 charges):** e-mail 17 → 31 (7 of them automatic senders only), portal 21 → 22, none 119 → 104; charges with an address or a portal 90 → 150. 75 old none rows deleted once (backup in out/). ⚠ Read the list, not the count: the first run "found" 34 with a guitar shop for "בית הרכב".
- **QA tooling:** `scripts/r87/` — causes · harness (real handler + DB, MOCK mail / web / Claude; 42) · qa (live UI 62 at 1440 + 1024; `R87_BASE` for a local preview) · qa-deployed (8) · run before|after + report (read-only real run) · clear-none · cpu-logs · live (real תמי 4 opening) · seed / seed-data ([TEST-R87], 09/2025).

## Billing Events — Business Logic

### Collection model — confirmed by Oren 2026-10-03 (Repair 17)

Oren's own description of the real process: *"אני שולח חשבונות עסקה ללקוחות
כדרישת תשלום. הם נשלחים ממערכת הנהח"ש ומתועדים כאן כחשבון עסקה עם תאריך —
זה המועד שבו נשלח החשבון אל הלקוח כדרישת תשלום. לכל לקוח יש תנאי תשלום
(שוטף, שוטף + 30 וכד). תאריך פרעון נגזר ממועד החיוב ותנאי התשלום. כשלקוח
משלם, יוצאת חשבונית מס קבלה שמתועדת במערכת עם מספר ותאריך — זה מועד תשלום
בפועל."*

**Field model — current (Repair 19, 2026-10-06, Part B).** Two documents,
each a number **and** date set/cleared together, plus one derived date, plus
one internal-only system field with no UI slot in TransactionDialog:

| Column | Hebrew label (current) | Hebrew label (before Repair 19) | Meaning | Set by |
|---|---|---|---|---|
| `billing_date` | *(no UI label — internal only)* | תאריך חיוב מתוכנן | the system's internal PLAN — when the generator expects to invoice (end of hours month; last הדרכה execution date; `work_start_date` + split days; `entry_date` for the advance). Still drives the pending→to_bill transition, BillingReports' own תאריך חיוב מתוכנן column, and every "not yet invoiced" worklist — just no longer shown or editable inside TransactionDialog's billing-event block | generators only, never the real invoice date |
| `invoice_number` + `invoice_date` | **מספר חשבון עסקה** + **תאריך הפקה** | מספר חשבון עסקה + תאריך חיוב | the REAL חשבון עסקה — when the invoice was actually issued | user, via TransactionDialog / BillingReports |
| `due_date` | **תאריך תשלום צפוי** | תאריך פירעון | expected payment date, derived from `invoice_date` ONLY (Part B3.1 — no `billing_date` fallback: before a חשבון עסקה is issued there is no expected payment date, full stop) + the client's payment-term shape (see "Payment terms" below) — **DB-trigger-maintained** | trigger (`bhr_billing_events_set_due_date`); can be manually overridden (`due_date_is_manual`) |
| `receipt_number` + `payment_date` | **מספר חשבונית מס קבלה** + **תאריך תשלום** | מספר חשבונית מס קבלה + תאריך תשלום בפועל | the REAL חשבונית מס קבלה — when money actually arrived | user |

Before Repair 19, `due_date` fell back to `billing_date` when no invoice
existed yet, so almost every open event carried a provisional expected date.
That fallback is gone: a not-yet-invoiced event now has **no** expected
payment date at all (NULL `due_date`) — this is the normal, common
lifecycle stage (טרם חויב), not an error, and every surface that shows
`due_date` has an explicit state for it (see `DueDateCell`'s `hasBasis`
prop, and TransactionDialog's `notYetInvoiced` state) distinct from the
Repair 18 "terms missing" state.

**Document-pairing rule (§3.3):** a document's number and date are always
set and cleared together — entering `invoice_number`/`receipt_number` with
no existing date defaults that date to today (still editable after);
clearing the number also clears the date. `payment_date` is never editable
on a row with no `receipt_number`. The ONLY place that applies this rule
and computes `status` is `buildBillingEventPatch()` in
`src/lib/billingEvents.ts` — every save site (TransactionDialog's
`BillingEventRow`, BillingReports' `BillingEventDashRow`) must call it,
never set `status` or a paired date/number by hand.

**Status** (`computeEventStatus`, unchanged table, now the only writer):

| Stored value | Condition | UI bucket |
|---|---|---|
| `cancelled` | set manually; nothing overrides it | מבוטל |
| `paid` | `receipt_number` present | שולם |
| `billed` | `invoice_number` present, no receipt | ממתין לתשלום |
| `to_bill` | no invoice, transaction approved, `billing_date <= today` | טרם חויב (לחיוב עכשיו) |
| `pending` | no invoice, and (not approved OR `billing_date > today`) | טרם חויב |

⚠️ `computeEventStatus`'s `status === 'billed'` branch is a deliberate
one-way lock for ITS OTHER caller (event regeneration on save, which must
never downgrade an already-billed/paid row it has no fresh invoice_number
for) — `buildBillingEventPatch` resets to a neutral baseline before calling
it (except `cancelled`, kept sticky) specifically so that clearing an
invoice number on a billed row correctly demotes it, instead of staying
"billed" forever. Caught live during Repair 17 QA — if you ever touch
either function again, re-verify this interaction.

- `payment_date` must only ever be non-null on `paid` rows — before
  2026-09-13 it was overloaded to mean both expected and actual payment
  date (see Feature: Expected Payment Date below for why they were split);
  Repair 17 (2026-10-03) found and cleared 3 more leftover rows the
  due_date migration had backfilled `due_date` from but never cleared.
- **Dropped (2026-10-03, Repair 17; re-verified gone from the live schema
  2026-10-06):** `transactions.invoice_sent_date`, `payment_due_date`,
  `invoice_number_transaction`, `invoice_number_receipt` — zero references
  then, confirmed zero references and zero columns now.
- **Dropped (2026-10-06, Repair 19):** `transactions.billing_percent` — 0
  non-null rows anywhere, 0 functional code references (only the TS type
  declaration and a comment explicitly saying it wasn't used); this had
  been "noted as dead" since Batch 8 Phase 3 (2026-08-23) without ever
  being finished. `transactions.invoice_number` (singular, legacy) remains
  dead but undropped — a separate, still-open decision.

### Invoice sent to the client — "נשלח ללקוח" (Repair 36, 2026-10-19)

A חשבון עסקה is issued in the accounting system and must then be SENT to the client; the console records whether that happened.
- **Columns:** `invoice_sent` (only a user sets it), `invoice_send_date` (תאריך שליחה ללקוח), `invoice_send_date_is_manual`.
- **Send-date rule:** automatic = תאריך הפקה (`invoice_date`); a manual value survives a change of invoice_date (same pattern as `due_date_is_manual`); "↩" / `is_manual = false` hands it back to the trigger. **Trigger** `bhr_billing_events_set_send_date` (BEFORE INSERT/UPDATE, not SECURITY DEFINER — reads no other table): no invoice number → send date null, manual false, sent false; else if not manual → send date = invoice_date. It never sets `invoice_sent` to true.
- **Single writer:** `buildBillingEventPatch` mirrors the trigger (clearing the number clears all three; a hand-typed send date ≠ invoice_date sets manual).
- **`isUnsentInvoiceDue(event, today)`** (`billingEvents.ts`) = invoice number ∧ not sent ∧ status not paid/cancelled ∧ send date ≤ today (Asia/Jerusalem). ONE predicate for the BillingReports toggle, the red dot (strictly < today) and the popup.
- **UI:** TransactionDialog חשבון עסקה block — "תאריך שליחה ללקוח" with (מחושב)/(ידני) + ↩ and a "נשלח ללקוח" checkbox, disabled with the hint "יוזן לאחר הפקת חשבון עסקה" until a number exists (this block never renders for a recruiter). BillingReports column + toggle (see the file map). **Popup** `UnsentInvoicesDialog`: title "חשבונות עסקה שטרם נשלחו ללקוחות", subtitle "{n} חשבונות · ₪{total}", table (☐ · לקוח · תיאור · מספר חשבון עסקה · סכום · תאריך שליחה — red when past, oldest first), actions "סמן כנשלחו" (one update per selected row through the patch builder → one audit entry per row), "פתח בדוחות חיוב" (→ `/billing-reports?unsent=1`), "סגור". Shown on every FULL load (module flag, not localStorage → a reload or a new tab shows it again, in-app navigation does not), only for admin + administration, never on `/m` or for a recruiter, nothing when the list is empty; a failed load is logged and ignored.
- **Recruiters** never see these fields: `billing_events` has no recruiter RLS policy (verified 2026-10-19: REST read → [], PATCH → 0 rows), `my_deals` returns an explicit column list without them.
- **Popup width rule (Repair 37, 2026-10-19):** `UnsentInvoicesDialog` is `w-[min(1100px,calc(100vw-4rem))] sm:max-w-[min(1100px,calc(100vw-4rem))]` (tailwind-merge overrides the base `sm:max-w-sm` — verified by computed max-width; `components/ui/dialog.tsx` is untouched). Fixed table layout: ☐ 40px · לקוח 224px (≤ 2 lines) · תיאור flexible, wraps · מספר חשבון עסקה 120px · סכום 110px · תאריך שליחה 110px, right-aligned wrapping headers. The wrapper (`max-h-[70vh] overflow-y-auto`, table container forced `overflow-visible`) is the scroll container, so the header row is sticky while title, subtitle and buttons stay visible.
- Edge-function copies (`supabase/functions/*/lib`) were NOT regenerated for Repair 36: the changes are a type, the unused predicate and patch rules, so deployed behaviour is identical; the next `sync:edge` will pick them up.

### Payment terms — two date shapes (Repair 19, 2026-10-06)

`payment_terms` on the client resolves to exactly one of two shapes, never
both — `bhr_payment_term_spec()` (SQL) / `parsePaymentTermSpec()` (TS, in
`src/lib/billingEvents.ts`) is the one parser for both:

| Shape | Vocabulary | Formula |
|---|---|---|
| `'eom'` | `שוטף` (0 days); `שוטף+30`, `שוטף + 30`, `שוטף30`, `שוטף 30`, `שוטף+30 יום` (30 days); a bare integer e.g. `30`, `45`, `60`, or `30 יום` (that many days) | end of the invoice_date's calendar month, + N calendar days |
| `'business'` | `מיידי`, `מידי`, `לתשלום מיידי`, `תשלום מיידי` (always 5 days) | invoice_date + N **business days**, Sunday–Thursday (Israeli work week) |

All vocabulary matching strips whitespace first, so `שוטף + 30` and
`שוטף30` are the same input. Anything else (e.g. a client's terms field
containing free text that matches none of the above) → shape `NULL` → no
usable terms → `due_date` stays NULL, never a guess (Repair 18's rule,
unchanged — this is the `bhr_payment_term_days_strict(...)  IS NULL` / shape
`IS NULL` audit condition).

**Oren, 2026-10-06, on `מיידי`:** *"לתשלום מיידי אומר שהתשלום יתקבל בתוך 5
ימי עסקים."* Worked example that must hold: invoice_date Wed 2026-10-07 → +5
business days (Thu 8th, Sun 11th, Mon 12th, Tue 13th, Wed 14th) → due
**2026-10-14**.

**Israeli holidays ARE handled since Repair 32 (2026-10-19)** — the "holidays NOT handled" limitation of Repair 19 is gone. A *business day* = a **workday**: Sunday–Thursday AND not in `il_non_working_days` (see "Working days" below). `bhr_add_business_days()` / `addBusinessDays()` are a matched pair over that one calendar.

**`'eom'` example:** invoice_date = 11 May 2026, terms = שוטף+30 → 31 May + 30 = **30 June 2026** (unchanged since Repair 17/18).

Key functions in `src/lib/billingEvents.ts` (client-side PREVIEW only, shown live in TransactionDialog before a row is saved — `bhr_calc_due_date`/`bhr_payment_term_spec` in Postgres are the authoritative implementation that actually persists `due_date`; keep both in lockstep, same matched-pair discipline as Repair 18):
- `parsePaymentTermSpec(terms)` → `{ shape: 'eom' | 'business', days: number } | null`
- `calculateTaxInvoiceDate(invoiceDate, spec)` → applies whichever formula `spec.shape` selects
- `addBusinessDays(iso, days)` → the `'business'` shape's primitive

`bhr_payment_term_days_strict(terms)` (SQL) still exists as a days-only
convenience wrapper for ad-hoc audits (`IS NULL` = unrecognised terms) — it
drops the shape, so never use it for actual date math.

### Status flow

```
pending → to_bill → billed → paid
                  ↘ cancelled
```
- `pending`: created, billing_date in future (or transaction not approved)
- `to_bill`: billing_date ≤ today AND transaction is approved (automatic)
- `billed`: `invoice_number` has been entered
- `paid`: `receipt_number` has been entered
- `cancelled`: manual, or triggered by `work_end_date` being set

### Generation

**Service transactions** — events generated by `generateServiceBillingEvents()`:
- Uses `client.payment_split_json` to split commission across multiple events
- First event deducts `advance_applied` from amount
- `billing_date` = `work_start_date` + `split.days` — **except (Repair 40 / D8, גיוס only):** when the deal has `warranty_end_date`, the client's split has more than one entry and the LAST entry's `days > 0`, the last split event's `billing_date` = `warranty_end_date` (end of the guarantee period). **→ Repair 83 (2026-12-20): now `warranty_end_date − 10 days` (≥ first payment / start) and single-entry agreements with days = warranty_days too — see "Recommended send date (Repair 83)".** Editing `warranty_end_date` moves it on the next save only while it has no invoice/receipt and is not cancelled (billed/paid/cancelled rows occupy their index and are never regenerated). Single-entry splits, `days = 0` last entries and deals without a warranty date are unchanged.

**Advance (מקדמה) — since Batch 8 Phase 3.** The advance is a PART OF THE
COMMISSION, never a percentage of gross salary: `resolveAdvanceAmount()`
computes `totalCommission = salary × commissionPercent/100` first, then
applies the fixed/percent advance to that (capped at the total commission
either way). For גיוס specifically, the advance is generated **instantly**
from `entry_date` (תאריך פתיחה) the moment the client has an advance
configured — it does not wait for `work_start_date` like the split events
do. `generateServiceBillingEvents()`'s `workStartDate` param is
`string | null`: when `null` (no work-start date yet), only the advance
event is emitted (event_index 1, `billing_date = advanceBillingDate ??
workStartDate`) and split generation is skipped entirely. Once a
work-start date is added, the next save takes the **full regeneration
path** (not the reconcile-final-salary path) so the advance is re-emitted
at index 1 alongside the newly-computable splits at 2+ — the RPC's
delete-then-insert of pending/to_bill rows means this never produces a
duplicate index-1 row.

**Time-period (hours billing) transactions — rule fixed by Repair 15 (2026-10-03).**
Single event generated by `generateTimePeriodBillingEvent()`, wired into
`TransactionDialog.handleSave` as its own `canGenerateTimePeriod` track (same
carry-forward-manual-survivors / locked-event-warning pattern as הדרכה) AND
into `MyHoursView`'s `hoursBillingMut` (the "הפק חיוב שעות" button — see
below, both paths now call the same generator):
- `amount` = `hours_total × hourly_rate_used`
- `billing_date` = **the last calendar day of the month the report covers**
  (end of `periodEnd`, falling back to `periodStart`, then today) — Oren,
  2026-10-03: *"בהפקת דוח שעות, תאריך החיוב הוא היום האחרון של החודש שעבורו
  הופק הדו"ח. תנאי התשלום הם בהתאם לתנאי התשלום של הלקוח."* Payment terms
  are applied **only** by the `due_date` trigger on top of this — never
  baked into `billing_date` itself (the old code did `addDays(today,
  termDays)`, which double-counted the client's שוטף+X on top of the
  trigger's own שוטף+X). Same shape as the הדרכה rule (billed once
  delivered, `billing_date` = last execution date).

**הדרכה transactions — since Batch 8 Phase 5.** A single event generated by
`generateHadrachaBillingEvent()`, wired into `handleSave` as its own
`canGenerateHadracha` track (mutually exclusive with the גיוס advance/split
tracks — different service types can never both be true). `amount` reuses
the same live total the dialog already displays (`custom.price × number of
execution dates + travel`) — never recomputed separately, so the billed
amount can't drift from what's on screen. `billing_date` = the latest valid
`custom_fields.execution_dates[].date` (validated `^\d{4}-\d{2}-\d{2}$` —
malformed strings are ignored, not trusted), falling back to `entry_date`
when there are none yet. Returns no event at all when the computed amount
is ≤ 0 (an empty/half-filled form never creates a ₪0 row). Regenerates on
every save like the גיוס tracks; a manually-added event (`+ הוסף אירוע`,
always at `event_index` ≥ 2) that hasn't progressed past `pending`/`to_bill`
is carried forward unchanged into the same save's `p_events` so the RPC's
delete-then-insert doesn't wipe it — the RPC deletes by **status**, not by
index, so anything not explicitly re-included in `p_events` is lost. An
already-`billed`/`paid` event is left untouched by the RPC's occupied-index
skip; if the recomputed amount would have differed, `handleSave` shows a
Hebrew warning instead of silently diverging.

### Approval gate
- Transactions with `needs_approval = true` and no `approved_at` are greyed out (opacity-50)
- Billing events for unapproved transactions stay `pending` regardless of billing_date
- Approved = `approved_at IS NOT NULL`

### Management permissions

Billing-event *management* — the "+ הוסף אירוע" manual-add button in
`TransactionDialog.tsx` — is available to **admin and administration**
(`canManageBillingEvents`, since Batch 8 Phase 5). Inline row edits
(`saveField`/`handleDelete` on `BillingEventRow`) were already ungated in
the UI and are RLS-governed regardless. `billing_events` RLS
(`administration_billing_events_all`, `20260509_phase2_transactions.sql`)
has always permitted `administration` full read/write — the button gate
was frontend-only (`isAdmin`) until Phase 5; no migration was ever needed.
Recruiters are excluded from management (their `billing_events` policy is
SELECT-only via `recruiter_billing_events_read` — DROPPED in Repair 31 (2026-10-19): recruiters now have NO access to billing_events) — exposing the button to
them would only produce a confusing RLS failure.

### Persistence: atomic save RPC (since 2026-07-13, see Phase History)

Neither `TransactionDialog.handleSave` nor `MyHoursView`'s `hoursBillingMut`
(the "הפק חיוב שעות" button) writes `transactions`/`billing_events` directly —
**every transaction write in the app goes through this one RPC**, no
exceptions. Each computes the billing-events draft(s) client-side (unchanged —
`generateServiceBillingEvents`/`reconcileFinalSalaryBillingEvents`/
`generateTimePeriodBillingEvent` above) and sends them, alongside the
transaction payload, to a single RPC: `supabase.rpc('save_transaction_with_events',
{ p_mode, p_id, p_payload, p_events, p_flip_to_bill, p_work_end_date })`
(migration `20260712_atomic_save_transaction.sql`, extended by
`20261003_hours_billing_rpc.sql`).
The RPC is `SECURITY DEFINER` and re-implements the `transactions_full_access` authorization
rule itself (admin/administration, or `service_lead` matches the caller) — it must be updated
in lockstep with that RLS policy if the policy ever changes. It performs the transaction
insert/update, the billing-events upsert (mirrors `upsertBillingEvents()` — deletes only
pending/to_bill rows, never billed/paid/cancelled), the past-due pending→to_bill flip, and the
work-end-date cancel-future step all in one DB transaction, so a stall or error partway through
can never leave an orphan transaction row without its billing events.

⚠️ **Any NEW column added to `transactions` or `billing_events` must be added
to the RPC's explicit column list in the SAME change** (both the `update`
`case when p_payload ? '...'` branch and the `insert` values list) — it will
otherwise be silently dropped on every save, not written, with no error.
This has now happened **twice**: `period_start`/`period_end`/`hours_total`/
`hourly_rate_used` were added to `transactions` in `20260422_refinements_batch3.sql`
but never added to the RPC until `20261003_hours_billing_rpc.sql` (Repair 15,
2026-10-03) — every hours transaction saved through the dialog silently lost
them for over two months. Treat this as a standing checklist item whenever a
column is added to either table. (Repair 36, 2026-10-19: `invoice_sent`, `invoice_send_date`, `invoice_send_date_is_manual` were added to the INSERT list in the same change; the RPC never UPDATEs existing events, so billed/paid rows keep their sending state — proven by two saves with identical event rows.)

**Repair 40 exception — the three placement columns are deliberately NOT in this RPC's UPDATE/INSERT lists** (`placement_status`, `placement_status_date`, `placement_original_net`). They change only through `set_placement_status()`; a dialog save can never overwrite them (key-presence semantics leave them untouched) and trigger `trg_transactions_guard_placement` rejects any other writer (`placement_status_rpc_only`). Do NOT "fix" this by adding them. Consequently TransactionDialog's save, `buildDealEvents` and `recruiter-save-deal` skip net/commission recomputation and event generation for a `not_completed` deal (carrying the open events forward, because this RPC deletes every pending/to_bill row missing from `p_events`).

---

## Money terminology (Repair 21, 2026-10-17)

Labels only — no column was renamed. **Every money number comes from `src/lib/finance.ts`** (integer-agorot arithmetic, one rounding point); never add a per-page reducer.

| UI term | Meaning | Source |
|---|---|---|
| **סכום חשבונית** (never "סכום נטו") | billed to the client, before VAT. **Deal-level, in the Transactions table (Repair 40): only what has actually been invoiced** — Σ amount of non-cancelled events carrying a document (`txInvoicedAgorot`); the contracted value is הכנסה / `net_invoice_amount`. Other surfaces (dialog, BillingReports, dashboards, reports, Excel) still label `net_invoice_amount` "סכום חשבונית" — deliberately not changed in Repair 40 (see Phase History) | `billing_events.amount` (invoiced) / `transactions.net_invoice_amount` (contracted) |
| **עמלת ספק** | the sub-supplier's share | `transactions.supplier_percent`, `billing_events.supplier_amount` |
| **הכנסה** | סכום חשבונית − עמלת ספק | computed (`txIncome` / `eventIncome`), no column |
| **תקבולים** | money actually received = סכום חשבונית of paid events, by `payment_date` | `billing_events` where `status='paid'` |

The bonus engine's base (`amount − supplier_amount`) is הכנסה; its numbers are unchanged, approved-only rule stays in `bonus.ts`. Client-facing documents (billing-report export, hours report, דוח חיוב ללקוח) must never show עמלת ספק or הכנסה. AdminDashboard: monthly chart = הכנסה of paid events (12 Jerusalem months, string month keys); lead widget = הכנסה by lead, current calendar year, all paid events; KPI תקבולים החודש/YTD = סכום חשבונית of paid events.

---

### Admin dashboard KPIs — "מתחילת השנה" (Repair 22, 2026-10-17)

Period = current calendar year in Asia/Jerusalem. Helpers in `finance.ts`: `yearBounds`, `collectionRate`, `contractedInYear`, `groupPaidEvents`.
- **סכום חשבוניות בחוזים** = Σ `txInvoiceAmount` of deals whose `dealDate` is in the year (sub: deal count).
- **עמלות ספקים** = Σ `eventSupplierAmount` of paid events by `payment_date` YTD (sub: contracted Σ `txSupplierAmount`).
- **הכנסה** = Σ `eventIncome` of paid events YTD (sub: contracted Σ `txIncome`). Identity: תקבולים YTD − עמלות ספקים = הכנסה.
- **אחוז גבייה** = paid סכום חשבונית ÷ invoiced סכום חשבונית (invoiced = `invoice_number` set, not cancelled, `invoice_date` in year), by amount; `—` when the denominator is 0.
- **הכנסה לפי סוג שירות**: paid events YTD grouped by service type name (`service_type_id`→name, else `service_type` text, else "ללא סוג שירות"); total equals the הכנסה KPI. Lead card shows distinct deals per lead (leads matched with `normalizeLead`).

---

### דוח כספי שנתי (Repair 23, 2026-10-17)

Year Select = every year with a paid event or a deal, plus the current year (default current, Asia/Jerusalem). Helpers in `finance.ts`: `paidByMonth`, `contractedByMonth`, `openGiyusInYear`, `clientMonthMatrix`, `availableYears`, `metricAgorot`.
- **A — לפי חודש תשלום**: paid events by `payment_date` month → סכום חשבונית / עמלת ספק / הכנסה / עסקאות. Totals-row deal count = DISTINCT transactions over the year (not the sum of monthly counts).
- **B — לפי חודש סגירת עסקה**: deals by `dealDate` month at transaction level. Open גיוס (no close_date) is excluded and shown under the footnote by `entry_date` (count + סכום חשבונית).
- **C — הכנסות לפי לקוח וחודש**: paid events by `payment_date`; metric toggle הכנסה (default) / סכום חשבונית / עמלת ספק; rows grouped by `client_id` (else name text); sticky client column; grand total = A's total for the same metric.
- Excel: `דוח-כספי-{year}.xlsx`, 3 sheets (numeric cells). Identities: A total (current year) = Repair 22 YTD KPIs; C grand = A total.

---

### Hours deals = שירות משאבי אנוש (Repair 25, 2026-10-17)

Oren: hourly billing happens ONLY for this service. **Every hours deal is `שירות משאבי אנוש` (kind='time_period') and every שירות משאבי אנוש deal is an hours deal.** The text 'שעות עבודה' as a service-type name is retired (the billing-event description `שעות עבודה · …` and mobile headings are unrelated wording and stay).
- **תאריך סגירה** = last day of the month of `period_end` (falls back to period_start); `closing_month/year` follow it. Same date as the event's `billing_date`.
- **סכום חשבונית** = `hours_total × hourly_rate_used`, else the sum of the deal's non-cancelled billing events — never NULL when events exist.
- The constant + helpers live in `src/lib/hoursService.ts`; `service_types` has a real row (seeded, no dynamic fields). TransactionDialog pairs service ⇔ kind: picking שירות משאבי אנוש makes it time_period (and vice versa); a legacy hours deal shows the HR service when opened.
- Open גיוס and הדרכה deals legitimately have no close date → NULL closing month (by design).
- `save_transaction_with_events` already carried every needed column (close_date, closing_month/year, service_type_id, net_invoice_amount, period_*, hours_*, hourly_rate_used) in both INSERT and UPDATE lists (verified 2026-10-17) — no RPC change.

---

## Bonus Engine — Business Logic (Repair 16, 2026-10-03)

`src/lib/bonus.ts` is the **single source of truth** for every bonus number in
the app — Bonuses.tsx, RecruiterDashboard.tsx, and BonusWidget.tsx all call
the same `fetchBonusEvents()`/`buildBonusLedger()` pair; there is no other
bonus calculation anywhere. (Before this phase there were three independent,
disagreeing engines — see the Repair 16 Phase History row for the full
diagnosis.)

**Rule since Repair 27 (Oren, 2026-10-17 — supersedes the per-payment attribution of Repair 16/2026-10-03):** *"עסקה נספרת רק כשהיא שולמה במלואה, בשווי המלא ובחודש התשלום האחרון."* The unit is the **deal (transaction)**, not the billing event. Code: `buildBonusDeals()` → `buildLedgerFromDeals()` (`buildBonusLedger` = both composed).

**Actual (בפועל):** a deal is *fully collected* when (1) every non-cancelled billing event is `paid` AND (2) Σ `event.amount` ≥ `net_invoice_amount` − ₪1 (skipped if net is null/0 — the guard stops a גיוס whose advance is paid but whose split events are not generated yet from looking "paid in full"). **Deal value** = Σ (`amount − supplier_amount`) over its non-cancelled events (`finance.ts` agorot). **Month** = month of the **latest** `payment_date` among its events (legacy paid rows with no `payment_date` fall back to `due_date`, then `billing_date`), taken from the date STRING (`.slice(0,7)`), never `new Date().getMonth()`; payroll cut-off unchanged (last day of month → that month, the 1st → next). A partially paid deal contributes **₪0** to every month. Gates unchanged: `service_lead` via `normalizeLead`, approved transactions only, cancelled events ignored.

**Forecast (תחזית):** same unit. A not-yet-collected deal is expected to complete in the latest of: `payment_date` of paid events, `due_date` of open events; a month before the current one rolls forward to the current month and the deal is flagged **באיחור**. **Unknown completion — never invented:** any open event with no `due_date` (reason `not_invoiced` / `terms_missing`, Repair 18/19 semantics), a deal failing the coverage guard (`events_not_generated`), or a fully-paid deal with no date at all (`no_payment_date`) is listed under **"ללא צפי השלמה"** with the Hebrew reason and excluded from every month's forecast. Forecast revenue of month M = actual (deals completed in M) + deals expected in M, each at FULL value; past months: forecast = actual.

**UI (Bonuses.tsx):** one row per deal (לקוח · מס משרה · משרה/מועמד · שווי עסקה (נטו) · נגבה עד כה · סטטוס הושלמה/בגבייה חלקית · תאריך השלמה · סוג בפועל/תחזית + באיחור), each expandable to its payments; current month also shows **"בגבייה חלקית — לא נספר לבונוס"** (partially paid deals not forecast this month) and **"ללא צפי השלמה"**; stat labels "עסקאות שנגבו במלואן" / "צפוי להיגבות במלואו (תחזית)". The old "ללא תאריך" collapsible is subsumed by "ללא צפי השלמה". **Income is NOT bonus (for admin/administration; since Repair 31 recruiters read `my-bonus-overview` and see no income at all):** RecruiterDashboard's "הכנסה החודש" KPI and 6-month chart use `paymentIncomeByMonth()` (per payment, by `payment_date`) and are unchanged; only its bonus hero follows the deal rule (note: "בונוס נספר על עסקאות שנגבו במלואן").

*Historical (Repair 16, superseded 2026-10-17):* "revenue = net of paid events attributed per payment to its payment_date month". Repair 18/19's due_date rules still decide WHEN an open deal can complete.

Tier math (`calculateBonus`/`bonusBreakdown`, unchanged) is non-cumulative —
the bonus for a month is the highest tier whose `min ≤ revenue`; below the
first tier = **₪0** (fixes a real bug: `RecruiterDashboard`'s old
`calcBonusTier` fell back to the lowest tier's bonus via `?? sorted[0]` even
when revenue hadn't reached it). `actualForecastProgress()` is the one
two-layer progress-bar formula every surface uses (current/next tier always
chosen by ACTUAL revenue, never forecast).

Display rule (mandatory everywhere a bonus number appears): בפועל = solid
purple `#7c3aed`; תחזית = light purple `#c4b5fd`, always labelled "תחזית" —
never shown unlabelled. **Override (Repair 33, Oren 2026-10-19; supersedes Repair 32's emerald/amber) — RECRUITER PORTAL ONLY:** the recruiter's bonus panel and chart use the `--bonus-*` tokens in `src/index.css` (light + `.dark`): counted = solid `--bonus-counted` #6d28d9, expected = bordeaux `--bonus-expected` #b5476e drawn striped (`.bonus-stripes`, stripe `--bonus-expected-stripe`), estimate = dashed `--bonus-estimate` #8b5cf6, plus surface / row / track / text / muted / title-ink / chip tokens. Contrast is enforced by `npm run check:contrast` (WCAG AA, both themes; dark counted fill is #8553f1 so white ink stays ≥ 4.5 while the fill stays ≥ 3 against the dark surface/track). Admin, administration, Bonuses.tsx, BonusWidget and AdministrationDashboard keep the purple rule unchanged.

⚠️ Interacts with the `due_date` trigger (Feature: Expected Payment Date):
an open event's `due_date` is whatever the trigger last computed from
`invoice_date` (Repair 19 — was `billing_date` before Part B3.1) + the
client's payment terms, not whatever a caller tried to
insert — confirmed live during QA when a hand-set `due_date` silently got
recomputed by the trigger and correctly shifted which month's forecast the
event landed in.

---

## MIRRORED_KEYS Pattern (TransactionDialog → DB)

These fields exist both in `custom_fields` jsonb AND as top-level DB columns. They are mirrored on save:

```
position_name, candidate_name, commission_percent, salary,
net_invoice_amount, commission_amount, service_lead
```

`SECTION2_MANAGED_KEYS` — these date fields are rendered in their own Section 2 block and must be **skipped** in `renderField()` to avoid duplication:
```
close_date, work_start_date, work_end_date, warranty_end_date
```

---

## Key Patterns

### Auth
```tsx
const { user, profile, loading, signOut, refreshProfile } = useAuth()
// profile.role: 'admin' | 'administration' | 'recruiter'
```

### Data Fetching
```tsx
const { data, isLoading, error } = useTable<Transaction>('transactions', { orderBy: 'entry_date' })
```

### Mutation (with offline support)
```tsx
const mutation = useSafeMutation({
  mutationFn: async (payload) => {
    const { error } = await supabase.from('hours_log').insert(payload)
    if (error) throw error
  },
  onSuccess: () => queryClient.invalidateQueries({ queryKey: ['hours_log'] }),
})
```

### shadcn Dialog (always dir="rtl")
```tsx
<Dialog open={open} onOpenChange={setOpen}>
  <DialogContent dir="rtl" className="max-w-lg">
    <DialogHeader><DialogTitle>כותרת</DialogTitle></DialogHeader>
  </DialogContent>
</Dialog>
```

### Role Guard
```tsx
const { profile } = useAuth()
if (profile?.role !== 'admin') return null
```

### Money Display
```tsx
const fmt = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
fmt.format(amount) // → "‏₪1,234"
```

### Date Display
```tsx
import { format } from 'date-fns'
import { he } from 'date-fns/locale'
format(new Date(dateStr), 'dd/MM/yyyy', { locale: he })
```

---

## Infrastructure Access — Non-Negotiable

Claude Code has direct API/CLI access to **Git, Vercel, Supabase, and Resend**.  
**Oren never runs any manual steps. Ever.** All infrastructure is handled autonomously.

- SQL migrations: `supabase db push` or Supabase Management API — never "paste in the SQL editor"
- Deploys: `git push` triggers Vercel; confirm via Vercel CLI or API
- Oren is never asked to perform any terminal, dashboard, or browser action
- **Hebrew in SQL / shell (Repair 32, 2026-10-19):** never pass SQL containing Hebrew through a bash variable or `curl -d "$BODY"` — Windows Git Bash corrupts it to U+FFFD (Repair 31's `c.status = 'פעיל'` became garbage → empty recruiter client picker; `delete_transaction` messages garbled). Apply migrations with a Node `fetch` to the Management API reading the file as UTF-8, and afterwards scan `pg_get_functiondef` for U+FFFD / `???`.

---

## Every Phase Ends with Full QA by Claude Code

Claude Code runs QA — not Oren. QA must be executed (not just listed) before declaring a phase done.

QA must cover:
- DB: query Supabase to confirm new columns, FK links, data integrity
- Live URL: confirm Vercel deploy is up and the app loads
- Functional flows: walk every changed user flow using browser/API tools
- RTL rendering on all changed dialogs/forms
- Empty states, error states, loading states
- Widths: desktop pages at 1440px and 1024px (RTL, no horizontal page scroll). 375px applies ONLY to `/m/*` routes and only when the phase changes them — every mobile device is hard-locked to `/m`, and at 375px the desktop sidebar leaves ~50px of content. Not checking 375px on a desktop-only change is NOT an open item and must not be reported as one (Oren, 2026-10-18, Repair 26)
- **Regression check**: confirm all columns/fields listed in "Canonical Column Orders" are still present

Print `QA COMPLETE ✓` with evidence, then `PHASE N COMPLETE ✓`.

---

## Completion Checklist (mandatory for every task)

1. `npm run build` — zero errors, zero new warnings
2. `npx tsc --noEmit` — clean
3. Apply DB migration via `supabase db push` or Management API — query DB to confirm
4. Commit — atomic, clear message (what changed + why)
5. `git push` to GitHub — triggers Vercel auto-deploy
6. Confirm deploy via Vercel CLI or API — verify live URL responds
7. **Regression check** — count columns in Transactions.tsx table, confirm all 12 present
8. Run full QA (see above) — print `QA COMPLETE ✓`
9. Print `PHASE N COMPLETE ✓`

---

## Architectural Decisions (already made — don't revisit without reason)

- **No Redux / Zustand** — @tanstack/react-query handles all server state; local UI state is `useState`
- **No CSS modules** — TailwindCSS utility classes only, with `cn()` for conditionals
- **shadcn/ui, not custom UI** — add via `npx shadcn@latest add <component>`
- **`agreements` table is deprecated** — do not write to it. 0 rows, 0 live callers (verified 2026-10-06) — see the Database Schema entry above for the drop recommendation.
- **Transaction kinds** — `service` (placements, HR work) and `time_period` (hourly billing). Fields are dynamic via `service_types` + `custom_fields` jsonb.
- **Mobile is a hard lock, not just hours-only** (Batch 8 Phase 1) — any device detected as mobile (`useIsMobileDevice()`: UA regex OR narrow-width+coarse-pointer) is redirected to `/m` on every navigation, enforced at both the `MobileAutoRoute` router effect and the `RequireRole` render boundary (so the desktop shell can't paint even one frame first). There is no opt-out by design — the old `bhr_force_desktop` localStorage escape hatch was removed entirely, not just hidden. `/m/*` is hours/attendance/profile for every role; admin additionally gets a read-only `/m/dashboard` (Repair 50) — view only, with one exception: a file download ("הורד דוח" per client in the באיחור drill, Repair 51; it writes nothing). No other admin surface on mobile.
- **PWA** — standalone app, workbox NetworkFirst for Supabase API calls
- **Bonus model** — JSONB in `team_members` for flexibility
- **Billing events are the financial source of truth** — dashboards and bonus calculations should read from `billing_events`, not `transactions` legacy fields (Phase 3 migration pending)
- **Payment terms resolve to a shape + day count, never a bare integer** — parse with `parsePaymentTermSpec()` (TS) / `bhr_payment_term_spec()` (SQL); `'eom'` (שוטף/שוטף+N/bare integer) or `'business'` (מיידי = 5 business days, Sun-Thu) (Repair 19, 2026-10-06 — see Billing Events → Payment terms above).
- **`billing_events.due_date` = expected payment date (trigger-maintained), `payment_date` = actual receipt date — never conflate them again** (Feature: Expected Payment Date, 2026-09-13).
- **A `due_date` is only ever produced from payment terms the system can actually read and parse, from a חשבון עסקה that has actually been issued — never invented (Repair 18 + Repair 19, 2026-10-04/06).** NULL/missing terms, terms hidden by an RLS bug, terms that don't match a recognized shape, and a not-yet-issued חשבון עסקה (Part B3.1, Repair 19) must all collapse to the SAME `NULL` due_date, never to a guessed one — `?? 30`/`COALESCE(..., 30)` must never be reintroduced on the live path, and `due_date` must never fall back to `billing_date` (`bhr_payment_term_spec`/`bhr_calc_due_date` in SQL, `parsePaymentTermSpec`/`calculateTaxInvoiceDate` in `lib/billingEvents.ts` — a matched pair, change together). The reason: a silent default or fallback makes "no terms configured," "terms I can't see," "terms I can't parse," and "not yet invoiced" all indistinguishable from each other and from a real, committed date — exactly the bug that showed a real-looking תאריך פירעון on קסטרו's account when it had no payment terms at all. Every surface that reads `due_date` must have an explicit state for each of these (see `DueDateCell`'s `hasBasis` prop — invoice_date only, never `?? billing_date` — and TransactionDialog's `termsMissing`/`notYetInvoiced` states) instead of silently showing nothing or a wrong date.
- **Any trigger function that reads a second table must be `SECURITY DEFINER` or it will silently see less than the data owner does (Repair 18, 2026-10-04)** — general architecture trap, not specific to one function. RLS doesn't error when it filters a row out of a join; it just returns fewer rows. A trigger runs under the CALLING role unless the function is `SECURITY DEFINER`, so a trigger-context join to a table the caller doesn't have full RLS visibility into can silently return NULL/fewer rows for a perfectly valid, fully-populated row — with no error anywhere, only quietly wrong data. This is exactly what happened to `bhr_billing_event_payment_terms` (the `due_date` trigger's lookup of a transaction's client's terms): a recruiter's own trigger context couldn't see the client row, so terms that definitely existed looked NULL. Fixed by marking it `SECURITY DEFINER SET search_path = public`. When marking any function `SECURITY DEFINER`, also do an EXPLICIT `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role` before re-granting only the roles that should call it — Supabase's schema-level default privileges can hand a function a *direct* grant to `anon`/`authenticated` at creation time, which a bare `REVOKE ALL FROM PUBLIC` does not strip.
- **`bhr_parse_payment_term_days` is DEPRECATED (Repair 18, 2026-10-04)** — kept only as a `COALESCE(bhr_payment_term_days_strict(terms), 30)` wrapper for callers not yet migrated off it. `bhr_payment_term_days_strict` itself (Repair 19, 2026-10-06) is now a derived, days-only view of `bhr_payment_term_spec` — fine for `IS NULL` audits, wrong for date math (drops the shape). Do not call either from new code that computes a date; use `bhr_payment_term_spec` (SQL) / `parsePaymentTermSpec` (TS) directly.
- **`(transaction_id, event_index)` is a DB-enforced unique constraint (Repair 19, 2026-10-06)** — `billing_events_transaction_event_index_unique`. Added after the 2026-10-04 full-database sweep found exactly one legitimate collision (אלדר השקעות's 30/70 split, never incremented past index 1) and confirmed it was the only one. `upsertBillingEvents`'s delete-then-insert already avoided writing into occupied indices defensively; this constraint makes a duplicate impossible to insert at all, from any path, rather than merely unlikely.
- **Bonus unit = the fully-collected DEAL (Repair 27, 2026-10-17)** — supersedes the per-payment attribution below; month = latest payment_date of the deal.
- **Bonus month attribution reversed back to `payment_date` (Repair 16, 2026-10-03)** *(per-payment unit superseded by Repair 27)* — the 2026-09-13 `due_date`-based rule (D5, row above) was wrong per Oren: a bonus is paid with the salary for the month the money actually arrived, cut off at month-end (payment on 31/08 → August bonus; 01/09 → September). `due_date` is used ONLY for the forecast (expected revenue of still-open events) — see Repair 16's Phase History row and the "One Bonus Engine" note in the Billing Events section below.

---

## Deleting a deal (Repair 26, 2026-10-18)

**Root cause of "deals cannot be deleted" (confirmed 2026-10-18):** `hours_log.billed_transaction_id → transactions(id)` has no ON DELETE action, so any deal with linked hours fails with FK 23503 (hours deals — שיבומי / קסטרו); `Transactions.tsx` called the delete mutation with no try/catch, so the failure was silent. `billing_events.transaction_id` is ON DELETE CASCADE (paid events go with the deal). `billing_reports.transaction_ids` is an array with no FK (0 rows reference deals as of 2026-10-18).
- Delete = `DeleteTransactionDialog` → RPC `delete_transaction(p_id, p_hours_action 'release'|'move', p_target_transaction)`: one DB transaction relinks/releases the hours then deletes the deal. SECURITY DEFINER; ⚠ its authorization is **admin and administration only since Repair 31 (2026-10-19)** and must stay in lockstep with RLS policy `transactions_staff_access` (Repair 26's "the deal's own service_lead may delete" is superseded, Oren 2026-10-18). EXECUTE: authenticated only (anon/service_role revoked). The move target must be a `time_period` deal of the same client.
- The FK was deliberately NOT changed to SET NULL — silently releasing billed hours invites double billing; the user chooses.
- `hours_log` is now audited (entity "שעות", link change shown as "קישור לעסקה"). Standing rule from Repair 24 applies.
- Recruiters can't always see the linked hours (hours_log RLS): the dialog then can't show the choice up front; the RPC refuses and the dialog reveals the choice with an inline message.

---

## Audit log (Repair 24, 2026-10-17)

- **Standing rule: any new table that holds business data gets the `bhr_audit_row` trigger in the SAME migration** (and a label entry in `src/lib/auditLabels.ts`).
- `save_transaction_with_events` was deliberately NOT modified (checksum `8c013f4f63988f491dc972e83877de9a` before and after); noise from its delete+reinsert is collapsed on the read side.
- ⚠️ **Known limitation (dated 2026-10-17):** during "התחבר בתור" (impersonation) the session belongs to the impersonated user, so entries are attributed to that user. No workaround built.
- Writes by the service role / Management API / migrations have no `auth.uid()` and show as "מערכת" — including bulk backfills (e.g. Repair 25's).

---

## Collections dashboard math (Repair 28, 2026-10-18)

Trigger: the dashboard showed "גבייה החודש 100% — ₪62,198 מתוך ₪43,600" next to "חורג מתאריך חיוב ₪11,200" (numerator = all payments received in the month; denominator = events whose internal `billing_date` fell in the month; overdue by `billing_date`). Oren's rule: **while a due amount is unpaid, collection is not 100%.** Single helper: `collectionMonth(events, today)` in `finance.ts` (agorot; reuses `isOverduePayment`; `today` = Asia/Jerusalem string; month bounds are strings, never `new Date`). Cancelled events are ignored; "invoiced" = `invoice_number` and `invoice_date` both set; M = current month [mStart, mEnd].

| Name | Definition |
|---|---|
| **T** יעד גבייה החודש | invoiced, `due_date ≤ mEnd`, not settled before the month: `billed`, or `paid` with `payment_date ≥ mStart` (includes overdue carry-over) |
| **C** נגבה מתוך היעד | events in T that are paid with `payment_date` in M |
| **R** נותר לגבייה | T − C |
| ↳ R_late | R with `due_date < today` (= `isOverduePayment`) |
| ↳ R_upcoming | R with `today ≤ due_date ≤ mEnd` |
| **E** התקבל לפני המועד | paid in M, invoiced, `due_date > mEnd` |
| **N** התקבל ללא תאריך צפוי | paid in M, not in T or E |
| **P** נגבה החודש | all paid with `payment_date` in M = C + E + N |
| **O** סכום לגבייה כעת | all `billed` events |
| **W** ממתינים לחשבונית | `to_bill` events: amount + count |

% = C ÷ T, integer, **never clamped**; T = 0 → "—". Aging (donut) = R_late only, by days past `due_date` (1–30/31–60/61–90/90+); unpaid billed events with null `due_date` are shown as a muted line, never dropped. KPI "חורג מתאריך חיוב" was renamed "באיחור תשלום"; top-10 column "תאריך חיוב" → "תאריך תשלום צפוי" (both authorized).

**Identities (hold by construction, verified live 2026-10-18):** C + R = T · R = R_late + R_upcoming · P = C + E + N = AdminDashboard "תקבולים החודש" · R_late = aging total = top-list sum (≤10 rows) = Transactions filter "באיחור" · O = Σ billed.

---

## Brand & logo (Repair 30, 2026-10-18)

- **Single source:** `public/brand/bhr-logo-source.png` (1080×1080 RGBA, transparent; lowercase "b" + superscript "hr"). Brand navy **`#150c82`**. Never redraw the mark.
- **Derived assets** (all produced by `npm run generate:icons` = `scripts/generate-icons.mjs`; commit the outputs): `public/brand/bhr-logo.png` (navy, trimmed, 512px), `bhr-logo-white.png` (pure white, alpha kept), `public/favicon.svg` (navy PNG embedded on a white rounded square), `public/favicon.ico` (16/32/48), `public/icons/*` (icon-192/512, maskable at 55% logo, apple-touch 180 opaque white), and `src/lib/brandLogoData.ts` (generated base64 + aspect for jsPDF and the print window).
- **Usage:** React → `<BrandLogo>` only. Placements: sidebar header (white, 34px, "BHR Console" text kept), Login + SetPassword (navy 72px), `/m` landing + shell (white 28px), hours-report print view (navy), all three PDFs in `pdf.ts` (`addBrandLogo`; text lines kept). Manifest `background_color` #ffffff, `theme_color` stays #7c3aed. PWA precache includes the two logo PNGs, favicon.ico/svg.
- Installed PWAs / iOS home-screen icons cache aggressively: already-installed phone icons may only update after the app is removed and re-added (iOS limitation, not an open item).

---

## Recruiter portal (Repair 31, 2026-10-19)

**Rule (Oren, 2026-10-18):** a recruiter (role `recruiter`, e.g. נועה פולק) opens and updates the deals she works on, reports hours/attendance, and sees her bonus live. She never sees accounting data: סכום חשבונית, הכנסה, עמלת ספק, invoice/receipt numbers, any payment date, billing events/status dots, collection wording, totals rows, company revenue. **שכר and % עמלה stay visible and editable.** Admin and administration are unchanged.

**Data layer (the UI hiding is NOT the control — RLS is):**
- RLS: `transactions_staff_access` (admin + administration only) replaced `transactions_full_access`; `recruiter_billing_events_read` dropped; `clients` never had a recruiter policy. Direct REST by a recruiter returns nothing (verified 2026-10-19). Migrations `20261019_recruiter_portal.sql` (additive RPCs) + `20261019_2_recruiter_lockdown.sql` (RLS + `delete_transaction`, applied after the UI deployed).
- Reads: `my_deals(p_id)` (own service_lead, non-accounting columns, `custom_fields` minus net_invoice_amount/commission_amount), `search_clients_for_picker(p_query, p_id)` (id, name, ח.פ., % עמלה, ימי אחריות — a deliberate small extension of "id, name, ח.פ." because the dialog prefills commission % and warranty), `my_time_log_clients()`. All SECURITY DEFINER, EXECUTE = authenticated only.
- ⚠️ Picker rule (Repair 35, 2026-10-19): `search_clients_for_picker` ALWAYS returns the `p_id` row (`ORDER BY coalesce(c.id = p_id, false) DESC, c.name LIMIT 50`). Before, an empty query returned the first 50 active clients by name, so a client sorting after the 50th (29 of 79) was cut: the picker lost the name and the % עמלה / ימי אחריות prefill. Active = `status = 'פעיל'`; an inactive client is hidden from employees' pickers (but a deal already holding it still shows it).
- Clients status vocabulary (Repair 35): `clients.status` is exactly `'פעיל'` | `'לא פעיל'` (CHECK `clients_status_check`, NOT NULL, default `'פעיל'`). The Clients table toggles it inline (optimistic, 10s abort, rollback + inline error); every toggle is one `clients` update in the audit log with only `status`. The edit dialog keeps its own status Select. `agreementTypeLabel(client)` in `src/lib/clients.ts`: split >1 part → "חלוקה 30/70"; advance percent → "מקדמה 30%"; fixed → "מקדמה ₪1,500"; both joined with " · "; neither → "תשלום מלא".
- Writes: `recruiter-save-deal` Edge Function — reads the client's billing terms and the deal's events with the service role, runs `buildDealEvents` (same code as the admin dialog), calls `save_transaction_with_events` under the recruiter's own JWT (own-lead authorization unchanged), strips supplier fields from her payload, preserves hidden custom_fields totals, returns only the id. Parity proven 2026-10-19: גיוס insert (advance + 30/70 splits), הדרכה insert and final-salary reconcile produce identical events for a recruiter-saved and an admin-saved deal; a recruiter cannot save another lead's deal.
- Edge Functions share the engine through GENERATED copies: `npm run sync:edge` (scripts/sync-edge-shared.mjs → `supabase/functions/*/lib`, import specifiers rewritten for Deno) then `npm run deploy:edge -- <slug>` (Management API, no CLI). Never edit the copies.

**Bonus:** `my-bonus-overview` (verify_jwt) resolves the caller's service_lead from the JWT and returns (Repair 32 shape) `{ month, months[6 back..2 fwd]{locked_bonus, expected_bonus, locked/expected_deals_count}, locked{bonus,deals_count}, expected{bonus,deals_count,deals[{deal_id,client_name,position_name,candidate_name}]}, current_tier{bonus}|null, next_tier{bonus,deals_to_tier_estimate}|null, top_tier:'locked'|'expected'|null, has_model, workdays_left, pending_unknown_count }` — bonus amounts, counts and deal identifiers only (no revenue, no deal amounts, no shekel thresholds). Same Repair 27 engine (`bonus.ts`), no second rule. `current_tier` follows ACTUAL (locked) revenue (Repair 16); `next_tier` is the first tier ABOVE the month's FORECAST revenue so "expected deals to complete + about N more" is one target; `deals_to_tier_estimate` = ⌈ (next tier min − forecast revenue) ÷ average value of her completed deals in the last 12 months ⌉, min 1, `null` with no history; `next_tier = null` = top tier / no model. `workdays_left` = Israeli workdays after today in the month. Parity vs `bonus.ts`: 100 lead×month rows incl. current-month checks, 0 mismatches (2026-10-19). Only a service_role JWT may pass `lead_name`/`today`/`tiers` (QA parity) — never a browser. **Repair 33 adds** `upcoming[4]` (current month, +1, +2, +3: `{month, counted_bonus, expected_bonus, expected_deals[{deal_id,client_name,position_name,candidate_name}], next_tier_bonus|null, deals_to_next_tier_estimate|null, avg_deal_bonus|null, top_tier_reached, bar{counted,expected,estimate}}`) and `current_month_closed: true`; `expected_bonus` = Repair 27 forecast − counted for that month (parity: 112 lead×month rows, 0 mismatches, 2026-10-19); the next tier is the first tier above that month's forecast revenue; `avg_deal_bonus` = her 12-month locked bonus ÷ completed deals (display + bar). Bar geometry = `src/lib/bonusBar.ts` `barGeometry()` (fill_counted = counted/next, fill_expected = expected/next capped at 1−counted, fill_estimate = min(remaining, n×avg_deal_bonus/next); tested by `npm run test:bonus-bar`). The payload still contains no revenue, no per-deal amounts, no dates. **Repair 53 (Oren, 2026-12-06) adds** an optional POST body `{ month: 'YYYY-MM' }` → the response also carries `month_bonus` (`bonusMonth.ts`: `{month, is_current, has_model, bonus, deals[{deal_id, client_name, position_number, position_name, candidate_name}]}`) for her monthly attendance report. **Decision (Oren, 2026-12-06, Repair 53 follow-up):** the attendance-report bonus block shows ONLY the bonus amount and the deals list — no counted total ("נספר לבונוס") and no tier threshold in shekels, for the employee and for admin alike; the two values are not in the payload either, so the "no revenue / no shekel thresholds" rule of this payload holds with no exception. The recruiter dashboard (UpcomingBonusPanel, KPIs, chart), BonusWidget and /bonuses were deliberately NOT changed ("זה עובד טוב ואני לא רוצה לשנות את זה"; dashboard DOM text verified identical before/after). Without `month` the response is unchanged. Bad month → ignored; `lead_name` is still honoured only for a service_role JWT.

**Recruiter UI:**
- Dashboard (`RecruiterDashboard.tsx`, Repair 33): the bonus hero of Repair 32 (headline + מובטח/צפוי chips, deal tiles, "נותרו X ימי עבודה") is REPLACED by `src/components/recruiter/UpcomingBonusPanel.tsx` — "הבונוסים הבאים שלך": forward-looking, the current calendar month is treated as closed (nothing asks her to act on it). Four month cards (current month marked "החודש" with a 2px counted border and "נספר לבונוס עד כה: ₪X", then the next three; 4 per row from `xl`, 2 per row `md`–`lg`, stacked below `md`): month name · "{n} עסקאות בדרך" / "עוד לא נפתחו עסקאות" · big expected bonus · "צפוי · ממתין לתשלום מלא" · bar (counted solid / expected striped / estimate dashed, 14px) · requirement line ("לדרגה הבאה (₪X): עוד כ-N עסקאות לפי הממוצע שלך" / "לדרגה הבאה: נדרשות עוד עסקאות" when the estimate is null / "הגעת לדרגה הגבוהה" / for a month with 0 expected deals "פתיחת עסקה אחת עכשיו נותנת ל{חודש} את הצעד הראשון"). Below: "העסקאות שכבר בדרך לבונוס" (one row per deal forecast to complete in the four months, once, month order: client · position/candidate, "ממתינה לתשלום מלא", chip "נכנסת ל{חודש}"; not clickable), a CTA band "פתיחת עסקה חדשה היום נכנסת ל{last month}" + button "פתיחת עסקה" (opens the recruiter new-deal dialog), and a legend. **No conditional wording ("אם", "במידה", "בהנחה") anywhere in the panel (D4).** Strings are feminine as in the design sketch (`docs/design/recruiter-bonus-sketch/Main.dc.html` + `Mobile.dc.html`, the visual source of truth; phones are hard-locked to /m so there is no mobile dashboard). KPIs (Repair 34: the "העסקאות הפתוחות שלי" tile AND the bottom open-deals table card were REMOVED; the row is now three tiles): נסגרו החודש · שעות החודש (= attendance hours, D4) · ימי נוכחות חסרים (links to `/attendance?month&missing=1`). Chart "הבונוס שלי": 6 back + current + 2 forward; counted solid (past + counted part), expected bordeaux-striped on top, legend "נספר לבונוס" / "צפוי". The CTA band sits in its own block (`mt-6 border-t pt-6`, divider `--bonus-track`) outside `upcoming-deals`. Repair 34 also REMOVED the admin's "דשבורד עובד" switcher option (admin now has "דשבורד מנהל" / "דשבורד גבייה" only; a recruiter still sees only the recruiter dashboard).
- ⚠️ Cache-key rule (Repair 33): a recruiter's `my_deals` result lives under query key `['transactions','mine']`; the admin list is `['transactions']`. They once shared `['transactions']`, so an admin who opened the (since removed) "דשבורד עובד" preview and then Transactions saw an empty list (found in Repair 33 QA, live since Repair 31). Never reuse one key for two different queryFns.
- ⚠️ Font weights (Repair 34): the site font is the `--font-sans` system stack (Segoe UI on Windows). Use only `font-normal/medium/semibold/bold` (400–700). `font-extrabold`/`font-black` (800/900) make the browser swap to a face without Hebrew glyphs, so bold Hebrew renders in a different face than the body. No new font families, no Arial in print templates.
- Transactions: 8 columns — לקוח (+ממתין לאישור) · משרה / מועמד · שכר · % עמלה · מוביל · תאריך סגירה · תחילת עבודה · פעולות; no totals row, no מועד תשלום row, no חיובים popover, no delete; URL params `pm`/`from`/`to`/`bill` are ignored and stripped; search placeholder/predicate without invoice numbers; deals via `my_deals`.
- TransactionDialog (recruiter): no ספק section, no מקדמה, no billing-events block, no billing texts, no סכום חשבונית / הדרכה total / hours rate+amount, no payment terms / hourly rate under the client; saves via `recruiter-save-deal`; a final-salary change reconciles server-side without a confirm prompt.
- Hours: client list via `my_time_log_clients`; the "הפק דוח" button (rate + amount) is hidden; no shekel figure anywhere on `/hours`, `/attendance`, `/m/*` **for a recruiter (and for מנהלה on /m)** — except, since Repair 53, her OWN "בונוס החודש (לידיעה)" card on `/attendance` — the admin's read-only `/m/dashboard` (Repair 50) is the only shekel surface on mobile.
- Routes: recruiters reach only `/`, `/transactions`, `/hours`, `/attendance`, `/profile`, `/m/*`; every other route redirects to `/` (`DEFAULT_LANDING.recruiter = '/'`). Sidebar = דשבורד, עסקאות, יומן שעות, נוכחות.

**Known, dated (2026-10-19), not changed:** הדרכה deals still show מחיר הדרכה and חיוב נסיעות inputs to the recruiter (inputs, not totals — Oren's rule names totals); `team_members` has an "Authenticated full access" policy (ALL, true) and `suppliers` a SELECT-true policy that recruiters can still hit directly; her own profile row (incl. her `bonus_model` tiers) is readable by her. Each is a separate decision.

---

## Working days (Repair 32, 2026-10-19)

**One calendar for the whole system (D1).** A *workday* = Sunday–Thursday that is not an official non-working day. Friday/Saturday are never workdays for any count (missing attendance, expected hours, business days); a report entered on a weekend still shows but is never "missing". Eve days (ערב חג) and Chol HaMoed are workdays.
- Table `il_non_working_days(day pk, name, kind)` — RLS SELECT for authenticated only, writes only through migrations. Seeded with exactly 19 days (18 from Repair 32 + election day 2026-10-27, Oren 2026-10-19, migration `20261021_election_day_2026.sql`): 2026 (Pesach 04-02, 04-08 · Independence Day 04-22 · Shavuot 05-22 · Rosh Hashanah 09-12/09-13 · Yom Kippur 09-21 · Sukkot 09-26 · Simchat Torah 10-03; verified against timeanddate / officeholidays / Bank of Israel) and 2027 (rayclock.co.il/work-hours-2027.html: 04-22, 04-28, 05-12, 06-11, 10-02, 10-03, 10-11, 10-16, 10-23). Not seeded: Purim, Tisha B'Av, Chanukah, Lag BaOmer, Yom HaShoah/HaZikaron, Jerusalem Day, Chol HaMoed, erev days.
- SQL: `bhr_is_workday(date)`, `bhr_add_business_days(date,int)` (STABLE, SECURITY DEFINER, EXECUTE = authenticated + service_role, anon revoked); `bhr_calc_due_date` was made STABLE. TS: `src/lib/ilCalendar.ts` (re-exported `addBusinessDays` in `billingEvents.ts`; Edge copies via `sync:edge`). Tests: `npm run test:calendar` (Pesach/Rosh Hashanah/Yom Kippur cases, TS list == DB table, 200 random dates SQL == TS).
- Effect on data (dry run 2026-10-19): 0 open, non-manual billing events belong to a מיידי client → no `due_date` changed; paid / cancelled / manual events are frozen as before.
- **Expected hours (D6, Oren to confirm):** 8.4 h per workday, 7 h on an erev-holiday workday (`workHours.ts`).

## Recruiter attendance (Repair 32, 2026-10-19)

- `/attendance` for a recruiter = the check-in/out card (no edit-request button) + **"הדיווחים שלי לפי חודש"**: month stepper (default current month, earliest = her first report month), totals (שעות · ימים מדווחים · ימים חסרים), one row per calendar day: תאריך (weekday) · סטטוס (נוכח / חסר / חג / ערב חג · 7 שעות צפויות / היום / עתיד; Fri/Sat show no status) · כניסה · יציאה · סה"כ · הערה · פעולה. `?missing=1` filters to exactly the missing dates.
- ⚠️ **D5 below was REPLACED by Repair 52 (2026-12-06)** — the edit window is now: the current month, or a past month that admin sent for approval, until the employee approves it; for recruiter AND מנהלה employees. See "Monthly attendance approval (Repair 52)".
- **Edit window (D5, historical):** add / edit / delete only for dates in the current month; earlier months are read-only (missing days there read "החודש נסגר — לא ניתן לדווח"). Enforced by RLS (see schema); verified over REST: insert into an earlier month → 403, update/delete of an earlier-month row → 0 rows affected, current-month insert/update/delete → OK. `attendance_edit_requests` UI is hidden for recruiters; admin/administration flow unchanged.
- A "missing" workday = before today, no COMPLETE check-in→check-out pair (an open check-in counts as missing, shown "חסר — חסרה יציאה"). Dashboard card and page use the same `buildMonthDays()`.

---

## Placement status — "לא הושלמה" (Repair 40, Oren 2026-11-28)

גיוס deals carry `placement_status` **פעילה** (default) / **לא הושלמה** + `placement_status_date`. This **supersedes the 2026-08-22 "no separate status field" decision for this one purpose**; `close_date` keeps its meaning (the placement was filled) and is not touched.
- **One writer:** RPC `set_placement_status(p_transaction_id, p_status, p_date, p_dry_run)` — SECURITY DEFINER, admin + administration only (recruiters: read-only, RPC raises `placement_forbidden`), row-locked, one DB transaction. `p_dry_run = true` runs the same logic in a sub-transaction and rolls it back (the UI confirmation dialog is fed by it). Idempotent (same status/date = no-op). Errors are codes (`placement_forbidden|bad_status|bad_date|not_giyus|not_found`) mapped to Hebrew in `lib/placement.ts`.
- **D3 which events survive on date D:** non-cancelled events with planned `billing_date` ≤ D stay (owed even if not invoiced); later/undated events are cancelled with `cancelled_reason='placement_not_completed'` — **unless the event is a **protected billing event** (see "Protected billing event (Repair 59)")** (never auto-cancelled; kept + warning "אירוע חיוב שהופק לאחר תאריך הסטטוס — יש לבדוק ידנית").
- **D4:** `net_invoice_amount` (+ `custom_fields.net_invoice_amount` mirror) = Σ surviving events; the original is kept in `placement_original_net`. Bonus needs no special rule: once the survivors are paid, Repair 27's fully-collected test passes at the reduced value (unit-tested: ₪19,700 counts in the month of the last payment; with the stale ₪54,000 it would stay partial).
- **D5 reversal:** restores exactly the rows tagged `placement_not_completed` (status recomputed: receipt→paid, invoice→billed, approved ∧ planned date ≤ today→to_bill, else pending), restores the net, clears the date. Hand-cancelled events stay cancelled. Changing the date of an already-not-completed deal restores and re-applies from the original.
- **D6:** no event is generated or re-amounted while `not_completed` (work-start entered later, final-salary reconcile, צור אירועי חיוב button — disabled with a Hebrew tooltip, `recruiter-save-deal`). Manual "+ הוסף אירוע" stays available.
- **UI:** TransactionDialog תאריכים section (גיוס, existing deals) → סטטוס השמה Select + תאריך סטטוס; every change opens the dry-run confirmation (stay / cancelled / restored / warnings / value old → new); red banner "ההשמה לא הושלמה · dd/MM/yyyy — חיובים עתידיים בוטלו" in the billing section; cancelled rows show "בוטל — ההשמה לא הושלמה". Transactions: chip in the משרה / מועמד cell + the `ps` filter. `my_deals` returns the status (never the original net).

## Fallen deals never produce a remainder (Repair 47, Oren 2026-12-05)

- **Rule:** a deal with `placement_status = 'not_completed'` has NO "expected but not yet billed" money. `isFallenDeal(t)` (`finance.ts`) is the one predicate; `ungeneratedRemainderAgorot` returns 0 for fallen deals, so the virtual "טרם חויב" row, the טרם חויב / סה"כ footer never include a phantom. Real money stays: non-cancelled events (billed/paid, and survivors up to the fall date). It is the only net − events derivation in the code (grep-verified 2026-12-05); dashboards, annual report, forecast and bonus read events or contracted net, not a remainder.
- **Root cause of the Oren report (audit_log):** after the fall, the surviving event was hand-deleted; `net_invoice_amount` (= Σ survivors at fall time, correct) does not shrink on a manual event delete → net − 0 events = phantom. `set_placement_status` and the release RPC are correct.
- **Filter:** דוחות חיוב button "עסקאות שנפלו" next to "טרם נשלחו ללקוח" (`fallen=1`, `data-testid=fallen-filter`): only events of fallen deals incl. cancelled ones, chip "לא הושלמה · dd/MM/yy" (`fallen-chip`), extra footer "חויב / נגבה" + "בוטל בעקבות נפילה" (`cancelled_reason='placement_not_completed'`); combines with client/date/service/search. Transactions keeps its `ps` filter.
- **Known (dated 2026-12-05) — CLOSED by Repair 48:** the 2 stale fallen deals were fixed and the net now follows the events (see the Repair 48 section).
- **Service worker:** ~~`main.tsx` reloads once when a new worker takes control~~ — **superseded by Repair 65 (2026-12-12)**: that reload (after the precache had already painted the old HTML) WAS the flash Oren saw. Navigations are now network-only; see "Dashboard money incl. VAT · … never paint the old version (Repair 65)".
- QA tooling: `scripts/r47/` ([TEST-R47] only).

## A fallen deal's net always equals Σ of its non-cancelled events (Repair 48, Oren 2026-12-05)

- **Rule:** while `placement_status = 'not_completed'`, `net_invoice_amount` (+ the `custom_fields.net_invoice_amount` mirror) = Σ amount of the deal's non-cancelled events. Enforced in the DB by trigger `trg_billing_events_sync_fallen_net` (AFTER INSERT / DELETE / UPDATE OF status, amount on `billing_events`; function `bhr_sync_fallen_net`, SECURITY DEFINER) in the same transaction as the event change. It is skipped while `set_placement_status` runs (`bhr.placement_rpc = '1'`, that function computes the net itself) and never touches the guarded columns, so `trg_transactions_guard_placement` is not involved. `placement_original_net` is untouched → reversal still restores the pre-fall value (tested).
- **Re-apply = resync:** `bhr_apply_placement_status` with the same status + date is a no-op only when the net already equals Σ live events; otherwise it re-syncs the net (`resynced:true`). This was the sanctioned path used on 2026-12-05 for the two stale real deals: עמותת חינוך לפסגות ₪13,000 → ₪3,900, מאסטר פוד ₪8,000 → ₪0 (originals kept in `placement_original_net`; Paperless חשבון עסקה 10178 of מאסטר פוד is a cancelled document — nothing was billed). Repair 47's open item is closed.
- **UI:** deleting a billing event of a fallen deal (BillingEventRow in TransactionDialog — the only event-delete UI) shows "העסקה סומנה 'לא הושלמה'. מחיקת החיוב תעדכן את ערך העסקה ל־₪X. למחוק?" (`data-testid=fallen-delete-confirm`, X = Σ of the other non-cancelled events).
- ⚠️ Known edge: `save_transaction_with_events` writes the transaction row before it deletes/re-inserts events; for a fallen deal the dialog omits net from the payload and the trigger resyncs on every event row it touches, so the rule holds after a save.
- QA tooling: `scripts/r48/` ([TEST-R48] only); backup of the two deals before the fix: `backups/R48-fallen-deals-before.json` (gitignored).
- ⚠️ The Repair 48 migration re-created `bhr_apply_placement_status` WITHOUT the Repair 45 Paperless guard (regression, found by Repair 58, fixed by Repair 59). Protected events: **protected billing event** (see "Protected billing event (Repair 59)"). **Whoever re-creates this function again must keep `bhr_billing_event_protected(be) as has_doc`.**

## Protected billing event (Repair 59, 2026-12-09)

THE one rule for "a placement fall (לא הושלמה) never cancels this event". SQL function `public.bhr_billing_event_protected(be billing_events) → boolean` (IMMUTABLE; EXECUTE revoked from public/anon/authenticated — called only inside SECURITY DEFINER code). An event is **protected** when ANY holds:
- `invoice_number` is set (non-blank);
- `receipt_number` is set (non-blank);
- `paperless_issue_status` ∈ (`issuing`, `unknown`, `issued`) (Repair 45 — incl. `issued` whose number was cleared);
- `paperless_receipt_status` ∈ (`issuing`, `unknown`, `issued`) (Repair 56);
- `status` ∈ (`billed`, `paid`) (the Repair 40 rule, kept).

A `failed` issue is NOT protected (ordinary pending event, Repair 45 D6). **Used by** `bhr_apply_placement_status` (the `has_doc` column of its `live` CTE): a protected event whose planned date is after the status date (or undated) is kept and returned in `warnings` with `code: issued_after_status_date` + (Repair 59) `paperless_unknown` (bill or receipt status `unknown`), `paperless_issue_status`, `paperless_receipt_status`. The dry-run dialog (`PlacementStatus.tsx`) adds under such an event "סטטוס ההפקה בפייפרלס לא ידוע — האירוע נשמר; יש לבדוק בפייפרלס" (`PLACEMENT_UNKNOWN_ISSUE_TEXT`, `data-testid=placement-warning-unknown`). **Consistency:** a protected event is never tagged `placement_not_completed`, so reversal never touches it; it stays in the fallen net (= Σ non-cancelled events — the Repair 48 trigger and re-apply resync count it). Everything else in the function is the Repair 48 body unchanged. Migration `20261209_repair59_protected_event_predicate.sql`. QA tooling: `scripts/r59/` (`harness.mjs` — 6 protected states × dry run / fall / net / re-apply / new date / reversal + plain + failed, 88 checks through the real RPC; `qa-ui.mjs` + `cdp.mjs` — live dry-run dialog at 1440 + 1024; `checksums.mjs`, `real-audit.mjs`, `apply.mjs`, `seed.mjs`).

## Admin dashboard "תמונת מצב" (Repair 49, Oren 2026-12-05)

Oren: *"אני רוצה תמונה ברורה… אני צריך לדעת מה קורה."* New card at the TOP of AdminDashboard (admin only; `StatusPicture.tsx`), above PendingApprovalsCard; all existing sections unchanged and in order. **Every number is a button → `DrillDownDialog`** (one reusable RTL dialog: sortable columns, totals row, optional group-by-client with count + oldest days late, client name → `/clients?q=<name>`, "פתח עסקה" → the deal opens in place in TransactionDialog and the drill reopens when it closes, empty "אין פריטים", loading, error). One batch of five selects (billing_events, transactions, service_types, clients, hours_log) — no per-row queries. Figures come from `src/lib/statusPicture.ts` (agorot) on top of `finance.ts`; headline and list are built from the same arrays.

| Row | Definition |
|---|---|
| 1 מה נכנס | P נגבה החודש = paid by `payment_date` in the Jerusalem month · YTD · "מתוך מה שהיה אמור להיכנס" = C of T from `collectionMonth()` (T includes overdue carry-over) |
| 2 נותר לגבות החודש (Repair 64: merged with row 3 into ONE row "צריך להיכנס החודש" — see Repair 64) | R_upcoming: billed, invoiced, `today ≤ due_date ≤ month end` — grouped by client |
| 3 באיחור | R_late = `isOverduePayment` (billed, invoiced, due < today) — grouped by client (amount, count, oldest days late); link "פתח בדוחות חיוב" → `/billing-reports?bill=overdue` |
| 4 לחייב עכשיו | status `to_bill`, deal approved, no invoice number, deal NOT fallen; each row carries the shared `PaperlessEventActions` ("הפק", same eligibility + Hebrew reasons, admin only). Second tile: deals with a remainder and no event yet (`ungeneratedRemainderAgorot`, ₪71,351.70 on 2026-12-05) |
| 5 צפי 3 חודשים | per month: billed by `due_date` + planned-not-invoiced by `isPlannedNotBilledBy` (the דוח צפי גבייה §4 rule, now shared), made INCREMENTAL (month 1 = planned after today up to its end, month k after the previous end) so the months add up; approved deals only, fallen deals excluded from the planned part (their billed money stays). "ללא תאריך פירעון" tile only when non-zero |
| 6 מצב העסקאות | open גיוס (not fallen, no close_date) · closed this month (close_date in month) · fallen this year (placement_status_date in the year; billed Σ non-cancelled vs cancelled with reason `placement_not_completed`) |
| extra: שעות שלא חויבו | hours_log of the month with no `billed_transaction_id`, per client; amount = `computeHoursInvoiceAmount`; "תעריף לא מוגדר" instead of a guess |
| extra: בונוסים | one tile per employee (actual + תחזית) from the same bonus.ts engine and query keys as BonusWidget; click → /bonuses |

**Identities (verified live 2026-12-05):** C + R_upcoming + R_late = T · R_upcoming + R_late + no-due + billed in later months = O (Σ billed) · row 3 = דוחות חיוב "באיחור" · row 4 + remainder = דוחות חיוב "טרם חויב" (except surviving to_bill events of FALLEN deals, which the bucket counts and the dashboard deliberately does not) · every drill's totals row = its headline.

**"טרם חויב" KPI card (existing) — finding + fix:** it counted only existing pending/to_bill events (0 on 2026-12-05) while דוחות חיוב's "טרם חויב" also includes the virtual remainder rows (6 deals with net_invoice_amount but no billing event: ₪71,351.70). Not two concepts — a card bug. The card (count + sum + the "טרם חויב" line under "ממתין לתשלום") now adds the remainders via `ungeneratedRemainderAgorot` (fallen deals never, Repair 47) and equals דוחות חיוב. Label unchanged.

`collectionMonth()` additionally returns `paidInTEvents / upcomingEvents / paidMonthEvents / noDueEvents` (collected in the same loop as the sums). `Clients.tsx` search is pre-filled from `?q=`. QA tooling: `scripts/r49/` ([TEST-R49] only).

## Mobile dashboard + payment reminders (Repair 50, Oren 2026-12-06)

### Mobile rule (changed deliberately, Oren 2026-12-06)
`/m/*` is hours/attendance/profile for every role; admin additionally gets a read-only `/m/dashboard` (Repair 50) — view only, with one exception: a file download ("הורד דוח" per client in the באיחור drill, Repair 51; it writes nothing). No other admin surface on mobile. **Exception (Repair 55):** `/fill/*` (the public attendance fill link) is never redirected to `/m` — App.tsx renders it outside MobileAutoRoute, which also skips it. The hard lock is otherwise untouched (`MobileAutoRoute` + `RequireRole` still send every phone to `/m`); the only changes are a route inside `/m` and the admin's `/m` index.
- **Same code, same numbers:** `StatusPicture` takes `variant="mobile"` — the SAME `load()` (one batch of five selects), the SAME `buildPicture()`, so every figure is identical to the desktop one by construction (QA compared all 15 tiles at 375, 390 and landscape). Tiles are one per row (context `MobileCtx`); bonus tiles are plain (no link to /bonuses); no "פתח בדוחות חיוב" link; TransactionDialog and SendReminderDialog are not mounted.
- **View-only drill:** `DrillDownDialog readOnly` = a full-height sheet (`data-variant="sheet"`, `top-0 h-[100dvh] w-screen`) of cards instead of the wide table: "מיון לפי" select + direction, group-by-client kept (client headers with count, oldest days late and amount), a sticky totals row (`drill-totals`; fallen list keeps its second amount line), no action column, no "פתח עסקה", no client link, no spec link, no group action. Asserted by DOM on every tile.
- **Landing/nav:** `MobileIndex` (App.tsx): admin → `/m/dashboard`, others → `MobileLanding` unchanged. `MobileShell`: admin gets "דשבורד" as the FIRST bottom tab (4 tabs); מנהלה/recruiter keep 3. `MobileDashboard` re-checks the role and redirects any non-admin to `/m` (verified for מנהלה and recruiter; no ₪ anywhere on their /m screens). "רענן" invalidates `status-picture`, `profiles-with-bonus`, `bonus-events`; loading and error ("נסה שוב") states as on desktop.

### Payment reminders — "שלח תזכורת" (admin only)
- **Eligibility (one helper, `reminderEmail.ts`):** an invoice that `isOverduePayment` counts (billed, invoice_date, `due_date < today` — the dashboard's "באיחור" definition is unchanged) AND has an invoice number, no payment date / receipt, AND `today ≥ addBusinessDays(due_date, 3)` (Israeli working-day calendar, matched pair with SQL `bhr_add_business_days`; Thursday due → Tuesday; holidays skipped — tested with Rosh Hashana, Yom Kippur 2026 and Pesach 2027; SQL == TS on every test date).
- **Sending works like "שלח ללקוח":** Oren clicks → dialog (recipients + editable body) → "שלח תזכורת"; it goes out from his own mailbox (`/me/sendMail`, `saveToSentItems:true`). **The console never sends on its own — no schedule, no automatic send.**
- **One reminder per client**, covering the client's eligible invoices (all checked by default, ≥1 required). Each row: number, invoice date, amount, due date, days late, "תזכורת אחרונה: dd/MM/yyyy (n)" or "לא נשלחה תזכורת". Entry points: (1) the **באיחור** drill (desktop, group-by-client) — "שלח תזכורת" per client; a client whose late invoices are all inside the 3-business-day window shows "תזכורת אפשרית מ-dd/MM" instead; (2) **דוחות חיוב** row action (bell icon, `paperless-remind-btn`, eligible rows only; opens the same dialog with that invoice pre-checked and the client's other eligible invoices unchecked). Admin only; never on /m; if Outlook is not connected or expired the dialog shows the same connect button/message as "שלח ללקוח".
- **Attachments:** the stored חשבון עסקה PDF (`paperless_pdf_path`) of every included invoice that has one, named `חשבון עסקה <N> - BANANI HR.pdf`; invoices issued before the integration have none → listed in the body without an attachment and the dialog says "לחשבון {N} אין קובץ שמור — יישלח ללא צירוף". The דוח חיוב is NOT attached. Total attachments ≤ 2 MB (the `send-billing-email` report limit) → `too_large` with a Hebrew message. When some (not all) invoices have a PDF the "מצורף שוב" sentence names only those.
- **Texts (fixed in `reminderEmail.ts`; no emoji, never "מקדמה", no warranty, no upsell; greeting "שלום,"; `SIGNATURE` from billingEmail.ts):** level 1 (soft) when none of the checked invoices had a reminder, level 2 (direct) when at least one did (`defaultReminderLevel`; Oren can switch — "הנוסח נבחר ידנית"); body editable + "אפס לנוסח המקורי". Subject (built by the server): one invoice `BANANI HR | תזכורת: חשבון עסקה N`, several `BANANI HR | תזכורת: חשבונות עסקה N1, N2, …` (oldest due first).
- **Amount in the text = `₪X + מע"מ`** from the event amount. Why: the console stores the amount BEFORE VAT (it is what Paperless gets as `dPrice`; Paperless adds 18% VAT on top) and stores NO document total (`billing_events` has no total/VAT column — verified 2026-12-06), so a VAT-inclusive figure would be a guess; "₪X + מע"מ" matches the net amount printed on the חשבון עסקה.
- **Edge function `send-payment-reminder`** (verify_jwt; admin 403 for מנהלה/recruiter, 401 without JWT — verified against the deployed function). Re-validates: client exists; every event exists, belongs to that client (`wrong_client`), is not paid/cancelled and is reminder-eligible TODAY in Asia/Jerusalem (`not_eligible`); recipients like `send-billing-email` (valid, ≤10, de-duplicated); body non-empty ≤ 6000; `level` 1|2 (`bad_level`); ≤ 25 invoices; the server builds subject + attachment names; PDFs read from Storage (must be `%PDF-`); 30-second double-click guard per CLIENT (`too_soon`, sent rows only); token refresh + rotation exactly as Repair 46 (`invalid_grant` → "החיבור לאאוטלוק פג — יש לחבר מחדש"). One attempt, no retry. **Success:** one `billing_event_emails` row per included event (`kind='reminder'`, `reminder_level`, `graph_status='sent'`); it does NOT touch `invoice_sent`, `invoice_send_date`, status or any money field (asserted). **Failure:** Hebrew error + a `failed:<status>` row per event; failed rows never count (stats, guard).
- **Migration `20261206_repair50_payment_reminders.sql`:** `billing_event_emails.kind` ('invoice' default | 'reminder') + `reminder_level` smallint; CHECKs: a reminder needs level 1|2 (NULL-safe via coalesce — the first version let a NULL level through, found by QA and fixed), an invoice e-mail must have none, a reminder can never carry an `upsell_key`. Existing row stayed 'invoice' (1 before / 1 after). RLS unchanged (admin SELECT, service-role inserts).
- **The Repair 46 60-day upsell rule counts `kind='invoice'` only:** `fetchLastUpsell` / `fetchLastInvoiceSend` (`emailLog.ts`) filter on it, the `send-billing-email` double-click guard filters on it too (a reminder neither hides an invoice e-mail's upsell nor blocks an invoice send), and the CHECK makes a reminder-with-upsell impossible. Tested end to end (real handler + DB): after a reminder the last upsell is still the invoice e-mail's, "הוסף הצעה" stays unchecked inside the 60 days.
- **Display:** dialog + drill rows + דוחות חיוב rows (small line under the actions, only when n > 0) + TransactionDialog's חשבון עסקה block (admin only, read-only): "תזכורות תשלום: n · אחרונה dd/MM/yyyy" when n > 0.
- **Known limits (dated 2026-12-06):** (1) no real Outlook send was performed in the phase (needs Oren's own Microsoft session) — verified against a mock Microsoft with the real handler + real DB, and the deployed function for role gates; the first real reminder is Oren's. (2) All 3 real reminder-eligible invoices today have no stored PDF (issued before Paperless), so the first real reminders go without attachments. (3) `sync:edge` was run for this phase but the generated `lib/` copies of `my-bonus-overview`, `paperless-invoice` and `recruiter-save-deal` were deliberately NOT updated (they are stale vs Repair 49's finance.ts/billingEvents.ts additions; not part of this phase — re-run `npm run sync:edge` and redeploy those functions when next touched).
- **QA tooling:** `scripts/r50/` + `npm run test:reminder` (55 unit checks), `qa-edge.mjs` (~85 checks), `qa-ui-desktop.mjs` (1440 + 1024 + מנהלה), `qa-ui-mobile.mjs` (375, 390, landscape 812×375 + מנהלה + recruiter, real mobile UA + touch emulation). `cdp.mjs` wraps fetch so `send-payment-reminder`, `send-billing-email`, `paperless-invoice` and `ms-oauth-start` can NEVER reach the real functions. All `[TEST-R50]` data deleted (0 remain; 234 append-only audit_log rows reported, not deleted).

## "הורד דוח" PDF + forecast client filter (Repair 51, Oren 2026-12-06)

Oren: send payment reminders to clients on WhatsApp by attaching the דוח חיוב. **No migration.**
- **Row action (דוחות חיוב, admin + administration):** "הורד דוח" (`data-testid=row-report-download-btn`, Download icon) under the מספר חשבון עסקה cell of every billing-EVENT row (not on virtual "טרם חויב" remainder rows; disabled with the existing awaiting-approval tooltip for an unapproved deal, same rule as the selection checkbox). One click → `downloadBillingReport([event])` (`src/lib/billingReportDownload.ts`) → `loadBillingReport` → the Repair 46 jsPDF generator → Blob + `<a download>` (window.open fallback where `download` is unsupported). No print window, no Paperless call, no e-mail, no DB write. File: `דוח חיוב - <client> - <invoice N | dd-MM-yyyy>.pdf` (`reportFileName`, Windows-illegal characters stripped). A fetch error shows the row's inline Hebrew error and downloads nothing.
- **Multi-select:** "הורד PDF" (`billing-report-pdf-btn`) next to "דוח חיוב ללקוח" (print window unchanged), same one-client guard; a single selected event is named by its invoice number, several by today's date.
- **Report content (print window, jsPDF, e-mail attachment — one builder, `blockRows` in `billingReportShared.ts`):** every block ends with **תאריך הפקה** (`invoice_date`) and **תאריך תשלום צפוי** (`due_date`), dd/MM/yyyy, "—" when missing. `loadBillingReport` reads both fresh from `billing_events` by id, so every caller (row, multi-select, issue dialog, send dialog, mobile) gets them. No "ימי איחור"/overdue wording anywhere; still never עמלת ספק / הכנסה / private e-mail.
- **Mobile (`/m/dashboard`):** inside the באיחור drill each client group has "הורד דוח" (`drill-report-download-btn`; `DrillDownDialog` SheetBody now accepts `groupAction`) → one PDF of that client's overdue invoices. It is the ONLY action on the page (DOM-asserted: no הפק / פתח עסקה / שלח תזכורת / link to /clients). Tested with iPhone and Android user agents (downloads saved).
- **דוח צפי גבייה client filter:** "לקוח" picker (same compact ClientPicker as דוחות חיוב) next to חודש / שנה, default "כל הלקוחות", not persisted. Rows are filtered by `transactions.client_id` BEFORE every section is built, so every number and list follows; an empty result shows "אין נתונים" (`forecast-empty`). Print header shows "לקוח: <name>"; the Excel file name carries the client and a last sheet "פרטי הדוח" (תקופה, לקוח) was added (the five existing sheets keep their order).
- **Reconciliation, ₪27,710 (דוח צפי גבייה, Dec 2026) vs ₪39,910 (תמונת מצב row 3) — report only, no logic changed:** the two screens use different cut-offs. The dialog's באיחור = billed, invoiced, `due_date < first day of the SELECTED month` (so a past/current month stays reproducible); the dashboard's = `isOverduePayment`: `due_date < today`. Difference = 39,910 − 27,710 = **₪12,200 = קסטרו invoice 10071** (invoice_date and due_date 01/12/2026): overdue on 06/12 for the dashboard, but not "< 01/12" for the dialog (it sits in the dialog's "צפוי להיגבות" instead). Verified on 2026-12-06 against the DB: billed with due < 07/12 = 10172 ₪12,600 + 10181 ₪5,000 (due 30/11) + 10071 ₪12,200 (due 01/12). Each screen is consistent with its own intent (calendar-month view vs live collections). Not a bug. **RESOLVED (Oren, 2026-12-06):** for the CURRENT month the dialog's באיחור now cuts off at today (`cutoff` in `CollectionForecastDialog`; overdue = `due_date < today`, "צפוי להיגבות" = `today ≤ due_date ≤ month end`, aging from today); past and future months keep the first day of the selected month. Verified live: dialog ₪29,800 = dashboard definition via SQL (2026-12-06).
- **QA tooling:** `scripts/r51/` (qa-report: row/multi/print/error/roles/iOS+Android; qa-forecast; seed/seed-ev/cleanup/checksums, [TEST-R51] only). PDF rendered to an image and inspected (RTL Hebrew, both dates, no overdue/supplier text).

## Monthly attendance approval (Repair 52, Oren 2026-12-06)

Oren sends an employee her month; she completes the gaps and approves it in the console; he downloads the PDF with the approval line. **Attendance only** — hours (`/hours`, `MyHoursView`, client work log) and attendance (presence) are separate; `/hours` is unchanged.
- **Decisions (Oren):** (1) approval happens in the console; (2) absence types on a workday with no report: **חופש · מחלה · היעדרות ללא אישור** (no sick-note upload); (3) a past month stays open to the employee **until she approves it**, then it is locked to her; only admin reopens ("פתח מחדש לתיקון"), which clears the approval; (4) the employee marks the absence type, admin can change it.
- **Edit window (replaces D5, recruiter AND מנהלה):** `bhr_attendance_month_open(profile, date)` = date ≤ today (Asia/Jerusalem) AND the month is not approved AND (current month OR a 'requested' row exists). The UI mirrors it (`employeeMonthOpen`) — the DB is the control. Admin: any month; an admin change in an approved month sets `changed_after_approval` (UI: amber "שונה אחרי אישור"; PDF: "הדוח שונה על ידי המנהל לאחר האישור").
- **One model:** `buildMonthDays()` / `monthTotals()` (TS) and `bhr_attendance_month_check()` (SQL, used by the approve RPC) count the same way (FIFO pairing = `dayPairs`); QA compared them on the same data (equal). A day is "checked" before today; an open pair on a checked day blocks approval; a pair on a weekend/holiday shows and counts (hours, ימי נוכחות) but is never missing.
- **Admin report (`/attendance`, admin + מנהלה):** ⚠️ Repair 53 (C2): **whenever exactly one employee is chosen** → the month view for every day of the range, one block per calendar month ascending (no `from` = from her first report month; no `to` = today; months after the current one skipped; ≤ 24 blocks); a range that starts/ends mid-month shows only those days (`range-note`: "הסיכומים, האישור וה-PDF מתייחסים לחודש כולו") while the block's totals, strip and PDF stay the whole month. Each block: approval strip (טרם נשלח לאישור / ממתין לאישור {name} מ-dd/MM / אושר ב-dd/MM/yyyy HH:mm / שונה אחרי אישור; admin: "שלח לעובד/ת לתיקון ואישור", "פתח מחדש לתיקון"; both: "הורד PDF"), totals bar (9 tiles), the day table (admin: absence picker, "הוסף דיווח" for the employee, the existing pencil + trash per pair). מנהלה sees it read-only. "כל העובדים" → the existing pair table (its query runs only then), ascending with the date + name on every row (the second pair shows "(2)").
- **Employee (`/attendance` "הדיווחים שלי לפי חודש", recruiter + מנהלה):** same table; a missing day offers "הוסף דיווח" + the absence picker; an open pair reads "פתוח — חסרה יציאה" (red) with the edit pencil; approval panel with the exact blockers (each date jumps to its row), "אני מאשר/ת את דוח הנוכחות של {חודש}" disabled until nothing is missing, confirmation "לאחר האישור לא ניתן יהיה לשנות את החודש", then "אושר ב-…" and read-only. Banner "דוח הנוכחות של {חודש} ממתין לאישורך" on her dashboard and /attendance (link), on /m and /m/attendance (text + "היכנס/י מהמחשב כדי להשלים ולאשר"; no approval on mobile — Repair 50 rule unchanged). The dashboard "ימי נוכחות חסרים" card no longer counts a day marked as an absence.
- **Absences:** workday only, never on a day with reports (DB trigger, Hebrew refusal); a report entered on an absence day removes the absence (so a check-in on a day marked חופש works).
- **Audit:** `attendance_absences` and `attendance_month_approvals` joined `audit_log` (CHECK + `bhr_audit_row` branches with Hebrew labels "{name} · היעדרות · dd/MM/yyyy" / "{name} · אישור דוח נוכחות · MM/yyyy"); request = insert, approve = requested→approved, reopen = approved→requested, flag = changed_after_approval. `/audit-log` gained the two entity options.
- **Ended months only (Repair 53, Oren 2026-12-06):** "שלח לעובד/ת לתיקון ואישור" is disabled for the current and future months (wrapper `title` "ניתן לשלוח לאישור רק חודש שהסתיים", `request-approval-wrap`) and `request_attendance_approval` refuses them (`month >= date_trunc('month', bhr_today_il())`, same Hebrew text). This closes Repair 52's known edge (approving the current month locked her check-in until reopen). On 2026-12-06 there were 0 approval rows, so nothing existing was affected.
- **Filter row (fixed Repair 53):** at `lg` the grid is `minmax(0,1fr) minmax(0,1fr) minmax(150px,1fr) minmax(150px,1fr) auto` with `min-w-0` cells; the two selects are `w-full min-w-0` (base-ui's trigger is `w-fit` by default — the overlap cause, together with the dates' 150px minimum) and truncate, the employee select carries the full name as `title`. Verified at 1024 and 1440 with a long name: no control overlaps another or leaves its cell, no horizontal page scroll.
- **Missing day wording (Repair 53):** where the viewer can set an absence (the employee in her open month, admin), a missing workday reads **"אין דיווח — יש לבחור סיבה"** (amber) next to "הוסף דיווח" + the חופש / מחלה / היעדרות picker; read-only viewers (מנהלה, a closed month) keep "אין דיווח". The PDF keeps "אין דיווח". Approval stays blocked until each such day has a report or a reason (re-verified live: 15/11 + 19/11 listed → reason on one → still blocked → reason on both → approve).
- **Monthly bonus (Repair 53, Oren 2026-12-06 — "להוסיף בדוח של נועה את הבונוס החודשי שלה"):** "בונוס החודש (לידיעה)" under the totals in the employee's month view (via my-bonus-overview `month`) and in the ADMIN month view (browser, `['bonus-events']` like /bonuses), and in the PDF after the approval line. Content (Repair 53 follow-up, Oren 2026-12-06): בונוס ₪B · the deals that counted — "נספר לבונוס" and the shekel tier threshold were removed from the screen, the PDF and the payload; ("לקוח · משרה {מספר} {שם} · {מועמד}"), empty → "לא נסגרו עסקאות לבונוס בחודש זה"; current month = actual so far, chip "עד כה" (no forecast). **Information only:** no snapshot/lock/flag — the approval never covers it; "חושב נכון ל-dd/MM/yyyy HH:mm". No bonus model → hidden for the employee, admin sees "לא הוגדר מודל בונוס". **מנהלה does not see another employee's bonus** (bonuses are an admin-only surface — /bonuses, BonusWidget), so the PDF that מנהלה downloads has no bonus block; open for Oren if he wants מנהלה to see it. Parity: bonus + deal list == /bonuses for every tested month (seeded Oct/Nov/current + Noa's real Oct/Nov: ₪1,200 / ₪3,200, 2026-12-06).
- **QA tooling:** `scripts/r52/`, `scripts/r53/` + `npm run test:attendance-month`.

## Employee offboarding — deactivate, never delete (Repair 54, Oren 2026-12-06)

Oren: an employee who leaves is **deactivated**, never deleted; every record she ever created stays. (Prompt file was repair39; it ran as Repair 54.)
- **D1** inactive = cannot sign in (GoTrue ban ≈100 years + all sessions/refresh tokens deleted by `bhr_revoke_user_sessions`, service role only) and every record is kept. **D2** hard delete only for a user with ZERO records — enforced server-side by `delete-user` through `user_offboarding_summary` (counts: attendance_log, attendance_edit_requests incl. reviewed_by, attendance_absences incl. created/updated_by, attendance_month_approvals incl. requested_by, hours_log, transactions service_lead/created_by/approved_by, billing_reports.issued_by, billing_event_emails.sent_by, audit_log actor). **D4** only an active admin deactivates / reactivates / deletes. **D5** open deals at deactivation → the dialog lists them (השמות פתוחות = no close_date and not fallen, checked by default; עסקאות שממתינות לגבייה = a non-cancelled unpaid event, unchecked, with "העברת עסקה שממתינה לגבייה תעביר את הבונוס עליה למוביל החדש.") and `reassign_open_deals` moves ONLY the checked ones' `service_lead` (audit-logged under the admin). Unbilled hours and pending edit requests stay with the employee.
- **DB control (migration `20261206_4_repair54_user_deactivation.sql`):** `current_user_role()` / `current_user_full_name()` return NULL for an inactive user, `bhr_is_active_user()` is new, and every "own row" policy branch checks it; statement-level trigger `trg_<t>_block_inactive` (`bhr_block_inactive_writer`, 42501 "החשבון הושבת. לפרטים פנה למנהל המערכת.") on 14 business tables also closes SECURITY DEFINER RPCs that would authorize on a NULL role (e.g. `save_transaction_with_events`, `approve_attendance_month`). An old access token of an inactive user reads 0 rows everywhere except her own profile row (says inactive) and every write fails (verified). `bhr_attendance_month_open` unchanged — admin still requests / views / reopens / edits an inactive employee's months and downloads her PDF.
- **Guard trigger `trg_profiles_guard_columns`:** status / deactivated_* change only with no `auth.uid()` (service role); `role` only by an admin. ⚠ Closed a pre-existing hole: `profiles_self_update` had no WITH CHECK, so any user could make herself admin over REST (verified closed 2026-12-06).
- **FKs (re-audited):** `attendance_log`, `attendance_edit_requests`, `attendance_absences`, `attendance_month_approvals` (profile_id) CASCADE → **RESTRICT**; hours_log stays NO ACTION; `client_time_log_permissions` and `ms_mail_connections` stay CASCADE (permissions/tokens, not history). Nothing with history can be cascaded away.
- **Pickers (D3):** new work → ACTIVE users only (TransactionDialog מוביל — an inactive current lead stays shown as "name (לא פעיל)" via a disabled item and is kept on save; reassign target; Clients time-log permissions — inactive shown only while already checked; Team). History / filters / reports keep inactive users labelled `(לא פעיל)` and sorted last (`src/lib/userStatus.ts`, `useInactiveNames`): /attendance report picker (Repair 55 depends on it), Hours filter, AuditLog, Transactions + Reports lead filters, dashboards' lead chart / BonusWidget / StatusPicture / Bonuses. ⚠ Deviation: HoursReportDialog keeps inactive users (labelled) — the prompt said active only, but her unbilled hours must stay billable. `list_profiles_for_attendance()` now returns `(id, full_name, role, status)`, active first.
- **Login:** a banned sign-in, a banned recovery/magic link (`error_code=user_banned`) and a session that turns inactive (profile load) all end on /login with "החשבון הושבת. לפרטים פנה למנהל המערכת." (desktop and /m).
- **Other edge-function fixes:** `invite-user` had NO caller check (now active admin, 401/403; an existing e-mail → 409 `user_exists` / `inactive_user_exists` "קיים משתמש לא פעיל עם כתובת זו — ניתן להפעיל אותו מחדש מרשימת הלא פעילים."); `send-approval-email` had no caller check (now an active signed-in user; recipients active only); `impersonate-user` refuses an inactive target (409 "משתמש לא פעיל"); `admin-update-user`, `recruiter-save-deal`, `my-bonus-overview` refuse an inactive caller.
- **Status normalisation (deviation, 2026-12-06):** all 6 profiles had `status='פעיל'` (the old default); normalised to 'active' — the meaning is unambiguous.
- **First real use (Oren 2026-12-06, "נדיה לא עובדת כבר… תנתק את היוזר שלה"):** נדיה צימרמן (administration) deactivated through set-user-active, 0 open deals, no reassignment; 4 sessions revoked, banned; her 244 attendance rows, 1 edit request, 30 deals (lead/created/approved) and 13 billing events byte-identical before/after; shown "(לא פעיל)" in the live /attendance picker. `deactivated_by` is NULL because the caller was a throwaway QA admin (removed afterwards — no real account is ever authenticated by QA); `deactivated_at` = 2026-12-06 16:10 UTC.

## Attendance fill link (Repair 55, Oren 2026-12-06)

Oren: "נדיה לא עובדת כבר ואין לה קונסול" — the employee fills in and approves her month on a public page, the answer lands in the console. Decisions: secure one-time link, **7 days**, any employee (active or deactivated — Repair 54 blocks her login, not the link). **The system sends nothing** (no e-mail / WhatsApp); Oren sends the link.
- **Admin (`/attendance`, one employee, one month — admin only):** "שלח קישור למילוי" next to "שלח לעובד/ת לתיקון ואישור" (ended months only; an approved month → disabled, title says "פתח מחדש לתיקון" first; the RPC refuses too). It runs `create_attendance_fill_link` = `request_attendance_approval` (month opens, strip "ממתין לאישור") + revokes the previous live link + inserts the new hash. Dialog: the full URL `https://app.banani-hr.com/fill/<token>` **shown once**, "העתק קישור", "שלח בוואטסאפ" (`wa.me/?text=` "היי {שם פרטי}, מצרף קישור לדוח הנוכחות של {חודש}. נא להשלים ימים חסרים ולאשר: {URL} (הקישור בתוקף עד dd/MM/yyyy)"), "בתוקף עד dd/MM/yyyy HH:mm". Strip line: "קישור נשלח dd/MM · נפתח n פעמים · בתוקף עד …" / "פג תוקף" / "בוטל" / "שומש — אושר ב-…" + "בטל קישור". Approved through a link → "אושר ע״י {name} דרך קישור מילוי בתאריך …" on the strip AND in the PDF (`approved_snapshot.via = 'fill_link'`).
- **Public page `/fill/:token`:** outside the auth shell (no AuthProvider → never /login) and outside the mobile lock. Logo, "דוח נוכחות — {חודש yyyy}", "שלום {שם פרטי}, נא לעבור על הדוח, להשלים ימים חסרים ולאשר.", then **the same AttendanceCorrectionView as the console** (cards below 768px). After approval: "תודה, הדוח אושר ונשלח", read-only. Expired / used / revoked / invalid → a message page with no data. noindex (meta + `X-Robots-Tag` in vercel.json), `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, no analytics.
- **C2 — the banner opens the correction screen (Oren: "הרעיון הוא שזה יהיה המקום לתקן, לא צריך לגלול למטה"):** "להשלמה ואישור" (dashboard and /attendance) opens a full-height RTL dialog: title "השלמה ואישור — דוח נוכחות {חודש yyyy}", summary bar, "מה נשאר להשלים" (fix in place; a line vanishes when resolved), the full table, the bonus block, sticky approve button (disabled with the blockers → confirmation). After approval "תודה, הדוח אושר" → closes → banner gone. Same data/RLS/RPC as Repair 52. The original no-op was reproduced on the pre-55 build first (URL changed to ?month=…, nothing opened, no scroll).
- **One model:** the Edge Function builds the month with the app's own `attendanceMonth.ts` and the bonus with `bonusMonth.ts` (copied by sync:edge); approval uses the same `bhr_attendance_month_check` as `approve_attendance_month`. A day with only an open check-in is both "missing" and "open" — in TS and SQL alike.
- **Security notes:** only SHA-256(token) (hex) is stored; the 32-byte token is generated in the admin's browser and never reaches the DB (verified: link rows, audit_log, rate table, every Supabase log source incl. 219 attendance-fill requests, the live bundle). `attendance_fill_links` RLS = admin SELECT/INSERT/UPDATE only (no DELETE grant); guard trigger: a signed-in user may only revoke (expiry/usage/hash immutable). `bhr_fill_link_*` and `bhr_fill_rate_hit` = service_role EXECUTE only. Every write re-resolves the link (not used/revoked/expired, month 'requested') and is confined to that profile + month (another month or another profile's row → refused); validations = console's (not in the future, check-out after check-in, same day, absence only on a workday without reports, note ≤ 250). Audit: `attendance_log` changes through a link are written explicitly (table_name 'attendance_log'), absences/approval through the triggers; actor_name = "{name} (קישור מילוי)" (`bhr.audit_actor_name`, transaction-local). Rate limit 30/min per token, 60/min per hashed IP. Any wrong token → one generic answer.
- **Known limit (dated 2026-12-06):** Vercel's own request logs record the `/fill/<token>` path when the page is opened (the URL shape was specified by Oren); the token never appears in Supabase logs, the DB or our code's logs. A leaked link is bounded by 7 days, one approval, and "בטל קישור".
- **sync:edge note:** running `npm run sync:edge` rewrites the generated lib/ of other functions (stale since Repair 49/54, type-only and Repair 49 helpers); Repair 55 kept only `attendance-fill/lib` and reverted the rest, so the repo still matches what is deployed for those functions.
- **First real use (Part E, 2026-12-06):** link for נדיה צימרמן (deactivated), November 2026 — her November request was created by the same call (none existed); expires 13/12/2026 19:42; not opened by QA (open_count 0); created_by NULL (throwaway QA admin removed). Her November (read-only): 22 workdays, 5 reported (22.51 h), 17 missing workdays (08–12, 15–19, 22–26, 29–30/11), 0 open pairs.

## Phase History

Full detail for every phase (diagnosis, QA evidence, commits) lives in
**`DOCS/PHASE-HISTORY.md`** — read that file, not this index, before relying
on any historical detail. ⚠️ Numbering rule: each `Repair N` number is used
once — check the highest number already there before writing a new phase;
see `DOCS/PHASE-HISTORY.md`'s own header for the two times this was nearly
broken.

| Phase | One-line summary |
|---|---|
| Baseline → Phase 3 | Roles/RLS, service_types, suppliers, billing_reports, client financial fields, billing_events table, approval workflow, bonus engine v1 |
| Repair 85: רק מה שחסר + automatic mail search + Paperless rejections | 85b: public sign-up off + handle_new_user ignores metadata role (new logins inactive until invite-user activates); open-sign-up strangers deleted; team_members login-only. Recon switch "רק מה שחסר"/"הכל" (per user); invoice-mail-search searches by itself (15 groups / tick, resumes), new-mail scan, evidence, per-supplier auto-forward rule (off by default); every Paperless answer stored with one-click fixes; portal line + "הורדתי והעברתי" + CSV; Part E users report |
| Repair 86: בדוק מה חדש בפייפרלס | Button in the /cashflow header (all tabs) = one read-only Paperless call + a dialog with the new documents, their matcher status and a link to the row; shared hook with "סנכרן מפייפרלס", 7-minute countdown; paperless-expenses answers `new_documents`; no migration. Real check: 0 new (open: are unprocessed uploads returned by the API?) |
| Repair 87: supplier contact search | "בקשת חשבונית מהספק" really searches: mailbox (two passes), the supplier's site, the web (one Claude search, verified on the page); up to 3 addresses with source + date; none kept 1 day. E-mail 17 → 31 of 157 suppliers. Open: Anthropic credit for the web step |
| Repair 79: /m hours layout on iPhone | Day cards a plain vertical stack (long names wrap beside the amount); entry sheet: title/✕ never overlap, 16px side padding, safe areas, date on its own row + two equal time columns below 420px, 16px inputs; save raced against 10 s → Hebrew error, form kept; no migration |
| Repair 78: רווח והפסד מול עידית | Tab "רווח והפסד" in /cashflow: עידית's P&L PDF read from the mailbox (pnl-sync, read-only) + parsed + validated; console P&L on her basis (Paperless income docs + expenses by tag/supplier suffix, payroll משוער); compare flags (> ₪50 / 5%) + reasons; תזרימי; mapping; PDF/CSV; daily cron |
| Repair 77: taxes in the expenses | Two locked computed rows (מע"מ 18% · מקדמות 11% of actual income before VAT, + "קיזוז מע"מ תשומות (משוער)") at the top of מסים in "הוצאות קבועות", from `CfResult.taxes`; manual מס הכנסה deactivated (double count), ביטוח לאומי ₪7,913, + ניכויים ב.ל ₪1,057 |
| Repair 75: new recipient → client card | In the invoice / receipt / reminder send dialogs a recipient not on the card is "חדש" with a ticked "שמור את … בכרטיס הלקוח"; the edge functions append it to clients.email only after a successful send (never Oren's own addresses, never removes, client mismatch refused). Moroccanoil nofar@ → nofarh@. See "New recipient → saved on the client card (Repair 75)" |
| Repair 72: הערה שלי + בדוק | Notes on recon rows (row / supplier), "בדוק" = Claude routes the note to one intent + noteChecks.ts verifies it against Paperless 18 months back, every card + the bank, aliases, the mailbox; "אשר והחל" (Oren only) links N payments to one consolidated invoice + a supplier rule while the balance lasts; matcher suggests N↔1 series up to 12 months. See "הערה שלי + בדוק (Repair 72)" |
| Repair 70: חשבוניות חסרות במייל | invoice-mail-search: read-only mail search per missing charge (references only), forward to Paperless only on Oren's confirm, a DRAFT to עידית with the PDF, ONE missing-list mail to Oren (Sun–Thu 09–17, else queued), monthly cron run (5th 09:30 → next Sun–Thu; ms-expired banner); panel in התאמת הוצאות |
| Repair 69: התאמת הוצאות + payment methods | 69.0: fixed expenses / taxes paid by card (taxes on Cal 7002 via `tax_card_ref`), AdminDashboard 4 KPI cards removed; 69: tab "התאמת הוצאות" — Paperless expense docs (read-only API sync) ↔ bank + card charges, audited reversible decisions, VAT at risk, close month, PDF for עידית. See "התאמת הוצאות (Repair 69)" |
| Repair 65: Dashboard incl. VAT only · "על העץ" · no old-version flash | Both dashboard cards read ONE incl.-VAT pair (dueIncVat → DueCard + 4-part "יעד החודש" bar); isOpenRecruitment (finance.ts) moves open-גיוס remainders out of "ללא מועד" into "בתהליך גיוס — ייכנס רק באיוש" (never summed); the SW serves HTML network-only (precache = offline fallback), Repair 47 reload removed; no migration. See "Repair 65" |
| Repair 62: תזרים (cash flow) | New admin page `/cashflow`: fixed expenses (35 seeded, editable), bank balance entries, settings; 12-month forecast (inflows a/b/c incl. VAT, expenses, bonus M→M+1, VAT + מקדמות M→M+1, opening from the latest balance to today), every cell drills down; migration 20261210_repair62_cashflow.sql |
| Repair 59: לא הושלמה never cancels a protected event | One predicate `bhr_billing_event_protected` (invoice/receipt number, bill/receipt Paperless issuing/unknown/issued, billed/paid) restores the Repair 45 guard that Repair 48 dropped; dry-run dialog adds the "סטטוס ההפקה בפייפרלס לא ידוע" line. See "Protected billing event (Repair 59)" |
| Repair 56: חשבונית מס/קבלה from the console | Payment date on an invoiced event → "הפקת חשבונית מס/קבלה" (admin; payment lines incl. VAT + ניכוי במקור, one preview), receipt number via buildBillingEventPatch (paid, payment date kept), PDF under receipts/, close-the-bill notice + "סגרתי בפייפרלס" (API cannot close the bill), unknown/reconcile/release like Repair 45/46, thank-you e-mail (send-billing-email kind 'receipt'); edge fn `paperless-receipt`. See "חשבונית מס/קבלה from the console (Repair 56)" above |
| Repair 54: Employee offboarding — deactivate, never delete | profiles.status/deactivated_*, inactive users cannot sign in or read/write (helpers + block triggers + ban + session revoke), set-user-active edge function + Users page (filter, השבת/הפעל מחדש, open-deal reassignment), delete only with zero records, pickers active-only / history labelled "(לא פעיל)", attendance FKs → RESTRICT, self-role-escalation + invite-user/send-approval-email caller checks fixed; נדיה צימרמן deactivated. See "Employee offboarding (Repair 54)" |
| Repair 53: Monthly bonus in the attendance report + ended months only + one-employee day view | "בונוס החודש (לידיעה)" (same engine as /bonuses; employee via my-bonus-overview `month`) on the employee view, admin month view and PDF; approval requests only for ended months (UI + RPC); one employee → day-by-day view for any range (block per month), "אין דיווח — יש לבחור סיבה"; 1024px filter overlap fixed |
| Repair 52: Monthly attendance report + employee approval | Admin month view (every day ascending, weekends/holidays, missing amber, open pair red, totals), חופש/מחלה/היעדרות ללא אישור, request → employee completes + approves → PDF with the approval line, reopen; edit window replaces D5 (current month or a requested past month, recruiter + מנהלה); pair table ascending with date + name on every row; migration `20261206_2_repair52_attendance_month_approval.sql`. See "Monthly attendance approval (Repair 52)" |
| Repair 51: הורד דוח PDF + forecast client filter | Row/multi-select/mobile-drill one-click PDF of the דוח חיוב (jsPDF), report gains תאריך הפקה + תאריך תשלום צפוי, דוח צפי גבייה gains a לקוח filter, ₪27,710 vs ₪39,910 explained (cut-off date, ₪12,200 = invoice 10071); no migration. See "הורד דוח PDF + forecast client filter (Repair 51)" |
| Repair 50: Mobile dashboard + payment reminders | Admin-only read-only `/m/dashboard` (same StatusPicture, one tile per row, drills as full-height sheets, "דשבורד" first tab); "שלח תזכורת" to late clients (eligible = overdue + 3 Israeli business days, one reminder per client, sent on Oren's click from his Outlook with stored PDFs, level 1/2 texts), edge function `send-payment-reminder`, `billing_event_emails.kind/reminder_level`. See "Mobile dashboard + payment reminders (Repair 50)" above |
| `billing_percent` column | Added (later dropped — Repair 19, dead code) |
| Repair 1–14, Repair 5b, 5 (Complete) | Bug fixes: duplicate dates, billing event generation, payment-terms field, two-document billing UI, bonus accrual rules, password-reset loop, UI polish, filters/sorting, save-timeout abort coverage |
| Feature: Impersonation | Admin "התחבר בתור" one-time magiclink login-as |
| Feature: Attendance, Attendance V2 | Check-in/out log, pair display, edit requests, admin approval |
| Feature: Billing Events Engine | Advance as its own event, final_salary reconciliation, manual event add |
| Feature: Billing Reports Accuracy | לגבייה/חויב/שולם totals corrected, AdminDashboard payment-schedule widget |
| Feature: Attendance Admin | Edit both sides of a pair, weekday display, month filter |
| Feature: Approval Notification | Sidebar badge + AdminDashboard card for pending-approval transactions |
| Feature: Form Improvements | גיוס expected/final salary split, הדרכה multi-date billing |
| Fix: Save-Timeout Root Cause | auth.tsx reentrant-lock deadlock; one atomic `save_transaction_with_events` RPC |
| Feature: Mobile Redesign | `/m` landing page, bottom nav, hours/attendance redesign |
| Batch 8 Phase 1–5 | Mobile hard lock; השמה→גיוס merge; advance-as-%-of-commission fix; `/reports` (דוח גיוסים); מנהלה billing permission + הדרכה auto-generation |
| Feature: Expected Payment Date | `due_date`/`due_date_is_manual` columns, trigger-maintained, paid-row freeze |
| Repair 15: Hours Billing Fields | `save_transaction_with_events` gains period/hours columns; hours billing_date = end of report month |
| Repair 16: Bonus Engine | One engine (`bonus.ts`) replaces 3 disagreeing ones; actual=payment_date, forecast=due_date |
| Repair 17: Collection Model | `invoice_date` (real) vs `billing_date` (plan) split; `computeEventStatus` the only status writer; `CollectionForecastDialog` |
| Repair 18: Payment Terms Integrity | `due_date` never invented — SECURITY DEFINER fix + strict terms parser, NULL not 30 |
| Repair 19: מיידי Terms, event_index Integrity, Doc Truth Pass | Two-shape terms (eom/business, 5-business-day מיידי); due_date from invoice_date only (no billing_date fallback); event_index unique constraint; `billing_percent` dropped; this file split out of `CLAUDE.md` |
| Repair 20: Transactions Totals Row | Dynamic סה"כ footer on עסקאות (count + סכום נטו + ממתין לאישור sub-line) from the visible set |
| Repair 21: Amount Terminology & One Finance Engine | `finance.ts`; Transactions columns (−שירות −אישור, +עמלת ספק +הכנסה); סכום נטו → סכום חשבונית / הכנסה / תקבולים everywhere; AdminDashboard widgets on finance.ts |
| Repair 22: Dashboard YTD Finance | Admin dashboard: מתחילת השנה KPI row (contracted סכום חשבוניות, עמלות ספקים, הכנסה, אחוז גבייה), הכנסה by service type (table + donut), deals per lead |
| Repair 23: Annual Finance Report | /reports gains דוח כספי שנתי: by payment month, by deal-close month, client × month matrix + Excel export |
| Repair 24: Audit Log (יומן שינויים) | audit_log + triggers on transactions/billing_events/clients, admin-only /audit-log page, read-side collapse of RPC noise |
| Repair 25: Hours Deals Integrity + Year Filter | שירות משאבי אנוש seeded + one constant; hours deals get service type, end-of-month close date, net amount (forward + backfill of 18); Transactions gains שנה filter |
| Repair 26: Deal Delete, Transactions Filters, QA Width Rule | Root-caused + fixed silent delete failure (hours_log FK): delete_transaction RPC + dialog (release/move hours, billed/paid warning); hours_log audited; Transactions filters (מוביל, סוג שירות, מועד תשלום, חיובים buckets) in the URL; QA widths = desktop 1440/1024, 375 only for /m |
| Repair 27: Bonus = Fully Collected Deals | Bonus engine unit changes from billing event to deal: counts only when every event is paid and covers the contract, at full value, in the last payment month; Bonuses deals table + partial/unknown sections; income figures untouched |
| Repair 28: Collections Dashboard Math | דשבורד גבייה: one helper `collectionMonth` — % = collected ÷ due-this-month (incl. overdue carry-over), never clamped; overdue by `due_date`/`isOverduePayment`, aging + top-10 follow it; W shows amount; no migration |
| Repair 29: Billing Reports Upgrade | Remainder rows (טרם חויב), סטטוס header bucket filter shared with Transactions (`billingBuckets.ts`), תיאור sort, 12 columns fit at 1440, client picker fixed (Card overflow-hidden clipped the dropdown), sidebar reorder; no migration |
| Repair 30: Billing Reports Polish + Company Logo | SortableHead right-aligned everywhere; דוחות חיוב two-line headers + tighter columns + compact client picker (same height as neighbours); company logo (favicon, PWA icons, sidebar, login, mobile, print view, PDFs) via `BrandLogo` + generated assets; no migration |
| Repair 31: Recruiter Portal | Recruiters lose all accounting data at the data layer (RLS lockdown + my_deals / client-picker / hours-clients RPCs); bonus via my-bonus-overview Edge Function (same engine, counts + bonus only); recruiter-save-deal generates billing events server-side (parity proven); new recruiter dashboard (bonus hero, KPIs, chart, open deals), 8-column Transactions, trimmed deal dialog, delete = admin/administration only |
| Repair 32: Recruiter Portal Corrections + Israeli Working Days | Client picker fixed (root cause: corrupted Hebrew literal in the RPC); il_non_working_days + holiday-aware business days (SQL + TS, parity-tested); recruiter bonus hero rewritten (מובטח/צפוי/הערכה, tiles, no conditional wording); שעות החודש = attendance, missing-days card links to the exact dates; recruiter attendance by month with server-enforced current-month edit window |
| Repair 40: Invoiced Column + Placement Status | סכום חשבונית (עסקאות) = actually invoiced (`txInvoicedAgorot`), הכנסה = expected; גיוס placement status פעילה/לא הושלמה via `set_placement_status` (events by planned date, net shrinks, reversible, no auto-generation); last split event follows warranty_end_date (D8); `ps` filter + chip |
| Repair 44: דוח חיוב ללקוח | Selection-bar performa button replaced by a print-ready RTL "דוח חיוב ללקוח" with full placement details (billingReport.ts); `generatePerformaPDF` and the private email it printed removed; not stored; no migration |
| Repair 45: Paperless Phase 3 — issue חשבון עסקה | New `paperless-invoice` edge function + dialog + row action in דוחות חיוב (admin only, גיוס only, Paperless preview first, claim-based duplicate guard, unknown/reconcile, PDF stored in private bucket `paperless-invoices`); migration `20261204_2_repair45_paperless_issue.sql`; first real issuance is done by Oren |
| Repair 46: Issue from the deal dialog, בטל הפקה, Outlook send | Shared `PaperlessEventActions` in דוחות חיוב + the deal dialog; "בטל הפקה" (RPC + PDF moved to released/); Microsoft Graph delegated connection for oren@banani-hr.com (Profile card); "שלח ללקוח" with two PDFs (real jsPDF דוח חיוב), 3 body variants, 60-day upsell rule; `ms_mail_connections` + `billing_event_emails`; 4 edge functions |
| Repair 47: Fallen deals never produce a remainder | `isFallenDeal()` (finance.ts); remainder = 0 for placement_status='not_completed'; BillingReports toggle "עסקאות שנפלו" (`fallen=1`); SW reload on update; no migration |
| Repair 48: Fallen deal net = Σ live events | Trigger `trg_billing_events_sync_fallen_net` keeps a not_completed deal's net in sync on event delete/cancel/insert/amount; same-date re-apply resyncs a stale net; the 2 stale real deals fixed (₪17,100 → ₪3,900); delete confirmation in TransactionDialog; migration `20261205_2_repair48_fallen_net_sync.sql` |
| Repair 49: Admin dashboard "תמונת מצב" | New top section with six rows + hours + bonus lines, every number opens its list (DrillDownDialog); "טרם חויב" card fixed to include no-event remainders (was ₪0 vs ₪71,352); collectionMonth returns its event lists; isPlannedNotBilledBy shared with the forecast dialog; no migration |
| Repair 37: Unsent Popup Width | Unsent-invoices popup widened to 1100px with fixed column widths, sticky header and a 70vh scrolling body; no migration |
| Repair 36: Invoice-Sent Tracking | billing_events gains נשלח ללקוח + תאריך שליחה (auto = תאריך הפקה, manual override); TransactionDialog fields, דוחות חיוב column (13 fit at 1440) + "טרם נשלחו" toggle, system-open popup for admin/administration; `isUnsentInvoiceDue` |
| Repair 35: Clients Table + Recruiter Picker Fix | Clients table gains ימי אחריות + סוג הסכם, explicit status filter, inline active/inactive Switch; `search_clients_for_picker` always returns the selected id (root cause of the recruiter losing the client); `clients.status` CHECK + default |
| Repair 34: Recruiter Portal Cleanup | Open-deals panel + KPI tile removed, one site font (`--font-sans` system stack; print templates no longer Arial; Recharts ticks `fontFamily: 'inherit'`), CTA band separated from the deal list, admin "דשבורד עובד" option removed |
| Repair 33: Recruiter "Upcoming Bonuses" Panel | Forward-looking panel (current month + next three: counted / expected / estimate), deal list with "נכנסת ל{חודש}" chips, CTA band; new --bonus-* palette (recruiter portal only) + contrast script; payload `upcoming[4]` + bonusBar geometry; chart restyled; admin-visible fix for the ['transactions'] cache-key collision; design sketches versioned in docs/design/ |

