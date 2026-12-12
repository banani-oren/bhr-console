// Repair 68 F — which cashflow_expenses leave the bank directly and which go through a card, from the imported movements
// (last 3 months by charge date). Prints the full mapping with evidence.  --apply writes payment_method / card_ref / match_pattern.
import { sql } from '../paperless-probe/_env.mjs'
import { createClient } from '@supabase/supabase-js'
import { env, REF } from '../paperless-probe/_env.mjs'
const svc = createClient(`https://${REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const apply = process.argv.includes('--apply')
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())
const from = new Date(Date.parse(today) - 92 * 86400000).toISOString().slice(0, 10)
// expense name → description patterns (case-insensitive substrings). Only the patterns; the evidence decides bank / card.
const PATTERNS = {
  'ארנונה (אשראי)': ['ארנונה'], 'החזר הלוואה': ['הלוואה'], 'חיסכון עסקי': ['הראל כס'], 'חשמל ומים – משרד': ['חברת החשמל', 'מי אביבים', 'חשמל'],
  'מגדל – החזר הלוואה 1': ['מגדל מקפת'], 'מגדל – החזר הלוואה 2': ['מגדל מקפת'], 'עומר – ייעוץ עסקי': ['עומר'], 'עידית – רואת חשבון': ['עידית'],
  'שכ"ד משרד': ['שכ"ד', 'שכירות'], 'AllJobs': ['alljobs'], 'דרושים (שקנאי נט)': ['שקנאי'], 'הראל – גמל להשקעה': ['הראל פנסיה'],
  'הראל – קרן השתלמות': ['הראל פנסיה'], 'מגדל – ביטוח חיים': ['מגדל - ביטוח חיים'], 'מגדל – פנסיה': ['מגדל - ביטוח חיים', 'מגדל מקפת'],
  'משכורת אורן': ['תשלום משכורות'], 'משכורת נועה': ['תשלום משכורות'], 'פנסיה נועה': ['פנסיה'], 'הו"ק לרואי': ['רואי'], 'חיסכון פרטי': ['חיסכון'],
  'Claude (Anthropic)': ['claude', 'anthropic'], 'HOT': ['hot'], 'iCloud': ['apple.com'], 'LinkedIn Recruiter': ['linkedin recruiter'],
  'Microsoft 365': ['microsoft'], 'VORT': ['vort'], 'Zoom': ['zoom'], 'וואנגוס': ['וואנגוס'], 'סלקום': ['סלקום'], 'פיירוגס': ['pyrogs'],
  'פלאפון': ['פלאפון'], 'ביטוח לאומי': ['ביטוח לאומי'], 'מס הכנסה': ['מס הכנסה'], 'דלק וחניה': ['פז ', 'דלק', 'סונול', 'דור אלון', 'חני', 'פנגו'],
  'OpenAI (ChatGPT)': ['openai'], 'Perplexity': ['perplexity'],
}
const patOf = (name) => Object.entries(PATTERNS).find(([k]) => name.startsWith(k))?.[1] ?? null
const { data: exps } = await svc.from('cashflow_expenses').select('id,name,amount_agorot,frequency,installments_count,active').order('name')
const { data: mv } = await svc.from('finance_movements').select('source,account_ref,charge_date,description,merchant_norm,amount,kind').gte('charge_date', from).in('kind', ['spend', 'transfer'])
const rows = []
for (const e of exps) {
  const pats = patOf(e.name)
  const each = e.frequency === 'installments' ? Math.round(Number(e.amount_agorot) / Math.max(1, e.installments_count || 1)) : Number(e.amount_agorot)
  const hits = pats ? mv.filter((m) => pats.some((p) => m.description.toLowerCase().includes(p))) : []
  const near = hits.filter((m) => Math.abs(Math.round(Number(m.amount) * 100) - each) <= Math.max(500, each * 0.3))
  const pool = near.length ? near : hits
  // the source with the most matching money wins
  const by = new Map()
  for (const m of pool) { const k = m.source === 'bank' ? 'bank' : `${m.source}:${m.account_ref}`; const a = by.get(k) ?? { n: 0, t: 0, last: m }; a.n++; a.t += Number(m.amount); if (m.charge_date > a.last.charge_date) a.last = m; by.set(k, a) }
  const best = [...by.entries()].sort((a, b) => b[1].t - a[1].t)[0]
  const method = best && best[0] !== 'bank' ? 'card' : 'bank'
  const card_ref = method === 'card' ? best[0] : null
  const match_pattern = method === 'card' ? pats[0].trim() : null
  const evidence = best ? `${best[1].n}× ${best[1].last.description.slice(0, 28)} ₪${best[1].last.amount} (${best[1].last.charge_date})${near.length ? '' : ' · סכום שונה'}` : 'לא זוהה — נשאר בנק'
  rows.push({ id: e.id, name: e.name, active: e.active, method, card_ref, match_pattern, evidence })
}
for (const r of rows) console.log(`${r.active ? ' ' : '·'} ${r.name.padEnd(36)} → ${r.method === 'card' ? 'אשראי ' + r.card_ref : 'בנק'}  | ${r.evidence}`)
if (apply) {
  const lit = (s) => (s === null ? 'null' : `'${String(s).replace(/'/g, "''")}'`)
  const stmts = rows.map((r) => `update public.cashflow_expenses set payment_method=${lit(r.method)}, card_ref=${lit(r.card_ref)}, match_pattern=${lit(r.match_pattern)} where id='${r.id}' and (payment_method, card_ref, match_pattern) is distinct from (${lit(r.method)}, ${lit(r.card_ref)}, ${lit(r.match_pattern)});`)
  const res = await sql(`select set_config('bhr.audit_actor_name', 'Repair 68 · אמצעי תשלום מהתנועות (12/12/2026)', true);\n` + stmts.join('\n'))
  console.log('apply', res.status, JSON.stringify(res.body).slice(0, 200))
}
