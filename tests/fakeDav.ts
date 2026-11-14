/** WebDAV-Server im Speicher (wie Nextcloud) als fetch-Ersatz – für Tests. */
export class FakeDav {
  files = new Map<string, { content: string; mtime: number; etag: string }>();
  dirs = new Set<string>(['/remote.php/dav/files/anna/Projekt']);
  requests: string[] = [];
  private t = Date.UTC(2026, 0, 1);
  constructor(
    public user = 'anna',
    public password = 'app-pass',
  ) {}

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    this.requests.push(`${method} ${decodeURIComponent(url.pathname)}`);
    const expected = `Basic ${btoa(`${this.user}:${this.password}`)}`;
    if (headers.get('Authorization') !== expected) return new Response(null, { status: 401 });
    const path = decodeURIComponent(url.pathname).replace(/\/+$/, '');
    const parent = path.slice(0, path.lastIndexOf('/'));
    switch (method) {
      case 'PROPFIND': {
        const depth = headers.get('Depth') ?? '1';
        const isDir = this.dirs.has(path);
        const file = this.files.get(path);
        if (!isDir && !file) return new Response(null, { status: 404 });
        const items: string[] = [this.entry(path)];
        if (isDir && depth === '1') {
          for (const d of this.dirs) if (d.slice(0, d.lastIndexOf('/')) === path) items.push(this.entry(d));
          for (const f of this.files.keys()) if (f.slice(0, f.lastIndexOf('/')) === path) items.push(this.entry(f));
        }
        return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${items.join('')}</d:multistatus>`, { status: 207 });
      }
      case 'GET': {
        const f = this.files.get(path);
        return f ? new Response(f.content, { status: 200 }) : new Response(null, { status: 404 });
      }
      case 'PUT': {
        if (!this.dirs.has(parent)) return new Response(null, { status: 409 });
        const existed = this.files.has(path);
        this.t += 1000;
        this.files.set(path, { content: String(init.body ?? ''), mtime: this.t, etag: `"${Math.random().toString(36).slice(2)}"` });
        return new Response(null, { status: existed ? 204 : 201 });
      }
      case 'MKCOL':
        if (this.dirs.has(path)) return new Response(null, { status: 405 });
        this.dirs.add(path);
        return new Response(null, { status: 201 });
      case 'DELETE':
        return this.files.delete(path) || this.dirs.delete(path) ? new Response(null, { status: 204 }) : new Response(null, { status: 404 });
    }
    return new Response(null, { status: 405 });
  };

  private entry(path: string) {
    const f = this.files.get(path);
    const href = path.split('/').map(encodeURIComponent).join('/') + (f ? '' : '/');
    const props = f
      ? `<d:resourcetype/><d:getlastmodified>${new Date(f.mtime).toUTCString()}</d:getlastmodified><d:getcontentlength>${f.content.length}</d:getcontentlength><d:getetag>${f.etag}</d:getetag>`
      : '<d:resourcetype><d:collection/></d:resourcetype>';
    return `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  }
}
