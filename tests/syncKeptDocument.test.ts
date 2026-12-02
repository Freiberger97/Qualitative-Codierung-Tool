// Dokument auf einer Seite gelöscht, auf der anderen GEÄNDERT (Variable, Name, Text): Es bleibt
// erhalten („gelöscht vs. geändert“) – und mit ihm alle seine Codierungen, an der richtigen Stelle.
import { produce } from 'immer';
import { mergeProjects } from '../src/model/merge';
import { createSampleProject } from '../src/model/sample';
import { adjustSegmentsForEdit } from '../src/model/segments';
import { deleteDocument } from '../src/model/projectOps';
import type { Project } from '../src/model/types';

const slice = (p: Project, id: string) => (p.segments[id] ? p.documents[p.segments[id].documentId].text.slice(p.segments[id].start, p.segments[id].end) : '<<entfallen>>');

describe('gelöscht vs. geändert – das behaltene Dokument behält seine Codierungen', () => {
  const base = createSampleProject();
  const doc = Object.values(base.documents).find((x) => x.name === 'Interview B')!;
  const existing = Object.values(base.segments).filter((s) => s.documentId === doc.id);
  const before = Object.fromEntries(existing.map((s) => [s.id, doc.text.slice(s.start, s.end)]));
  const ben = produce(base, (d) => void deleteDocument(d, doc.id));

  const check = (anna: Project) => {
    for (const m of [mergeProjects(base, anna, ben), mergeProjects(base, ben, anna)]) {
      expect(m.merged.documents[doc.id]).toBeDefined(); // wird behalten …
      const lost = existing.filter((s) => slice(m.merged, s.id) !== before[s.id]).length;
      expect(`${lost} von ${existing.length} Codierungen verloren`).toBe(`0 von ${existing.length} Codierungen verloren`); // … aber ohne Codierungen
    }
  };

  it('Anna trägt eine Dokumentvariable ein, Ben löscht das Dokument', () => {
    expect(existing.length).toBeGreaterThan(5);
    check(produce(base, (d) => void (d.documents[doc.id].variables.Alter = '34')));
  });

  it('Anna korrigiert einen Tippfehler am Anfang, Ben löscht das Dokument', () => {
    check(
      produce(base, (d) => {
        const neu = 'Vorbemerkung: Interview per Telefon.\n' + d.documents[doc.id].text;
        adjustSegmentsForEdit(d.segments, doc.id, d.documents[doc.id].text, neu);
        d.documents[doc.id].text = neu;
      }),
    );
  });
});
