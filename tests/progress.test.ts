import { describe, it, expect } from 'vitest';
import { addDocument, addCode, createEmptyProject, deleteDocument, sanitizeProject } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { codableParagraphs, coverage, doneBy, isDone, nextUncoded, setDone } from '../src/model/progress';
import { mergeProjects } from '../src/model/merge';

const TEXT = ['I: Wie war der Anfang? #00:00:03-0#', 'B: Schwierig, ehrlich gesagt. #00:00:09-0#', '', 'I: Und heute?', 'B: Viel besser.', 'Ich habe Routinen.', '#00:00:30-0#'].join('\n');

function setup() {
  const p = createEmptyProject('P');
  const code = addCode(p, { name: 'Erleben' });
  const doc = addDocument(p, 'Interview', TEXT);
  const segs = () => Object.values(p.segments).filter((s) => s.documentId === doc.id);
  return { p, code, doc, segs };
}

describe('Codierfortschritt', () => {
  it('zählt nur zu codierende Absätze: keine Interviewer-Beiträge, Leerzeilen oder reinen Zeitmarken', () => {
    const { p, doc } = setup();
    expect(codableParagraphs(p, doc).map((x) => x.index)).toEqual([1, 4, 5]);
  });

  it('berechnet die Abdeckung und findet die nächste uncodierte Stelle (mit Umlauf)', () => {
    const { p, code, doc, segs } = setup();
    expect(coverage(p, doc, segs())).toEqual({ total: 3, coded: 0, percent: 0 });
    const a = TEXT.indexOf('Schwierig');
    addSegment(p.segments, doc.id, code.id, a, a + 9, '', 'ich');
    expect(coverage(p, doc, segs())).toEqual({ total: 3, coded: 1, percent: 33 });
    expect(nextUncoded(p, doc, segs(), 0)?.paragraph.index).toBe(4);
    expect(nextUncoded(p, doc, segs(), TEXT.indexOf('Ich habe'))).toMatchObject({ paragraph: { index: 5 }, wrapped: false });
    expect(nextUncoded(p, doc, segs(), TEXT.length)).toMatchObject({ paragraph: { index: 4 }, wrapped: true });
    for (const s of ['Viel besser', 'Ich habe']) addSegment(p.segments, doc.id, code.id, TEXT.indexOf(s), TEXT.indexOf(s) + 3, '', 'ich');
    expect(coverage(p, doc, segs()).percent).toBe(100);
    expect(nextUncoded(p, doc, segs(), 0)).toBeNull();
  });

  it('merkt je Person, wer fertig ist, und räumt beim Löschen des Dokuments auf', () => {
    const { p, doc } = setup();
    setDone(p, doc.id, 'anna', true);
    setDone(p, doc.id, 'ben', true);
    expect(isDone(p, doc.id, 'anna')).toBe(true);
    expect(doneBy(p, doc.id).sort()).toEqual(['anna', 'ben']);
    setDone(p, doc.id, 'anna', false);
    expect(doneBy(p, doc.id)).toEqual(['ben']);
    deleteDocument(p, doc.id);
    expect(p.progress).toEqual({});
    // alte Projekte ohne das Feld und verwaiste Einträge
    const old = sanitizeProject({ ...createEmptyProject('alt'), progress: undefined });
    expect(old.progress).toEqual({});
  });

  it('führt die Markierungen zweier Personen zusammen, ohne dass eine verloren geht', () => {
    const { p, doc } = setup();
    const base = structuredClone(p);
    const anna = structuredClone(p);
    const ben = structuredClone(p);
    setDone(anna, doc.id, 'anna', true);
    setDone(ben, doc.id, 'ben', true);
    const { merged, conflicts } = mergeProjects(base, anna, ben);
    expect(doneBy(merged, doc.id).sort()).toEqual(['anna', 'ben']);
    expect(conflicts).toEqual([]);
    // Anna nimmt ihre Markierung zurück, Ben ändert nichts
    const anna2 = structuredClone(merged);
    setDone(anna2, doc.id, 'anna', false);
    expect(doneBy(mergeProjects(merged, anna2, structuredClone(merged)).merged, doc.id)).toEqual(['ben']);
  });
});
