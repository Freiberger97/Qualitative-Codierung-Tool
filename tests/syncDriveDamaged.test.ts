// Eine beschädigte Drive-Datei (kein gültiges Projekt) darf den Abgleich nicht dauerhaft blockieren:
// Sie wird nicht übernommen, sondern mit Hinweis durch den eigenen Stand ersetzt.
import 'fake-indexeddb/auto';
import { produce } from 'immer';
import type { DriveFileMeta } from '../src/io/google/drive';
import { createRemote, parseRemote, syncOnce } from '../src/io/google/syncEngine';
import { serializeProject } from '../src/io/projectFile';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';
import { codeNames } from './syncHelpers';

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

describe('Beschädigte Datei in Google Drive', () => {
  for (const [name, damage] of [
    ['kein JSON', () => '{"format":"qualicode-project","project":{'],
    ['Codierungen „null“', (raw: string) => JSON.stringify({ ...JSON.parse(raw), project: { ...JSON.parse(raw).project, segments: null } })],
  ] as const) {
    it(`${name}: wird durch den eigenen Stand ersetzt, statt den Abgleich zu blockieren`, async () => {
      const drive = new FakeDrive();
      const start = createSampleProject();
      let link = await createRemote(drive as never, start);
      // jemand hat die Datei beschädigt
      await drive.update('f1', damage(serializeProject(start)));

      const local = produce(start, (d) => void addCode(d, { name: 'Neu hier' }));
      const out = await syncOnce(drive as never, local, link, start);
      expect(out.status).toBe('pushed');
      expect(out.conflicts.map((c) => c.message).join()).toMatch(/nicht lesbar.*Versionsverlauf/);
      const now = await parseRemote(drive.file.content, start.id);
      expect(codeNames(now)).toContain('Neu hier');
      expect(Object.keys(now.segments).sort()).toEqual(Object.keys(start.segments).sort());

      // danach läuft der Abgleich wieder normal
      link = out.link;
      const again = await syncOnce(drive as never, out.project, link, out.base);
      expect(again.status).toBe('unchanged');
      expect(again.conflicts).toEqual([]);
    });
  }
});
