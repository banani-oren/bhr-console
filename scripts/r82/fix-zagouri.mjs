// Repair 82 Part A.1 (Oren 19/12/2026): "א. זגורי אביזרי תאורה" (13/11/2026, ₪140 + ₪153, docs 4905/4906) is BUSINESS.
// The console had made them "פרטי בכרטיס העסקי" through the seeded rule (Cal ענף "אופנה"). Fix: Oren's own merchant rule
// (priority 100 = his decision) → ציוד ורכישות, the two movements recategorised, the two entry_checks findings closed.
// Prints before/after. --apply to write (default dry).
import { sql } from '../r76/lib.mjs'
const apply = process.argv.includes('--apply')
const q = async (s) => { const r = await sql(s); if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body }
const MERCHANT = 'א זגורי אביזרי תאורה בע"מ'
const show = async (tag) => {
  console.log(`== ${tag} ==`)
  for (const r of await q(`select m.txn_date, m.amount, m.provider_category, c.name cat from finance_movements m left join finance_categories c on c.id = m.category_id where m.merchant_norm = '${MERCHANT.replace(/'/g, "''")}' order by m.amount`)) console.log(`  movement ${r.txn_date} ₪${r.amount} · ${r.provider_category} → ${r.cat}`)
  for (const r of await q(`select e.doc_number, c.check_code, c.status, c.dismissed_reason from entry_checks c join paperless_expenses e on e.id = c.paperless_expense_id where e.supplier like '%זגורי%' order by e.doc_number`)) console.log(`  finding doc ${r.doc_number} · ${r.check_code} · ${r.status}${r.dismissed_reason ? ` · ${r.dismissed_reason}` : ''}`)
  for (const r of await q(`select decision, revoked_at from expense_recon_decisions d join finance_movements m on m.id = d.movement_id where m.merchant_norm = '${MERCHANT.replace(/'/g, "''")}'`)) console.log(`  decision ${r.decision}${r.revoked_at ? ' (revoked)' : ''}`)
}
await show('before')
if (apply) {
  const oren = (await q(`select id from profiles where email = 'oren@banani-hr.com'`))[0].id
  await q(`
    insert into finance_category_rules (pattern, match_field, source, from_date, category_id, priority, created_by)
    values ('${MERCHANT.replace(/'/g, "''")}', 'merchant', null, null, (select id from finance_categories where name = 'ציוד ורכישות'), 100, '${oren}')
    on conflict (lower(pattern), match_field, coalesce(source, ''), coalesce(from_date, '1900-01-01'::date))
    do update set category_id = excluded.category_id, priority = 100;
    update finance_movements set category_id = (select id from finance_categories where name = 'ציוד ורכישות')
     where merchant_norm = '${MERCHANT.replace(/'/g, "''")}' and kind in ('spend', 'transfer');
    -- a "פרטי" decision would be Oren's — there is none (verified); nothing to revoke
    update entry_checks set status = 'dismissed', dismissed_reason = 'לא בעיה — עסקי (אורן 19/12/2026)', dismissed_by = '${oren}', dismissed_at = now()
     where check_code = 'private' and status = 'open'
       and paperless_expense_id in (select id from paperless_expenses where supplier like '%זגורי%');`)
  await show('after')
}
