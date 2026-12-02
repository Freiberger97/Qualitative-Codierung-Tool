import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { useStore, openProject, replaceProject, applyExternalProject, undo, redo, updateSetting } from '../src/store/store';
import { createSampleProject } from '../src/model/sample';
import * as A from '../src/store/actions';
import { produce } from 'immer';

const LOCK = { by: 'projektleitung', byName: 'Projektleitung', since: '2026-01-01T00:00:00Z' };
const codeNames = () => Object.values(useStore.getState().project!.codes).map((c) => c.name).sort();

describe('Kategoriensystem-Sperre lässt sich nicht umgehen', () => {
  it('Rückgängig nimmt keine Code-Änderung zurück, nachdem die Sperre einer anderen Person eingetroffen ist', () => {
    openProject(createSampleProject());
    // vor der Sperre: eigener neuer Code (erlaubt)
    A.createCode({ name: 'Mein Code', edit: false });
    expect(codeNames()).toContain('Mein Code');
    // Projektleitung sperrt auf ihrem Rechner; der Abgleich bringt die Sperre herein
    const base = useStore.getState().project!;
    const remote = produce(base, (d) => {
      d.codebookLock = LOCK;
    });
    applyExternalProject(remote, base);
    expect(useStore.getState().project!.codebookLock?.by).toBe('projektleitung');
    const before = codeNames();
    // Strg+Z (z. B. um eine Codierung zurückzunehmen) – darf das gesperrte Kategoriensystem nicht ändern
    undo();
    expect(codeNames()).toEqual(before);
  });

  it('Wiederherstellen einer älteren Sicherung hebt die Sperre nicht stillschweigend auf', () => {
    const p = createSampleProject();
    openProject(p);
    const backup = useStore.getState().project!; // Sicherung von vor der Sperre
    updateSetting((d) => {
      d.codebookLock = LOCK;
    });
    replaceProject('Sicherung wiederhergestellt', backup);
    expect(useStore.getState().project!.codebookLock?.by).toBe('projektleitung');
  });

  it('Wiederholen (Strg+Y) einer Code-Änderung respektiert die Sperre', () => {
    openProject(createSampleProject());
    A.createCode({ name: 'Mein Code', edit: false });
    undo();
    expect(codeNames()).not.toContain('Mein Code');
    const base = useStore.getState().project!;
    applyExternalProject(
      produce(base, (d) => {
        d.codebookLock = LOCK;
      }),
      base,
    );
    const before = codeNames();
    redo();
    expect(codeNames()).toEqual(before);
  });
});
