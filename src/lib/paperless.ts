// Repair 43 — Paperless Phase 1 client helpers (browser side). Paperless is read-only here:
// the only network call is the paperless-clients edge function (`sync`), which refreshes the
// public.paperless_clients cache. No polling, no retries (D6: the API allows ~1 call / 7 min).
import { supabase } from '@/lib/supabase'

export type PaperlessCard = {
  sid: string
  name: string | null
  tax_digits: string | null
  synced_at: string
}

export const MSG_PAPERLESS_BUSY = 'פייפרלס עמוסה כרגע — נסה שוב בעוד כמה דקות'

export const digitsOnly = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')

/** dd/MM/yyyy HH:mm in Asia/Jerusalem. */
export function fmtSyncTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(iso))
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? ''
  return `${g('day')}/${g('month')}/${g('year')} ${g('hour')}:${g('minute')}`
}

/** Normalise for Hebrew search: lower-case, unify quote/geresh variants, strip punctuation noise. */
export const normHe = (s: string | null | undefined) =>
  String(s ?? '').toLowerCase().replace(/[\u05f3\u2019\u2018`´]/g, "'").replace(/[\u05f4\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim()

export async function fetchPaperlessCache(): Promise<PaperlessCard[]> {
  const { data, error } = await supabase
    .from('paperless_clients')
    .select('sid, name, tax_digits, synced_at')
    .order('name', { ascending: true })
  if (error) throw error
  return (data ?? []) as PaperlessCard[]
}

/** One refresh of the cache through the edge function. Throws Error(hebrewMessage). */
export async function syncPaperlessClients(): Promise<{ count: number; synced_at: string }> {
  const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('הבקשה לפייפרלס נמשכה זמן רב מדי — נסה שוב בעוד כמה דקות')), 35000))
  const call = supabase.functions.invoke('paperless-clients', { body: { action: 'sync' } })
  const res = await Promise.race([call, timeout])
  if (res.error) {
    // Non-2xx (401/403/500) — never leak internals.
    throw new Error('הרענון נכשל — נסה שוב בעוד כמה דקות')
  }
  const d = res.data as { ok?: boolean; error?: string; count?: number; synced_at?: string } | null
  if (!d?.ok) throw new Error(d?.error || 'הרענון נכשל — נסה שוב בעוד כמה דקות')
  return { count: d.count ?? 0, synced_at: d.synced_at ?? new Date().toISOString() }
}
