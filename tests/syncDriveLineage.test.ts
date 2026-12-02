// Abstammung in Drive: War eine Person länger weg (viele Uploads der anderen), muss ihre letzte
// Kennung noch in der Kette stehen bzw. der gespeicherte Ausgangsstand gelten – sonst würde ohne
// Ausgangsstand vereinigt, und Löschungen von Variablen, Projektmemo usw. gingen verloren.
import { produce } from 'immer';
import { createRemote, syncOnce, parseRemote, type PrevBase, type SyncLink } from '../src/io/google/syncEngine';
import type { DriveFileMeta } from '../src/io/google/drive';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';
import type { Project } from '../src/model/types';

class FakeDrive {
  file!: { meta: DriveFileMeta; content: string };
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

describe('Drive – lange abwesend (mehr als 64 Uploads der anderen)', () => {
  it('Anna war weg, Ben hat 70-mal hochgeladen: Bens Memo und gelöschte Variable bleiben', async () => {
    const drive = new FakeDrive();
    const start = createSampleProject();
    const link = await createRemote(drive as never, start);
    const anna: Client = { project: start, link, base: start };
    const ben: Client = { project: start, link, base: start };
    await sync(drive, anna);
    // Ben: erst Memo umschreiben und Variable „Branche“ löschen, danach weiter arbeiten (jede Minute ein Upload)
    ben.project = produce(ben.project, (d) => {
      d.memo = 'Angepasste Forschungsfrage nach dem ersten Workshop.';
      d.variableNames = d.variableNames.filter((v) => v !== 'Branche');
      d.codebookLock = undefined;
    });
    await sync(drive, ben);
    for (let i = 0; i < 70; i++) {
      ben.project = produce(ben.project, (d) => void addCode(d, { name: `Ben ${i}` }));
      expect((await sync(drive, ben)).status).toBe('pushed');
    }
    // Anna hat nichts geändert und gleicht wieder ab
    const out = await sync(drive, anna);
    expect.soft(out.conflicts.map((c) => c.message)).toEqual([]);
    expect.soft(anna.project.memo).toBe('Angepasste Forschungsfrage nach dem ersten Workshop.');
    expect.soft(anna.project.variableNames).toEqual(['Alter']);
    const inDrive = await parseRemote(drive.file.content, 'x');
    expect.soft(inDrive.memo).toBe('Angepasste Forschungsfrage nach dem ersten Workshop.');
    expect.soft(inDrive.variableNames).toEqual(['Alter']);
  });
});
