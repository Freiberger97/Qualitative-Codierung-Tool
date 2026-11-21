import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    // Installierbar und offline nutzbar: alle Programmdateien (inkl. sql.js-WASM) werden vorab zwischengespeichert.
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: './',
        name: 'QualiCode – Qualitative Inhaltsanalyse',
        short_name: 'QualiCode',
        description: 'Texte mit hierarchischen Codesystemen qualitativ codieren – lokal im Browser, auch offline.',
        lang: 'de',
        dir: 'ltr',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f6f7f9',
        theme_color: '#3d5a80',
        categories: ['education', 'productivity'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
        // Doppelklick auf Projektdateien öffnet die installierte App (Chrome/Edge)
        file_handlers: [
          {
            action: './',
            accept: {
              'application/x-qualicode-project': ['.qcproj'],
              'application/x-refi-qda-project': ['.qdpx'],
              'application/x-taguette-project': ['.sqlite3'],
            },
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,wasm,woff2,webmanifest}'],
        // Claude-SDK nicht vorhalten: wird nur mit Netz gebraucht (lokale KI-Dienste kommen ohne aus)
        globIgnores: ['**/anthropic-sdk-*.js'],
        // sql.js-WASM und das Hauptbündel sind größer als die Voreinstellung (2 MB)
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  base: './',
  build: {
    rollupOptions: {
      output: {
        // .mjs (pdf.js-Worker) als .js ausliefern: ältere Webserver kennen den Dateityp sonst nicht
        // das Claude-SDK bildet ohnehin ein eigenes, nur bei Bedarf geladenes Paket – hier nur umbenannt,
        // damit es vom Offline-Vorhalten ausgenommen werden kann (manualChunks würde gemeinsame Hilfsfunktionen hineinziehen)
        chunkFileNames: (chunk) =>
          chunk.moduleIds.some((id) => id.includes('node_modules/@anthropic-ai/sdk')) ? 'assets/anthropic-sdk-[hash].js' : 'assets/[name]-[hash].js',
        assetFileNames: (info) =>
          (info.names?.[0] ?? info.name ?? '').endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]',
      },
    },
  },
  // sql.js und pdf.js werden erst bei Bedarf geladen; vorab bündeln vermeidet Neuladen im Dev-Server
  optimizeDeps: { include: ['sql.js', 'pdfjs-dist/legacy/build/pdf.mjs'] },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
  },
});
