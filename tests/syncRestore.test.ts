import 'fake-indexeddb/auto';
import { produce } from 'immer';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';
import { useStore, openProject, applyExternalProject } from '../src/store/store';
import { runBackup, restoreBackup } from '../src/store/backupService';
import { MemDir } from './memFolder';
import { codeNames, person, rounds, sync } from './syncHelpers';

describe('Sicherung wiederherstellen in einem geteilten Projekt', () => {
  it('was andere seit dem Sicherungspunkt beigetragen haben, bleibt erhalten', async () => {
    const dir = new MemDir();
    const start = { ...createSampleProject(), id: 'p-restore' };
    openProject(start); // Annas Browser
    const info = (await runBackup('manual', true))!; // Sicherungspunkt (z. B. von gestern)
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await rounds(dir, [anna, ben], 2);
    ben.project = produce(ben.project, (d) => void addCode(d, { name: 'Bens Arbeit von heute' }));
    await rounds(dir, [ben, anna], 2);
    expect(codeNames(anna.project)).toContain('Bens Arbeit von heute');
    applyExternalProject(anna.project); // in Annas Browser übernommen

    await new Promise((r) => setTimeout(r, 5));
    await restoreBackup(info.key, { keepNewer: true }); // Anna will einen eigenen Fehler zurücknehmen (geteiltes Projekt)
    anna.project = useStore.getState().project!;
    await sync(dir, anna);
    const r = await sync(dir, ben);
    expect(r.conflicts).toEqual([]);
    expect(codeNames(ben.project)).toContain('Bens Arbeit von heute');
  });
});
