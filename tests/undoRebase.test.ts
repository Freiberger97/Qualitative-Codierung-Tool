import 'fake-indexeddb/auto';
import { produce } from 'immer';
import { useStore, openProject, update, undo, redo, applyExternalProject, updateSetting } from '../src/store/store';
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

describe('Einstellungen außerhalb des Rückgängig-Verlaufs', () => {
  it('Strg+Z schaltet die Verschlüsselung nicht versehentlich aus', () => {
    openProject(createSampleProject());
    update('Code', (p) => {
      addCode(p, { name: 'vorher' });
    });
    const enc = { kdf: { name: 'PBKDF2' as const, hash: 'SHA-256' as const, iterations: 1000, salt: 'AAAA' }, keyId: 'abc', since: '2026-01-01T00:00:00Z' };
    updateSetting((d) => {
      d.encryption = enc;
    });
    update('Code', (p) => {
      addCode(p, { name: 'nachher' });
    });
    undo();
    undo();
    expect(useStore.getState().project!.encryption).toEqual(enc);
    expect(names()).not.toContain('vorher');
    redo();
    redo();
    expect(useStore.getState().project!.encryption).toEqual(enc);
    expect(names()).toEqual(expect.arrayContaining(['vorher', 'nachher']));
  });
});
