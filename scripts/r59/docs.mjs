// Repair 59 docs — UTF-8 edits; each replacement must match exactly once.
import { readFileSync, writeFileSync } from 'node:fs'
const rep = (file, pairs) => {
  let s = readFileSync(file, 'utf8')
  for (const [a, b] of pairs) {
    const n = s.split(a).length - 1
    if (n !== 1) throw new Error(`${file}: ${n} matches for ${a.slice(0, 80)}`)
    s = s.replace(a, () => b)
  }
  writeFileSync(file, s, 'utf8')
}
const PRED = '**protected billing event** (see "Protected billing event (Repair 59)")'
rep('CLAUDE.md', [
  // Repair 45 D6 reference
  ['`bhr_apply_placement_status` (kept + warning code `issued_after_status_date`)',
   '`bhr_apply_placement_status` (kept + warning code `issued_after_status_date` — the ' + PRED + ')'],
  // Repair 58 open issue → closed
  ['- ⚠️ **Open issue found during Repair 58 QA (verified 2026-12-08, NOT fixed — outside scope):**',
   '- ✅ **CLOSED by Repair 59 (2026-12-09)** — was: **Open issue found during Repair 58 QA (verified 2026-12-08):**'],
  ['Unrelated to Repair 58 (neither function references the new columns).\n',
   'Unrelated to Repair 58 (neither function references the new columns). Fixed by the one predicate `bhr_billing_event_protected` — see "Protected billing event (Repair 59)"; the Repair 45 harness passes in full again (92/92, 2026-12-09).\n'],
  // Repair 40 D3
  ['— **unless a חשבון עסקה/קבלה exists** (never auto-cancelled; kept + warning "אירוע חיוב שהופק לאחר תאריך הסטטוס — יש לבדוק ידנית").',
   '— **unless the event is a ' + PRED + '** (never auto-cancelled; kept + warning "אירוע חיוב שהופק לאחר תאריך הסטטוס — יש לבדוק ידנית").'],
  // Repair 48 + new section after it
  ['- QA tooling: `scripts/r48/` ([TEST-R48] only); backup of the two deals before the fix: `backups/R48-fallen-deals-before.json` (gitignored).\n',
   '- QA tooling: `scripts/r48/` ([TEST-R48] only); backup of the two deals before the fix: `backups/R48-fallen-deals-before.json` (gitignored).\n' +
   '- ⚠️ The Repair 48 migration re-created `bhr_apply_placement_status` WITHOUT the Repair 45 Paperless guard (regression, found by Repair 58, fixed by Repair 59). Protected events: ' + PRED + '. **Whoever re-creates this function again must keep `bhr_billing_event_protected(be) as has_doc`.**\n' +
   '\n## Protected billing event (Repair 59, 2026-12-09)\n\n' +
   'THE one rule for "a placement fall (לא הושלמה) never cancels this event". SQL function `public.bhr_billing_event_protected(be billing_events) → boolean` (IMMUTABLE; EXECUTE revoked from public/anon/authenticated — called only inside SECURITY DEFINER code). An event is **protected** when ANY holds:\n' +
   '- `invoice_number` is set (non-blank);\n- `receipt_number` is set (non-blank);\n- `paperless_issue_status` ∈ (`issuing`, `unknown`, `issued`) (Repair 45 — incl. `issued` whose number was cleared);\n- `paperless_receipt_status` ∈ (`issuing`, `unknown`, `issued`) (Repair 56);\n- `status` ∈ (`billed`, `paid`) (the Repair 40 rule, kept).\n\n' +
   'A `failed` issue is NOT protected (ordinary pending event, Repair 45 D6). **Used by** `bhr_apply_placement_status` (the `has_doc` column of its `live` CTE): a protected event whose planned date is after the status date (or undated) is kept and returned in `warnings` with `code: issued_after_status_date` + (Repair 59) `paperless_unknown` (bill or receipt status `unknown`), `paperless_issue_status`, `paperless_receipt_status`. The dry-run dialog (`PlacementStatus.tsx`) adds under such an event "סטטוס ההפקה בפייפרלס לא ידוע — האירוע נשמר; יש לבדוק בפייפרלס" (`PLACEMENT_UNKNOWN_ISSUE_TEXT`, `data-testid=placement-warning-unknown`). **Consistency:** a protected event is never tagged `placement_not_completed`, so reversal never touches it; it stays in the fallen net (= Σ non-cancelled events — the Repair 48 trigger and re-apply resync count it). Everything else in the function is the Repair 48 body unchanged. Migration `20261209_repair59_protected_event_predicate.sql`. QA tooling: `scripts/r59/` (`harness.mjs` — 6 protected states × dry run / fall / net / re-apply / new date / reversal + plain + failed, 88 checks through the real RPC; `qa-ui.mjs` + `cdp.mjs` — live dry-run dialog at 1440 + 1024; `checksums.mjs`, `real-audit.mjs`, `apply.mjs`, `seed.mjs`).\n'],
  // file map migration line
  ['│       ├── 20261208_2_repair58_allocation_number.sql # Repair 58:',
   '│       ├── 20261209_repair59_protected_event_predicate.sql # Repair 59: bhr_billing_event_protected() (THE protected-event predicate) + bhr_apply_placement_status uses it (restores the Repair 45 guard Repair 48 dropped; warnings carry paperless_unknown)\n│       ├── 20261208_2_repair58_allocation_number.sql # Repair 58:'],
  // phase index
  ['| Repair 56: חשבונית מס/קבלה from the console |',
   '| Repair 59: לא הושלמה never cancels a protected event | One predicate `bhr_billing_event_protected` (invoice/receipt number, bill/receipt Paperless issuing/unknown/issued, billed/paid) restores the Repair 45 guard that Repair 48 dropped; dry-run dialog adds the "סטטוס ההפקה בפייפרלס לא ידוע" line. See "Protected billing event (Repair 59)" |\n| Repair 56: חשבונית מס/קבלה from the console |'],
])
// placement.ts file-map line
rep('CLAUDE.md', [['fmtIsoDate (dd/MM/yyyy by string slice), placementErrorMessage (RPC codes → Hebrew)',
  'fmtIsoDate (dd/MM/yyyy by string slice), placementErrorMessage (RPC codes → Hebrew), (Repair 59) PLACEMENT_UNKNOWN_ISSUE_TEXT']])
rep('DOCS/PHASE-HISTORY.md', [
  ['Found (not fixed): placement "לא הושלמה" cancels an `unknown` bill event since Repair 48 (Repair 45 harness 1 FAIL) — see CLAUDE.md.',
   'Found (not fixed): placement "לא הושלמה" cancels an `unknown` bill event since Repair 48 (Repair 45 harness 1 FAIL) — see CLAUDE.md. **Closed by Repair 59 (2026-12-09).**'],
])
let ph = readFileSync('DOCS/PHASE-HISTORY.md', 'utf8').replace(/\s*$/, '\n')
ph += '| Repair 59: "לא הושלמה" never cancels a protected billing event (issuing / unknown / issued) | `20261209_repair59_protected_event_predicate.sql` | ✅ Live (2026-12-09) | Commit 03985f5, bundle index-D-D-jyzQ.js on app.banani-hr.com. **Root cause:** the Repair 48 migration re-created `bhr_apply_placement_status` from the Repair 40 body and dropped the Repair 45 line `or coalesce(be.paperless_issue_status,\'\') in (\'issuing\',\'unknown\',\'issued\')` from `has_doc` (live body was byte-identical to the R48 file). **Fix:** ONE predicate `bhr_billing_event_protected(billing_events)` = invoice number · receipt number · bill Paperless status issuing/unknown/issued · receipt Paperless status issuing/unknown/issued (Repair 56) · status billed/paid; the function uses it as `has_doc`, the rest is the Repair 48 body. Warnings now carry `paperless_unknown` + both statuses; the dry-run dialog adds "סטטוס ההפקה בפייפרלס לא ידוע — האירוע נשמר; יש לבדוק בפייפרלס". Read back: function uses the predicate, resync kept, 0 U+FFFD, predicate EXECUTE only postgres/service_role. **QA:** Repair 45 harness 92/92 (0 FAIL — was 1), Repair 48 13/13, Repair 56 99/99, Repair 58 31/31; Repair 47 `qa47.mjs` 50 PASS / 5 FAIL — all five are stale checks, not regressions (dated real-data "₪17,100 phantom on 2026-12-05" = 0 since Repair 48 fixed those deals; "phantom reproduced" is now impossible by the Repair 48 trigger; UI rounds ₪75,951.70 to 75,952; the ps-filter row count follows), and no R47 event carries a Paperless state, so the predicate is identical to the old one for them. New `scripts/r59/harness.mjs` 88/88 through the real RPC (issuing, unknown, issued, invoice number only, receipt unknown, receipt number: dry run = fall result and writes nothing, kept + warning, plain future event cancelled `placement_not_completed`, net = Σ survivors 1,600 + mirror, original 3,000 kept, re-apply = noop, new date keeps it, reversal restores exactly; plain deal unchanged; `failed` not protected). Live UI dry run at 1440 + 1024: RTL, all sections, the unknown line only on the unknown event, new value ₪2,100, no horizontal scroll, no Paperless/Microsoft call, nothing written. Real-data checksums (transactions, billing_events, clients, profiles, PDFs) identical before/after; no real event had been cancelled by the bug (read-only audit: 0 rows; 2 fallen real deals). TEST data 0. |\n'
writeFileSync('DOCS/PHASE-HISTORY.md', ph, 'utf8')
let m = readFileSync('../BHR-CONSOLE-MEMORY.md', 'utf8').replace(/\s*$/, '\n')
m += '\n**2026-12-09 — Repair 59 live:** marking a deal "לא הושלמה" again never cancels a billing event that has (or may have) a document: one DB predicate `bhr_billing_event_protected` = invoice number, receipt number, Paperless bill or receipt status issuing/unknown/issued, or status billed/paid. Such an event is kept, stays in the deal value, and the confirmation lists it under "אירוע חיוב שהופק לאחר תאריך הסטטוס — יש לבדוק ידנית"; when its Paperless status is unknown it adds "סטטוס ההפקה בפייפרלס לא ידוע — האירוע נשמר; יש לבדוק בפייפרלס". Cause: Repair 48 re-created the function without the Repair 45 guard. No real event was affected. Closes the Repair 58 open item.\n'
writeFileSync('../BHR-CONSOLE-MEMORY.md', m, 'utf8')
console.log('docs ok')
