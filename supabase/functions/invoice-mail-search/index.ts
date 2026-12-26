// Repair 70 — invoice-mail-search (deployed entry). verify_jwt=true.
//   • a user: profiles.role = 'admin' (403 otherwise); every action except 'tick'.
//   • the cron (pg_cron → pg_net, anon key + header x-bhr-cron = secret R70_CRON_SECRET): only { action: 'tick' }.
// Wires ONLY the real fetch (Microsoft Graph) and the real sibling functions.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { handle, type WebSearchResult } from './handler.ts'
import { parseWebAnswer, WEB_MAX_SEARCHES, WEB_SCHEMA, WEB_SYSTEM, webUserText } from './lib/supplierContact.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }

// Repair 87: ONE Messages API call with the server-side web search tool + a structured answer (docs read 2026-12-26: with server tools the
// JSON is the LAST text block; a paused turn is not resumed — one call per supplier). Sends only the supplier's name and domain.
async function webSearch(key: string, q: { name: string; domain: string | null }): Promise<WebSearchResult> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 60_000)
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: Deno.env.get('SUPPLIER_WEB_MODEL') ?? 'claude-opus-5-6', max_tokens: 4000, system: WEB_SYSTEM,
        messages: [{ role: 'user', content: webUserText(q.name, q.domain) }],
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: WEB_MAX_SEARCHES, user_location: { type: 'approximate', country: 'IL', timezone: 'Asia/Jerusalem' } }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: WEB_SCHEMA } },
      }),
    })
    const body = await res.json().catch(() => null) as { stop_reason?: string; content?: { type: string; text?: string }[]; error?: { message?: string } } | null
    if (!res.ok || !body) {
      const m = String(body?.error?.message ?? '')
      return { ok: false, off: res.status === 401 || res.status === 403 || /credit balance|billing|not enabled/i.test(m), error: `anthropic ${res.status}: ${m.slice(0, 120)}` }
    }
    if (body.stop_reason !== 'end_turn') return { ok: false, off: false, error: `stop ${body.stop_reason}` }
    const text = (body.content ?? []).filter((b) => b.type === 'text').at(-1)?.text ?? ''
    try { return { ok: true, answer: parseWebAnswer(JSON.parse(text)) } } catch { return { ok: false, off: false, error: 'invalid json' } }
  } catch (e) {
    return { ok: false, off: false, error: e instanceof Error && e.name === 'AbortError' ? 'timeout' : 'network' }
  } finally { clearTimeout(timer) }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const cfg = { tenant: Deno.env.get('MS_TENANT_ID')!, clientId: Deno.env.get('MS_CLIENT_ID')!, clientSecret: Deno.env.get('MS_CLIENT_SECRET')!, redirectUri: `${url}/functions/v1/ms-oauth-callback` }
    const encKey = Deno.env.get('TOKEN_ENC_KEY')!
    const secret = Deno.env.get('R70_CRON_SECRET') ?? ''
    const cronHeader = req.headers.get('x-bhr-cron') ?? ''
    const body = await req.json().catch(() => ({}))
    if (cronHeader) {
      if (secret.length < 32 || !same(cronHeader, secret)) return json({ ok: false, error: 'forbidden' }, 403)
      const anon = Deno.env.get('SUPABASE_ANON_KEY')!
      const callFn = async (name: string, b: Record<string, unknown>) => {
        const r = await fetch(`${url}/functions/v1/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json', 'x-bhr-cron': secret }, body: JSON.stringify(b) })
        return (await r.json().catch(() => ({ ok: false, code: `http_${r.status}` }))) as Record<string, unknown>
      }
      const r = await handle(body, { admin, f: fetch, cfg, encKey, now: () => new Date(), userId: null, trigger: 'cron', callFn })
      return json(r.json, r.status)
    }
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ ok: false, error: 'Missing authorization' }, 401)
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
    const { data: me, error } = await userClient.auth.getUser()
    if (error || !me?.user) return json({ ok: false, error: 'Invalid session' }, 401)
    const { data: prof } = await admin.from('profiles').select('role').eq('id', me.user.id).maybeSingle()
    if (prof?.role !== 'admin') return json({ ok: false, error: 'זמין למנהל המערכת בלבד' }, 403)
    const aiKey = Deno.env.get('ANTHROPIC_API_KEY') ?? ''
    const r = await handle(body, { admin, f: fetch, cfg, encKey, now: () => new Date(), userId: me.user.id, trigger: 'manual', ...(aiKey ? { webSearch: (q) => webSearch(aiKey, q) } : {}) })
    return json(r.json, r.status)
  } catch (e) {
    console.error('invoice-mail-search fatal:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
