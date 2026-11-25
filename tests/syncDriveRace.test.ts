import { produce } from 'immer';
import { createRemote, syncOnce, parseRemote, type PrevBase, type SyncLink } from '../src/io/google/syncEngine';
import type { DriveFileMeta } from '../src/io/google/drive';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';
import type { Project } from '../src/model/types';
import { codeNames } from './syncHelpers';

class FakeDrive {
  file!: { meta: DriveFileMeta; content: string };
  duringUpdate: (() => Promise<void>) | null = null;
  private n = 0;
  async create(name: string, content: string) {
    this.file = { meta: { id: 'f1', name, version: '1', md5Checksum: `h${++this.n}`, modifiedTime: '', capabilities: { canEdit: true } }, content };
    return this.file.meta;
  }
  async update(_id: string, content: string) {
    const hook = this.duringUpdate;
    this.duringUpdate = null;
    await hook?.(); // der Upload dauert – inzwischen speichert jemand anderes
    this.file = { meta: { ...this.file.meta, md5Checksum: `h${++this.n}` }, content };
    return this.file.meta;
  }
  async getMeta() {
    return this.file.meta;
  }
  async download() {
    return this.file.content;
  }
}
interface Client {
  project: Project;
  link: SyncLink;
  base: Project | null;
  prev?: PrevBase | null;
}
async function sync(drive: FakeDrive, c: Client) {
  const out = await syncOnce(drive as never, c.project, c.link, c.base, 3, c.prev ?? null);
  Object.assign(c, { project: out.project, base: out.base, link: out.link });
  if (out.prevBase !== undefined) c.prev = out.prevBase;
  return out;
}

describe('Drive: zwei Uploads überschneiden sich', () => {
  it('B lädt hoch, während As Upload läuft: Bs überschriebene Fassung wird beim nächsten Abgleich wieder eingebracht', async () => {
    const drive = new FakeDrive();
    const start = createSampleProject();
    const link = await createRemote(drive as never, start);
    const a: Client = { project: produce(start, (d) => void addCode(d, { name: 'von A' })), link, base: start };
    const b: Client = { project: produce(start, (d) => void addCode(d, { name: 'von B' })), link, base: start };
    drive.duringUpdate = async () => {
      expect((await sync(drive, b)).status).toBe('pushed'); // nach As letzter Prüfung (getMeta), vor Abschluss von As Upload
    };
    await sync(drive, a);
    const out = await sync(drive, b);
    expect(out.status).toBe('merged');
    expect(out.conflicts.some((c) => /überschrieben/.test(c.message))).toBe(true);
    expect(codeNames(b.project)).toEqual(expect.arrayContaining(['von A', 'von B']));
    expect(codeNames(await parseRemote(drive.file.content, 'x'))).toEqual(expect.arrayContaining(['von A', 'von B']));
    // A erhält Bs Arbeit beim nächsten Abgleich – ohne erneuten Konflikt
    const again = await sync(drive, a);
    expect(again.status).toBe('pulled');
    expect(codeNames(a.project)).toContain('von B');
  });
});
