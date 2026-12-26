// read-only: do the clients' e-mail domains identify suppliers that are also clients? prints counts + the domains of the suppliers in question only
import { sql } from './lib.mjs'
console.log(JSON.stringify((await sql("select name, status, (select string_agg(distinct split_part(m[1],'@',2), ',') from regexp_matches(coalesce(email,''), '([^\\s,;<>]+@[^\\s,;<>]+)', 'g') m) dom from clients where email ~* '(paz|tel-aviv|cellcom|hot|migdal|harel|drushim|alljobs)' or name ~ '(פז|תל אביב|סלקום|מגדל|הראל)'")).body))
