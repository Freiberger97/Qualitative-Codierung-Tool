// Löschmarke = max(jetzt, Änderungszeitpunkt + 1) – damit gilt sie auch, wenn die Uhr der Person,
// die das Objekt zuletzt geändert hat, vorgeht. „Rückgängig“ muss das wiederhergestellte Objekt
// entsprechend NACH der Löschmarke stempeln, sonst löschte der nächste Abgleich es wieder.
import { createSampleProject } from '../src/model/sample';
import { deleteDocument } from '../src/model/projectOps';
import { useStore, openProject, update, undo } from '../src/store/store';
import { MemDir } from './memFolder';
import { person, rounds, docNames } from './syncHelpers';
import { apply } from './syncFuzz';

describe('Rückgängig nach dem Löschen – Uhr der Kollegin geht 10 Minuten vor', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  it('Anna löscht ein Dokument, gleicht ab und nimmt das Löschen zurück: das Dokument bleibt', async () => {
    const T = Date.UTC(2027, 3, 1, 10, 0, 0);
    vi.setSystemTime(T);
    const dir = new MemDir();
    const start = createSampleProject();
    const doc = Object.values(start.documents)[0];
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await rounds(dir, [anna, ben], 2);

    vi.setSystemTime(T + 10 * 60_000); // Bens Uhr geht 10 Minuten vor
    apply(ben, (d) => void (d.documents[doc.id].memo = 'Transkript geprüft'));
    vi.setSystemTime(T);
    await rounds(dir, [ben, anna], 2);

    vi.setSystemTime(T + 60_000);
    openProject(anna.project);
    update('Dokument löschen', (d) => void deleteDocument(d, doc.id));
    anna.project = useStore.getState().project!;
    await rounds(dir, [anna, ben], 1); // minütlicher Abgleich verteilt das Löschen
    expect(docNames(ben.project)).not.toContain(doc.name);

    vi.setSystemTime(T + 90_000);
    undo(); // Anna bemerkt den Fehler
    anna.project = useStore.getState().project!;
    expect(docNames(anna.project)).toContain(doc.name);
    vi.setSystemTime(T + 120_000);
    await rounds(dir, [anna, ben], 3);
    expect.soft(docNames(anna.project)).toContain(doc.name);
    expect.soft(docNames(ben.project)).toContain(doc.name);
  });
});
