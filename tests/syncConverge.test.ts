import { produce } from 'immer';
import { sameContent } from '../src/model/merge';
import { createSampleProject } from '../src/model/sample';
import { MemDir } from './memFolder';
import { person, rounds } from './syncHelpers';

/** Nach gleichzeitigen Änderungen müssen alle denselben Stand erreichen – und der Abgleich muss zur Ruhe kommen. */
async function settle(change: (who: 'anna' | 'ben', d: ReturnType<typeof createSampleProject>) => void) {
  const dir = new MemDir();
  const start = createSampleProject();
  const anna = person('Anna', 'aaaa11', start);
  const ben = person('Ben', 'bbbb22', start);
  await rounds(dir, [anna, ben], 2);
  anna.project = produce(anna.project, (d) => change('anna', d));
  ben.project = produce(ben.project, (d) => change('ben', d));
  await rounds(dir, [anna, ben], 4);
  dir.writes = [];
  await rounds(dir, [anna, ben], 2);
  return { anna: anna.project, ben: ben.project, writes: dir.writes.length };
}

describe('Gleichzeitige Änderungen führen bei allen zum selben Stand', () => {
  it('beide legen eine Dokumentvariable an', async () => {
    const r = await settle((who, d) => void d.variableNames.push(who === 'anna' ? 'Alter' : 'Branche'));
    expect(r.anna.variableNames).toEqual(r.ben.variableNames);
    expect(r.anna.variableNames).toEqual(expect.arrayContaining(['Alter', 'Branche']));
    expect(r.writes).toBe(0);
  });

  it('beide benennen das Projekt um und ändern das Memo', async () => {
    const r = await settle((who, d) => {
      d.name = who === 'anna' ? 'Studie A' : 'Studie B';
      d.memo = `Memo von ${who}`;
    });
    expect(r.anna.name).toBe(r.ben.name);
    expect(r.anna.memo).toBe(r.ben.memo);
    expect(sameContent(r.anna, r.ben)).toBe(true);
    expect(r.writes).toBe(0);
  });

  it('beide sperren das Kategoriensystem', async () => {
    const r = await settle((who, d) => void (d.codebookLock = { by: who, byName: who, since: who === 'anna' ? '2030-01-01T10:00:00.000Z' : '2030-01-01T10:00:05.000Z' }));
    expect(r.anna.codebookLock).toEqual(r.ben.codebookLock);
    expect(r.anna.codebookLock?.by).toBe('anna'); // wer zuerst gesperrt hat
    expect(r.writes).toBe(0);
  });

  it('beide ändern Name und Farbe desselben Codes und denselben Kommentar', async () => {
    const r = await settle((who, d) => {
      const c = Object.values(d.codes)[0];
      c.name = `Name von ${who}`;
      const s = Object.values(d.segments)[0];
      s.comment = `Kommentar von ${who}`;
    });
    expect(sameContent(r.anna, r.ben)).toBe(true);
    expect(r.writes).toBe(0);
  });
});
