import { AuthRequiredError, getToken } from './auth';
import { t } from '../../i18n';

/** Minimale Google-Drive-v3-Schnittstelle, die QualiCode benötigt. */

export interface DriveUser {
  displayName?: string;
  emailAddress?: string;
}

export interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime: string;
  version: string;
  md5Checksum?: string;
  size?: string;
  owners?: DriveUser[];
  lastModifyingUser?: DriveUser;
  capabilities?: { canEdit?: boolean; canShare?: boolean };
  webViewLink?: string;
  appProperties?: Record<string, string>;
  trashed?: boolean;
}

export interface DrivePermission {
  id: string;
  type: 'user' | 'group' | 'domain' | 'anyone';
  role: 'owner' | 'organizer' | 'fileOrganizer' | 'writer' | 'commenter' | 'reader';
  emailAddress?: string;
  displayName?: string;
}

export type ShareRole = 'writer' | 'reader';

export interface DriveApi {
  about(): Promise<DriveUser>;
  create(name: string, content: string, appProperties: Record<string, string>): Promise<DriveFileMeta>;
  update(fileId: string, content: string): Promise<DriveFileMeta>;
  getMeta(fileId: string): Promise<DriveFileMeta>;
  download(fileId: string): Promise<string>;
  /** Für QualiCode sichtbare Projektdateien (eigene oder per Auswahl freigegebene) */
  listProjects(): Promise<DriveFileMeta[]>;
  listPermissions(fileId: string): Promise<DrivePermission[]>;
  share(fileId: string, email: string, role: ShareRole, message?: string): Promise<DrivePermission>;
  unshare(fileId: string, permissionId: string): Promise<void>;
}

export class DriveError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'DriveError';
  }
}

export const FILE_FIELDS =
  'id,name,modifiedTime,version,md5Checksum,size,owners(displayName,emailAddress),lastModifyingUser(displayName,emailAddress),capabilities(canEdit,canShare),webViewLink,appProperties,trashed';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const MIME = 'application/json';

function messageFor(status: number, body: string): string {
  let reason = '';
  try {
    reason = JSON.parse(body)?.error?.message ?? '';
  } catch {
    /* ignorieren */
  }
  switch (status) {
    case 401:
      return t('Google-Anmeldung abgelaufen');
    case 403:
      return reason || t('Kein Zugriff auf diese Datei');
    case 404:
      return t('Datei nicht gefunden oder für QualiCode nicht freigegeben');
    default:
      return reason || t('Google Drive meldet Fehler {0}', [status]);
  }
}

/** REST-Implementierung über fetch mit OAuth-Token aus Google Identity Services. */
export class RestDrive implements DriveApi {
  constructor(private interactive = false) {}

  private async request(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
    const token = await getToken(this.interactive);
    const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } });
    if (res.ok) return res;
    if ((res.status === 429 || res.status >= 500) && retry) {
      await new Promise((r) => setTimeout(r, 1500));
      return this.request(url, init, false);
    }
    const body = await res.text();
    if (res.status === 401) throw new AuthRequiredError(messageFor(401, body));
    throw new DriveError(messageFor(res.status, body), res.status);
  }

  async about(): Promise<DriveUser> {
    const res = await this.request(`${API}/about?fields=user(displayName,emailAddress)`);
    return (await res.json()).user;
  }

  async create(name: string, content: string, appProperties: Record<string, string>): Promise<DriveFileMeta> {
    const boundary = `qualicode${Math.random().toString(36).slice(2)}`;
    const meta = { name, mimeType: MIME, appProperties };
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
      `--${boundary}\r\nContent-Type: ${MIME}; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`;
    const res = await this.request(`${UPLOAD}/files?uploadType=multipart&fields=${FILE_FIELDS}`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    return res.json();
  }

  async update(fileId: string, content: string): Promise<DriveFileMeta> {
    const res = await this.request(`${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&supportsAllDrives=true&fields=${FILE_FIELDS}`, {
      method: 'PATCH',
      headers: { 'Content-Type': `${MIME}; charset=UTF-8` },
      body: content,
    });
    return res.json();
  }

  async getMeta(fileId: string): Promise<DriveFileMeta> {
    const res = await this.request(`${API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=${FILE_FIELDS}`);
    return res.json();
  }

  async download(fileId: string): Promise<string> {
    const res = await this.request(`${API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`);
    return res.text();
  }

  async listProjects(): Promise<DriveFileMeta[]> {
    const q = encodeURIComponent("appProperties has { key='qualicode' and value='1' } and trashed=false");
    const res = await this.request(
      `${API}/files?q=${q}&orderBy=modifiedTime desc&pageSize=100&includeItemsFromAllDrives=true&supportsAllDrives=true&fields=files(${FILE_FIELDS})`,
    );
    return (await res.json()).files ?? [];
  }

  async listPermissions(fileId: string): Promise<DrivePermission[]> {
    const res = await this.request(
      `${API}/files/${encodeURIComponent(fileId)}/permissions?supportsAllDrives=true&fields=permissions(id,type,role,emailAddress,displayName)`,
    );
    return (await res.json()).permissions ?? [];
  }

  async share(fileId: string, email: string, role: ShareRole, message?: string): Promise<DrivePermission> {
    const params = new URLSearchParams({ sendNotificationEmail: 'true', supportsAllDrives: 'true', fields: 'id,type,role,emailAddress,displayName' });
    if (message) params.set('emailMessage', message);
    const res = await this.request(`${API}/files/${encodeURIComponent(fileId)}/permissions?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'user', role, emailAddress: email }),
    });
    return res.json();
  }

  async unshare(fileId: string, permissionId: string): Promise<void> {
    await this.request(`${API}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}?supportsAllDrives=true`, {
      method: 'DELETE',
    });
  }
}
