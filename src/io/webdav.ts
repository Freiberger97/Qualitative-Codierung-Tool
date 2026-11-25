import type { DirLike, FileLike } from './folderSync';
import { t } from '../i18n';

/**
 * Gemeinsamer Ordner direkt über WebDAV (z. B. Nextcloud), ohne
 * Desktop-Client und ohne Ordnerzugriff des Browsers – funktioniert daher
 * auch in Firefox und Safari. Anmeldung mit Benutzername und App-Passwort.
 *
 * Voraussetzung: Die Nextcloud erlaubt Anfragen von der Adresse, unter der
 * QualiCode läuft (CORS) – siehe README.
 */

export interface WebDavConfig {
  /** Adresse des Ordners, z. B. https://cloud.example.org/remote.php/dav/files/anna/Projekt/ */
  url: string;
  user: string;
  password: string;
}

interface EntryInfo {
  kind: 'file' | 'directory';
  lastModified: number;
  size: number;
}

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getlastmodified/><d:getcontentlength/><d:getetag/></d:prop></d:propfind>';

export class WebDavError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'WebDavError';
  }
}

export function normalizeFolderUrl(url: string): string {
  const u = url.trim();
  return u.endsWith('/') ? u : `${u}/`;
}

const basicAuth = (user: string, password: string) => {
  const bytes = new TextEncoder().encode(`${user}:${password}`);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return `Basic ${btoa(bin)}`;
};

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export class WebDavDir implements DirLike {
  kind = 'directory' as const;
  name: string;
  readonly config: WebDavConfig;
  private listing: Map<string, EntryInfo> | null = null;

  constructor(
    config: WebDavConfig,
    private fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {
    this.config = { ...config, url: normalizeFolderUrl(config.url) };
    const parts = decodeURIComponent(new URL(this.config.url).pathname).split('/').filter(Boolean);
    this.name = parts[parts.length - 1] ?? 'WebDAV';
  }

  private async request(method: string, url: string, init: { body?: string; headers?: Record<string, string> } = {}): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        body: init.body,
        cache: 'no-store',
        credentials: 'omit',
        headers: { Authorization: basicAuth(this.config.user, this.config.password), ...init.headers },
      });
    } catch {
      throw new WebDavError(
        t("Keine Verbindung zur Nextcloud. Prüfen Sie die Adresse und die Internetverbindung – oder die Nextcloud erlaubt noch keine Anfragen von dieser Seite (CORS-Freigabe durch die Administration nötig)."),
        0,
      );
    }
    if (res.status === 401) throw new WebDavError(t("Anmeldung fehlgeschlagen – Benutzername oder App-Passwort prüfen."), 401);
    if (res.status === 403) throw new WebDavError(t("Kein Zugriff auf diesen Ordner."), 403);
    return res;
  }

  private async propfind(url: string, depth: 0 | 1): Promise<Map<string, EntryInfo> | null> {
    const res = await this.request('PROPFIND', url, { body: PROPFIND_BODY, headers: { Depth: String(depth), 'Content-Type': 'application/xml; charset=utf-8' } });
    if (res.status === 404) return null;
    if (res.status !== 207 && !res.ok) throw new WebDavError(t("WebDAV-Fehler {0}", [res.status]), res.status);
    // Nur eine echte Verzeichnisliste zählt. Eine Anmelde- oder Proxyseite („200 OK“ mit HTML)
    // darf nicht als leerer Ordner gelten – sonst sähe es aus, als wären alle Dateien verschwunden.
    const unexpected = () => new WebDavError(t("Der Server hat keine Ordnerliste geliefert (Anmeldeseite oder Proxy?). Bitte Adresse und Anmeldung prüfen."), res.status);
    if (res.status !== 207) throw unexpected();
    const xml = new DOMParser().parseFromString(await res.text(), 'application/xml');
    if (!xml.getElementsByTagNameNS('DAV:', 'multistatus').length) throw unexpected();
    const base = decodeURIComponent(new URL(url).pathname).replace(/\/+$/, '');
    const out = new Map<string, EntryInfo>();
    for (const r of Array.from(xml.getElementsByTagNameNS('DAV:', 'response'))) {
      const href = r.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent ?? '';
      const path = decodeURIComponent(new URL(href, url).pathname).replace(/\/+$/, '');
      const isDir = r.getElementsByTagNameNS('DAV:', 'collection').length > 0;
      const lm = Date.parse(r.getElementsByTagNameNS('DAV:', 'getlastmodified')[0]?.textContent ?? '') || 0;
      const etag = r.getElementsByTagNameNS('DAV:', 'getetag')[0]?.textContent ?? '';
      const size = Number(r.getElementsByTagNameNS('DAV:', 'getcontentlength')[0]?.textContent ?? 0) || 0;
      // Sekundengenaue Zeitstempel: das ETag macht Änderungen innerhalb derselben Sekunde sichtbar
      const info: EntryInfo = { kind: isDir ? 'directory' : 'file', lastModified: lm - (lm % 1000) + (hashString(etag) % 1000), size };
      if (path === base) out.set('', info);
      else out.set(path.slice(base.length + 1), info);
    }
    // die Antwort muss den angefragten Ordner selbst enthalten
    if (!out.has('')) throw unexpected();
    return out;
  }

  private childUrl(name: string, dir = false) {
    return `${this.config.url}${encodeURIComponent(name)}${dir ? '/' : ''}`;
  }

  /** Prüft Adresse und Zugangsdaten. */
  async check(): Promise<void> {
    const l = await this.propfind(this.config.url, 0);
    if (!l) throw new WebDavError(t("Ordner nicht gefunden – bitte die Adresse prüfen."), 404);
    if (l.get('')?.kind === 'file') throw new WebDavError(t("Die Adresse zeigt auf eine Datei, nicht auf einen Ordner."), 400);
  }

  async *entries(): AsyncIterable<[string, { kind: 'file' | 'directory' }]> {
    const l = await this.propfind(this.config.url, 1);
    if (!l) throw new WebDavError(t("Ordner nicht gefunden."), 404);
    l.delete('');
    this.listing = l;
    for (const [name, info] of l) if (!name.includes('/')) yield [name, { kind: info.kind }];
  }

  private async info(name: string): Promise<EntryInfo | null> {
    const cached = this.listing?.get(name);
    if (cached) return cached;
    const l = await this.propfind(this.childUrl(name), 0);
    return l?.get('') ?? null;
  }

  async getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileLike> {
    const exists = await this.info(name);
    if (!exists && !opts?.create) throw new DOMException(`${name} fehlt`, 'NotFoundError');
    const url = this.childUrl(name);
    return {
      kind: 'file',
      name,
      getFile: async () => {
        const res = await this.request('GET', url);
        if (res.status === 404) throw new DOMException(`${name} fehlt`, 'NotFoundError');
        if (!res.ok) throw new WebDavError(t("Lesen fehlgeschlagen ({0})", [res.status]), res.status);
        const text = await res.text();
        const meta = (await this.info(name)) ?? { lastModified: Date.now(), size: text.length, kind: 'file' as const };
        return { text: async () => text, lastModified: meta.lastModified, size: meta.size };
      },
      createWritable: async () => {
        let buf = '';
        return {
          write: async (d: string | Blob) => {
            buf += typeof d === 'string' ? d : await d.text();
          },
          close: async () => {
            const res = await this.request('PUT', url, { body: buf, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
            if (!res.ok) throw new WebDavError(t("Speichern fehlgeschlagen ({0})", [res.status]), res.status);
            this.listing = null;
          },
        };
      },
    };
  }

  async getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirLike> {
    const info = await this.info(name);
    if (!info) {
      if (!opts?.create) throw new DOMException(`${name} fehlt`, 'NotFoundError');
      const res = await this.request('MKCOL', this.childUrl(name, true));
      if (!res.ok && res.status !== 405) throw new WebDavError(t("Ordner konnte nicht angelegt werden ({0})", [res.status]), res.status);
      this.listing = null;
    }
    return new WebDavDir({ ...this.config, url: this.childUrl(name, true) }, this.fetchImpl);
  }

  async removeEntry(name: string): Promise<void> {
    const res = await this.request('DELETE', this.childUrl(name));
    if (!res.ok && res.status !== 404) throw new WebDavError(t("Löschen fehlgeschlagen ({0})", [res.status]), res.status);
    this.listing = null;
  }

  // wie FileSystemDirectoryHandle: Berechtigung ist durch die Zugangsdaten gegeben
  async queryPermission() {
    return 'granted' as const;
  }
  async requestPermission() {
    return 'granted' as const;
  }
}
