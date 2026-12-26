# Paperless API — verified facts (Repair 42, Phase 0, 2026-12-04)

Facts only. Everything below was verified live on 2026-12-04 against the business "אורן בנני" (BANANI HR). Nothing was written to Paperless except ONE preview call (`bIsPreview: true`). The API key is never shown here (stored as Supabase secret `PAPERLESS_API_KEY` and in git-ignored `.env.local`).

## Base URL, auth, spec
- **Base:** `https://api.paperless.tax` (fronts an Azure Functions app; the root returns an Azure placeholder page).
- **Auth:** header `X-API-KEY: <key>`. Missing/wrong key → HTTP **400** `{"iCode":1,...,"sMessage":"מפתח לא תקין"}` (NOT 204; the "204 = no credentials" claim was not observed).
- **Public OpenAPI spec (the "no public documentation" claim is FALSE):** Swagger UI at `https://api.paperless.tax/swagger/ui`, spec JSON at `https://pl-apis-prod-il.azurewebsites.net/swagger.json` (OpenAPI 3, 33 schemas). `/swagger.json` on api.paperless.tax is 404.
- **HTTP verbs are PUT** for all search/create/update calls (`GET`/`POST` on them → 404). Only `test-connection` is GET. Bodies are JSON UTF-8.

## Endpoints (all under `/api/...`)
| Verb | Path | Result 2026-12-04 |
|---|---|---|
| GET | `/api/invoices/test-connection` | 200 `{"bOK":true}` with key; 400 iCode 1 without |
| PUT | `/api/clients/search` | 200 ✅ |
| PUT | `/api/documents/search` | 200 ✅ (heavily rate-limited, see below) |
| PUT | `/api/products/search` | 200 ✅ |
| PUT | `/api/invoices/create` | 200 ✅ preview only (see below); real issuance never called |
| PUT | `/api/products/update`, `/api/reports/pl`, `/api/reports/balance`, `/api/clearing/getsalespagelink`, POST `/api/users/signupbu` | in spec, not called |

Wrong guesses that returned 404: `/`-style paths `/api`, `/invoices/api`, `/clients/api/search`, GET/POST on `/api/clients/search`, `/swagger`, `/swagger/v1/swagger.json`, `/swagger/docs/v1`. The WordPress-plugin URL `/invoices/api/create` was not tested (the spec path made it unnecessary).

## Request / response shapes
- **clients.search** `{ aClientIDs?: string[], sName?: string }`. **`{ "sName": "" }` returns ALL clients** (83 on 2026-12-04, one call, no pagination parameter exists; whether a cap exists is unverified). Response `{ clients: [{ sID, sNumber (ח.פ/ע.מ — digits), sBusinessName, sContactName, sEmail, sAddress, sMobile, nDocs, fee, ... }] }`. Empty/omitted fields are omitted. Body `{}` (neither field) → error code 13 per spec. "קסטרו" → 1 client, `sID` is a 10-char lowercase alphanumeric string.
- **documents.search** `{ iDocType?, sDocNumber?, dtStart?, dtEnd? (ISO date-time), iAmountStart?/iAmountEnd? (agorot), aInvoiceTypes?: int[], sClientID?, iStatus? }`. Response `{ documents: [{ sDocumentID, dt, sDocNumber, sURL, iAmount100, iVAT100, sTaxConfirm, sClientID, sClientName, sSupplierID, sSupplierName, bClosed, sTagName, sInvoiceType, sCurrency, iAmountCurrency }] }`.
  - `iAmount100` = amount in agorot **before VAT**; `iVAT100` = VAT in agorot. Doc 10182: 1,260,000 + 226,800 = ₪14,868.00 ✅.
  - `sInvoiceType` strings seen: `Bill`, `InvoiceReceipt`. Expense documents come back with only `sDocumentID, dt, sDocNumber, sURL, sTagName`.
  - ⚠️ `aInvoiceTypes: [0]` did **not** restrict to Bills in a 01/11–04/12 query (also returned InvoiceReceipts and expense docs, 22 rows). A narrower window (01/12–05/12) returned 2 docs (Bill 10182 and InvoiceReceipt 30122). **Always filter client-side on `sInvoiceType === 'Bill'`.** Adding `iDocType: 2` returned 0 rows (meaning unclear, do not use).
  - Bills seen in Nov–Dec: 10176, 10177, 10178 (closed), 10179, 10180, 10181, 10182 — matches the expected 10178–10182.
- **products.search** `{ aProductIDs?, sName? }` → `{ products: [] }` for "TEST-R42".
- **invoices.create** `{ type: { iType, bIsPreview, sUniqueID, sRemark, sExtraTitle, sCurrency, dCurrencyRate, sBasedOnDocID, iNotifyClientByEmail, iNotifyClientBySMS, iClearingType }, client: { sPaperlessID, sNumber, sName, sEmail, sMobile, sAddress, sExternalID, bIsFixed, bIsEng, bIsForeign }, items: [{ sProductID, sProductName, dCount, dPrice (pre-VAT), bVAT0 }], payments: [...] }`.

## iType mapping (from spec, consistent with plugin InvoiceReceipt = 2)
0 Bill (חשבון עסקה) · 1 Invoice · 2 InvoiceReceipt · 3 Receipt · 4 Refund · 5 Order · 6 Proposal · 7 Self · 8 Truma · 9 Deposit · 10 Shipping. **Bill = 0 confirmed** by preview (result number 10183 is in the Bill sequence).

## ⚠️ Notify flags are INVERTED relative to the Repair 42 prompt
Spec: `iNotifyClientByEmail` / `iNotifyClientBySMS`: **0 = Notify (the default!), 1 = Don't notify.** The decision "never email" therefore means **send `1`**, and omitting the field emails the client. All Phase 1+ code must send `iNotifyClientByEmail: 1, iNotifyClientBySMS: 1` explicitly. The probe sent 1/1.

## Preview behaviour (one call, 2026-12-04)
- Request: `iType 0, bIsPreview true, sUniqueID "BHR-R42-PREVIEW-001", notify 1/1`, client = קסטרו by `sPaperlessID`, one item `[TEST-R42] בדיקה` 1 × ₪1.
- Response 200 in ~1.3 s: `{"invoices":[{"sURL":".../preview/<id>.jpg","sInvoiceNumber":"10183"}]}` — a **JPG preview image URL** (presigned S3, `preview/` prefix) and the **would-be number 10183** (the real next number). No `sDocumentID`, no PDF, no `sDownloadPageURL`, no `sTaxConfirm` in preview.
- **Nothing was issued:** `documents.search` before and after: highest Bill 10182 both times, 0 documents containing "TEST-R42". The preview did **not** add the item to "פריטים" (`products.search` "TEST-R42" → 0).
- Because the preview shows the *next real number*, it must never be shown to the user as a document number.

## PDF retrieval
`documents.search` → `sURL` is a presigned S3 URL (`ezradb.s3.eu-west-1.amazonaws.com/documents/<yymm>/...`), **`X-Amz-Expires=7200` (2 hours)**. A plain GET returns `200 application/pdf` (72,090 bytes for 10182, begins `%PDF-`). So: after issuance, download immediately and store the PDF in Supabase Storage; never store the URL. For a real create the response should carry `sURL`/`sDownloadPageURL`/`sDocumentID` (spec; unverified, never called).

## Idempotency
Spec: `sUniqueID` "prevents duplicates with the same id **within the next minute**" and error 14 `UniqueIDExists`. So it is a 60-second guard only, not permanent. Phase 3 needs its own DB-side guard (e.g. a unique event↔document link and a search by `sDocNumber`/remark before any retry). **Unverified** by test (not tested, by design).

## Error format
HTTP 400 with `{"iCode": <int>, "aParams": [...], "sMessage": "<Hebrew>"}` (the spec says `message`; the live field is `sMessage`). `aParams` can contain a partially masked key fragment — never log it. Codes (spec): -1 general · 1 invalid key · 2 key type mismatch · 3 user not found · 4 key not found · **5 too many requests** · 6 client not found · 7 client cannot be sender · 8 product id not found · 9 receipt without payments · 10 payment amount invalid · **11 allocation number (הקצאה) error — check tax-authority connection** · 12 automation package missing · 13 missing aClientIDs/sName · 14 UniqueID exists · 16 client name missing · 17 currency rate missing · 18 invoicing package missing · 19 clearing package missing.

## Rate limiting (important)
Observed: the limit is **per key and shared across endpoints**, and very tight. After one successful `documents.search`, the next call seconds later returned `iCode 5`; retrying every 15 s for ~2 minutes kept failing; a **~5–7 minute quiet period** cleared it, after which exactly one call succeeded. `test-connection` was not limited. Practical rule used in this phase: **one data call per ≥ 7 minutes.** Open question: exact quota/window (ask Paperless support). Implication for Phase 3: serialize calls, never loop searches; do not poll.

## Edge function egress
Verified 2026-12-04: a temporary admin-only edge function (`paperless-probe`, JWT + `profiles.role=admin`, secret `PAPERLESS_API_KEY` read from env) called `clients/search` from Supabase and got **HTTP 200, 1 client**. Supabase egress reaches api.paperless.tax. The function was deleted afterwards (API returns 404). Phase 3 can call Paperless from an edge function.

## Open questions
1. Exact rate-limit quota and window (observed ≈ 1 call / several minutes).
2. Whether `clients/search` with empty `sName` is capped (83 returned) — ask support.
3. Meaning of `iDocType` values (2 returned 0 rows); `aInvoiceTypes` not filtering.
4. Real-create response fields (`sDocumentID`, `sURL`, `sDownloadPageURL`) — first real issuance will confirm.
5. Whether a real create adds the item to "פריטים" (preview does not).
6. Questions for Paperless support: rate limit quota/window; `aInvoiceTypes`/`iDocType` semantics; client list cap; permanent idempotency options; webhooks availability for manually issued documents.

## Verified in Repair 43 (2026-12-04)
- **documents.search over a wide range works in ONE call:** `{ dtStart: "2024-01-01T00:00:00", dtEnd: "<today>T23:59:59" }` → 1649 documents (no cap observed at that size); 315 carry `sClientID` (invoices/receipts), the rest are expense documents without a client. `dt` looks like `"2026-10-18T00:00:00"`. Group client-side by `sClientID` to find the latest document per card (used for the 3 duplicate-ח.פ cards).
- **Rate limit re-confirmed:** three data calls spaced ≥ 7 min apart (17:04, 17:12, 17:20 UTC) all succeeded; none was rejected with iCode 5.
- **clients.search `sName:""` from the edge function:** 83 cards, 73 with a ח.פ (`sNumber`); the cache row maps `sBusinessName` → name, digits of `sNumber` → tax_digits.
- **Duplicate ח.פ cards (3):** אקסלנס נשואה (`ow2rm69wmd` 2025-07 vs `pbxeoshlo4` 2026-10), גרואו פיימנטס (only `ow2rm6a62v` has documents), קבוצת גינדי חן ואיתי (only `ow2rm6a8oh` has documents).
- **Edge function `paperless-clients`** (the first production Paperless caller) returns Paperless errors as HTTP 200 `{ ok:false, error:<Hebrew>, iCode }`, auth errors as 401/403.

## Phase 3 additions (Repair 45, verified 2026-12-04)
- **`sCurrency`: do NOT send it.** `sCurrency:'ILS'` made invoices.create answer iCode 17 "שער מטבע חסר". Omitting it gives ILS (₪) by default — verified on a real preview.
- **Preview (`bIsPreview:true`)** returns the JPG URL and the next document number (expected 10183 when the highest Bill was 10182). The preview image shows ₪, 18% VAT, the stamp "טיוטה" and the item line; the rendering puts the % sign before the number ("%70") — a Paperless rendering quirk, cosmetic.
- **`documents.search`**: `aInvoiceTypes` does not filter (filter client-side on `sInvoiceType === 'Bill'`) and results carry NO line items, so a document cannot be matched by its item text.
- Not yet observed on a real issuance: the exact create-response field names for number / document id / PDF URL (the edge function reads sInvoiceNumber, sDocumentID, sURL and falls back to ONE documents.search).
- Real calls spent in Repair 45: 3 previews (one rejected with iCode 17), 0 searches, 0 documents.
- **Cancelled documents (Oren 2026-12-05, UNVERIFIED in the API):** Paperless חשבון עסקה 10178 (מאסטר פוד, ₪8,000 before VAT, 23/11/2026) is a cancelled document; in the Paperless list a cancelled document shows as "closed". How it appears in `documents.search` (status field / `iStatus` "Closed"?) has NOT been verified — no search was spent (≈1 call / 7 min limit). Verify with ONE search for number 10178 before relying on it.

## Phase 2 — חשבונית מס/קבלה (Repair 56, verified 2026-12-08)
- **iType 2 = InvoiceReceipt.** ONE real preview (`bIsPreview:true`, 2026-12-08 21:14Z, client קסטרו, item ₪1, payments transfer ₪1.00 + ניכוי במקור ₪0.18): HTTP 200 in 3.2 s → `{ invoices: [{ sURL: <S3 JPG>, sInvoiceNumber: "30125" }] }`. The image reads "חשבונית מס קבלה מספר 30125 · טיוטה", item table (₪1.00 + 18% = ₪1.18) and a "פרטי תשלום" table: "העברה בנקאית 08/12/2026 1.00" and "ניכוי מס במקור 08/12/2026 0.18", סה"כ 1.18. So: **payment `dAmount` is VAT-inclusive; the payment lines must sum to the document total; `dtDue` is printed as the payment's date; iType 6 renders as "ניכוי מס במקור".** Receipt numbering is its own series (30xxx; bills are 10xxx).
- **Payment schema (swagger `apiInvoicesPayment`):** iType 1 Check · 2 Transfer · 3 Credit · 4 Cash · 5 App · 6 WithholdingTax · 8 Other · 9 Masav; dAmount; dtDue; iPayments; sBank/sBranch/sAccount/sCheck (check); iCreditType 0–5 + sCardSuffix (credit); iApp 0–5 (app). iCode 10 = payment amount invalid.
- **Closing the bill:** there is NO update/close endpoint (paths: clearing/getsalespagelink, clients/search, documents/search, invoices/test-connection, invoices/create, products/search, products/update, reports/pl|balance|expected-payments, usage). `sBasedOnDocID` = "Optional document ID when canceling a previous document. If specified, clients, items and payments are ignored" → cancellation only, unusable for linking (not tested — it could cancel a real document). A receipt created through the API therefore does NOT close the bill; Oren closes it in Paperless.
- **documents.search now returns `aItems` (item text per line) and `dtModified`** — this corrects the Repair 45 note "results carry NO line items" (read-only search 2026-12-08 21:05Z, 2026-10-01 → today). `bClosed: true` appears on bills closed by a receipt made inside Paperless (10169→30124, 10171→30117, 10173→30123, 10175→30122, 10183) and on the cancelled 10178; open bills omit the field. Receipts made inside the bill carry the bill's sProductID. `aInvoiceTypes` still does not filter (client-side `sInvoiceType === 'InvoiceReceipt'`).
- **Paperless web app:** Angular SPA at https://www.paperless.tax; its bundle's `gotoDocument(id)` routes to `/admin/document;sDocumentID=<id>` (and `/admin/documents` = the list). Not verified with a login.
- **Real calls spent in Repair 56:** 1 documents.search + 1 iType 2 preview. 0 documents issued. The first real חשבונית מס/קבלה is Oren's.

## מספר הקצאה — `sTaxConfirm` (Repair 58, verified read-only 2026-12-08)
- **What it is:** `sTaxConfirm` (undocumented in the swagger) IS the Israel-Invoices allocation number. The PDF prints it verbatim as "הקצאה מספר: <sTaxConfirm>" (bill 10182 → `20261201171054697335450282`, receipt 30124 → `20261206124838324340294573`; checked on the real PDFs). Format: 26 digits = creation timestamp (yyyyMMddHHmmssfff, Israel time) + 9 digits. Store it as text, never parse it.
- **When Paperless sets it:** ONE documents.search (2026-06-01 → 2026-12-08, 21:58Z, all types; 75 client documents): **every Bill (חשבון עסקה) AND InvoiceReceipt whose amount before VAT is ABOVE ₪5,000 carries one; every document ≤ ₪5,000 has none — including exactly ₪5,000.00 (bill 10181).** Refunds/Receipts never. The timestamp equals the document's creation second → requested automatically at create. One exception: bill 10169 (₪6,210, 04/10) got its value on 01/12 17:36 (a later request/retry in the Paperless UI).
- **Bill → tax invoice:** a receipt issued from a bill gets its OWN new number (30117 ≠ 10171, 30124 ≠ 10169, 30097 ≠ 10147). Nothing is carried over.
- ⚠️ **Corrected by Repair 60 (verified 2026-12-09):** the sentence below about API documents is superseded — see § Repair 60.
- **API documents (Repair 58 text, superseded):** not yet observed on a real API document above the threshold (the only API bill, 10183, was ₪1,333.20). `iCode 11` (TaxConfirmationError, "בעיה בקבלת מספר הקצאה") on invoices/create shows the API create path requests it too. The swagger has **no request field, endpoint or setting** for it. The preview image prints the placeholder "000000000000000000" (+ "טיוטה") — the console treats all-zeros as empty.
- **Legal threshold (note, not legal advice):** above ₪5,000 before VAT since 2026-06-01 (₪10,000 from 2026-01-01; Tax Authority directive 1/2025) — sources: chamber.org.il (servicelobby/finance/1429/162557), State Comptroller 2026 economic report 104, gov.il "בקשה למספר הקצאה לחשבונית מס". Constant: `ALLOCATION_THRESHOLD_AGOROT` in `src/lib/paperlessBill.ts`.
- **Real calls spent in Repair 58:** 1 documents.search (2026-12-08 21:58:22Z). 0 previews, 0 documents. (Plus 2 plain S3 downloads of existing PDFs from that search's presigned URLs — not Paperless API calls.)

## מספר הקצאה on API documents + the refresh (Repair 60, verified 2026-12-09)
- **Bill 10184** (שמן מרוקאי, ₪10,080 before VAT, created via `invoices/create` 2026-12-08 22:37Z) came back with **no** `sTaxConfirm` and a PDF without "הקצאה מספר". Paperless's automatic allocation (Repair 58) is therefore NOT guaranteed for API documents.
- ⚠️ But **receipt 30125** (InvoiceReceipt, ₪12,600, API, 7 minutes later) **did** get one at create: `20261209004433779343287640`. So: sometimes yes, sometimes no — handle both.
- **Requesting one:** Paperless UI only — open the document → actions menu → "שיוך מספר הקצאה" → "לקבל מרשות המיסים" → "המשך". No API equivalent.
- **Reading it back:** `documents.search` by `sClientID` + `sDocNumber` + a date window returns it in `sTaxConfirm`. On 10184 (2026-12-09 23:07:18Z): `20261209004421383343417733`. ⚠ **The Paperless UI shows only the last 9 digits** (Oren saw "343417733"); the API returns the full 26-digit form (timestamp + those 9 digits). Store the API value.
- ⚠️ **The PDF does not change:** after the allocation, the `sURL` of the same search still served the ORIGINAL ("מקור") PDF, byte-identical to the one stored at issue, without "הקצאה מספר". The "העתק" with the number is not reachable through the API (open question for Paperless support). The console's refresh replaces the stored PDF only when the bytes differ (new path `<base>-alloc-<ts>.pdf`, old file kept).
- **Deep link (verified by Oren in the browser, 2026-12-09):** `https://www.paperless.tax/admin/document;sDocumentID=<sDocumentID>` opens the document page.
- **Real calls spent in Repair 60:** 1 documents.search (2026-12-08 23:07:18Z, 10184). 0 previews, 0 documents, nothing cancelled or modified.

## חשבונית מס/קבלה as "מסמך המשך" (Repair 61, verified 2026-12-09)
- **Rule (Oren 2026-12-09):** a חשבונית מס/קבלה is always made in the Paperless web UI as a "מסמך המשך" of its bill (bill document page → floating actions menu → "מסמך המשך" → חשבונית מס/קבלה → payment details → הפק). That closes the bill (`bClosed:true`) and Paperless requests the allocation. The console only LINKS it (number, document id, PDF, allocation, status paid).
- **Why the API path was removed:** `invoices/create` iType 2 makes a standalone receipt — `sBasedOnDocID` is cancellation-only (Repair 56 Phase 0) — so the bill stays open in Paperless and income can be counted twice. Receipt **30125** (bill 10172, אולגה יודוביץ 70%) is that legacy API receipt and stays as is (10172 was later closed in Paperless; see below).
- ⚠️ **`documents.search` IGNORES `sClientID`** (and, as already known, `aInvoiceTypes`): ONE search `{sClientID:'t6l68jqzda', dtStart 2026-10-04, dtEnd 2026-12-10, aInvoiceTypes:[2]}` returned 61 documents from 18 different cards. Always filter card AND type client-side. (Whether `sDocNumber` filters was not tested — the code filters the number client-side too.)
- **Continuation signal:** a receipt made as a continuation carries the bill's `aItems[].sProductID` (30117↔10171 `ubak8dc2bs`, 30124↔10169 `ubac4mcac7`, 30122↔10175, 30123↔10173); API receipt 30125 has a different product (`uverswaou6` vs 10172's `ubaknss4ok`). Used only to rank candidates ("נוצרה מחשבון העסקה"), never as a requirement.
- **State seen in that search (21:41:01Z):** 10172 `bClosed:true`; 30125 present; 10182 (same "משרה 1572 (70%)" item, ₪14,868 incl. VAT) `bClosed:true`.
- **Real calls spent in Repair 61:** 1 documents.search (2026-12-09 21:41:01Z, read-only). 0 creates, 0 previews, 0 PDF downloads, nothing modified.

## Repair 86 (2026-12-26)
- **1 real documents.search** (18:42:38Z, iDocType 1, 2026-01-01 → 2026-12-26): 321 expense documents, the same set as on 2026-12-21. Oren had uploaded supplier invoices around 26/12; none was returned.
- **Open question (not verified):** whether `documents.search` returns documents that were uploaded but not yet processed in Paperless. Check with one specific invoice.
