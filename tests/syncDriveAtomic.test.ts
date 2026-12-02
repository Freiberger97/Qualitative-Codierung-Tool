import 'fake-indexeddb/auto';
import { produce } from 'immer';
import type { DriveFileMeta } from '../src/io/google/drive';
import type { Project } from '../src/model/types';

const h = vi.hoisted(() => ({ api: null as unknown }));
vi.mock('../src/io/google/drive', async (orig) => ({
  ...(await orig<typeof import('../src/io/google/drive')>()),
  RestDrive: class {
    constructor() {
      return h.api as object; // driveService spricht mit dem Drive im Speicher
    }
  },
}));
vi.mock('../src/io/google/auth', async (orig) => ({ ...(await orig<typeof import('../src/io/google/auth')>()), currentToken: () => 'token' }));

import { syncNow, unlinkDrive, useDrive } from '../src/store/driveService';
import { useStore, openProject, closeProject } from '../src/store/store';
import { saveProject, loadProject } from '../src/io/persistence';
import { setBase, setLink, getLink } from '../src/io/google/syncStore';
import { createRemote, parseRemote, syncOnce, type SyncLink } from '../src/io/google/syncEngine';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';
import { codeNames } from './syncHelpers';

class FakeDrive {
  file!: { meta: DriveFileMeta; content: string };
  gate: Promise<void> | null = null;
  private n = 0;
  async create(name: string, content: string) {
    this.file = { meta: { id: 'f1', name, version: '1', md5Checksum: `h${++this.n}`, modifiedTime: '', capabilities: { canEdit: true } }, content };
    return this.file.meta;
  }
  async update(_id: string, content: string) {
    this.file = { meta: { ...this.file.meta, md5Checksum: `h${++this.n}` }, content };
    return this.file.meta;
  }
  async getMeta() {
    return this.file.meta;
  }
  async download() {
    const c = this.file.content;
    if (this.gate) await this.gate;
    return c;
  }
}
interface Client {
  project: Project;
  link: SyncLink;
  base: Project | null;
}
async function clientSync(drive: FakeDrive, c: Client) {
  const out = await syncOnce(drive as never, c.project, c.link, c.base);
  Object.assign(c, { project: out.project, base: out.base, link: out.link });
  return out;
}
async function setup() {
  const drive = new FakeDrive();
  h.api = drive;
  const start = { ...createSampleProject(), id: `p-${Math.random().toString(36).slice(2)}` };
  await saveProject(start);
  const link = await createRemote(drive as never, start);
  await setLink(link);
  await setBase(start.id, start);
  openProject(start);
  useDrive.setState({ link });
  // Kollegin (anderer Browser) arbeitet und lädt hoch
  const kollegin: Client = { project: produce(start, (d) => void addCode(d, { name: 'Arbeit der Kollegin' })), link, base: start };
  expect((await clientSync(drive, kollegin)).status).toBe('pushed');
  return { drive, start, kollegin };
}
/** Neustart der App: Stand aus IndexedDB */
async function reopen(id: string) {
  const p = (await loadProject(id))!;
  openProject(p);
  useDrive.setState({ link: (await getLink(id))! });
  return p;
}

describe('Drive: der zusammengeführte Stand wird gespeichert, bevor Basis und Fingerabdruck fortgeschrieben werden', () => {
  it('Projekt während des Abgleichs geschlossen: die Arbeit der Kollegin bleibt erhalten', async () => {
    const { drive, start, kollegin } = await setup();
    let release!: () => void;
    drive.gate = new Promise<void>((r) => (release = r));
    const running = syncNow(false); // Download läuft …
    await new Promise((r) => setTimeout(r, 20));
    closeProject(); // … Nutzerin schließt das Projekt
    release();
    await running;
    drive.gate = null;

    // der zusammengeführte Stand wurde gespeichert, obwohl das Projekt schon geschlossen war
    expect(codeNames(await reopen(start.id))).toContain('Arbeit der Kollegin');
    await syncNow(false);
    const inDrive = await parseRemote(drive.file.content, 'x');
    const out = await clientSync(drive, kollegin);
    expect(out.conflicts).toEqual([]);
    expect(codeNames(inDrive)).toContain('Arbeit der Kollegin');
    expect(codeNames(kollegin.project)).toContain('Arbeit der Kollegin');
  });

  it('Tab endet direkt nach dem Abgleich: der übernommene Stand ist bereits gespeichert', async () => {
    const { drive, start } = await setup();
    await syncNow(false);
    expect(codeNames(useStore.getState().project!)).toContain('Arbeit der Kollegin');
    // sofort gespeichert, nicht erst mit der Autospeicherung
    expect(codeNames(await reopen(start.id))).toContain('Arbeit der Kollegin'); // Tab wurde geschlossen / vom Browser verworfen
    await syncNow(false);
    expect(codeNames(await parseRemote(drive.file.content, 'x'))).toContain('Arbeit der Kollegin');
  });

  it('Verknüpfung während des Abgleichs aufgehoben: sie wird nicht wieder angelegt', async () => {
    const { drive, start } = await setup();
    let release!: () => void;
    drive.gate = new Promise<void>((r) => (release = r));
    const running = syncNow(false);
    await new Promise((r) => setTimeout(r, 20));
    await unlinkDrive();
    release();
    await running;
    drive.gate = null;
    expect(await getLink(start.id)).toBeUndefined();
  });
});
