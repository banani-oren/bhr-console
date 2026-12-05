import { sql } from '../paperless-probe/_env.mjs'
const r = await sql(`select (select count(*) from clients where name like '[TEST-R49]%') c, (select count(*) from profiles where full_name like '[TEST-R49]%') p, (select count(*) from auth.users where email like 'test-r49-%') u`)
console.log(JSON.stringify(r.body))
