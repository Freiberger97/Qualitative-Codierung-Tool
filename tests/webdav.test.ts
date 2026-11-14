import { produce } from 'immer';
import { WebDavDir, WebDavError } from '../src/io/webdav';
import { emptyFolderState, folderSyncOnce, scanFolderProjects, TEXT_DIR, clearTextCache, type FolderSyncState, type Participant } from '../src/io/folderSync';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';
import { sameContent } from '../src/model/merge';
import { createEncryption } from '../src/io/crypto';
import { clearKeyMemory, rememberKeys } from '../src/io/keystore';
import type { Project } from '../src/model/types';
import { FakeDav } from './fakeDav';
import { MemBases } from './memFolder';

const URL_ = 'https://cloud.example.org/remote.php/dav/files/anna/Projekt';

interface Person {
  who: Participant;
  project: Project;
  state: FolderSyncState;
  bases: MemBases;
  lastWritten: Project | null;
  dir: WebDavDir;
}
const person = (name: string, id: string, p: Project, dav: FakeDav): Person => ({
  who: { id, name },
  project: p,
  state: emptyFolderState(p.id),
  bases: new MemBases(),
  lastWritten: null,
  dir: new WebDavDir({ url: URL_, user: dav.user, password: dav.password }, dav.fetch),
});
const sync = async (p: Person) => {
  const r = await folderSyncOnce(p.dir, p.project, p.who, p.state, p.bases, p.lastWritten);
  p.project = r.project;
  p.state = r.state;
  p.lastWritten = r.writeBlocked ? null : r.project;
  return r;
};

describe('Gemeinsamer Ordner über WebDAV (Nextcloud direkt)', () => {
  beforeEach(() => {
    clearKeyMemory();
    clearTextCache();
  });

  it('prüft Adresse und Zugangsdaten', async () => {
    const dav = new FakeDav();
    await expect(new WebDavDir({ url: URL_, user: 'anna', password: 'falsch' }, dav.fetch).check()).rejects.toMatchObject({ status: 401 });
    await expect(new WebDavDir({ url: `${URL_}/gibtsnicht`, user: 'anna', password: 'app-pass' }, dav.fetch).check()).rejects.toBeInstanceOf(WebDavError);
    await new WebDavDir({ url: URL_, user: 'anna', password: 'app-pass' }, dav.fetch).check();
    const offline = new WebDavDir({ url: URL_, user: 'a', password: 'b' }, async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(offline.check()).rejects.toThrow(/CORS/);
  });

  it('zwei Personen gleichen über WebDAV ab; Texte liegen im Unterordner', async () => {
    const dav = new FakeDav();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start, dav);
    await sync(anna);
    expect([...dav.files.keys()].filter((k) => k.includes(`/${TEXT_DIR}/`))).toHaveLength(Object.keys(start.documents).length);

    const { projects } = await scanFolderProjects(new WebDavDir({ url: URL_, user: 'anna', password: 'app-pass' }, dav.fetch));
    expect(projects).toHaveLength(1);
    const ben = person('Ben', 'bbbb22', projects[0].files[0].project, dav);
    await sync(ben);
    anna.project = produce(anna.project, (d) => void addCode(d, { name: 'von Anna' }));
    ben.project = produce(ben.project, (d) => void addCode(d, { name: 'von Ben' }));
    await sync(anna);
    await sync(ben);
    await sync(anna);
    expect(sameContent(anna.project, ben.project)).toBe(true);
    expect(Object.values(anna.project.codes).map((c) => c.name)).toEqual(expect.arrayContaining(['von Anna', 'von Ben']));
    // stabil: keine weiteren Schreibvorgänge
    dav.requests = [];
    await sync(ben);
    await sync(anna);
    expect(dav.requests.filter((r) => r.startsWith('PUT'))).toEqual([]);
  });

  it('funktioniert auch verschlüsselt', async () => {
    const dav = new FakeDav();
    const { config, keys } = await createEncryption('gemeinsames Passwort', 1000);
    await rememberKeys(keys, false);
    const anna = person('Anna', 'aaaa11', { ...createSampleProject(), encryption: config }, dav);
    await sync(anna);
    for (const [path, f] of dav.files) {
      expect(f.content.startsWith('{"format":"qualicode-encrypted"')).toBe(true);
      if (path.includes(TEXT_DIR)) expect(path.endsWith('.enc')).toBe(true);
    }
  });
});
