// Repair 72 — recon-note-check (deployed entry). verify_jwt=true; the caller must be an admin (profiles.role, 403 otherwise).
// Wires the REAL Claude call (ANTHROPIC_API_KEY — the same secret as extract-agreement; model RECON_NOTE_MODEL, default
// claude-opus-5-5, low effort, structured output, server-side refusal fallback) and the REAL mail search (invoice-mail-search
// 'search_one' under the caller's own JWT).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { handle, type ClaudeAnswer } from './handler.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

async function callClaude(key: string, model: string, req: { system: string; user: string; schema: unknown }): Promise<ClaudeAnswer> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 45_000)
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctl.signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'server-side-fallback-2026-07-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model, max_tokens: 4000, system: req.system,
        messages: [{ role: 'user', content: req.user }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: req.schema } },
        fallbacks: 'default',
      }),
    })
    const body = await res.json().catch(() => null) as Record<string, unknown> | null
    if (!res.ok || !body) return { ok: false, status: res.status, error: `anthropic ${res.status}: ${String((body?.error as { message?: string })?.message ?? '').slice(0, 160)}` }
    if (body.stop_reason === 'refusal') return { ok: false, status: 200, error: 'refusal' }
    const text = ((body.content as { type: string; text?: string }[]) ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('')
    try { return { ok: true, json: JSON.parse(text), stop_reason: String(body.stop_reason), usage: body.usage, model: String(body.model ?? model) } } catch { return { ok: false, status: 200, error: 'invalid json from model' } }
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.name === 'AbortError' ? 'timeout' : 'network' }
  } finally { clearTimeout(timer) }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) return json({ ok: false, error: 'Missing authorization' }, 401)
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
    const { data: me, error } = await userClient.auth.getUser()
    if (error || !me?.user) return json({ ok: false, error: 'Invalid session' }, 401)
    const { data: prof } = await admin.from('profiles').select('role').eq('id', me.user.id).maybeSingle()
    if (prof?.role !== 'admin') return json({ ok: false, error: 'זמין למנהל המערכת בלבד' }, 403)
    const key = Deno.env.get('ANTHROPIC_API_KEY') ?? ''
    const model = Deno.env.get('RECON_NOTE_MODEL') ?? 'claude-opus-5-5'
    const body = await req.json().catch(() => ({}))
    const r = await handle(body, {
      admin, now: () => new Date(), userId: me.user.id, model,
      claude: (q) => (key ? callClaude(key, model, q) : Promise.resolve({ ok: false, error: 'ANTHROPIC_API_KEY not configured' })),
      mailSearch: async (movementId, hint) => {
        const res = await fetch(`${url}/functions/v1/invoice-mail-search`, { method: 'POST', headers: { Authorization: authHeader, apikey: Deno.env.get('SUPABASE_ANON_KEY')!, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'search_one', movement_id: movementId, hint }) })
        return (await res.json().catch(() => ({ ok: false, error: `http ${res.status}` }))) as Record<string, unknown>
      },
    })
    return json(r.json, r.status)
  } catch (e) {
    console.error('recon-note-check fatal:', e instanceof Error ? e.message : 'unknown')
    return json({ ok: false, error: 'שגיאה פנימית' }, 500)
  }
})
