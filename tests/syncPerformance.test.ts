// Laufzeit bei einem großen Projekt (3000 Absätze in 10 Dokumenten, 5000 Codierungen): Zusammenführen,
// Übernahme aus dem Abgleich (die Rückgängig-Stände werden erst bei Bedarf angepasst) und update().
import { produce } from 'immer';
import { mergeProjects } from '../src/model/merge';
import { createEmptyProject, addCode, addDocument } from '../src/model/projectOps';
import { makeSegment } from '../src/model/segments';
import { useStore, openProject, update, applyExternalProject, undo } from '../src/store/store';
import type { Project } from '../src/model/types';

function bigProject(): Project {
  return produce(createEmptyProject('Groß'), (d) => {
    const codes = Array.from({ length: 40 }, (_, i) => addCode(d, { name: `Code ${i}` }).id);
    let n = 0;
    for (let k = 0; k < 10; k++) {
      const paras = Array.from({ length: 300 }, (_, i) => `I: Absatz ${k}-${i}. Das ist ein Satz über Homeoffice, Arbeit und Familie, der etwas länger ist als üblich, Nummer ${i}.`);
      const doc = addDocument(d, `Interview ${k}`, paras.join('\n'));
      let pos = 0;
      for (let i = 0; i < 300 && n < 5000; i++) {
        const len = paras[i].length;
        for (let j = 0; j < 2 && n < 5000; j++, n++) {
          const s = makeSegment(doc.id, codes[(i + j) % 40], pos + j * 10, pos + len - j * 10);
          d.segments[s.id] = s;
        }
        pos += len + 1;
      }
    }
  });
}

describe('Laufzeit großer Projekte', () => {
  const base = bigProject();

  it('mergeProjects mit einer kleinen Änderung je Seite', () => {
    const local = produce(base, (d) => void (Object.values(d.segments)[0].comment = 'lokal'));
    const remote = produce(base, (d) => void (Object.values(d.segments)[1].comment = 'entfernt'));
    const t0 = performance.now();
    mergeProjects(base, local, remote);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(250);
  });

  it('Übernahme einer Änderung aus dem Abgleich bei 50 Rückgängig-Schritten', () => {
    openProject(base);
    const segIds = Object.keys(base.segments);
    for (let i = 0; i < 60; i++) update(`Kommentar ${i}`, (d) => void (d.segments[segIds[i]].comment = `k${i}`));
    const start = useStore.getState().project!;
    const merged = produce(start, (d) => void (d.segments[segIds[100]].comment = 'von Ben'));
    const t0 = performance.now();
    applyExternalProject(merged, start);
    const ms = performance.now() - t0;
    // geteilte Struktur: ältere Stände sollten die (unveränderten) Dokumente weiter teilen
    const shared = useStore.getState().past.filter((e) => e.project.documents === useStore.getState().project!.documents).length;
    expect(ms).toBeLessThan(200);
    expect(shared).toBeGreaterThan(0);
  });

  it('update(): eine Änderung bei 5000 Codierungen und vielen Löschmarken', () => {
    openProject(base);
    const segIds = Object.keys(base.segments);
    update('viele löschen', (d) => {
      for (const id of segIds.slice(0, 3900)) delete d.segments[id];
    });
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) update(`Kommentar ${i}`, (d) => void (d.segments[segIds[4000 + i]].comment = `k${i}`));
    const ms = (performance.now() - t0) / 50;
    expect(ms).toBeLessThan(30);
  });

  it('Rückgängig nach der Übernahme behält die Änderung der Kollegin', () => {
    openProject(base);
    const segIds = Object.keys(base.segments);
    update('eigener Kommentar', (d) => void (d.segments[segIds[0]].comment = 'meiner'));
    const start = useStore.getState().project!;
    applyExternalProject(
      produce(start, (d) => void (d.segments[segIds[1]].comment = 'von Ben')),
      start,
    );
    undo();
    const p = useStore.getState().project!;
    expect(p.segments[segIds[0]].comment).toBe(base.segments[segIds[0]].comment);
    expect(p.segments[segIds[1]].comment).toBe('von Ben');
  });
});
