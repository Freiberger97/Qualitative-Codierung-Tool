import { produce } from 'immer';
import { createRemote, syncOnce, parseRemote, type SyncLink } from '../src/io/google/syncEngine';
import type { DriveApi, DriveFileMeta, DrivePermission, ShareRole } from '../src/io/google/drive';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { sameContent } from '../src/model/merge';
import type { Project } from '../src/model/types';
import { serializeProject } from '../src/io/projectFile';

/** In-Memory-Nachbildung von Google Drive für Tests. */
class FakeDrive implements DriveApi {
  files = new Map<string, { meta: DriveFileMeta; content: string }>();
  calls: string[] = [];
  canEdit = true;
  /** wird vor jedem update() ausgeführt (zum Simulieren gleichzeitiger Zugriffe) */
  beforeUpdate: (() => void) | null = null;
  private counter = 0;

  private touch(id: string, content: string) {
    const f = this.files.get(id)!;
    f.content = content;
    f.meta = { ...f.meta, version: String(Number(f.meta.version) + 1), md5Checksum: `h${++this.counter}`, modifiedTime: new Date().toISOString() };
  }
  async about() {
    return { displayName: 'Test', emailAddress: 'test@example.org' };
  }
  async create(name: string, content: string, appProperties: Record<string, string>) {
    this.calls.push('create');
    const id = `f${this.files.size + 1}`;
    const meta: DriveFileMeta = { id, name, version: '1', md5Checksum: `h${++this.counter}`, modifiedTime: new Date().toISOString(), appProperties, capabilities: { canEdit: true } };
    this.files.set(id, { meta, content });
    return meta;
  }
  async update(id: string, content: string) {
    this.calls.push('update');
    const hook = this.beforeUpdate;
    this.beforeUpdate = null;
    hook?.();
    this.touch(id, content);
    return this.meta(id);
  }
  meta(id: string): DriveFileMeta {
    return { ...this.files.get(id)!.meta, capabilities: { canEdit: this.canEdit } };
  }
  async getMeta(id: string) {
    this.calls.push('getMeta');
    return this.meta(id);
  }
  async download(id: string) {
    this.calls.push('download');
    return this.files.get(id)!.content;
  }
  async listProjects() {
    return Array.from(this.files.values()).map((f) => f.meta);
  }
  async listPermissions(): Promise<DrivePermission[]> {
    return [];
  }
  async share(_f: string, email: string, role: ShareRole): Promise<DrivePermission> {
    return { id: 'p', type: 'user', role, emailAddress: email };
  }
  async unshare() {}
  /** Fremder Schreibzugriff (z. B. Kollegin speichert) */
  async external(id: string, fn: (p: Project) => Project) {
    const p = await parseRemote(this.files.get(id)!.content, 'x');
    this.touch(id, serializeProject(fn(p)));
  }
}

interface Client {
  project: Project;
  link: SyncLink;
  base: Project | null;
}

async function sync(api: DriveApi, c: Client) {
  const out = await syncOnce(api, c.project, c.link, c.base);
  c.project = out.project;
  c.base = out.base;
  c.link = out.link;
  return out;
}

const codeNames = (p: Project) => Object.values(p.codes).map((c) => c.name).sort();

describe('Synchronisation mit Google Drive (simuliert)', () => {
  it('zwei Personen arbeiten parallel – nichts geht verloren', async () => {
    const drive = new FakeDrive();
    const start = createSampleProject();
    const linkA = await createRemote(drive, start);
    const a: Client = { project: start, link: linkA, base: start };
    // B öffnet die Datei
    const b: Client = {
      project: await parseRemote(await drive.download(linkA.fileId), 'local-b'),
      link: { ...linkA, remoteFingerprint: null },
      base: null,
    };
    expect((await sync(drive, b)).status).toBe('pulled');

    a.project = produce(a.project, (d) => {
      addCode(d, { name: 'von A' });
    });
    expect((await sync(drive, a)).status).toBe('pushed');

    b.project = produce(b.project, (d) => {
      const doc = Object.values(d.documents)[0];
      const code = Object.values(d.codes).find((c) => c.name === 'Isolation')!;
      addSegment(d.segments, doc.id, code.id, 0, 9);
      addCode(d, { name: 'von B' });
    });
    const ob = await sync(drive, b);
    expect(ob.status).toBe('merged');
    expect(codeNames(b.project)).toEqual(expect.arrayContaining(['von A', 'von B']));

    const oa = await sync(drive, a);
    expect(oa.status).toBe('pulled');
    expect(sameContent({ ...a.project, id: 'x' }, { ...b.project, id: 'x' })).toBe(true);
    expect(Object.keys(a.project.segments).length).toBe(Object.keys(start.segments).length + 1);
  });

  it('lädt nichts hoch, wenn sich nichts geändert hat', async () => {
    const drive = new FakeDrive();
    const p = createSampleProject();
    const c: Client = { project: p, link: await createRemote(drive, p), base: p };
    drive.calls = [];
    expect((await sync(drive, c)).status).toBe('unchanged');
    expect(drive.calls).toEqual(['getMeta']);
  });

  it('erkennt gleichzeitiges Speichern und führt erneut zusammen', async () => {
    const drive = new FakeDrive();
    const p = createSampleProject();
    const c: Client = { project: p, link: await createRemote(drive, p), base: p };
    c.project = produce(c.project, (d) => {
      addCode(d, { name: 'lokal' });
    });
    // Unmittelbar vor dem Hochladen speichert jemand anderes
    let raced = false;
    const origGetMeta = drive.getMeta.bind(drive);
    drive.getMeta = async (id: string) => {
      const m = await origGetMeta(id);
      if (!raced && drive.calls.filter((x) => x === 'getMeta').length === 2) {
        raced = true;
        await drive.external(id, (q) =>
          produce(q, (d) => {
            addCode(d, { name: 'gleichzeitig' });
          }),
        );
        return origGetMeta(id);
      }
      return m;
    };
    const out = await sync(drive, c);
    expect(raced).toBe(true);
    expect(out.status).toBe('merged');
    expect(codeNames(c.project)).toEqual(expect.arrayContaining(['lokal', 'gleichzeitig']));
    const stored = await parseRemote(drive.files.get(c.link.fileId)!.content, 'x');
    expect(codeNames(stored)).toEqual(expect.arrayContaining(['lokal', 'gleichzeitig']));
  });

  it('bei Lesezugriff werden nur Änderungen übernommen, nichts hochgeladen', async () => {
    const drive = new FakeDrive();
    const p = createSampleProject();
    const c: Client = { project: p, link: await createRemote(drive, p), base: p };
    drive.canEdit = false;
    await drive.external(c.link.fileId, (q) =>
      produce(q, (d) => {
        addCode(d, { name: 'vom Eigentümer' });
      }),
    );
    c.project = produce(c.project, (d) => {
      addCode(d, { name: 'nur lokal' });
    });
    drive.calls = [];
    const out = await sync(drive, c);
    expect(out.status).toBe('readonly-local-changes');
    expect(drive.calls).not.toContain('update');
    expect(codeNames(c.project)).toEqual(expect.arrayContaining(['vom Eigentümer', 'nur lokal']));
    expect(c.link.canEdit).toBe(false);
  });
});
