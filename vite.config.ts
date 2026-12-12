import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

// Repair 65: the deployed commit (Vercel build env) baked into the bundle → <html data-build> — every deploy has its own
// bundle hash, and QA can tell exactly which build painted. Local builds say "local".
const BUILD_ID = (process.env.VERCEL_GIT_COMMIT_SHA ?? '').slice(0, 7) || 'local'

export default defineConfig({
  define: { 'import.meta.env.VITE_BUILD_ID': JSON.stringify(BUILD_ID) },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon.svg', 'icons/apple-touch-icon.png', 'brand/bhr-logo.png', 'brand/bhr-logo-white.png'],
      manifest: {
        name: 'BHR Console',
        short_name: 'BHR',
        description: 'BHR Console — מערכת ניהול פיננסי',
        lang: 'he',
        dir: 'rtl',
        theme_color: '#7c3aed',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        orientation: 'portrait',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
        // Default precache limit is 2 MiB; the main bundle (xlsx + recharts +
        // the app) crossed that with the Batch 8 Phase 4 reports page.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        // Repair 65 (Oren 2026-12-12: the old version must NEVER paint): the HTML is never answered from the precache while
        // online. Before: navigateFallback + the precache's default directoryIndex served the PRECACHED (old) index.html for
        // every navigation → the old bundle painted, then Repair 47's reload swapped in the new one. Now: no navigateFallback,
        // '/' does not map to the precached index.html, and navigations are network-only (Workbox allows a timeout only with NetworkFirst, whose cache
        // could hand back an OLD page on a slow network — so no timeout: offline fails fast → fallback); the precached
        // index.html (this worker's own build, its assets precached with it) is only the OFFLINE fallback.
        directoryIndex: '__no-directory-index__',
        navigateFallback: null, // explicit: vite-plugin-pwa re-adds 'index.html' when the option is merely omitted
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkOnly',
            options: {
              precacheFallback: { fallbackURL: 'index.html' },
            },
          },
          {
            urlPattern: ({ url }) => url.origin.includes('supabase.co') && !url.pathname.startsWith('/auth/'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-api',
              expiration: { maxAgeSeconds: 24 * 60 * 60, maxEntries: 100 },
              networkTimeoutSeconds: 5,
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/auth/'),
            handler: 'NetworkOnly',
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
