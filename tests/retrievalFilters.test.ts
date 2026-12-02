import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { useStore, openProject, setRetrieval } from '../src/store/store';
import { createSampleProject } from '../src/model/sample';
import * as A from '../src/store/actions';
import { runCodeQuery } from '../src/model/query';
import { frequencies } from '../src/store/derived';

/**
 * „Alle Segmente anzeigen (n inkl. Subcodes) →“ im Detailbereich (showCodeSegments) und die
 * Mehrfachauswahl (showCodesSegments) beginnen mit frischen Filtern: Dokumente aus einem
 * Matrix-Klick, Mindestgewicht, NICHT-Codes, Variablenbedingungen und Textsuche gelten nicht weiter.
 */
describe('Sprung in die Segmentliste beginnt mit frischen Filtern', () => {
  const visibleCount = () => {
    const s = useStore.getState();
    return runCodeQuery(s.project!, { ...s.retrieval }).filter((x) => !(s.retrieval.minWeight > 0 && (x.weight ?? -1) < s.retrieval.minWeight)).length;
  };

  it('showCodeSegments zeigt alle Segmente des Codes, auch nach einem Matrix-Klick auf ein Dokument', () => {
    const p = createSampleProject();
    openProject(p);
    const docs = Object.values(p.documents).sort((a, b) => a.order - b.order);
    const codeId = Object.values(p.codes).find((c) => c.name === 'Belastungen')!.id;
    // wie MatrixView.openCell: Code × ein Dokument, dazu ein früher gesetztes Mindestgewicht
    setRetrieval({ codeIds: [codeId], includeSubcodes: true, documentIds: [docs[0].id], text: '' });
    setRetrieval({ minWeight: 50 });

    A.showCodeSegments(codeId);
    const expected = frequencies(useStore.getState().project!).get(codeId)!.total; // Zahl im Link „Alle Segmente anzeigen (n …)“
    expect(useStore.getState().retrieval.documentIds).toBeNull();
    expect(useStore.getState().retrieval.minWeight).toBe(0);
    expect(visibleCount()).toBe(expected);
  });

  it('showCodesSegments (Mehrfachauswahl) ignoriert frühere NICHT-Codes und Variablenbedingungen', () => {
    const p = createSampleProject();
    openProject(p);
    const codes = Object.values(p.codes);
    const a = codes.find((c) => c.name === 'Belastungen')!.id;
    const b = codes.find((c) => c.name === 'Ressourcen')?.id ?? codes.find((c) => !c.parentId && c.id !== a)!.id;
    const other = codes.find((c) => c.parentId === a)!.id;
    setRetrieval({ excludeCodeIds: [other], variables: [{ name: 'Branche', op: '=', value: 'IT' }], text: 'xyz' });

    A.showCodesSegments([a, b]);
    const r = useStore.getState().retrieval;
    expect(r.excludeCodeIds).toEqual([]);
    expect(r.variables).toEqual([]);
    expect(r.text).toBe('');
  });

  it('Bedingungen folgen dem Umbenennen einer Variable und entfallen mit ihr', () => {
    const p = createSampleProject();
    openProject(p);
    const name = p.variableNames[0];
    setRetrieval({ variables: [{ name, op: '=', value: 'x' }] });
    expect(A.renameVariableTo(name, 'Neu')).toBe(true);
    expect(useStore.getState().retrieval.variables).toEqual([{ name: 'Neu', op: '=', value: 'x' }]);
    A.removeVariable('Neu');
    expect(useStore.getState().retrieval.variables).toEqual([]);
  });
});
