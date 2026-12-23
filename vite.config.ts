import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

/** Bibliotheken, die jede Ansicht braucht: eigenes Paket, das bei Updates der App im Zwischenspeicher bleibt */
const VENDOR = /node_modules\/(?:react|react-dom|scheduler|use-sync-external-store|zustand|immer|idb-keyval|fflate|lucide-react|react-resizable-panels|@capacitor\/core)\//;

/**
 * Content-Security-Policy der ausgelieferten App – rein lokal: Alles kommt von hier (bzw. aus dem
 * Browser selbst: blob:/data:), Verbindungen zu anderen Rechnern sind gesperrt. So kann auch
 * eingeschleuster Text – etwa aus einer präparierten Projektdatei – weder ein Skript ausführen noch
 * Daten nach außen senden. WebAssembly für sql.js, keine Plug-ins. Stile auch eingebettet (die
 * Dokumentansicht erzeugt ihre Hervorhebungen als <style>). Nur im Build: der Entwicklungsserver
 * braucht eingebettete Skripte.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    {
      name: 'qualicode-csp',
      apply: 'build',
      transformIndexHtml: (html) => html.replace(/(<meta charset="UTF-8" \/>)/i, `$1\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
    },
    // Installierbar und offline nutzbar: alle Programmdateien (inkl. sql.js-WASM) werden vorab zwischengespeichert.
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: './',
        name: 'QualiCode – Qualitative Inhaltsanalyse',
        short_name: 'QualiCode',
        description: 'Texte mit hierarchischen Codesystemen qualitativ codieren – rein lokal im Browser, ohne Verbindung ins Netz.',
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
        manualChunks: (id) => (VENDOR.test(id) ? 'vendor' : id.endsWith('/i18n/en.json') ? 'en' : undefined),
        // .mjs (pdf.js-Worker) als .js ausliefern: ältere Webserver kennen den Dateityp sonst nicht
        assetFileNames: (info) =>
          (info.names?.[0] ?? info.name ?? '').endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]',
      },
    },
  },
  // sql.js und pdf.js werden erst bei Bedarf geladen; vorab bündeln vermeidet Neuladen im Dev-Server
  optimizeDeps: { include: ['sql.js', 'pdfjs-dist/legacy/build/pdf.mjs', 'dingbat-to-unicode'] },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
  },
});
