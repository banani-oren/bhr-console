// Repair 46 QA — generate the דוח חיוב PDF under Node (real module, real fonts) for visual inspection.
//   node scripts/r46/pdf-sample.mjs <out.pdf>
import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const root = process.cwd().split(String.fromCharCode(92)).join('/')
const tmp = process.env.TEMP.split(String.fromCharCode(92)).join('/')
writeFileSync(`${tmp}/r46-pdf-entry.ts`, `export { buildBillingReportPdf } from '${root}/src/lib/billingReportPdf.ts'\nexport { toVisualRtl } from '${root}/src/lib/bidi.ts'\n`)
execSync(`npx rolldown "${tmp}/r46-pdf-entry.ts" --format esm --platform node -o "${tmp}/r46-pdf.bundle.mjs"`, { stdio: 'pipe' })
const { buildBillingReportPdf, toVisualRtl } = await import(pathToFileURL(`${tmp}/r46-pdf.bundle.mjs`).href + '?t=' + Date.now())
const b64 = (f) => readFileSync(`public/fonts/${f}`).toString('base64')
const fonts = { regularB64: b64('NotoSansHebrew-Regular.ttf'), boldB64: b64('NotoSansHebrew-Bold.ttf') }
const block = (o) => ({ isGiyus: true, dealId: 'd', eventIndex: 1, positionNumber: '1572', positionName: 'מנהל/ת תפעול בכיר/ה (QA Manager) - אזור המרכז והשרון', candidateName: 'ישראל ישראלי', workStartDate: '05/12/2026', salaryLabel: 'שכר משוער', salary: '₪25,000', commissionPercent: '15%', chargeType: '30%', description: '', amountAgorot: 112500, invoiceNumber: '10183', ...o })
const data = {
  clientName: 'קסטרו מודל בע"מ (TEST-R46)', businessNumber: '513921429', totalAgorot: 112500 + 262500 + 150000,
  fileTitle: 'דוח חיוב - בדיקה',
  blocks: [block({}), block({ eventIndex: 2, chargeType: '70%', amountAgorot: 262500, invoiceNumber: '10184', salaryLabel: 'שכר', salary: '₪26,500.50' }),
    block({ isGiyus: false, description: 'הדרכת מנהלים · 2 מפגשים · Interview Skills', amountAgorot: 150000, invoiceNumber: '—' })],
}
const out = process.argv[2]
writeFileSync(out, Buffer.from(buildBillingReportPdf(data, fonts).output('arraybuffer')))
console.log('wrote', out, 'bytes')
for (const s of ['סכום החיוב לפני מע"מ', '₪1,125.00', '1,125.00 ₪', '30%', '05/12/2026', 'אחוז (15%) עמלה', 'oren@banani-hr.com', 'BANANI HR | 052-2331135']) console.log(JSON.stringify(s), '→', JSON.stringify(toVisualRtl(s)))
