// Repair 69.0 — payment method of the fixed expenses (Oren 12/12/2026: "רק שכירות יורדת מהחשבון ישירות").
// Rule: card, EXCEPT rent, salaries, pension/insurance standing orders, loans, bank interest/fees (bank direct).
// Card = the one the item was found on in the imported movements; not found → MAX 8425 + review note "כרטיס משוער".
// Items the data shows as BANK standing orders / bank operations stay bank and are reported (deviation).
// Prints the mapping; --apply writes it (audited, actor "Repair 69.0").
import { sql } from '../paperless-probe/_env.mjs'
const apply = process.argv.includes('--apply')
const BANK_RULE = ['שכ"ד משרד', 'משכורת אורן', 'משכורת נועה', 'פנסיה נועה', 'הראל – גמל להשקעה', 'הראל – קרן השתלמות', 'מגדל – ביטוח חיים', 'מגדל – פנסיה', 'מגדל – החזר הלוואה 1', 'מגדל – החזר הלוואה 2', 'החזר הלוואה ₪30,000']
const BANK_DATA = { 'עידית – רואת חשבון': 'הוראת קבע בבנק "עידית גולריז (י)" ₪298 כל חודש', 'חיסכון עסקי': 'קניית הראל כספית מהבנק', 'הו"ק לרואי': 'הוראת קבע בבנק (פרטי)', 'חיסכון פרטי': 'מהבנק (פרטי)' }
const CARD = { // name prefix → [card, pattern|null, evidence]
  'AllJobs': ['max:8425', 'alljobs', 'מקס 8425 "אול יו ניד- ALLJOBS" 02/2026'],
  'וואנגוס': ['max:8425', 'וואנגוס', 'מקס 8425 ₪40.12 חודשי'],
  'פיירוגס': ['cal:1580', 'pyrogs', 'כאל 1580 "PAYPAL *JONI PYROGS" ₪125'],
  'VORT': ['max:8425', null, null], 'Zoom': ['max:8425', null, null], 'חשמל ומים – משרד': ['max:8425', null, null], 'עומר – ייעוץ עסקי': ['max:8425', null, null],
}
const TAX_CARD = 'cal:7002' // מע"מ + מקדמות: "גביית מעמ אינטרנט שע"מ" / "נציבות מס הכנסה ומיסים" on כאל 7002 in 10/2026 + 11/2026 (MAX 8425 until 09/2026)
const GUESS = 'כרטיס משוער'
const { body: exps } = await sql(`select id, name, active, payment_method, card_ref, match_pattern, review_note from cashflow_expenses order by name`)
const lit = (s) => (s === null ? 'null' : `'${String(s).replace(/'/g, "''")}'`)
const stmts = []
for (const e of exps) {
  let to = { method: e.payment_method, card: e.card_ref, pat: e.match_pattern, note: e.review_note, why: 'ללא שינוי (Repair 68)' }
  const card = Object.entries(CARD).find(([k]) => e.name.startsWith(k))
  if (BANK_RULE.some((k) => e.name.startsWith(k))) to = { ...to, method: 'bank', card: null, pat: null, why: 'בנק — לפי הכלל (שכירות/שכר/פנסיה וביטוח/הלוואות)' }
  else if (BANK_DATA[e.name]) to = { ...to, method: 'bank', card: null, pat: null, why: `בנק — לפי הנתונים: ${BANK_DATA[e.name]}` }
  else if (card && e.active) {
    const [c, p, ev] = card[1]
    const note = ev ? e.review_note : (e.review_note?.includes(GUESS) ? e.review_note : [e.review_note, `${GUESS} — לא נמצא בתנועות`].filter(Boolean).join(' · '))
    to = { method: 'card', card: c, pat: p, note, why: ev ?? `${GUESS} (לא נמצא בתנועות → מקס 8425)` }
  }
  const changed = to.method !== e.payment_method || to.card !== e.card_ref || to.pat !== e.match_pattern || to.note !== e.review_note
  console.log(`${e.active ? ' ' : '·'} ${changed ? '✱' : ' '} ${e.name.padEnd(40)} ${e.payment_method === 'card' ? e.card_ref : 'bank'} → ${to.method === 'card' ? to.card : 'bank'}  | ${to.why}`)
  if (changed) stmts.push(`update public.cashflow_expenses set payment_method=${lit(to.method)}, card_ref=${lit(to.card)}, match_pattern=${lit(to.pat)}, review_note=${lit(to.note)} where id='${e.id}';`)
}
console.log(`  ✱ מע"מ + מקדמות מס הכנסה (מחושבים) → ${TAX_CARD} (cashflow_settings.tax_card_ref)`)
stmts.push(`update public.cashflow_settings set tax_card_ref=${lit(TAX_CARD)} where tax_card_ref is distinct from ${lit(TAX_CARD)};`)
if (apply) {
  const r = await sql(`select set_config('bhr.audit_actor_name', 'Repair 69.0 · אמצעי תשלום (12/12/2026)', true);\n` + stmts.join('\n'))
  console.log('apply', r.status, JSON.stringify(r.body).slice(0, 200), stmts.length, 'statements')
}
