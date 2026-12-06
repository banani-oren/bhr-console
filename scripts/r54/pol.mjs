import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(`select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname='public' order by 1,2`)
for (const p of r.body) console.log(`${p.tablename} | ${p.policyname} | ${p.cmd} | ${p.roles}\n   USING: ${p.qual}\n   CHECK: ${p.with_check}`)
