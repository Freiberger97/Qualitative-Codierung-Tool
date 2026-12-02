import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { useStore, openProject } from '../src/store/store';
import { createEmptyProject, addCode, addDocument } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import * as A from '../src/store/actions';

/**
 * Textsuche → „Treffer autocodieren …“ mit vielen Treffern (häufiges Wort, Umfang „Satz“):
 * applyCodeToRanges rief je Treffer addSegment auf, das jedes Mal ALLE Segmente des
 * Projekts durchsuchte (O(Treffer × Segmente)); jetzt mit Verzeichnis je Dokument/Code/Person.
 */
describe('Autocodieren vieler Suchtreffer', () => {
  it('3000 Treffer in einem Projekt mit 3000 Codierungen werden in unter 2 s codiert', () => {
    const p = createEmptyProject('Groß');
    const codeA = addCode(p, { name: 'Vorhanden' });
    const codeB = addCode(p, { name: 'Autocode' });
    const sentence = 'Ich arbeite gern im Homeoffice, aber manchmal fehlt mir das Team. ';
    const docs: { id: string; text: string }[] = [];
    for (let d = 0; d < 30; d++) {
      const text = Array.from({ length: 100 }, () => sentence).join('\n');
      const doc = addDocument(p, `Interview ${d + 1}`, text);
      docs.push({ id: doc.id, text });
      // 100 vorhandene Codierungen je Dokument
      for (let i = 0; i < 100; i++) {
        const start = i * (sentence.length + 1);
        addSegment(p.segments, doc.id, codeA.id, start, start + 20, '', 'jemand');
      }
    }
    openProject(p);
    const ranges = docs.flatMap((d) =>
      Array.from({ length: 100 }, (_, i) => {
        const start = i * (sentence.length + 1);
        return { documentId: d.id, start, end: start + sentence.length - 1 };
      }),
    );
    const t0 = performance.now();
    const n = A.applyCodeToRanges(codeB.id, ranges);
    const ms = performance.now() - t0;
    expect(n).toBe(3000);
    expect(Object.keys(useStore.getState().project!.segments).length).toBe(6000);
    expect(ms).toBeLessThan(2000);
  });
});
