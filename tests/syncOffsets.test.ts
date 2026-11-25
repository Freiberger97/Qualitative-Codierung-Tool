import { produce } from 'immer';
import { mergeProjects } from '../src/model/merge';
import { createSampleProject } from '../src/model/sample';
import { anonymizeProject } from '../src/model/anonymize';
import { addSegment, adjustSegmentsForEdit } from '../src/model/segments';
import type { Project } from '../src/model/types';

const slice = (p: Project, id: string) => (p.segments[id] ? p.documents[p.segments[id].documentId].text.slice(p.segments[id].start, p.segments[id].end) : '<<entfallen>>');
/** Textbearbeitung wie actions.setDocumentText */
const editText = (p: Project, docId: string, fn: (t: string) => string, at: string) =>
  produce(p, (d) => {
    const neu = fn(d.documents[docId].text);
    adjustSegmentsForEdit(d.segments, docId, d.documents[docId].text, neu);
    d.documents[docId].text = neu;
    d.documents[docId].updatedAt = at;
  });

describe('Segmentpositionen beim Zusammenführen', () => {
  const base = createSampleProject();
  const doc = Object.values(base.documents).find((x) => x.name === 'Interview B')!;
  const existing = Object.values(base.segments).filter((s) => s.documentId === doc.id);
  const before = Object.fromEntries(existing.map((s) => [s.id, doc.text.slice(s.start, s.end)]));

  it('Anna pseudonymisiert (Ersetzung an zwei Stellen), Ben codiert neu: Bens Codierung bleibt an ihrer Stelle', () => {
    const phrase = 'Ich arbeite konzentrierter.';
    const start = doc.text.indexOf(phrase);
    let segId = '';
    const ben = produce(base, (d) => {
      segId = addSegment(d.segments, doc.id, Object.values(d.codes)[0].id, start, start + phrase.length)!;
    });
    const anna = produce(base, (d) => void anonymizeProject(d, [{ find: 'Homeoffice', replace: 'HO' }], { documentIds: [doc.id] }));
    const got: string[] = [];
    for (const m of [mergeProjects(base, ben, anna), mergeProjects(base, anna, ben)]) got.push(slice(m.merged, segId));
    expect(got).toEqual([phrase, phrase]);
  });

  it('beide bearbeiten denselben Text an verschiedenen Stellen: beide Änderungen gelten, alle Codierungen bleiben', () => {
    const ben = editText(base, doc.id, (t) => t.replace('Sachbearbeiter', 'Sachbearbeiterin'), '2030-01-01T00:00:00.000Z');
    const anna = editText(base, doc.id, (t) => t + '\nI: Vielen Dank.', '2030-01-02T00:00:00.000Z');
    const bad: number[] = [];
    for (const m of [mergeProjects(base, ben, anna), mergeProjects(base, anna, ben)]) {
      bad.push(existing.filter((s) => slice(m.merged, s.id) !== before[s.id]).length);
      // Text: beide Korrekturen vereinigt, kein Konflikt
      expect(m.merged.documents[doc.id].text).toContain('Sachbearbeiterin');
      expect(m.merged.documents[doc.id].text.endsWith('\nI: Vielen Dank.')).toBe(true);
      expect(m.conflicts).toEqual([]);
    }
    expect(bad).toEqual([0, 0]);
  });

  it('lokal: zwei Korrekturen in einem Bearbeitungsdurchgang verschieben keine Codierung', () => {
    const p = editText(base, doc.id, (t) => t.replace('Sachbearbeiter', 'Sachbearbeiterin') + '\nI: Vielen Dank.', '2030-01-01T00:00:00.000Z');
    const wrong = existing.filter((s) => slice(p, s.id) !== before[s.id]);
    expect(wrong.length).toBe(0);
  });
});
