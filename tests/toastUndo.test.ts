import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { useStore, openProject, updateSetting, undo } from '../src/store/store';
import { createEmptyProject, addCode, addDocument } from '../src/model/projectOps';
import * as A from '../src/store/actions';

/** Was der „Rückgängig“-Knopf einer Meldung tut (Toasts.tsx): sichtbar nur, solange ihr Schritt der letzte ist */
const clickToastUndo = () => {
  const { toasts, past } = useStore.getState();
  const t = [...toasts].reverse().find((x) => x.undo && x.undoEntry === past[past.length - 1]);
  if (!t) return false;
  undo();
  return true;
};

function setup() {
  const p = createEmptyProject('Probe');
  const doc = addDocument(p, 'Interview', 'Ich arbeite gern zu Hause. Aber ich bin oft allein.');
  const a = addCode(p, { name: 'Homeoffice' });
  const b = addCode(p, { name: 'Leer' });
  openProject(p);
  return { docId: doc.id, a: a.id, b: b.id };
}

describe('„Rückgängig“ in Meldungen nimmt genau die gemeldete Aktion zurück', () => {
  it('abgelehntes Löschen (Sperre) zeigt keine Erfolgsmeldung, deren „Rückgängig“ eine frühere Codierung entfernt', async () => {
    const { docId, a, b } = setup();
    const seg = A.applyCode(a, { documentId: docId, start: 0, end: 25 })!;
    updateSetting((d) => {
      d.codebookLock = { by: 'projektleitung', byName: 'Projektleitung', since: '2026-01-01T00:00:00Z' };
    });
    // Entf auf einem Code ohne Codierungen und ohne Subcodes: kein Rückfragedialog
    await A.deleteCodeInteractive(b);
    expect(useStore.getState().project!.codes[b]).toBeTruthy(); // Sperre greift
    // keine Erfolgsmeldung für das abgelehnte Löschen
    expect(useStore.getState().toasts.some((x) => x.undo)).toBe(false);
    clickToastUndo();
    expect(useStore.getState().project!.segments[seg]).toBeTruthy();
  });

  it('„Rückgängig“ einer Meldung nimmt die gemeldete Aktion zurück, nicht die danach ausgeführte', () => {
    const { docId, a } = setup();
    const first = A.applyCode(a, { documentId: docId, start: 0, end: 25 })!;
    A.removeSegment(first); // Meldung „Codierung entfernt – Rückgängig“ (5 s sichtbar)
    // innerhalb der 5 s: nächste Stelle codiert
    const second = A.applyCode(a, { documentId: docId, start: 27, end: 51 })!;
    // der Knopf der älteren Meldung ist nicht mehr da – er würde die neue Codierung entfernen
    clickToastUndo();
    const segs = useStore.getState().project!.segments;
    expect(segs[second]).toBeTruthy();
    // die Meldung der neuen Codierung (falls vorhanden) bzw. Strg+Z nimmt den neuesten Schritt zurück
    expect(segs[first]).toBeFalsy();
  });
});
