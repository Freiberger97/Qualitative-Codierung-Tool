import 'fake-indexeddb/auto';
import { getStoredHandle, storeHandle, handleReadBlocked } from '../src/io/fileBackup';

describe('Schutz vor Absturzschleifen beim Lesen gespeicherter Zugriffe', () => {
  it('gleichzeitiges Lesen im selben Seitenaufruf ist kein Absturz', async () => {
    await storeHandle('dir:p1', { name: 'Ordner' });
    await storeHandle('p1', { name: 'datei.qcproj' });
    const [a, b, c] = await Promise.all([getStoredHandle('dir:p1'), getStoredHandle('p1'), getStoredHandle('dir:p1')]);
    expect(a).toEqual({ name: 'Ordner' });
    expect(b).toEqual({ name: 'datei.qcproj' });
    expect(c).toEqual({ name: 'Ordner' });
    expect(handleReadBlocked('dir:p1')).toBe(false);
  });

  it('eine liegengebliebene Markierung eines früheren Aufrufs verwirft nur diesen Eintrag', async () => {
    await storeHandle('dir:p2', { name: 'Ordner 2' });
    await storeHandle('p2', { name: 'andere Datei' });
    localStorage.setItem('qualicode:handleRead:dir:p2', JSON.stringify({ session: 'frueher', t: Date.now() - 60_000 }));
    await expect(getStoredHandle('dir:p2')).rejects.toThrow(/erneut wählen/);
    // danach ist der Eintrag entfernt und die Sperre aufgehoben
    expect(await getStoredHandle('dir:p2')).toBeNull();
    // andere Einträge sind nicht betroffen
    expect(await getStoredHandle('p2')).toEqual({ name: 'andere Datei' });
  });

  it('frische Markierung eines anderen Tabs blockiert nicht', async () => {
    await storeHandle('dir:p3', { name: 'Ordner 3' });
    localStorage.setItem('qualicode:handleRead:dir:p3', JSON.stringify({ session: 'anderer-tab', t: Date.now() }));
    expect(await getStoredHandle('dir:p3')).toEqual({ name: 'Ordner 3' });
  });
});
