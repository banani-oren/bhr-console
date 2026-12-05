// Repair 46 — release-paperless-issue: "בטל הפקה" (admin only). POST { event_id, confirmed }.
// 1) RPC bhr_release_paperless_issue under the CALLER's JWT (admin check inside, audit log names the admin);
// 2) the stored PDF is MOVED (never deleted) to released/<client_id>/<old number>-<timestamp>.pdf in the same private bucket.
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const BUCKET = 'paperless-invoices'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ ok: false, error: 'Missing authorization' }, 401)
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
    const { data: me, error: meErr } = await userClient.auth.getUser()
    if (meErr || !me?.user) return json({ ok: false, error: 'Invalid session' }, 401)
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: prof } = await admin.from('profiles').select('role').eq('id', me.user.id).maybeSingle()
    if (prof?.role !== 'admin') return json({ ok: false, error: 'הפעולה זמינה למנהל המערכת בלבד' }, 403)

    const body = await req.json().catch(() => ({}))
    const eventId = body?.event_id
    if (typeof eventId !== 'string' || !/^[0-9a-f-]{36}$/i.test(eventId)) return json({ ok: false, code: 'bad_request', error: 'מזהה אירוע חסר' })
    if (body?.confirmed !== true) return json({ ok: false, code: 'not_confirmed', error: 'יש לאשר שהמסמך בוטל או נמחק בפייפרלס' })

    const { data, error } = await userClient.rpc('bhr_release_paperless_issue', { p_event_id: eventId, p_confirmed: true })
    if (error) {
      const m = error.message ?? ''
      if (m.includes('שולם')) return json({ ok: false, code: 'paid', error: 'לא ניתן לבטל הפקה של חיוב ששולם' })
      if (m.includes('release_nothing_to_release')) return json({ ok: false, code: 'nothing', error: 'אין הפקה לבטל באירוע זה' })
      if (m.includes('release_forbidden')) return json({ ok: false, error: 'הפעולה זמינה למנהל המערכת בלבד' }, 403)
      console.error('release rpc error:', m.slice(0, 120))
      return json({ ok: false, code: 'db_error', error: 'שגיאה בביטול ההפקה — נסה שוב' })
    }
    const r = data as { client_id: string | null; old_invoice_number: string | null; old_pdf_path: string | null }
    let pdfMoved: string | null = null
    let warning: string | null = null
    if (r.old_pdf_path) {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
      const clientSeg = r.client_id ?? r.old_pdf_path.split('/')[0]
      const dest = `released/${clientSeg}/${r.old_invoice_number ?? 'unnumbered'}-${stamp}.pdf`
      const mv = await admin.storage.from(BUCKET).move(r.old_pdf_path, dest)
      if (mv.error) {
        console.error('release move failed:', mv.error.message?.slice(0, 120))
        warning = 'ההפקה בוטלה, אך קובץ ה-PDF לא הועבר לתיקיית המבוטלים (הקובץ נשמר במקומו)'
      } else pdfMoved = dest
    }
    return json({ ok: true, released: true, old_invoice_number: r.old_invoice_number, pdf_moved_to: pdfMoved, warning })
  } catch (e) {
    console.error('release-paperless-issue fatal:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
