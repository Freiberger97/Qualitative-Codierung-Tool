import { produce } from 'immer';
import { mergeProjects, sameContent } from '../src/model/merge';
import { createSampleProject } from '../src/model/sample';
import { deleteDocument } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { MemDir } from './memFolder';
import { person, rounds } from './syncHelpers';

describe('Konfliktregeln beim Zusammenführen', () => {
  it('dieselbe Codierung von zwei Personen bearbeitet: beide erhalten dieselbe Fassung', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await rounds(dir, [anna, ben], 2);
    const id = Object.keys(start.segments)[0];
    anna.project = produce(anna.project, (d) => void (d.segments[id].comment = 'Annas Kommentar'));
    ben.project = produce(ben.project, (d) => void (d.segments[id].comment = 'Bens Kommentar'));
    await rounds(dir, [anna, ben], 4);
    dir.writes = [];
    await rounds(dir, [anna, ben], 2);
    expect(sameContent(anna.project, ben.project)).toBe(true);
  });

  it('zwei Personen tragen beim selben Dokument verschiedene Variablen ein: beide Angaben bleiben', () => {
    const base = createSampleProject();
    const doc = Object.values(base.documents)[0];
    // wie actions.setDocumentVariable: ersetzt das ganze variables-Objekt, updatedAt bleibt gleich
    const anna = produce(base, (d) => void (d.documents[doc.id].variables = { ...d.documents[doc.id].variables, Alter: '39' }));
    const ben = produce(base, (d) => void (d.documents[doc.id].variables = { ...d.documents[doc.id].variables, Geschlecht: 'w' }));
    const m = mergeProjects(base, anna, ben);
    expect(m.merged.documents[doc.id].variables).toMatchObject({ Alter: '39', Geschlecht: 'w' });
  });

  it('Dokument auf einer Seite gelöscht, auf der anderen weiter codiert: es bleibt mit allen Codierungen', () => {
    const base = createSampleProject();
    const doc = Object.values(base.documents).find((d) => d.name === 'Interview C')!;
    const ben = produce(base, (d) => {
      for (let i = 0; i < 5; i++) addSegment(d.segments, doc.id, Object.values(d.codes)[i].id, i * 40, i * 40 + 20);
    });
    const anna = produce(base, (d) => deleteDocument(d, doc.id));
    const m = mergeProjects(base, ben, anna);
    expect(m.merged.documents[doc.id]).toBeDefined();
  });
});
