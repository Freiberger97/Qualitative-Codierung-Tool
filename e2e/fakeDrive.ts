import crypto from 'node:crypto';
import type { BrowserContext, Route } from '@playwright/test';

/**
 * Nachgebauter Google-Drive-Server (REST v3) und Google-Anmeldung für Tests.
 * Prüft die tatsächlichen HTTP-Anfragen der App (Multipart-Upload,
 * Metadaten, Download, Freigaben) ohne echte Google-Konten.
 */
export class FakeDrive {
  files = new Map<string, { id: string; name: string; content: string; version: number; modifiedTime: string; lastUser: string; createdBy: string; appProperties: Record<string, string> }>();
  permissions = new Map<string, { id: string; type: string; role: string; emailAddress: string; displayName?: string }[]>();
  /** Dateien, die eine Person erst nach Bestätigung in der Dateiauswahl lesen darf */
  pickerRequired = new Set<string>();
  granted = new Set<string>();
  log: string[] = [];
  private n = 0;

  private meta(id: string) {
    const f = this.files.get(id)!;
    return {
      id: f.id,
      name: f.name,
      modifiedTime: f.modifiedTime,
      version: String(f.version),
      md5Checksum: crypto.createHash('md5').update(f.content).digest('hex'),
      owners: [{ displayName: 'Anna A', emailAddress: 'anna@example.org' }],
      lastModifyingUser: { displayName: f.lastUser },
      capabilities: { canEdit: true, canShare: true },
      webViewLink: `https://drive.google.com/file/d/${f.id}/view`,
      appProperties: f.appProperties,
      trashed: false,
    };
  }

  async attach(ctx: BrowserContext, user: string, displayName: string, opts: { picker?: boolean } = {}) {
    const gis = `window.google = Object.assign(window.google || {}, { accounts: { oauth2: {
      initTokenClient(cfg) { return { requestAccessToken() { setTimeout(() => cfg.callback({ access_token: 'tok-${user}', expires_in: 3600 }), 10); } }; },
      revoke() {}, hasGrantedAllScopes() { return true; } } } });`;
    const gapi = `window.gapi = { load(n, cb) {
      window.google.picker = {
        ViewId: { DOCS: 'docs' }, DocsViewMode: { LIST: 'list' }, Response: { ACTION: 'action', DOCUMENTS: 'docs' },
        Action: { PICKED: 'picked', CANCEL: 'cancel' }, Document: { ID: 'id', NAME: 'name' },
        DocsView: function () { const v = { setMimeTypes: () => v, setMode: () => v, setOwnedByMe: () => v, setFileIds: (id) => { window.__pick = id; return v; } }; return v; },
        PickerBuilder: function () { const b = { setAppId: () => b, setOAuthToken: () => b, setDeveloperKey: () => b, setLocale: () => b, setTitle: () => b, addView: () => b,
          setCallback: (cb) => { b.cb = cb; return b; },
          build: () => ({ setVisible: async () => { await fetch('/__picked/' + window.__pick); b.cb({ action: 'picked', docs: [{ id: window.__pick, name: 'x' }] }); } }) }; return b; },
      }; cb(); } };`;
    await ctx.addInitScript(
      ({ picker }) =>
        localStorage.setItem(
          'qualicode:googleConfig',
          JSON.stringify({ clientId: '1-test.apps.googleusercontent.com', apiKey: picker ? 'AIzaTest' : '', appId: picker ? '123456' : '' }),
        ),
      { picker: !!opts.picker },
    );
    await ctx.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: gis }));
    await ctx.route('https://apis.google.com/js/api.js', (r) => r.fulfill({ contentType: 'text/javascript', body: gapi }));
    await ctx.route('**/__picked/**', (r) => {
      this.granted.add(`${user}:${r.request().url().split('/').pop()}`);
      return r.fulfill({ status: 204, body: '' });
    });
    await ctx.route('https://www.googleapis.com/**', (r) => this.handle(r, user, displayName));
  }

  private async handle(route: Route, user: string, displayName: string) {
    const req = route.request();
    const url = new URL(req.url());
    const m = req.method();
    this.log.push(`${user} ${m} ${url.pathname}`);
    const json = (o: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(o) });
    if (req.headers()['authorization'] !== `Bearer tok-${user}`) return json({ error: { message: 'unauthorized' } }, 401);
    let mm: RegExpMatchArray | null;
    if (url.pathname === '/drive/v3/about') return json({ user: { displayName, emailAddress: `${user}@example.org` } });
    if (m === 'POST' && url.pathname === '/upload/drive/v3/files') {
      const boundary = req.headers()['content-type'].match(/boundary=(.+)$/)![1];
      const parts = req.postData()!.split(`--${boundary}`).filter((p) => p.includes('\r\n\r\n'));
      const meta = JSON.parse(parts[0].split('\r\n\r\n')[1].trim());
      const content = parts[1].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      const id = `file${++this.n}`;
      this.files.set(id, { id, name: meta.name, content, version: 1, modifiedTime: new Date().toISOString(), lastUser: displayName, createdBy: user, appProperties: meta.appProperties });
      this.permissions.set(id, [{ id: 'owner', type: 'user', role: 'owner', emailAddress: `${user}@example.org`, displayName }]);
      return json(this.meta(id));
    }
    const fileId = url.pathname.match(/\/files\/([^/]+)/)?.[1];
    // drive.file: Zugriff nur auf selbst angelegte oder in der Dateiauswahl bestätigte Dateien
    if (fileId && this.pickerRequired.has(fileId) && !this.granted.has(`${user}:${fileId}`) && this.files.get(fileId)?.createdBy !== user)
      return json({ error: { message: `File not found: ${fileId}.` } }, 404);
    if ((mm = url.pathname.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/)) && m === 'PATCH') {
      const f = this.files.get(mm[1])!;
      f.content = req.postData()!;
      f.version++;
      f.modifiedTime = new Date().toISOString();
      f.lastUser = displayName;
      return json(this.meta(f.id));
    }
    if ((mm = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)\/permissions$/))) {
      if (m === 'GET') return json({ permissions: this.permissions.get(mm[1]) });
      const body = JSON.parse(req.postData()!);
      const p = { id: `p${++this.n}`, type: 'user', role: body.role, emailAddress: body.emailAddress };
      this.permissions.get(mm[1])!.push(p);
      this.log.push(`  mail: ${url.searchParams.get('emailMessage')}`);
      return json(p);
    }
    if ((mm = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/)) && m === 'GET') {
      const f = this.files.get(mm[1]);
      if (!f) return json({ error: { message: 'not found' } }, 404);
      if (url.searchParams.get('alt') === 'media') return route.fulfill({ contentType: 'application/json', body: f.content });
      return json(this.meta(f.id));
    }
    if (url.pathname === '/drive/v3/files' && m === 'GET') return json({ files: [...this.files.keys()].map((id) => this.meta(id)) });
    return json({ error: { message: `unbekannt ${url.pathname}` } }, 400);
  }
}
