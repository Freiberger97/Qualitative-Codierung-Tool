import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { useStore, openProject, toast, undo, redo, updateGroup } from '../src/store/store';
import { createEmptyProject, addCode, addDocument } from '../src/model/projectOps';
import * as A from '../src/store/actions';

describe('updateGroup: mehrere Änderungen, ein Rückgängig-Schritt', () => {
  function setup() {
    const p = createEmptyProject('Probe');
    const doc = addDocument(p, 'Interview', 'Ich arbeite gern zu Hause. Aber ich bin oft allein.');
    const code = addCode(p, { name: 'Homeoffice' });
    openProject(p);
    return { docId: doc.id, codeId: code.id };
  }
  const state = () => {
    const p = useStore.getState().project!;
    return { segments: Object.keys(p.segments).length, log: Object.keys(p.logbook ?? {}).length };
  };

  it('Codierungen und Logbuch-Eintrag gehen gemeinsam zurück und kommen gemeinsam wieder', () => {
    const { docId, codeId } = setup();
    A.applyCode(codeId, { documentId: docId, start: 27, end: 51 }); // früherer Schritt bleibt
    const steps = useStore.getState().past.length;
    updateGroup('KI-Vorschläge übernommen', () => {
      A.addSegmentsBulk(codeId, [{ documentId: docId, start: 0, end: 25, comment: '' }], 'Codiert');
      A.addLogEntry('Methode', 'Vorcodierung');
    });
    expect(state()).toEqual({ segments: 2, log: 1 });
    expect(useStore.getState().past.length).toBe(steps + 1);
    // die Meldung bindet sich an den ganzen Schritt
    toast('1 Stelle codiert', 'success', { undo: true });
    const { toasts, past } = useStore.getState();
    expect(toasts[toasts.length - 1].undoEntry).toBe(past[past.length - 1]);
    undo();
    expect(state()).toEqual({ segments: 1, log: 0 });
    redo();
    expect(state()).toEqual({ segments: 2, log: 1 });
  });

  it('ohne Änderung entsteht kein leerer Schritt', () => {
    setup();
    updateGroup('nichts', () => undefined);
    expect(useStore.getState().past.length).toBe(0);
  });
});
