import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Dev: the API runs on :8010 (uvicorn); Vite proxies /api to it.
export default defineConfig({
  server: { port: 5174, proxy: { '/api': 'http://127.0.0.1:8010' } },
  build: { chunkSizeWarningLimit: 2000 },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Swachhta Marshal', short_name: 'Marshal', description: 'Daily duty and GVP checks for Swachhta Marshals',
        theme_color: '#0f5c3a', background_color: '#ffffff', display: 'standalone', start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        skipWaiting: true, clientsClaim: true, cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,png,svg}'],
        navigateFallbackDenylist: [/^\/api\//, /^\/docs/, /^\/openapi/],
        runtimeCaching: [{
          urlPattern: /^https:\/\/(tiles\.openfreemap\.org|server\.arcgisonline\.com)\//,
          handler: 'CacheFirst',
          options: { cacheName: 'map-tiles', expiration: { maxEntries: 8000, maxAgeSeconds: 60 * 60 * 24 * 60 } },
        }],
      },
    }),
  ],
})
