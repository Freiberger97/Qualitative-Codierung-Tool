import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { useStore, openProject } from '../src/store/store';
import { createEmptyProject, addCode, addDocument } from '../src/model/projectOps';
import { makeSegment } from '../src/model/segments';
import * as A from '../src/store/actions';

/**
 * Konsens (Intercoder-Ansicht → „für X übernehmen“): copySegmentToCoder löscht die überlappende
 * Codierung der anderen Person desselben Codes und legt eine neue an. Deren Kommentar, Gewicht und
 * Paraphrase/Generalisierung/Reduktion bleiben erhalten (wie beim Umcodieren).
 */
describe('Konsens übernehmen', () => {
  it('Kommentar, Gewicht und Paraphrase der anderen Person bleiben erhalten, wenn nur die Grenzen angeglichen werden', () => {
    const p = createEmptyProject('Probe');
    const doc = addDocument(p, 'Interview', 'Ich fühle mich im Homeoffice oft allein und abgeschnitten.');
    const code = addCode(p, { name: 'Isolation' });
    const lena = makeSegment(doc.id, code.id, 0, 57, '', 'lena');
    const jonas = makeSegment(doc.id, code.id, 4, 40, 'Kernstelle für Isolation', 'jonas');
    jonas.weight = 90;
    jonas.paraphrase = 'fühlt sich allein';
    p.segments[lena.id] = lena;
    p.segments[jonas.id] = jonas;
    openProject(p);

    A.copySegmentToCoder(lena.id, 'jonas');
    const mine = Object.values(useStore.getState().project!.segments).filter((s) => s.coderId === 'jonas');
    expect(mine).toHaveLength(1);
    expect(mine[0].start).toBe(0);
    expect(mine[0].end).toBe(57);
    expect(mine[0].comment).toContain('Kernstelle für Isolation');
    expect(mine[0].weight).toBe(90);
    expect(mine[0].paraphrase).toBe('fühlt sich allein');
  });
});
