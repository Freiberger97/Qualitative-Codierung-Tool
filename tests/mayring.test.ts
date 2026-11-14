import { mayringCsv, reductionCategories, reductionToCodes } from '../src/model/mayring';
import { addCode, addDocument, createEmptyProject } from '../src/model/projectOps';
import { addSegment, normalizeSegments } from '../src/model/segments';
import { getChildren } from '../src/model/codeTree';

function setup() {
  const p = createEmptyProject('M');
  const bel = addCode(p, { name: 'Belastungen' }).id;
  const d = addDocument(p, 'Fall 1', 'Ich arbeite abends.\nIch bin oft allein.\nDas Handy ist immer an.').id;
  const s1 = addSegment(p.segments, d, bel, 0, 19)!;
  const s2 = addSegment(p.segments, d, bel, 20, 39)!;
  const s3 = addSegment(p.segments, d, bel, 40, 63)!;
  Object.assign(p.segments[s1], { paraphrase: 'arbeitet abends', generalization: 'Arbeit am Abend', reduction: 'Entgrenzung' });
  Object.assign(p.segments[s2], { paraphrase: 'oft allein', generalization: 'soziale Isolation', reduction: 'Isolation' });
  Object.assign(p.segments[s3], { paraphrase: 'Handy immer an', generalization: 'ständige Erreichbarkeit', reduction: 'entgrenzung ' });
  return { p, bel, d, s1, s2, s3 };
}

describe('Zusammenfassende Inhaltsanalyse (Mayring)', () => {
  it('bündelt gleichlautende Reduktionen', () => {
    const { p } = setup();
    const cats = reductionCategories(Object.values(p.segments));
    expect(cats.map((c) => [c.label, c.segments.length])).toEqual([
      ['Entgrenzung', 2],
      ['Isolation', 1],
    ]);
    expect(cats[0].generalizations).toEqual(['Arbeit am Abend', 'ständige Erreichbarkeit']);
  });

  it('legt Kategorien als Codes an und codiert die Stellen', () => {
    const { p, bel, s1, s2, s3 } = setup();
    const r = reductionToCodes(p, [s1, s2, s3], bel);
    expect(r).toEqual({ created: 2, coded: 3 });
    expect(getChildren(p.codes, bel).map((c) => c.name)).toEqual(['Entgrenzung', 'Isolation']);
    const ent = getChildren(p.codes, bel)[0];
    expect(Object.values(p.segments).filter((s) => s.codeId === ent.id)).toHaveLength(2);
    expect(ent.description).toContain('ständige Erreichbarkeit');
    // erneut: keine Duplikate
    expect(reductionToCodes(p, [s1, s2, s3], bel).created).toBe(0);
  });

  it('beim Vereinigen von Segmenten bleiben beide Angaben erhalten; CSV-Export', () => {
    const { p, s1, s2 } = setup();
    p.segments[s2].start = 10; // überlappt jetzt s1
    normalizeSegments(p.segments);
    const merged = p.segments[s1];
    expect(merged.paraphrase).toBe('arbeitet abends / oft allein');
    expect(mayringCsv(p, Object.values(p.segments))).toContain('Paraphrase;Generalisierung;Reduktion');
  });
});
