import 'fake-indexeddb/auto';
import { produce } from 'immer';
import { useStore, openProject, update, undo, redo, applyExternalProject } from '../src/store/store';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';

const names = () => Object.values(useStore.getState().project!.codes).map((c) => c.name);

describe('Rückgängig nach Übernahme fremder Änderungen', () => {
  it('nimmt nur eigene Schritte zurück, die Arbeit anderer bleibt erhalten', () => {
    openProject(createSampleProject());
    update('eigener Code', (p) => {
      addCode(p, { name: 'Eigener Code' });
    });
    const before = useStore.getState().project!;
    // Synchronisation bringt einen Code einer anderen Person
    const remote = produce(before, (p) => {
      addCode(p, { name: 'Code von Ben' });
    });
    applyExternalProject(remote, before);
    expect(names()).toEqual(expect.arrayContaining(['Eigener Code', 'Code von Ben']));
    expect(useStore.getState().past).toHaveLength(1);

    undo();
    expect(names()).toContain('Code von Ben');
    expect(names()).not.toContain('Eigener Code');
    redo();
    expect(names()).toEqual(expect.arrayContaining(['Eigener Code', 'Code von Ben']));
  });

  it('ohne passenden Ausgangsstand wird der Verlauf sicherheitshalber geleert', () => {
    openProject(createSampleProject());
    update('x', (p) => {
      addCode(p, { name: 'X' });
    });
    const p = useStore.getState().project!;
    applyExternalProject(produce(p, (d) => void addCode(d, { name: 'Y' })));
    expect(useStore.getState().past).toHaveLength(0);
  });
});
