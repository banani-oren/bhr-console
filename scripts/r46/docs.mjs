// Repair 46 — docs + memory (CRLF-safe: reads, normalises, restores the original line ending).
import { readFileSync, writeFileSync } from 'node:fs'
const R = 'C:/Users/Oren/BHR Console/'
function patch(file, fn) {
  const raw = readFileSync(R + file, 'utf8')
  const crlf = raw.includes('\r\n')
  let s = raw.replace(/\r\n/g, '\n')
  s = fn(s)
  writeFileSync(R + file, crlf ? s.replace(/\n/g, '\r\n') : s)
  console.log('patched', file)
}
const after = (s, marker, add) => { if (!s.includes(marker)) throw new Error('missing marker: ' + marker.slice(0, 60)); return s.replace(marker, () => marker + add) }
const before = (s, marker, add) => { if (!s.includes(marker)) throw new Error('missing marker: ' + marker.slice(0, 60)); return s.replace(marker, () => add + marker) }

const SECTION = `## Issue from the deal dialog, בטל הפקה, Outlook + send to client (Repair 46, 2026-12-05)

Oren (admin — the only user who issues) completes the whole flow from one place: issue the חשבון עסקה → send it from **his own Outlook mailbox** to the client with two PDFs → the row is marked "נשלח ללקוח" automatically. Plan + decisions: \`plans/paperless-integration.md\` (section "תוצאת Repair 46").

- **Part A — issue also in the deal dialog.** ONE shared component \`PaperlessEventActions\` (הפק/בדוק, PDF, הורד, שלח ללקוח, בטל הפקה + the three dialogs) is rendered inside the מספר חשבון עסקה cell of דוחות חיוב AND under the invoice-number input of every billing event in \`TransactionDialog\` (\`BillingEventsPanel\` → \`BillingEventRow\`, prop \`paperless\`, \`showLabels\`). Same \`billEligibility\` reasons, same dialog / RPC / edge function. After an issue/release/send both the dialog's event list (\`onChanged\`) and the queries \`billing_events_dashboard\`, \`billing_reports_deals\`, \`billing_events\` refresh. Admin only (hidden for מנהלה/recruiter; verified).
- **Part B — "בטל הפקה"** (admin only, both places). Confirmation dialog: "הפעולה מנקה את מספר חשבון העסקה מהשורה ומשחררת אותה להפקה חוזרת. היא לא מבטלת דבר בפייפרלס." + required checkbox "ביטלתי / מחקתי את המסמך בפייפרלס" (+ warning "ודא בפייפרלס שלא הופק מסמך" for \`unknown\`). RPC \`bhr_release_paperless_issue(event_id, confirmed)\` (SECURITY DEFINER, admin only, EXECUTE authenticated): refuses a paid event ("לא ניתן לבטל הפקה של חיוב ששולם"; also on receipt number / payment date), requires status issued/unknown/failed or a stale (>5 min) issuing, and clears invoice_number / invoice_date / invoice_sent / invoice_send_date / invoice_send_date_is_manual / status + every \`paperless_*\` column — the result equals clearing the number by hand (\`buildBillingEventPatch\`; proven against it for approved, cancelled and future-billing-date rows). Edge function \`release-paperless-issue\` calls the RPC under the caller's JWT, then MOVES (never deletes) the PDF to \`paperless-invoices/released/<client_id>/<old_number>-<yyyymmddhhmmss>.pdf\` (a failed move is a warning, the release stands). The audit trigger records it under the admin's name (verified: invoice_number old→null, paperless_issue_status old→null). **Nothing is cancelled in Paperless** — Oren cancels/deletes the document there himself.
- **Part C — Outlook connection (Microsoft Graph, delegated).** App "BHR Console - Mail": tenant \`a8400b6e-c40e-4dee-be1e-f01bbf2f2039\`, client id \`cdbf64a3-99dc-40a1-b721-28b50586b607\`, scopes \`Mail.Send offline_access User.Read\`, redirect \`https://szunbwkmldepkwpxojma.supabase.co/functions/v1/ms-oauth-callback\`. Secrets (Supabase edge secrets, never in git): \`MS_TENANT_ID\`, \`MS_CLIENT_ID\`, \`MS_CLIENT_SECRET\` (valid to 12/2028 — **renew before it expires**), \`TOKEN_ENC_KEY\` (random 32 bytes, AES-GCM). Table \`ms_mail_connections\` (RLS on, **no policy, all privileges revoked from anon/authenticated** — verified unreadable/unwritable for admin, מנהלה, recruiter, anon); status only via RPC \`get_my_mail_connection()\` (admin) → \`{connected, ms_upn, connected_at, last_error}\`. \`ms-oauth-start\` (verify_jwt, admin) returns the Microsoft URL (PKCE S256, \`prompt=select_account\`, \`login_hint=oren@banani-hr.com\`, AES-GCM-encrypted state carrying profile id + verifier + nonce, 10-minute TTL). \`ms-oauth-callback\` (**verify_jwt=false** — Microsoft redirects the browser; protected by the encrypted state) accepts only oren@banani-hr.com (UPN **or** primary mail), stores the refresh token encrypted, always answers 302 to \`https://app.banani-hr.com/profile?outlook=connected\` or \`?outlook=error&reason=<state|denied|code|forbidden|token|no_refresh|me|wrong_account|store>\`. The refresh token **rotates on every use** (the new one is stored). \`invalid_grant\` → \`last_error\` set → "החיבור לאאוטלוק פג — יש לחבר מחדש". UI: Profile card "חיבור לאאוטלוק" (admin only) + the same connect button inside the send dialog.
- **Part D — "שלח ללקוח".** Entry points: success step of \`PaperlessIssueDialog\` and the row action (both places). \`SendBillingEmailDialog\`: recipient chips (prefilled from \`clients.email\` split on , ; whitespace + the Paperless card email, validated, de-duplicated case-insensitively, ≥1 required, ≤10, no CC/BCC), fixed subject \`BANANI HR | חשבון עסקה <N>\`, attachments \`חשבון עסקה <N> - BANANI HR.pdf\` (the stored Paperless PDF) + \`דוח חיוב - <N>.pdf\` (the דוח חיוב ללקוח generated **in the browser** by jsPDF with the embedded OFL font Noto Sans Hebrew in \`public/fonts/\` + \`src/lib/bidi.ts\`; ⚠ jsPDF always runs its own bidi, so the code passes \`{isInputVisual:true,isOutputVisual:true}\` after its own visual reordering — the print-window report of Repair 44 is unchanged and both share \`billingReportShared.ts\`). Body variants (\`billingEmail.ts\`, fixed texts, no emoji): **A** advance (\`advance_applied > 0\`), **B** the first/single non-advance split, **C** the last of ≥2 non-advance splits (a middle split of a 3+ split deal reads as B). "הוסף הצעה": checked by default only if no e-mail with an upsell went to the client in the last 60 days; two fixed options (משרות נוספות / הדרכות), default = the one NOT used last. Body is editable; "אפס לנוסח המקורי". Edge function \`send-billing-email\` (verify_jwt, admin 403 otherwise; \`handler.ts\` dependency-injected like \`paperless-invoice\`) **re-validates everything server-side** (event has a number + stored PDF, recipients, body ≤ 6000, report ≤ 2 MB and \`%PDF-\`; the subject and attachment names are built by the server — the client cannot choose them), 30-second double-click guard (\`too_soon\`), refreshes the token, \`POST /me/sendMail\` with \`saveToSentItems:true\` (202 = success). **Success:** log row in \`billing_event_emails\` (\`graph_status='sent'\`), \`invoice_sent=true\`, \`invoice_send_date\` = today (Asia/Jerusalem) through \`buildBillingEventPatch\` (manual flag set when today ≠ invoice_date). **Failure:** Hebrew error, nothing marked, a log row \`failed:<status>\`. No automatic retry. "נשלח כבר ב־dd/MM/yyyy" appears when a send is already logged. \`billing_event_emails\`: admin SELECT only, inserts only by the service role.
- **Deviations / decisions to remember (2026-12-05):** the callback accepts UPN or primary \`mail\` = oren@banani-hr.com (tenant aliases); the release RPC computes the recomputed status with the Asia/Jerusalem date (the browser manual clear uses the UTC date — differs only in the 00:00–03:00 window); the subject prefix \`[TEST-R46] \` is accepted server-side **only** when the single recipient is oren@banani-hr.com (QA sends); the Mail app secret is a delegated-flow client secret, not a certificate.
- **Known limits (dated 2026-12-05):** (1) the real Outlook consent and a real send were NOT performed in the phase (needs Oren's own Microsoft login) — verified instead against a mock Microsoft with the real handlers + real DB, and the deployed functions for role gates and the authorize URL; first real send is Oren's (see plan doc). (2) A \`[TEST]\` real send goes only to oren@banani-hr.com. (3) The report PDF is generated from the rows as loaded in the browser; if two admins edit at once the PDF reflects the sender's view.
- **QA tooling:** \`scripts/r46/\` — \`qa-release.mjs\` (RPC + deployed edge function vs real DB), \`qa-mail.mjs\` (real OAuth + send handlers, real DB, MOCK Microsoft; 70+ checks), \`qa-deployed.mjs\` (role gates, authorize URL, REST/RPC access by role), \`qa-ui.mjs\` (headless Chrome over CDP on the live app; \`cdp.mjs\` wraps fetch so \`paperless-invoice\`, \`send-billing-email\` and \`ms-oauth-start\` can NEVER reach the real functions), \`pdf-sample.mjs\` + \`raster.mjs\` (render the PDF and look at it), \`seed.mjs\`/\`qa-seed.mjs\`/\`cleanup.mjs\` ([TEST-R46] data only; all cleaned, verified 0).

`

const FILEMAP = `│   │   ├── send-billing-email/         # Repair 46: POST {event_id,to[],body,upsell_key,report_pdf_b64}; admin only. handler.ts (dependency-injected, QA runs it against a MOCK Microsoft) + index.ts + generated lib/. Graph /me/sendMail from Oren's own mailbox
│   │   ├── ms-oauth-start/ , ms-oauth-callback/  # Repair 46: Outlook connection (PKCE, encrypted state; callback is verify_jwt=false). Shared Deno code in _shared/{tokenCrypto,msGraph,msOauth}.ts (copied by sync:edge)
│   │   ├── release-paperless-issue/    # Repair 46: bhr_release_paperless_issue RPC under the caller's JWT + MOVE of the PDF to released/
`

const HIST_ROW = `| Repair 46: Issue from the deal dialog, בטל הפקה, Outlook send | Shared \`PaperlessEventActions\` in דוחות חיוב + the deal dialog; "בטל הפקה" (RPC + PDF moved to released/); Microsoft Graph delegated connection for oren@banani-hr.com (Profile card); "שלח ללקוח" with two PDFs (real jsPDF דוח חיוב), 3 body variants, 60-day upsell rule; \`ms_mail_connections\` + \`billing_event_emails\`; 4 edge functions |
`

patch('App Dev/CLAUDE.md', (s) => {
  s = before(s, '## Billing Events — Business Logic\n', SECTION)
  s = before(s, '│   │   ├── _shared/paperless.ts', FILEMAP)
  s = after(s, '│       ├── 20261204_repair43_paperless_client_links.sql', '')
  s = before(s, '│       └── 20261017_2_hours_deals_backfill.sql', '│       ├── 20261205_repair46_release_and_outlook.sql # Repair 46: ms_mail_connections (no client access), billing_event_emails (admin SELECT), get_my_mail_connection(), bhr_release_paperless_issue()\n')
  s = before(s, '| Repair 37: Unsent Popup Width |', HIST_ROW)
  s = s.replace('│   │   ├── PaperlessIssueDialog.tsx    # Repair 45:', '│   │   ├── PaperlessEventActions.tsx   # Repair 46: THE shared admin-only row/deal-dialog actions (הפק/בדוק/PDF/הורד/שלח ללקוח/בטל הפקה). Also new: ReleaseIssueDialog, SendBillingEmailDialog, OutlookConnectionSection; lib: billingEmail.ts (rules, shared with the edge fn), billingReportPdf.ts + bidi.ts + billingReportShared.ts (real PDF), outlookMail.ts (callers); public/fonts/ (Noto Sans Hebrew, OFL)\n│   │   ├── PaperlessIssueDialog.tsx    # Repair 45 (Repair 46: success step gains "שלח ללקוח"):')
  return s
})

patch('App Dev/DOCS/PHASE-HISTORY.md', (s) =>
  after(s, s.split('\n').find((l) => l.startsWith('| Repair 45: הפקת חשבון עסקה')) + '\n',
    '| Repair 46: הפקה מתוך עסקה, בטל הפקה, שליחה מאאוטלוק | `20261205_repair46_release_and_outlook.sql` | ✅ Live (2026-12-05) | Commits 7d43c15, 672d26f, 1df5bca, dc912f5 (+ docs). Shared `PaperlessEventActions` (דוחות חיוב + deal dialog), `bhr_release_paperless_issue` + edge `release-paperless-issue` (PDF moved to released/), Outlook connection (`ms-oauth-start`/`ms-oauth-callback`, `ms_mail_connections` no client access), `send-billing-email` (Graph sendMail, two PDFs, log table), real jsPDF "דוח חיוב" with Noto Sans Hebrew + own bidi. Deviations: UPN-or-mail check; release status uses the Jerusalem date; `[TEST-R46]` subject prefix only to oren@banani-hr.com. QA: qa-release / qa-mail (mock Microsoft, real handlers + DB) / qa-deployed / qa-ui (64 checks, headless Chrome with fetch guard); PDF rasterized and viewed; 0 real e-mails, 0 real Paperless calls; **first real Outlook connection + send is Oren\'s (open item)**. See CLAUDE.md → "Issue from the deal dialog, בטל הפקה, Outlook + send to client" |\n'))

patch('plans/paperless-integration.md', (s) => s.trimEnd() + `

## תוצאת Repair 46 (2026-12-05) — הפקה מתוך עסקה, בטל הפקה, שליחה מאאוטלוק

**מה נבנה:** הפקה גם בתוך חלון העסקה; "בטל הפקה"; חיבור לאאוטלוק של oren@banani-hr.com; "שלח ללקוח" עם שני קבצי PDF (חשבון עסקה מפייפרלס + דוח חיוב).

**פעם אחת — חיבור אאוטלוק (אורן):**
1. נכנסים לקונסול → "הפרופיל שלי" (/profile).
2. בכרטיס "חיבור לאאוטלוק" לוחצים "חבר את אאוטלוק".
3. בוחרים את החשבון oren@banani-hr.com ומאשרים את ההרשאה (שליחת מייל + קריאת שם החשבון).
4. חוזרים לקונסול עם ההודעה "אאוטלוק חובר בהצלחה", והכרטיס מציג "מחובר כ־oren@banani-hr.com".
אם נבחר חשבון אחר — החיבור לא נשמר ומוצגת הודעה. אם החיבור פג — מוצג "החיבור לאאוטלוק פג — יש לחבר מחדש" והלחצן "חבר מחדש".

**הפקה ושליחה (בכל חיוב):**
1. "הפק" — בדוחות חיוב או בחלון העסקה (בכל אירוע חיוב). בודקים את התצוגה המקדימה ולוחצים "הפק חשבון עסקה".
2. בחלון ההצלחה לוחצים "שלח ללקוח" (או בכל עת בשורה: הסמל "שלח ללקוח").
3. בודקים נמענים (אפשר להוסיף/להסיר), את נוסח המייל (עריכה חופשית) ואת "הוסף הצעה" (מסומן רק אם לא נשלחה הצעה בשישים הימים האחרונים), ולוחצים "שלח".
4. המייל יוצא מהתיבה שלך (נשמר ב"פריטים שנשלחו"), השורה מסומנת "נשלח ללקוח" בתאריך היום, וההיסטוריה נשמרת. אם השליחה נכשלה — מוצגת שגיאה ושום דבר לא מסומן.

**בטל הפקה:** מנקה את מספר חשבון העסקה מהשורה ומשחררת אותה להפקה חוזרת. **זה לא מבטל דבר בפייפרלס** — קודם מבטלים/מוחקים את המסמך בפייפרלס ואז מסמנים את התיבה. חיוב ששולם אי אפשר לשחרר. ה־PDF לא נמחק אלא עובר לתיקיית released.

**פתוח (אחד):** אורן — לחבר את אאוטלוק בפרופיל, ואז לשלוח מייל בדיקה אחד לעצמך מחיוב אמיתי שהופק (או לבקש מהמערכת שליחה לעצמך) ולוודא שהמייל והנספחים נראים כמצופה. עד אז לא בוצעה שליחה אמיתית אחת (נבדק מול Microsoft מדומה). תוקף ה־client secret של אפליקציית המייל — עד 12/2028.
`)

patch('BHR-CONSOLE-MEMORY.md', (s) => s.trimEnd() + `

**2026-12-05 — Repair 46 live:** "הפק" also in the deal dialog (shared \`PaperlessEventActions\`), "בטל הפקה" (admin; RPC + PDF moved to released/, paid blocked, nothing cancelled in Paperless), Outlook connection via Microsoft Graph for oren@banani-hr.com (Profile card; token AES-GCM encrypted, no client access) and "שלח ללקוח" (two PDFs: stored Paperless PDF + real jsPDF דוח חיוב; variants A/B/C; 60-day upsell rule; marks "נשלח ללקוח"). Verified 2026-12-05 against a mock Microsoft + live app; **no real e-mail was sent — Oren's first real connect+send is the one open item** (steps in plans/paperless-integration.md). MS client secret expires 12/2028. See CLAUDE.md → "Issue from the deal dialog, בטל הפקה, Outlook + send to client".
`)
