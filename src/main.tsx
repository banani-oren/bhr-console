import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'

// Repair 65: which build is running (the deployed commit) — read by QA's no-flash proof
document.documentElement.dataset.build = String(import.meta.env.VITE_BUILD_ID ?? 'local')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Repair 65 (Oren 2026-12-12, on the old dashboard flashing before the new one: "לא רוצה בכלל"): the page is ALWAYS the
// newest version because the service worker never answers a navigation from its precache while online (vite.config.ts:
// navigations are network-only, the precached index.html is the offline fallback only). So the Repair 47 "reload when a
// new worker takes control" is gone — it was the second half of the flash (old HTML from the precache painted, then the
// reload painted the new one).
// What stays: a tab left open across a deploy keeps running the bundle it loaded. When such a tab comes back to the
// foreground we ask the server which bundle is current (fetch '/', no-store — never the SW precache) and reload only if
// it differs, so a long-open tab moves forward; a freshly opened page never reloads.
if ('serviceWorker' in navigator) {
  const running = (document.querySelector('script[type="module"][src*="/assets/index-"]') as HTMLScriptElement | null)?.src ?? null
  const mainBundle = (html: string) => /\/assets\/index-[\w-]+\.js/.exec(html)?.[0] ?? null
  const isStale = async (): Promise<boolean> => {
    if (!running) return false // dev server — nothing to compare
    try {
      const r = await fetch('/', { cache: 'no-store', headers: { Accept: 'text/html' } })
      if (!r.ok) return false
      const latest = mainBundle(await r.text())
      return !!latest && !running.endsWith(latest)
    } catch { return false } // offline — keep what runs
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    void navigator.serviceWorker.getRegistration().then((reg) => reg?.update()).catch(() => {})
    void isStale().then((stale) => { if (stale) window.location.reload() })
  })
}
