// D1/D2: re-apply the fall (same status + date) through set_placement_status, as the throwaway TEST admin. dry-run first.
import { sql } from '../paperless-probe/_env.mjs'
import { state } from './lib.mjs'
const uid = state().users.admin.id
const claims = JSON.stringify({ sub: uid, role: 'authenticated' }).replace(/'/g, "''")
const mode = process.argv[2] // dry | real
const deals = [['b340d509-f67c-407b-870b-939aa2fb0f46', '2026-11-29'], ['1b8d6931-3972-440b-bb2f-9eb885ff3018', '2026-11-27']]
for (const [id, d] of deals) {
  const r = await sql(`select set_config('request.jwt.claims','${claims}',true) c; select public.set_placement_status('${id}','not_completed','${d}',${mode === 'dry'}) r;`)
  console.log(mode, id, r.status, JSON.stringify(r.body).slice(0, 700))
}
