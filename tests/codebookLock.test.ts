import 'fake-indexeddb/auto';
import { useStore, openProject, update, updateSetting } from '../src/store/store';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';
import { addSegment } from '../src/model/segments';
import { codebookChanged } from '../src/model/codebookLock';
import { getCoderIdentity } from '../src/io/participant';

describe('Gesperrtes Kategoriensystem', () => {
  const codeCount = () => Object.keys(useStore.getState().project!.codes).length;

  it('erkennt Änderungen am Kategoriensystem, aber nicht an Memos', () => {
    const p = createSampleProject();
    const id = Object.keys(p.codes)[0];
    const memo = { ...p.codes, [id]: { ...p.codes[id], memo: 'neu', updatedAt: 'x' } };
    expect(codebookChanged(p.codes, memo)).toBe(false);
    expect(codebookChanged(p.codes, { ...p.codes, [id]: { ...p.codes[id], description: 'anders' } })).toBe(true);
    const { [id]: _gone, ...rest } = p.codes;
    expect(codebookChanged(p.codes, rest)).toBe(true);
  });

  it('andere Personen können codieren, aber keine Codes ändern; die sperrende Person schon', () => {
    openProject(createSampleProject());
    updateSetting((p) => {
      p.codebookLock = { by: 'jemand-anderes', byName: 'Projektleitung', since: '2026-01-01T00:00:00Z' };
    });
    const before = codeCount();
    expect(update('Code', (p) => void addCode(p, { name: 'Neu' }))).toBe(false);
    expect(codeCount()).toBe(before);
    expect(useStore.getState().toasts.at(-1)?.text).toContain('gesperrt');
    // Codieren geht
    const p0 = useStore.getState().project!;
    const doc = Object.values(p0.documents)[0];
    const code = Object.values(p0.codes)[0];
    expect(update('codieren', (p) => void addSegment(p.segments, doc.id, code.id, 0, 5))).toBe(true);
    // Memo geht
    expect(update('Memo', (p) => void (p.codes[code.id].memo = 'Notiz'))).toBe(true);
    // eigene Sperre
    updateSetting((p) => {
      p.codebookLock = { by: getCoderIdentity().id, byName: 'Ich', since: '2026-01-01T00:00:00Z' };
    });
    expect(update('Code', (p) => void addCode(p, { name: 'Neu' }))).toBe(true);
    expect(codeCount()).toBe(before + 1);
  });
});
