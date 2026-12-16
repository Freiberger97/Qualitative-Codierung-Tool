import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Android-App (APK): Capacitor verpackt die gebaute Web-App (dist/) in eine Android-Hülle.
 * Die App läuft dort in der System-WebView unter https://localhost – alle Dateien liegen im
 * Paket, es gibt keine Verbindung ins Netz (die App fordert nicht einmal die Internet-Berechtigung an).
 * Bauen: siehe README, Abschnitt „Android-App“.
 */
const config: CapacitorConfig = {
  appId: 'io.github.freiberger97.qualicode',
  appName: 'QualiCode',
  webDir: 'dist',
  android: {
    // Protokollausgaben (logcat) nur in Entwicklungsfassungen: Sie könnten Projektinhalte enthalten
    loggingBehavior: 'debug',
    // Die gebaute App setzt Chrome 107 voraus (Vite: „baseline-widely-available“). Ältere System-
    // WebViews zeigten nur eine leere Seite – stattdessen erscheint der Hinweis aus errorPath.
    minWebViewVersion: 107,
  },
  server: {
    errorPath: 'webview-update.html',
  },
};

export default config;
