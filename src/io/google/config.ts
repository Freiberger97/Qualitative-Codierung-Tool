/**
 * Google-Cloud-Konfiguration. Da QualiCode ohne eigenen Server läuft, wird eine
 * OAuth-Client-ID benötigt (Typ „Webanwendung“, autorisierter JavaScript-Ursprung
 * = Adresse, unter der QualiCode läuft). Werte kommen entweder beim Build aus
 * Umgebungsvariablen (VITE_GOOGLE_CLIENT_ID, VITE_GOOGLE_API_KEY,
 * VITE_GOOGLE_APP_ID) oder werden in der App eingetragen (localStorage).
 */

export interface GoogleConfig {
  clientId: string;
  /** API-Schlüssel – nur für die Google-Dateiauswahl (Picker) nötig */
  apiKey: string;
  /** Projektnummer des Google-Cloud-Projekts – nur für den Picker nötig */
  appId: string;
}

const KEY = 'qualicode:googleConfig';

function env(name: string): string {
  const v = (import.meta.env as Record<string, string | undefined>)[name];
  return typeof v === 'string' ? v.trim() : '';
}

export function getGoogleConfig(): GoogleConfig {
  let stored: Partial<GoogleConfig> = {};
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    /* ignorieren */
  }
  return {
    clientId: stored.clientId?.trim() || env('VITE_GOOGLE_CLIENT_ID'),
    apiKey: stored.apiKey?.trim() || env('VITE_GOOGLE_API_KEY'),
    appId: stored.appId?.trim() || env('VITE_GOOGLE_APP_ID'),
  };
}

export function saveGoogleConfig(cfg: GoogleConfig) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cfg));
  } catch {
    /* ignorieren */
  }
}

export function googleConfigured(cfg = getGoogleConfig()): boolean {
  return /\.apps\.googleusercontent\.com$/.test(cfg.clientId);
}

export function pickerConfigured(cfg = getGoogleConfig()): boolean {
  return !!cfg.apiKey && /^\d+$/.test(cfg.appId);
}

/** Adresse dieser App (für Links in Freigabe-E-Mails) */
export function appUrl(): string {
  return `${location.origin}${location.pathname}`;
}
