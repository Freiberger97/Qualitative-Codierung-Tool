import { produce } from 'immer';
import { createSampleProject } from '../src/model/sample';
import { addCode, addDocument, createEmptyProject, deleteCode, deleteDocument, mergeCodes, sanitizeProject } from '../src/model/projectOps';
import { addSegment, normalizeSegments } from '../src/model/segments';
import { getSummary, setSummary, summaryKey, thematicCells } from '../src/model/summaries';
import { mergeProjects, sameContent } from '../src/model/merge';
import type { Project } from '../src/model/types';

function small() {
  const p = createEmptyProject('T');
  const kat = addCode(p, { name: 'Kategorie' }).id;
  const sub = addCode(p, { name: 'Sub', parentId: kat }).id;
  const other = addCode(p, { name: 'Andere' }).id;
  const d1 = addDocument(p, 'Fall 1', 'Eins zwei drei.\nVier fünf sechs.').id;
  const d2 = addDocument(p, 'Fall 2', 'Sieben acht neun.').id;
  return { p, kat, sub, other, d1, d2 };
}

describe('Gewichtung von Segmenten', () => {
  it('behält beim Vereinigen das höhere Gewicht', () => {
    const { p, kat, d1 } = small();
    const a = addSegment(p.segments, d1, kat, 0, 4)!;
    p.segments[a].weight = 40;
    const b = addSegment(p.segments, d1, kat, 3, 9)!;
    expect(b).toBe(a);
    expect(p.segments[a].weight).toBe(40);
    const c = addSegment(p.segments, d1, kat, 20, 25)!;
    p.segments[c].weight = 90;
    p.segments[c].start = 5; // überlappt jetzt
    normalizeSegments(p.segments);
    expect(Object.keys(p.segments)).toHaveLength(1);
    expect(Object.values(p.segments)[0].weight).toBe(90);
  });

  it('begrenzt Gewichte beim Einlesen auf 0–100', () => {
    const { p, kat, d1 } = small();
    const id = addSegment(p.segments, d1, kat, 0, 4)!;
    (p.segments[id] as { weight: unknown }).weight = 250.4;
    sanitizeProject(p);
    expect(p.segments[id].weight).toBe(100);
    (p.segments[id] as { weight: unknown }).weight = 'viel';
    sanitizeProject(p);
    expect(p.segments[id].weight).toBeUndefined();
  });
});

describe('Themenmatrix und Fallzusammenfassungen', () => {
  it('legt Zusammenfassungen je Fall und Kategorie an und entfernt leere', () => {
    const { p, kat, d1 } = small();
    setSummary(p, d1, kat, 'Text');
    setSummary(p, d1, null, 'Fall gesamt');
    expect(getSummary(p, d1, kat)).toBe('Text');
    expect(p.summaries[summaryKey(d1, null)].codeId).toBeNull();
    setSummary(p, d1, kat, '   ');
    expect(p.summaries[summaryKey(d1, kat)]).toBeUndefined();
  });

  it('ordnet Segmente den Zellen zu – wahlweise mit Subcodes', () => {
    const { p, kat, sub, other, d1, d2 } = small();
    addSegment(p.segments, d1, sub, 0, 4);
    addSegment(p.segments, d1, kat, 16, 20);
    addSegment(p.segments, d2, other, 0, 6);
    const withSubs = thematicCells(p, [d1, d2], [kat, other], true);
    expect(withSubs.get(summaryKey(d1, kat))!.segments).toHaveLength(2);
    expect(withSubs.get(summaryKey(d2, other))!.segments).toHaveLength(1);
    expect(withSubs.get(summaryKey(d2, kat))!.segments).toHaveLength(0);
    expect(withSubs.has(summaryKey(d1, null))).toBe(true);
    const own = thematicCells(p, [d1], [kat, sub], false);
    expect(own.get(summaryKey(d1, kat))!.segments).toHaveLength(1);
    expect(own.get(summaryKey(d1, sub))!.segments).toHaveLength(1);
  });

  it('Zusammenführen hängt Zusammenfassungen an, Löschen entfernt sie', () => {
    const { p, kat, sub, other, d1, d2 } = small();
    setSummary(p, d1, other, 'aus Andere');
    setSummary(p, d1, kat, 'schon da');
    setSummary(p, d2, other, 'nur hier');
    mergeCodes(p, other, kat);
    expect(getSummary(p, d1, kat)).toBe('schon da\n\n[aus „Andere“] aus Andere');
    expect(getSummary(p, d2, kat)).toBe('nur hier');
    setSummary(p, d1, sub, 'Sub-Text');
    deleteCode(p, sub);
    expect(getSummary(p, d1, sub)).toBe('');
    deleteDocument(p, d2);
    expect(Object.values(p.summaries).some((s) => s.documentId === d2)).toBe(false);
  });

  it('gleichzeitige Arbeit an verschiedenen Zellen wird zusammengeführt', () => {
    const base = createSampleProject();
    const doc = Object.values(base.documents)[1].id;
    const codes = Object.values(base.codes).filter((c) => !c.parentId);
    const local = produce(base, (d) => setSummary(d, doc, codes[0].id, 'lokal'));
    const remote = produce(base, (d) => {
      setSummary(d, doc, codes[1].id, 'entfernt');
      const seg = Object.values(d.segments)[0];
      seg.weight = 70;
    });
    const { merged, conflicts } = mergeProjects(base, local, remote);
    expect(getSummary(merged, doc, codes[0].id)).toBe('lokal');
    expect(getSummary(merged, doc, codes[1].id)).toBe('entfernt');
    expect(Object.values(merged.segments).some((s) => s.weight === 70)).toBe(true);
    expect(conflicts).toEqual([]);
    expect(sameContent(merged, local)).toBe(false);
  });

  it('eine Zusammenfassung hält einen auf der anderen Seite gelöschten Code am Leben', () => {
    const { p: base, other, d1 } = small();
    const local = produce(base, (d: Project) => setSummary(d, d1, other, 'wichtig'));
    const remote = produce(base, (d: Project) => {
      deleteCode(d, other);
    });
    const { merged } = mergeProjects(base, local, remote);
    expect(merged.codes[other]).toBeDefined();
    expect(getSummary(merged, d1, other)).toBe('wichtig');
  });
});
