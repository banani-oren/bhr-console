// Repair 56 — plans/paperless-integration.md + BHR-CONSOLE-MEMORY.md (run from the BHR Console folder).
import { patchFile } from './patch.mjs'
patchFile('C:/Users/Oren/BHR Console/plans/paperless-integration.md', [[
  '9. **חשבונית מס קבלה בעת תשלום:** שלב שני.',
  '9. **חשבונית מס קבלה בעת תשלום:** שלב שני. ✅ **בוצע ב־Repair 56 (08/12/2026)** — ראה "תוצאת Repair 56" בסוף הקובץ.',
]], `
## תוצאת Repair 56 (08/12/2026) — חשבונית מס/קבלה מהקונסול

- **איך זה עובד:** כשלקוח משלם, מזינים "תאריך תשלום" בשורה שיש לה חשבון עסקה (בדוחות חיוב או בעסקה). התאריך נשמר ונפתח החלון "הפקת חשבונית מס/קבלה" (אדמין בלבד). בחלון: אותו כרטיס לקוח ואותה שורת פריט כמו בחשבון העסקה, ופרטי התשלום **כולל מע"מ**. ברירת המחדל היא העברה בנקאית על הסכום המלא. אפשר לבחור צ'ק, אשראי, מזומן, אפליקציה, מס"ב או אחר, ולהוסיף שורת ניכוי במקור. סכום השורות חייב להיות שווה לסה"כ המסמך.
- **תצוגה מקדימה ואחריה הפקה:** תצוגה מקדימה אחת מפייפרלס ("מספר צפוי"), ורק אחריה "הפק חשבונית מס/קבלה". סגירת החלון בלי הפקה שומרת את תאריך התשלום. אפשר להפיק אחר כך מכפתור "הפק" בשורה.
- **אחרי ההפקה:** מספר המסמך נרשם בשורה, החיוב מסומן "שולם" (תאריך התשלום שהזנת נשמר) וה־PDF נשמר. בחלון: "הורד חשבונית מס/קבלה" ו"שלח ללקוח".
- **סגירת חשבון העסקה בפייפרלס:** ה־API של פייפרלס **לא יודע** לסגור את חשבון העסקה ממסמך שנוצר מבחוץ (אין פעולת עדכון, ו־sBasedOnDocID משמש לביטול בלבד). לכן בחלון מופיע "נשאר לסגור את חשבון העסקה N בפייפרלס", עם קישור ותיבה "סגרתי בפייפרלס". עד שמסמנים אותה, השורה בדוחות חיוב מציגה תגית כתומה "לסגור בפייפרלס".
- **שלח ללקוח:** מייל תודה מהתיבה שלך. הנושא: "BANANI HR | חשבונית מס/קבלה N". קובץ מצורף אחד בלבד: חשבונית המס/קבלה. הנוסח לפי סוג השירות (גיוס ראשון/אחרון, שעות, הדרכה) וניתן לעריכה. ההצעה כפופה לכלל 60 הימים, שסופר עכשיו גם מיילי קבלה. השליחה לא משנה את "נשלח ללקוח" של חשבון העסקה. בשורה מופיע "נשלח ללקוח ב־dd/MM/yyyy".
- **הגנות:** אי אפשר להפיק פעמיים. תוצאה לא ודאית חוסמת הפקה ומציעה "בדוק בפייפרלס" (חיפוש אחד). שורה עם חשבונית מס/קבלה אי אפשר למחוק ואי אפשר לשנות את הסכום שלה. "בטל הפקה" מנקה את המספר מהשורה ושומר את תאריך התשלום. היא **לא מבטלת דבר בפייפרלס**.
- **מנהלה:** יכולה להזין תאריך תשלום, ורואה "ממתין להפקת חשבונית מס/קבלה". הפקה ושליחה אצל אורן בלבד.
- **פתוח (אחד):** אורן — ההפקה האמיתית הראשונה והשליחה הראשונה (כמו חשבון עסקה 10183). בשלב לא הופק מסמך אמיתי ולא נשלח מייל אמיתי. נבדק מול פייפרלס ו־Microsoft מדומים, ובוצעו שתי קריאות אמיתיות לקריאה בלבד: חיפוש אחד ותצוגה מקדימה אחת (מספר צפוי 30125). כדאי לבדוק בהזדמנות הראשונה שהקישור לחשבון העסקה בפייפרלס פותח את המסמך.
`)
patchFile('C:/Users/Oren/BHR Console/BHR-CONSOLE-MEMORY.md', [[
  '**2026-12-06 — Repair 55 live:**',
  '**2026-12-08 — Repair 56 live:** חשבונית מס/קבלה (Paperless iType 2) from the console. Payment date entered on an invoiced event (דוחות חיוב / deal dialog) → "הפקת חשבונית מס/קבלה" (admin only): same card + item line as the bill, payment lines INCLUDING VAT (default transfer = amount × 1.18; צ\'ק/אשראי/מזומן/אפליקציה/מס"ב/אחר; optional ניכוי במקור; lines must sum to the total), ONE preview, issue → receipt number via buildBillingEventPatch (paid, payment date kept), PDF in receipts/. Phase 0: the API cannot close the bill (no update endpoint; sBasedOnDocID = cancellation only) → success notice "נשאר לסגור את חשבון העסקה N בפייפרלס" + link + "סגרתי בפייפרלס"; amber "לסגור בפייפרלס" marker until then. Duplicate guard/unknown/reconcile/release mirror Repairs 45/46 (release keeps the payment date). Thank-you e-mail = send-billing-email kind \'receipt\' (subject "BANANI HR | חשבונית מס/קבלה N", one attachment, never touches invoice_sent); the 60-day upsell rule now counts invoice + receipt e-mails. מנהלה: enters payment dates, sees "ממתין להפקת חשבונית מס/קבלה". Edge fn `paperless-receipt`; migration `20261208_repair56_paperless_receipt.sql`. Real Paperless calls: 1 search + 1 preview, 0 documents — the first real issue + send is Oren\'s.\n\n**2026-12-06 — Repair 55 live:**',
]])
