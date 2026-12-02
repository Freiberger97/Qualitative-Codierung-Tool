// REFI-QDA-Rundreise (.qdpx) mit schwierigen Fällen
import { exportQdpx, importQdpx } from '../src/io/refi';
import { addCode, addDocument, createEmptyProject } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { getPath } from '../src/model/codeTree';
import type { Project } from '../src/model/types';

function build(): Project {
  const p = createEmptyProject('Rundreise');
  p.memo = 'Forschungsfrage: <Arbeit> & "Familie"';
  const text = 'I: 😀 Wie geht’s? Café (NFD: Café)\nB: 👩‍👩‍👧 Gut & „schön“ <ok>\nI: Ende';
  const d = addDocument(p, 'Interview <1> & "A"', text);
  d.memo = 'Dokumentmemo\nzweite Zeile';
  p.variableNames.push('Alter', 'Beruf & Rolle');
  d.variables = { Alter: '34', 'Beruf & Rolle': 'Pflege <Teilzeit>' };
  const a = addCode(p, { name: 'Arbeit', parentId: null });
  const a1 = addCode(p, { name: 'Stress', parentId: a.id });
  const b = addCode(p, { name: 'Familie', parentId: null });
  const b1 = addCode(p, { name: 'Stress', parentId: b.id }); // gleicher Name, andere Ebene
  p.codes[a1.id].memo = 'Codememo';
  p.codes[a.id].description = 'Def <mit> Zeichen & "Anführung"';
  // überlappend, verschachtelt, nach Emoji, um kombinierende Zeichen herum
  const at = (s: string) => text.indexOf(s);
  addSegment(p.segments, d.id, a1.id, at('Wie'), at('Café') + 4, 'Kommentar <b>');
  addSegment(p.segments, d.id, b1.id, at('Café'), at('Café') + 5, '');
  addSegment(p.segments, d.id, b.id, at('👩'), text.indexOf('\nI:'), '');
  addSegment(p.segments, d.id, a.id, at('Gut'), at('Gut') + 3, '');
  return p;
}

const sig = (p: Project) =>
  Object.values(p.segments)
    .map((s) => {
      const d = p.documents[s.documentId];
      return `${getPath(p.codes, s.codeId)}|${d.text.slice(s.start, s.end)}|${s.comment}`;
    })
    .sort();

describe('REFI-QDA-Rundreise', () => {
  it('Text, Segmente (Codepoints), Codes, Memos, Variablen bleiben erhalten', () => {
    const p = build();
    const { project: q } = importQdpx(exportQdpx(p));
    const d0 = Object.values(p.documents)[0];
    const d1 = Object.values(q.documents)[0];
    expect(d1.name).toBe(d0.name);
    expect(d1.text).toBe(d0.text);
    expect(d1.memo).toBe(d0.memo);
    expect(d1.variables).toEqual(d0.variables);
    expect(q.memo).toBe(p.memo);
    expect(sig(q)).toEqual(sig(p));
    const memo = Object.values(q.codes).find((c) => c.memo)!;
    expect(getPath(q.codes, memo.id, ' > ')).toBe('Arbeit > Stress');
  });
});

describe('REFI-QDA: Dokumentgruppen und Hinweis auf Nicht-Übertragbares', () => {
  it('Gruppen werden als Sets exportiert und wieder eingelesen', async () => {
    const { createSampleProject } = await import('../src/model/sample');
    const { qdpxLosses } = await import('../src/io/refi');
    const p = createSampleProject();
    const groups = Object.values(p.documentGroups);
    expect(groups.length).toBeGreaterThan(0);
    const { project: q } = importQdpx(exportQdpx(p));
    const byName = (proj: typeof p) =>
      Object.fromEntries(Object.values(proj.documents).map((d) => [d.name, d.groupId ? proj.documentGroups[d.groupId].name : null]));
    expect(byName(q)).toEqual(byName(p));
    // was REFI nicht abbildet, wird benannt
    const withWeight = { ...p, segments: { ...p.segments, [Object.keys(p.segments)[0]]: { ...Object.values(p.segments)[0], weight: 80 } } };
    expect(qdpxLosses(withWeight)).toContain('Gewichtungen');
  });
});
