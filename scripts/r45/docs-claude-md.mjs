// Repair 45 — documentation edits of App Dev/CLAUDE.md (CRLF-aware, each anchor must be unique).
import { readFileSync, writeFileSync } from 'node:fs'
const f = new URL('../../CLAUDE.md', import.meta.url)
let s = readFileSync(f, 'utf8')
const crlf = s.includes('\r\n')
s = s.replace(/\r\n/g, '\n')
const rep = (from, to) => {
  if (s.split(from).length !== 2) throw new Error('anchor not unique/found: ' + from.slice(0, 80))
  s = s.replace(from, to)
}

// file map
rep("│   │   ├── _shared/paperless.ts        # Repair 43:",
`│   │   ├── paperless-invoice/          # Repair 45: ISSUE a חשבון עסקה in Paperless. index.ts (verify_jwt, wires the REAL Paperless helper only) + handler.ts (all logic, dependency-injected so scripts/r45/harness.mjs runs it with a MOCK Paperless — no env flag can swap the mock in production) + generated lib/. POST { action: 'preview'|'issue'|'reconcile'|'fetch_pdf', event_id, … }; admin only (403 for מנהלה/recruiter); every D2 rule re-checked from DB data; responses are HTTP 200 { ok:false, code, error(Hebrew), iCode } for Paperless/business errors. Deploy: npm run sync:edge && npm run deploy:edge -- paperless-invoice
│   │   ├── _shared/paperless.ts        # Repair 43 (+ Repair 45: PaperlessError.status/sMessage, paperlessIssueMessage(), isDefiniteRefusal(), MSG_ALLOCATION):`)
rep("│   │   ├── billingReport.ts            # Repair 44:",
`│   │   ├── paperlessBill.ts            # Repair 45: pure rules SHARED by the browser and the paperless-invoice edge function (copied by sync:edge): chargeTypeOf (moved here from billingReport — ONE derivation for the report and the Paperless item line), buildItemLine, billEligibility (D2, Hebrew reasons), buildBillPayload (notify 1/1, NO sCurrency), vatAgorot, pdfStoragePath/pdfDownloadName, isStaleIssuing
│   │   ├── paperlessInvoice.ts         # Repair 45: browser caller of the edge function (callPaperlessInvoice — never throws, one call per click, no retry) + downloadStoredInvoice (signed URL → blob link with the Hebrew file name)
│   │   ├── billingReport.ts            # Repair 44:`)
rep("│   │   ├── PaperlessLinkSection.tsx    # Repair 43:",
`│   │   ├── PaperlessIssueDialog.tsx    # Repair 45: "הפקת חשבון עסקה בפייפרלס" (admin only). mode 'issue': console summary (card + ח.פ, item line, before VAT, 18% VAT, total, "המסמך יופק בפייפרלס ולא יישלח ללקוח") → Paperless PREVIEW requested once on open (image + "מספר צפוי: N", never shown as the real number; "הפק חשבון עסקה" disabled until it loads; iCode 5 → message + manual "נסה שוב") → issue → success (הורד חשבון עסקה · דוח חיוב ללקוח · "הורד PDF מפייפרלס" when no PDF). mode 'reconcile' (status unknown): "בדוק בפייפרלס" → matches → "זה המסמך" / "לא הופק מסמך — אפשר הפקה חוזרת"
│   │   ├── PaperlessLinkSection.tsx    # Repair 43:`)
// migrations
rep("│       ├── 20261204_repair43_paperless_client_links.sql #",
`│       ├── 20261204_2_repair45_paperless_issue.sql # Repair 45: billing_events.paperless_issue_status/_started_at/_document_id/_pdf_path/_error (+CHECK), bhr_claim_paperless_issue(), guard trigger trg_billing_events_guard_paperless, save_transaction_with_events + bhr_apply_placement_status protect issuing/unknown/issued events, private bucket paperless-invoices (+ pi_read_admin)
│       ├── 20261204_repair43_paperless_client_links.sql #`)
// schema
rep("  cancelled_reason text              -- Repair 40:",
`  paperless_issue_status text NULL CHECK IN ('issuing','issued','failed','unknown')   -- Repair 45 — the duplicate guard. Written ONLY by bhr_claim_paperless_issue / the paperless-invoice edge function (service role); a trigger rejects any other writer (42501 paperless_columns_server_only)
  paperless_issue_started_at timestamptz NULL, paperless_document_id text NULL, paperless_pdf_path text NULL, paperless_issue_error text NULL
  cancelled_reason text              -- Repair 40:`)
// replace the "Phase 3 note (not built)" line
rep("- **Phase 3 note (not built):** an unlinked deal client will be offered an inline Paperless card creation from the console details (needs a ח.פ).",
`- **Phase 3 note:** issuing is built (Repair 45, next section). Inline creation of a Paperless card for an unlinked client (e.g. הפניקס בית השקעות) is still NOT built — the issue action is disabled for it with "יש לקשר את הלקוח לפייפרלס (עמוד הלקוחות)".

---

## Issue a חשבון עסקה in Paperless (Repair 45, 2026-12-04)

From **דוחות חיוב** Oren (admin only) issues a real חשבון עסקה (Paperless \`iType 0\`, business "אורן בנני"). The console then writes the number + date on the row exactly as if typed by hand and stores the PDF. **The document is never sent to the client by Paperless** — Oren sends it from Outlook together with the "דוח חיוב ללקוח".

**Decisions (Oren 2026-12-04):**
- **D1 admin only** — UI hides the action for מנהלה/recruiters AND the edge function returns 403 (verified for both roles).
- **D2 eligibility** (\`billEligibility\`, the same function in the browser tooltip and the server re-check): גיוס · no \`invoice_number\` and not cancelled · deal approved · client linked (\`clients.paperless_client_id\`) · \`custom_fields.position_number\` and \`candidate_number\` · amount > 0 · charge type derivable · no issue in progress/unknown/issued. Otherwise the button is disabled with the exact Hebrew reason as its tooltip.
- **D3 content:** one item "גיוס · משרה <position_number> · מועמד <candidate_number> · <מקדמה | 30% | 70% | 100%>" (\`chargeTypeOf\`, shared with the Repair 44 report), \`dCount 1\`, \`dPrice\` = event amount before VAT, \`bVAT0 false\`, client = \`{ sPaperlessID }\` only, \`sUniqueID = BHR-EV-<event id>\` (preview: \`…-PREVIEW\`), no remark, no date, **\`iNotifyClientByEmail: 1, iNotifyClientBySMS: 1\` (1 = DON'T notify)**, **no \`sCurrency\`** (⚠ sending \`sCurrency:'ILS'\` made Paperless demand a currency rate — iCode 17 "שער מטבע חסר" — verified live; ILS is the default). No position name / candidate name ever leaves the console (unit-tested).
- **D4 preview first:** the dialog requests a Paperless preview (\`bIsPreview:true\`) when it opens: JPG + "מספר צפוי: N" (the real next number, shown only as expected). "הפק חשבון עסקה" is disabled until it loads. iCode 5 → "פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות" + manual "נסה שוב" (no automatic retry). Can be removed later by dropping the preview step in \`PaperlessIssueDialog\`.
- **D5 after issuing:** \`buildBillingEventPatch(event,'invoice_number',N)\` (the ONE status/pairing logic, shared into the edge function by sync:edge) + \`invoice_date\` = today in Asia/Jerusalem → status \`billed\`, the due_date trigger fires, \`invoice_sent\` stays false. The PDF is downloaded **immediately** (presigned S3 link valid 2h) to the private bucket \`paperless-invoices\` at \`<console client id>/<invoice number>.pdf\` — the S3 URL is never stored. No URL in the create response → ONE \`documents.search\` (Bill + number, client-side filter). Still no PDF → the number is written anyway and the row shows "הורד" (= action \`fetch_pdf\`). Row UI lives INSIDE the existing מספר חשבון עסקה cell (no new column; column width unchanged — measured 84px with and without it): "הפק" / "בדוק" / "PDF" / "הורד". Download = signed URL (120s) → blob link named \`חשבון עסקה <N> - <client>.pdf\`.
- **D6 no duplicates (Paperless \`sUniqueID\` only guards 60s):** RPC \`bhr_claim_paperless_issue(event_id)\` (SECURITY DEFINER, admin only, \`SELECT … FOR UPDATE\`) sets \`issuing\` only if no invoice number and status is NULL or \`failed\`; otherwise it raises. The edge function claims BEFORE the Paperless call. Outcomes: success → \`issued\`; a definite refusal (HTTP 400/200 carrying an iCode) → \`failed\` + error (retry needs a new claim); **timeout / network / 5xx / no document number / unexpected exception → \`unknown\`** (never retried, blocks issue AND preview). DB guard trigger: the \`paperless_*\` columns change only via the claim RPC or the service role; an \`issuing\`/\`unknown\` event cannot be deleted or re-amounted. \`save_transaction_with_events\` (DELETE and work_end_date cancel), \`bhr_apply_placement_status\` (kept + warning code \`issued_after_status_date\`) and \`reconcileFinalSalaryBillingEvents\` (locked set) all protect \`issuing\`/\`unknown\`/\`issued\` events; a \`failed\` event is an ordinary pending event again (a deal save may regenerate it — its paperless_* columns reset to NULL, equivalent for the claim). An \`issuing\` claim older than 5 minutes is "stale" and handled like \`unknown\`.
- **D7 reconcile an \`unknown\` row** ("בדוק בפייפרלס"): ONE \`documents.search\` (client, today−1 … today+1), client-side Bills whose \`iAmount100\` equals the event amount and whose number is not already on another event. 1 match → "זה המסמך"; several → Oren picks; none → warning "ודא בפייפרלס שלא הופק מסמך לפני הפקה חוזרת" + "לא הופק מסמך — אפשר הפקה חוזרת" (→ \`failed\`). Confirming makes **no second Paperless call** (the candidate comes from the search result; the server re-checks amount, number reuse and that the PDF URL is an \`*.amazonaws.com\` https link). ⚠ The prompt asked to also match the item line text — \`documents.search\` returns NO line items, so that match is impossible (amount + client + window only).
- **D8 rate limit:** every Paperless-calling action is one user click; no polling, no background jobs, no automatic retry. iCode 5 → busy message; iCode 11 → "שגיאת מספר הקצאה — יש לחדש את החיבור לחשבונית ישראל בפייפרלס"; other → "שגיאה מפייפרלס (קוד N): <sMessage>"; \`aParams\` never echoed. ⚠ A real issue right after the preview may itself hit iCode 5 (the limit is shared and tight): the row goes \`failed\`, Oren waits and clicks again.
- **D9 edge function \`paperless-invoice\`:** see the file map. Reuses \`_shared/paperless.ts\`; the key only ever comes from the \`PAPERLESS_API_KEY\` secret.
- **Audit:** the claim runs under the admin's own JWT (the audit log names them); the finalizing writes run as the service role ("מערכת"). New columns have Hebrew labels in \`auditLabels.ts\`.
- **Known limits (dated 2026-12-04):** (1) if Oren clears the invoice number of an \`issued\` row (e.g. after cancelling the document in Paperless) the row stays \`issued\` and cannot be issued again from the console — a deliberate safety; resetting needs a DB update. (2) A bucket-filtered list (e.g. only "טרם חויב") drops the row after issuing, which closes the dialog's success screen (the data is saved). (3) Inline Paperless card creation for unlinked clients is not built.
- **QA tooling:** \`scripts/r45/\` — \`harness.mjs\` (real handler + real DB + MOCK Paperless: 90+ checks), \`qa-setup.mjs\` + \`qa45.mjs\` (headless Chrome over CDP; \`cdp.mjs\` wraps fetch so \`issue\`/\`reconcile\`/\`fetch_pdf\` can NEVER reach the real function), \`cleanup.mjs\`. Real Paperless calls in the phase: 3 \`invoices.create\` previews (one rejected with iCode 17 before the currency fix), 0 searches, **0 real documents** — Oren does the first real issuance himself.`)

// phase history table
rep("| Repair 37: Unsent Popup Width |",
`| Repair 45: Paperless Phase 3 — issue חשבון עסקה | New \`paperless-invoice\` edge function + dialog + row action in דוחות חיוב (admin only, גיוס only, Paperless preview first, claim-based duplicate guard, unknown/reconcile, PDF stored in private bucket \`paperless-invoices\`); migration \`20261204_2_repair45_paperless_issue.sql\`; first real issuance is done by Oren |
| Repair 37: Unsent Popup Width |`)

writeFileSync(f, crlf ? s.replace(/\n/g, '\r\n') : s)
console.log('CLAUDE.md updated')
