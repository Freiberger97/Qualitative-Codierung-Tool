import { produce } from 'immer';
import { combineFolderProject, scanFolderProjects } from '../src/io/folderSync';
import { createSampleProject } from '../src/model/sample';
import { addDocument, deleteDocument } from '../src/model/projectOps';
import type { Project } from '../src/model/types';
import { MemDir } from './memFolder';
import { docNames, person, rounds, sync } from './syncHelpers';

const dropC = (p: Project, rename?: string) =>
  produce(p, (d) => {
    deleteDocument(d, Object.values(d.documents).find((x) => x.name === 'Interview C')!.id);
    if (rename) d.name = rename;
  });

describe('Gelöschtes kommt nicht zurück, auch wenn ein Ausgangsstand fehlt', () => {
  it('neue Person öffnet das Projekt aus dem Ordner, in dem noch die Datei eines lange Abwesenden liegt', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const [anna, ben, carl] = ['Anna', 'Ben', 'Carl'].map((n, i) => person(n, `${n}${i}${i}${i}`, start));
    await rounds(dir, [anna, ben, carl], 2); // danach ist Carl offline, seine Datei bleibt liegen
    anna.project = dropC(anna.project); // z. B. Einwilligung widerrufen
    await rounds(dir, [anna, ben], 2);
    expect(docNames(ben.project)).not.toContain('Interview C');
    // Dora kommt dazu (wie folderService.openFolderProject)
    const fp = (await scanFolderProjects(dir)).projects[0];
    const dora = person('Dora', 'dddd44', combineFolderProject(fp));
    for (const f of fp.files) await dora.shared.bases.save(f.file, f.project);
    await rounds(dir, [dora, anna, ben], 2);
    expect(docNames(anna.project)).not.toContain('Interview C');
  });

  it('Projekt umbenennen ändert den Dateinamen: der Ausgangsstand bleibt (je Person)', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await rounds(dir, [anna, ben], 2);
    anna.project = dropC(anna.project, 'Homeoffice-Studie 2026');
    await rounds(dir, [anna, ben], 4);
    expect(docNames(anna.project)).not.toContain('Interview C');
  });

  it('angelegt, von Ben übernommen, hier wieder gelöscht: bleibt gelöscht', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await rounds(dir, [anna, ben], 2);
    let id = '';
    anna.project = produce(anna.project, (d) => {
      id = addDocument(d, 'Versehentlich importiert', 'falsche Datei').id;
    });
    await sync(dir, anna);
    await sync(dir, ben);
    anna.project = produce(anna.project, (d) => deleteDocument(d, id));
    await rounds(dir, [anna, ben], 3);
    expect(docNames(anna.project)).not.toContain('Versehentlich importiert');
  });
});
