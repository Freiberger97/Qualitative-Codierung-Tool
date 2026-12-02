// Zufallstest: drei Personen arbeiten gleichzeitig über einen gemeinsamen Ordner (Codes anlegen,
// umbenennen, löschen, codieren, Kommentare, Text bearbeiten, Dokument löschen, Variablen, Memo).
// Nach dem Ende der Arbeit und einigen Abgleichrunden müssen alle denselben Stand haben, und der
// Abgleich muss zur Ruhe kommen (keine weiteren Schreibvorgänge).
import { run } from './syncFuzz';

describe('Zufallstest Konvergenz (3 Personen, Ordner)', () => {
  afterEach(() => vi.useRealTimers());

  it('fortlaufende Uhr: alle erreichen denselben Stand, danach Ruhe', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T10:00:00Z'));
    const bad: string[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const res = await run(seed, { tick: () => vi.setSystemTime(Date.now() + 1000) });
      if (!res.same || res.writes) bad.push(`seed ${seed}: same=${res.same} writes=${res.writes}`);
    }
    expect(bad).toEqual([]);
  }, 180_000);

  it('stehende Uhr (gleiche Zeitpunkte): Entscheidung nach Inhalt, trotzdem derselbe Stand', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T10:00:00Z'));
    const bad: string[] = [];
    for (let seed = 41; seed <= 60; seed++) {
      const res = await run(seed);
      if (!res.same || res.writes) bad.push(`seed ${seed}: same=${res.same} writes=${res.writes}`);
    }
    expect(bad).toEqual([]);
  }, 180_000);
});
