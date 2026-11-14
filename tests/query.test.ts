import { runCodeQuery, matchesVariable } from '../src/model/query';
import { addCode, addDocument, createEmptyProject } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';

function setup() {
  const p = createEmptyProject('Q');
  const A = addCode(p, { name: 'A' }).id;
  const A1 = addCode(p, { name: 'A1', parentId: A }).id;
  const B = addCode(p, { name: 'B' }).id;
  const C = addCode(p, { name: 'C' }).id;
  // Absatz 0: 0–19, Absatz 1: 20–39, Absatz 2: 40–59
  const text = ['x'.repeat(19), 'y'.repeat(19), 'z'.repeat(19)].join('\n');
  const d1 = addDocument(p, 'D1', text).id;
  const d2 = addDocument(p, 'D2', text).id;
  p.documents[d1].variables = { Alter: '38', Branche: 'IT' };
  p.documents[d2].variables = { Alter: '52', Branche: 'Verwaltung' };
  const seg = (doc: string, code: string, s: number, e: number) => addSegment(p.segments, doc, code, s, e)!;
  const ids = {
    a1: seg(d1, A1, 0, 10), // überschneidet b1
    b1: seg(d1, B, 5, 15),
    a2: seg(d1, A, 20, 25), // gleicher Absatz wie b2, keine Überschneidung
    b2: seg(d1, B, 30, 35),
    c1: seg(d1, C, 8, 12), // überschneidet a1 und b1
    a3: seg(d2, A, 40, 45), // nur A in D2 … und B in anderem Absatz
    b3: seg(d2, B, 0, 5),
  };
  return { p, A, A1, B, C, d1, d2, ids };
}

const ids = (list: { id: string }[]) => list.map((s) => s.id).sort();

describe('Kombinierte Abfragen', () => {
  it('ODER, UND (Überschneidung, Absatz, Dokument)', () => {
    const { p, A, B, ids: s } = setup();
    const q = { codeIds: [A, B], includeSubcodes: true };
    expect(ids(runCodeQuery(p, { ...q, mode: 'any' }))).toEqual(ids([{ id: s.a1 }, { id: s.b1 }, { id: s.a2 }, { id: s.b2 }, { id: s.a3 }, { id: s.b3 }]));
    expect(ids(runCodeQuery(p, { ...q, mode: 'overlap' }))).toEqual([s.a1, s.b1].sort());
    expect(ids(runCodeQuery(p, { ...q, mode: 'paragraph' }))).toEqual([s.a1, s.b1, s.a2, s.b2].sort());
    expect(ids(runCodeQuery(p, { ...q, mode: 'document' }))).toHaveLength(6);
    // ohne Subcodes zählt A1 nicht zu A
    expect(ids(runCodeQuery(p, { ...q, includeSubcodes: false, mode: 'overlap' }))).toEqual([]);
  });

  it('NICHT schließt Segmente in derselben Beziehung aus', () => {
    const { p, A, B, C, ids: s } = setup();
    expect(ids(runCodeQuery(p, { codeIds: [A], includeSubcodes: true, mode: 'any', excludeCodeIds: [C] }))).toEqual([s.a2, s.a3].sort());
    expect(ids(runCodeQuery(p, { codeIds: [A, B], includeSubcodes: true, mode: 'paragraph', excludeCodeIds: [C] }))).toEqual([s.a2, s.b2].sort());
  });

  it('Fallauswahl über Variablen', () => {
    const { p, A, d1, ids: s } = setup();
    const base = { codeIds: [A], includeSubcodes: true, mode: 'any' as const };
    expect(ids(runCodeQuery(p, { ...base, variables: [{ name: 'Alter', op: '>', value: '40' }] }))).toEqual([s.a3]);
    expect(ids(runCodeQuery(p, { ...base, variables: [{ name: 'Branche', op: '=', value: 'it' }] }))).toEqual([s.a1, s.a2].sort());
    expect(ids(runCodeQuery(p, { ...base, variables: [{ name: 'Branche', op: '≠', value: 'IT' }, { name: 'Alter', op: '<', value: '60' }] }))).toEqual([s.a3]);
    expect(matchesVariable(p.documents[d1], { name: 'Branche', op: 'enthält', value: 't' })).toBe(true);
    expect(matchesVariable(p.documents[d1], { name: 'Alter', op: '<', value: 'abc' })).toBe(false);
  });
});
