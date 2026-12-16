import { Capacitor } from '@capacitor/core';

/**
 * Läuft QualiCode als Android-App (Capacitor-Hülle, siehe capacitor.config.ts) statt im Browser?
 * Dort gibt es keinen Download-Ordner des Browsers, keine Ordnerauswahl (File System Access API)
 * und keinen Service Worker – diese Stellen fragen hier nach.
 */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}
