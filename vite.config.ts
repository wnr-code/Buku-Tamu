import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Registration is owned by src/lib/service-worker.ts so failures and
      // controller changes have an explicit, tested failure path.
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/favicon-64.png', 'icons/icon-192.png', 'icons/icon-512.png'],
      manifest: {
        name: 'BukuTamu — Buku Tamu Digital',
        short_name: 'BukuTamu',
        description: 'Catat kehadiran tamu, di mana saja. Bahkan saat offline.',
        theme_color: '#1c5141',
        background_color: '#f5f8f5',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: '/',
        scope: '/',
        lang: 'id',
        categories: ['business', 'productivity'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // injectRegister:false bypasses vite-plugin-pwa's automatic autoUpdate
        // defaults, so make activation/claim behavior explicit here.
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        navigateFallback: '/index.html',
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,jpeg,woff,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/storage\/v1\/object\/sign\//,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /\/api\/public\//,
            handler: 'NetworkOnly',
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: {
      '/api': {
        target: process.env.VITE_DEV_API_ORIGIN || 'http://127.0.0.1:8787',
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('error', (_error, _request, response) => {
            if ('writeHead' in response && !response.headersSent) {
              response.writeHead(503, { 'Content-Type': 'application/json' });
              response.end(JSON.stringify({ error: 'API lokal belum dijalankan.' }));
            }
          });
        },
      },
    },
  },
});
