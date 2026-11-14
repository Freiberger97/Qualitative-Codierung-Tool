import {
  brennanPrediger,
  cohenKappa,
  computeAgreement,
  evaluationRows,
  kappaLabel,
  overlapRatio,
} from '../src/model/agreement';
import { addCode, addDocument, createEmptyProject } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { ensureCoder } from '../src/model/coders';
import type { Project } from '../src/model/types';

describe('Maße', () => {
  it('Cohens Kappa an einem Lehrbuchbeispiel', () => {
    // Po = .70, Pe = .5·.6 + .5·.4 = .50 → κ = .40
    expect(cohenKappa({ both: 20, onlyA: 5, onlyB: 10, neither: 15 })).toBeCloseTo(0.4, 10);
    expect(cohenKappa({ both: 10, onlyA: 0, onlyB: 0, neither: 10 })).toBe(1);
    expect(cohenKappa({ both: 0, onlyA: 0, onlyB: 0, neither: 12 })).toBeNull(); // nicht definiert
  });

  it('Brennan & Prediger, Überlappung, Einordnung', () => {
    expect(brennanPrediger(0.8, 5)).toBeCloseTo(0.75, 10); // (0.8 - 0.2) / 0.8
    expect(brennanPrediger(0.8, 1)).toBeNull();
    expect(overlapRatio({ start: 0, end: 100 }, { start: 5, end: 100 })).toBeCloseTo(0.95);
    expect(overlapRatio({ start: 0, end: 10 }, { start: 10, end: 20 })).toBe(0);
    expect(kappaLabel(0.45)).toBe('mittelmäßig');
    expect(kappaLabel(0.85)).toBe('fast vollkommen');
  });
});

/** Zwei Dokumente, Kategorien „Belastung“ (Stress, Isolation) und „Ressource“, zwei Personen. */
function setup() {
  const p: Project = createEmptyProject('IRR');
  const bel = addCode(p, { name: 'Belastung' });
  const stress = addCode(p, { name: 'Stress', parentId: bel.id });
  const iso = addCode(p, { name: 'Isolation', parentId: bel.id });
  const res = addCode(p, { name: 'Ressource' });
  const d1 = addDocument(p, 'Interview 1', 'Absatz eins mit Stress im Job.\nAbsatz zwei: allein zuhause.\nAbsatz drei: Sport hilft.\nAbsatz vier.');
  const d2 = addDocument(p, 'Interview 2', 'Nur ein Absatz ohne viel.');
  const d3 = addDocument(p, 'Interview 3', 'Von B nicht bearbeitet.');
  const A = ensureCoder(p, { id: 'anna', name: 'Anna' }).id;
  const B = ensureCoder(p, { id: 'ben', name: 'Ben' }).id;
  const at = (doc: typeof d1, phrase: string) => [doc.text.indexOf(phrase), doc.text.indexOf(phrase) + phrase.length] as const;
  // gleiche Stelle, gleicher Code
  addSegment(p.segments, d1.id, stress.id, ...at(d1, 'Stress im Job'), '', A);
  addSegment(p.segments, d1.id, stress.id, ...at(d1, 'mit Stress im Job'), '', B); // Überlappung 13/17 ≈ 0.76
  // gleiche Stelle, verschiedene Subcodes derselben Hauptkategorie
  addSegment(p.segments, d1.id, iso.id, ...at(d1, 'allein zuhause'), '', A);
  addSegment(p.segments, d1.id, stress.id, ...at(d1, 'allein zuhause'), '', B);
  // nur A
  addSegment(p.segments, d1.id, res.id, ...at(d1, 'Sport hilft'), '', A);
  // Dokument 2: beide codieren nichts Gemeinsames
  addSegment(p.segments, d2.id, res.id, ...at(d2, 'Nur ein Absatz'), '', B);
  addSegment(p.segments, d2.id, stress.id, ...at(d2, 'ohne viel'), '', A);
  // Dokument 3: nur A
  addSegment(p.segments, d3.id, res.id, ...at(d3, 'Von B'), '', A);
  return { p, A, B, ids: { bel: bel.id, stress: stress.id, iso: iso.id, res: res.id }, docs: [d1.id, d2.id, d3.id] };
}

describe('Intercoder-Übereinstimmung', () => {
  it('Kategorien je Ebene', () => {
    const { p, ids } = setup();
    expect(evaluationRows(p, 1).rows.map((r) => r.codeId)).toEqual([ids.bel, ids.res]);
    expect(evaluationRows(p, 1).rowOf.get(ids.iso)).toBe(ids.bel);
    expect(evaluationRows(p, 'all').rows).toHaveLength(4);
    expect(evaluationRows(p, 2).rows.map((r) => r.codeId)).toEqual([ids.stress, ids.iso, ids.res]);
  });

  it('Segmentebene: Mindestüberlappung und Ebene entscheiden', () => {
    const { p, A, B, ids } = setup();
    const base = { coderA: A, coderB: B, onlyDocsCodedByBoth: true, documentIds: null } as const;
    // Hauptkategorien, 70 % Überlappung
    const r1 = computeAgreement(p, { ...base, level: 1, minOverlap: 0.7 });
    expect(r1.documentIds).toHaveLength(2); // Dokument 3 hat nur A codiert
    const bel = r1.rows.find((r) => r.codeId === ids.bel)!;
    // A: Stress✓ Isolation✓(gleiche Hauptkategorie) Stress(Dok2)✗ ; B: Stress✓ Stress(allein)✓
    expect(bel.segments).toMatchObject({ matchedA: 2, totalA: 3, matchedB: 2, totalB: 2 });
    expect(bel.segments.percent).toBeCloseTo(4 / 5);
    // 90 % Überlappung: „Stress im Job“ vs. „mit Stress im Job“ passt nicht mehr
    const r2 = computeAgreement(p, { ...base, level: 1, minOverlap: 0.9 });
    expect(r2.rows.find((r) => r.codeId === ids.bel)!.segments).toMatchObject({ matchedA: 1, matchedB: 1 });
    // Jeder Code einzeln: Isolation (A) vs. Stress (B) an derselben Stelle weicht ab
    const r3 = computeAgreement(p, { ...base, level: 'all', minOverlap: 0.7 });
    expect(r3.rows.find((r) => r.codeId === ids.stress)!.segments).toMatchObject({ matchedA: 1, totalA: 2, matchedB: 1, totalB: 2 });
    expect(r3.rows.find((r) => r.codeId === ids.iso)!.segments).toMatchObject({ matchedA: 0, totalA: 1 });
    // Gesamt und Kappa nach Brennan & Prediger
    const t = r1.total.segments;
    expect(t.matchedA + t.matchedB).toBe(4);
    expect(t.totalA + t.totalB).toBe(7); // Belastung 5 + Ressource 2 (A Dok1, B Dok2)
    expect(t.kappa).toBeCloseTo((4 / 7 - 1 / 2) / (1 - 1 / 2));
    // Abweichungen enthalten die nicht passenden Segmente beider Seiten
    expect(r1.disagreements.map((d) => d.side).sort()).toEqual(['A', 'A', 'B']);
  });

  it('Absatz- und Dokumentebene mit Cohens Kappa', () => {
    const { p, A, B, ids } = setup();
    const r = computeAgreement(p, { coderA: A, coderB: B, level: 1, minOverlap: 0.7, onlyDocsCodedByBoth: true, documentIds: null });
    const bel = r.rows.find((x) => x.codeId === ids.bel)!;
    // Absätze: Dok1 (4) + Dok2 (1) = 5; Belastung: A in Abs1, Abs2, Dok2; B in Abs1, Abs2
    expect(bel.paragraphs).toMatchObject({ both: 2, onlyA: 1, onlyB: 0, neither: 2 });
    expect(bel.paragraphs.percent).toBeCloseTo(4 / 5);
    // Dokumente: Belastung bei A in Dok1+2, bei B nur Dok1
    expect(bel.documents).toMatchObject({ both: 1, onlyA: 1, onlyB: 0, neither: 0 });
    // Ressource: A Dok1, B Dok2 → keine Übereinstimmung
    const res = r.rows.find((x) => x.codeId === ids.res)!;
    expect(res.documents).toMatchObject({ both: 0, onlyA: 1, onlyB: 1 });
    expect(r.total.documents.both + r.total.documents.onlyA + r.total.documents.onlyB + r.total.documents.neither).toBe(4);
    // ohne Einschränkung zählt Dokument 3 mit
    const all = computeAgreement(p, { coderA: A, coderB: B, level: 1, minOverlap: 0.7, onlyDocsCodedByBoth: false, documentIds: null });
    expect(all.documentIds).toHaveLength(3);
  });

  it('Codierungen verschiedener Personen werden nicht vereinigt', () => {
    const { p, A, B, ids, docs } = setup();
    const before = Object.keys(p.segments).length;
    const text = p.documents[docs[0]].text;
    const s = text.indexOf('Absatz vier');
    addSegment(p.segments, docs[0], ids.stress, s, s + 11, '', A);
    addSegment(p.segments, docs[0], ids.stress, s, s + 11, '', B);
    expect(Object.keys(p.segments).length).toBe(before + 2);
    // dieselbe Person: überlappende Codierung wird vereinigt
    addSegment(p.segments, docs[0], ids.stress, s + 3, s + 12, '', A);
    expect(Object.keys(p.segments).length).toBe(before + 2);
  });
});

describe('Übungsbeispiel mit zwei Codierenden', () => {
  it('liefert plausible, nicht triviale Werte', async () => {
    const { createSampleProject, SAMPLE_CODER_A, SAMPLE_CODER_B } = await import('../src/model/sample');
    const p = createSampleProject({ secondCoder: true });
    const opts = { coderA: SAMPLE_CODER_A.id, coderB: SAMPLE_CODER_B.id, onlyDocsCodedByBoth: true, documentIds: null, minOverlap: 0.8 };
    const main = computeAgreement(p, { ...opts, level: 1 });
    const fine = computeAgreement(p, { ...opts, level: 'all' });
    expect(main.documentIds).toHaveLength(2); // Interview C nur von Lena
    const seg = main.total.segments;
    expect(seg.percent!).toBeGreaterThan(0.4);
    expect(seg.percent!).toBeLessThan(0.95);
    // feinere Kategorien → geringere Übereinstimmung
    expect(fine.total.segments.percent!).toBeLessThanOrEqual(seg.percent!);
    expect(main.disagreements.length).toBeGreaterThan(0);
    console.log(
      `Beispiel: Segmente ${Math.round(seg.percent! * 100)} % (κ_BP ${seg.kappa?.toFixed(2)}), Absätze κ ${main.total.paragraphs.kappa?.toFixed(2)}, ` +
        `Dokumente κ ${main.total.documents.kappa?.toFixed(2)}; jeder Code einzeln: ${Math.round(fine.total.segments.percent! * 100)} %`,
    );
  });
});
