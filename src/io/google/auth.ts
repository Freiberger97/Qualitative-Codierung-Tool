import { loadScript } from './loadScript';
import { getGoogleConfig, googleConfigured } from './config';
import { t as tr } from '../../i18n';

/**
 * Anmeldung über Google Identity Services (Token-Modell). Es wird nur der
 * Bereich `drive.file` angefordert: QualiCode sieht ausschließlich Dateien, die
 * es selbst angelegt hat oder die über die Google-Dateiauswahl geöffnet wurden.
 */

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

interface TokenResponse {
  access_token: string;
  expires_in: number;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}

interface GoogleAccounts {
  accounts: {
    oauth2: {
      initTokenClient(cfg: {
        client_id: string;
        scope: string;
        callback: (r: TokenResponse) => void;
        error_callback?: (e: { type: string; message?: string }) => void;
      }): TokenClient;
      revoke(token: string, done?: () => void): void;
      hasGrantedAllScopes(r: TokenResponse, ...scopes: string[]): boolean;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleAccounts & Record<string, unknown>;
  }
}

const SESSION_KEY = 'qualicode:googleToken';

interface StoredToken {
  token: string;
  expires: number;
}

let current: StoredToken | null = (() => {
  try {
    const t = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? 'null') as StoredToken | null;
    return t && t.expires > Date.now() + 60_000 ? t : null;
  } catch {
    return null;
  }
})();

export class AuthRequiredError extends Error {
  constructor(message = 'Anmeldung bei Google erforderlich') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

/** Gültiges Token ohne Nutzerinteraktion, sonst null */
export function currentToken(): string | null {
  if (current && current.expires > Date.now() + 60_000) return current.token;
  return null;
}

export function tokenExpiresAt(): number | null {
  return current?.expires ?? null;
}

let client: TokenClient | null = null;
let pending: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;

async function ensureClient(): Promise<TokenClient> {
  const cfg = getGoogleConfig();
  if (!googleConfigured(cfg)) throw new Error(tr("Google Drive ist noch nicht eingerichtet (OAuth-Client-ID fehlt)."));
  await loadScript('https://accounts.google.com/gsi/client');
  if (!window.google?.accounts?.oauth2) throw new Error(tr("Google-Anmeldung nicht verfügbar."));
  if (!client)
    client = window.google.accounts.oauth2.initTokenClient({
      client_id: cfg.clientId,
      scope: DRIVE_SCOPE,
      callback: (r) => {
        const p = pending;
        pending = null;
        if (r.error || !r.access_token) {
          p?.reject(new Error(r.error_description || r.error || tr("Anmeldung fehlgeschlagen")));
          return;
        }
        if (!window.google!.accounts.oauth2.hasGrantedAllScopes(r, DRIVE_SCOPE)) {
          p?.reject(new Error(tr("Der Zugriff auf Google Drive wurde nicht erlaubt.")));
          return;
        }
        current = { token: r.access_token, expires: Date.now() + (r.expires_in - 30) * 1000 };
        try {
          sessionStorage.setItem(SESSION_KEY, JSON.stringify(current));
        } catch {
          /* ignorieren */
        }
        p?.resolve(r.access_token);
      },
      error_callback: (e) => {
        const p = pending;
        pending = null;
        p?.reject(new Error(e.type === 'popup_closed' ? tr("Anmeldefenster geschlossen") : e.message || e.type));
      },
    });
  return client;
}

/**
 * Fordert ein Token an (öffnet ggf. das Google-Anmeldefenster).
 * Muss aus einer Nutzeraktion heraus aufgerufen werden, sonst blockiert der Browser das Pop-up.
 */
export async function signIn(selectAccount = false): Promise<string> {
  const c = await ensureClient();
  return new Promise<string>((resolve, reject) => {
    pending = { resolve, reject };
    c.requestAccessToken({ prompt: selectAccount ? 'select_account' : '' });
  });
}

export async function getToken(interactive: boolean): Promise<string> {
  const t = currentToken();
  if (t) return t;
  if (!interactive) throw new AuthRequiredError();
  return signIn();
}

export function signOut() {
  const t = current?.token;
  current = null;
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignorieren */
  }
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t);
}

/** Konfiguration geändert → Client neu erzeugen */
export function resetAuthClient() {
  client = null;
}
