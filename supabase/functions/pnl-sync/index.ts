// Repair 78 — pnl-sync (deployed entry). verify_jwt=true.
//   • a user: profiles.role = 'admin' (403 otherwise) — status · load_idit · sync_income.
//   • the cron (pg_cron → pg_net, anon key + header x-bhr-cron = R70_CRON_SECRET, constant-time): only { action: 'tick' }.
// Wires the real Microsoft Graph (Oren's connection, GET only), the real Paperless search (read-only) and pdfjs.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { handle, type Att, type Mail } from './handler.ts'
import { pdfItems, pdfRuns, type PdfjsLike, type PdfjsOpsLike } from './lib/pdfItems.ts'
import { decryptText, encryptText } from './lib/tokenCrypto.ts'
import { MsError, refreshMailRwTokens, type MsCfg } from './lib/msGraph.ts'
import { GRAPH, searchMessages } from './lib/msMail.ts'
import { PaperlessError, paperlessPut } from './lib/paperless.ts'

// pdfjs is loaded on first use (only load_idit needs it) with its "fake worker" in the same isolate (no Worker thread)
let pdfjsP: Promise<PdfjsLike> | null = null
const loadPdfjs = () => (pdfjsP ??= (async () => {
  // pdf.mjs touches DOMMatrix at load (canvas rendering only — never used by getTextContent); Deno has none
  const g = globalThis as unknown as Record<string, unknown>
  if (!g.DOMMatrix) g.DOMMatrix = class DOMMatrix { a = 1; b = 0; c = 0; d = 1; e = 0; f = 0; constructor(m?: number[]) { if (Array.isArray(m) && m.length >= 6) [this.a, this.b, this.c, this.d, this.e, this.f] = m } }
  if (!g.Path2D) g.Path2D = class Path2D {}
  if (!g.ImageData) g.ImageData = class ImageData {}
  const w = await import('npm:pdfjs-dist@5.4.296/legacy/build/pdf.worker.mjs')
  ;(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = w
  return (await import('npm:pdfjs-dist@5.4.296/legacy/build/pdf.mjs')) as unknown as PdfjsLike
})())

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }

// deno-lint-ignore no-explicit-any
function realMail(admin: any, cfg: MsCfg, encKey: string, now: () => Date): Mail {
  return {
    async token() {
      const { data: conn } = await admin.from('ms_mail_connections').select('profile_id, refresh_token_enc, last_error').order('connected_at', { ascending: false }).limit(1).maybeSingle()
      if (!conn?.refresh_token_enc) return { error: { code: 'not_connected', error: 'אין חיבור לאאוטלוק — יש לחבר בעמוד הפרופיל' } }
      if (conn.last_error) return { error: { code: 'reconnect', error: 'החיבור לאאוטלוק פג — יש לחבר מחדש' } }
      try {
        const t = await refreshMailRwTokens(fetch, cfg, await decryptText(encKey, conn.refresh_token_enc))
        const patch: Record<string, unknown> = { last_used_at: now().toISOString(), last_error: null }
        if (t.refresh_token) patch.refresh_token_enc = await encryptText(encKey, t.refresh_token)
        await admin.from('ms_mail_connections').update(patch).eq('profile_id', conn.profile_id)
        return { token: t.access_token }
      } catch (e) {
        if (e instanceof MsError && e.code === 'invalid_grant') {
          await admin.from('ms_mail_connections').update({ last_error: 'invalid_grant' }).eq('profile_id', conn.profile_id)
          return { error: { code: 'reconnect', error: 'החיבור לאאוטלוק פג — יש לחבר מחדש' } }
        }
        return { error: { code: 'ms_unavailable', error: 'לא ניתן להתחבר למיקרוסופט כרגע — נסה שוב בעוד רגע' } }
      }
    },
    search: (token, kql) => searchMessages(fetch, token, kql, 50),
    // Repair 80: every page (@odata.nextLink) of a search — the payslip import reads the whole year. GET only.
    async searchAll(token, kql) {
      const out: { id: string; subject: string; fromAddress: string; receivedAt: string; hasAttachments: boolean }[] = []
      let next: string | null = `${GRAPH}/me/messages?$search=${encodeURIComponent(`"${kql.replace(/"/g, '')}"`)}&$top=100&$select=id,subject,from,receivedDateTime,hasAttachments`
      for (let k = 0; next && k < 10; k++) {
        const r: Response = await fetch(next, { headers: { Authorization: `Bearer ${token}` } })
        if (!r.ok) throw new Error(`graph_${r.status}`)
        const j = (await r.json()) as { value?: { id: string; subject?: string; receivedDateTime?: string; hasAttachments?: boolean; from?: { emailAddress?: { address?: string } } }[]; '@odata.nextLink'?: string }
        for (const m of j.value ?? []) out.push({ id: m.id, subject: m.subject ?? '', fromAddress: m.from?.emailAddress?.address ?? '', receivedAt: m.receivedDateTime ?? '', hasAttachments: !!m.hasAttachments })
        next = j['@odata.nextLink'] ?? null
      }
      return out
    },
    async attachments(token, messageId) {
      const r = await fetch(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}/attachments?$select=id,name,contentType,size`, { headers: { Authorization: `Bearer ${token}` } })
      if (!r.ok) throw new Error(`graph_${r.status}`)
      const j = (await r.json()) as { value?: { id?: string; name?: string; contentType?: string; size?: number }[] }
      return (j.value ?? []).filter((a) => a.id && a.name).map((a): Att => ({ id: a.id!, name: a.name!, contentType: a.contentType ?? '', size: Number(a.size ?? 0) }))
    },
    async download(token, messageId, attId) {
      const r = await fetch(`${GRAPH}/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attId)}/$value`, { headers: { Authorization: `Bearer ${token}` } })
      if (!r.ok) throw new Error(`graph_${r.status}`)
      return new Uint8Array(await r.arrayBuffer())
    },
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const cfg: MsCfg = { tenant: Deno.env.get('MS_TENANT_ID')!, clientId: Deno.env.get('MS_CLIENT_ID')!, clientSecret: Deno.env.get('MS_CLIENT_SECRET')!, redirectUri: `${url}/functions/v1/ms-oauth-callback` }
    const now = () => new Date()
    const base = {
      admin, mail: realMail(admin, cfg, Deno.env.get('TOKEN_ENC_KEY')!, now), now,
      search: (b: Record<string, unknown>) => paperlessPut('/api/documents/search', b),
      errorOf: (e: unknown) => (e instanceof PaperlessError ? { message: e.message, iCode: e.iCode } : null),
      pdfItems: async (bytes: Uint8Array) => pdfItems(await loadPdfjs(), bytes),
      pdfRuns: async (bytes: Uint8Array) => pdfRuns((await loadPdfjs()) as unknown as PdfjsOpsLike, bytes), // Repair 80
    }
    const body = await req.json().catch(() => ({}))
    const cronHeader = req.headers.get('x-bhr-cron') ?? ''
    if (cronHeader) {
      const secret = Deno.env.get('R70_CRON_SECRET') ?? ''
      if (secret.length < 32 || !same(cronHeader, secret)) return json({ ok: false, error: 'forbidden' }, 403)
      const { data: conn } = await admin.from('ms_mail_connections').select('profile_id').order('connected_at', { ascending: false }).limit(1).maybeSingle()
      const r = await handle(body, { ...base, userId: conn?.profile_id ?? null, trigger: 'cron' })
      return json(r.json, r.status)
    }
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ ok: false, error: 'Missing authorization' }, 401)
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
    const { data: me, error } = await userClient.auth.getUser()
    if (error || !me?.user) return json({ ok: false, error: 'Invalid session' }, 401)
    const { data: prof } = await admin.from('profiles').select('role').eq('id', me.user.id).maybeSingle()
    if (prof?.role !== 'admin') return json({ ok: false, error: 'זמין למנהל המערכת בלבד' }, 403)
    if (body?.action === 'tick') return json({ ok: false, error: 'forbidden' }, 403)
    const r = await handle(body, { ...base, userId: me.user.id, trigger: 'manual' })
    return json(r.json, r.status)
  } catch (e) {
    console.error('pnl-sync fatal:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
