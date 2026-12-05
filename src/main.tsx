import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Repair 47: a normal reload must end up on the newest bundle. The service worker
// (skipWaiting + clientsClaim) activates a new version in the background, but the page
// that triggered it kept running the old JS (seen 2026-12-05: Repair 45 bundle after
// Repair 46 shipped). So: poll for a new worker when the tab becomes visible, and reload
// once when a new worker takes control — immediately if the page just opened (nothing to
// lose), otherwise the next time the tab comes back to the foreground (never mid-edit).
if ('serviceWorker' in navigator) {
  const openedAt = Date.now()
  const hadController = !!navigator.serviceWorker.controller
  let pendingReload = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return // first install — nothing stale to replace
    if (Date.now() - openedAt < 15000) window.location.reload()
    else pendingReload = true
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (pendingReload) { window.location.reload(); return }
    void navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {})
  })
}
