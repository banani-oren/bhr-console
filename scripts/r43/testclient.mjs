import { sql } from '../paperless-probe/_env.mjs'
const a = process.argv[2]
if (a === 'create') {
  const r = await sql("insert into clients (name, company_id, status) values ('[TEST-R43] לקוח בדיקה', '999999999', 'פעיל') returning id")
  console.log(r.status, JSON.stringify(r.body))
} else if (a === 'delete') {
  const r = await sql("delete from clients where name like '[TEST-R43]%' returning id")
  console.log(r.status, JSON.stringify(r.body))
  const n = await sql("select count(*) n from clients where name like '[TEST-R43]%'"); console.log('remaining', JSON.stringify(n.body))
}
