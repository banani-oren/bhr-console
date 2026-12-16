// Repair 77 — read-only: the tax rows + settings
import { svc } from '../r76/lib.mjs'
const { data: s } = await svc.from('cashflow_settings').select('*')
console.log('settings', JSON.stringify(s?.map(({ vat_rate_bp, advance_tax_rate_bp, tax_payment_day, tax_card_ref }) => ({ vat_rate_bp, advance_tax_rate_bp, tax_payment_day, tax_card: tax_card_ref ? tax_card_ref.split(':')[0] + ':****' : null }))))
const { data: e } = await svc.from('cashflow_expenses').select('id,name,category,amount_agorot,frequency,day_of_month,includes_vat,active,review_note,payment_method,card_ref,match_pattern,start_month,end_month').order('category')
for (const r of e) if (r.category === 'taxes' || /מע"?מ|מקדמ|מס |ביטוח לאומי|ב\.ל/.test(r.name))
  console.log(JSON.stringify({ ...r, card_ref: r.card_ref ? r.card_ref.split(':')[0] + ':****' : null, sameCardAsTax: r.card_ref === s[0].tax_card_ref }))
