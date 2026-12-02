import { produce } from 'immer';
import { combineFolderProject, emptyFolderState, folderSyncOnce, ownFileName, scanFolderProjects, type FolderSyncState, type Participant } from '../src/io/folderSync';
import { MemDir, MemBases } from './memFolder';
import { createSampleProject } from '../src/model/sample';
import { addCode, deleteCode } from '../src/model/projectOps';
import { sameContent } from '../src/model/merge';
import { hasNewTombstones, sameTombstones, tombKey, pruneTombstones } from '../src/model/tombstones';
import type { Project } from '../src/model/types';

interface Person {
  who: Participant;
  project: Project;
  state: FolderSyncState;
  bases: MemBases;
  lastWritten: Project | null;
}
const person = (name: string, id: string, project: Project): Person => ({
  who: { id, name },
  project,
  state: emptyFolderState(project.id),
  bases: new MemBases(),
  lastWritten: null,
});
async function sync(dir: MemDir, p: Person) {
  const r = await folderSyncOnce(dir, p.project, p.who, p.state, p.bases, p.lastWritten);
  p.project = r.project;
  p.state = r.state;
  p.lastWritten = r.project;
  return r;
}
const hasCode = (p: Project, name: string) => Object.values(p.codes).some((c) => c.name === name);

/**
 * Löschmarken werden weitergegeben, auch wenn sich sonst nichts ändert: Wer eine Marke nur
 * übernimmt (das Objekt kannte er nie), schreibt seine Datei trotzdem neu. Sonst käme das
 * Gelöschte über eine alte Datei zurück, sobald die Datei der löschenden Person fehlt.
 */
describe('Löschmarken im gemeinsamen Ordner', () => {
  it('reine Markenänderung wird übernommen und mit der eigenen Datei weitergegeben', async () => {
    const dir = new MemDir();
    const anna = person('Anna', 'aaaa11', createSampleProject());
    await sync(dir, anna);
    const ben = person('Ben', 'bbbb22', combineFolderProject((await scanFolderProjects(dir)).projects[0]));
    await sync(dir, ben);

    // Anna legt „Kurzlebig“ an; Dave übernimmt das Projekt in diesem Moment und meldet sich danach nie wieder
    anna.project = produce(anna.project, (d) => {
      addCode(d, { name: 'Kurzlebig' });
    });
    await sync(dir, anna);
    const dave = person('Dave', 'dddd44', combineFolderProject((await scanFolderProjects(dir)).projects[0]));
    expect(hasCode(dave.project, 'Kurzlebig')).toBe(true);
    await sync(dir, dave);

    // Anna löscht den Code wieder
    anna.project = produce(anna.project, (d) => {
      deleteCode(d, Object.values(d.codes).find((c) => c.name === 'Kurzlebig')!.id);
    });
    await sync(dir, anna);
    const mark = Object.keys(anna.project.deleted ?? {}).find((k) => k.startsWith('c:'));
    expect(mark).toBeTruthy();

    // Ben hat den Code nie gesehen: Annas Datei unterscheidet sich von seinem Stand nur in der Marke.
    // Er übernimmt sie (Daves alte Datei bringt den Code daher nicht zurück) und schreibt seine Datei neu.
    dir.writes = [];
    const rb = await sync(dir, ben);
    expect(hasCode(ben.project, 'Kurzlebig')).toBe(false);
    expect(ben.project.deleted?.[mark!]).toBe(anna.project.deleted![mark!]);
    expect(rb.wrote).toBe(true);
    expect(rb.mergedFrom).toEqual([]); // keine Meldung „Änderungen übernommen“ nur wegen einer Marke
    // danach stabil
    dir.writes = [];
    const again = await sync(dir, ben);
    expect(again.wrote).toBe(false);

    // Anna verlässt das Projekt (ihre Datei verschwindet); Cara steigt neu ein – aus Bens und Daves Datei.
    await dir.removeEntry(ownFileName(anna.project, anna.who));
    const cara = combineFolderProject((await scanFolderProjects(dir)).projects[0]);
    expect(hasCode(cara, 'Kurzlebig')).toBe(false);
    expect(sameContent(cara, ben.project)).toBe(true);
  });

  it('hasNewTombstones: nur neuere, nicht abgelaufene Marken für fehlende Objekte zählen', () => {
    const p = createSampleProject();
    const codeId = Object.keys(p.codes)[0];
    const now = Date.now();
    const into = { ...p, deleted: { [tombKey('codes', 'weg')]: now - 10 } };
    expect(hasNewTombstones(undefined, into, now)).toBe(false);
    expect(hasNewTombstones({ [tombKey('codes', 'weg')]: now - 10 }, into, now)).toBe(false); // schon bekannt
    expect(hasNewTombstones({ [tombKey('codes', 'weg')]: now - 5 }, into, now)).toBe(true); // neuer
    expect(hasNewTombstones({ [tombKey('codes', codeId)]: now }, into, now)).toBe(false); // vorhanden → Inhaltsvergleich
    expect(hasNewTombstones({ [tombKey('segments', 'alt')]: now - 200 * 86_400_000 }, into, now)).toBe(false); // abgelaufen
    expect(sameTombstones(undefined, {})).toBe(true);
    expect(sameTombstones({ a: 1 }, { a: 2 })).toBe(false);
  });

  it('gekappte Marken mit gleichem Zeitpunkt: überall dieselbe Auswahl', () => {
    const now = Date.now();
    const many: Record<string, number> = {};
    for (let i = 0; i < 4100; i++) many[tombKey('codes', `k${String(i).padStart(5, '0')}`)] = now;
    const reversed = Object.fromEntries(Object.entries(many).reverse());
    expect(Object.keys(pruneTombstones(many, now)).sort()).toEqual(Object.keys(pruneTombstones(reversed, now)).sort());
  });
});
