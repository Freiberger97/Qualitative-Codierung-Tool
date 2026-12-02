// Aufräumen der Texte: Sync-Programme (Nextcloud, Syncthing, Dropbox) übernehmen den
// Änderungszeitpunkt der Quelle und liefern Dateien in beliebiger Reihenfolge. War Ben einen Tag
// offline, kommt sein neuer Text mit „altem“ Zeitstempel an – vor seiner Projektdatei. Annas
// Abgleich darf ihn nicht löschen; die Schonfrist zählt ab dem ersten Sehen auf ihrem Gerät.
import { produce } from 'immer';
import { createSampleProject } from '../src/model/sample';
import { addDocument } from '../src/model/projectOps';
import { clearTextCache } from '../src/io/folderSync';
import { MemDir } from './memFolder';
import { person, rounds, sync, docNames } from './syncHelpers';

describe('Text kommt vor der Projektdatei an (Zeitstempel der Quelle)', () => {
  it('Annas Abgleich löscht Bens neuen Text nicht', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await rounds(dir, [anna, ben], 2);
    const benFile = Array.from(dir.files.keys()).find((n) => n.includes('.ben-'))!;
    const oldBenFile = dir.files.get(benFile)!;

    // Ben (offline seit gestern) legt ein Dokument an; sein Sync-Programm lädt Text und Projektdatei hoch
    ben.project = produce(ben.project, (d) => void addDocument(d, 'Interview D', 'Ein ganz neues Interview von Ben.'));
    await sync(dir, ben);
    const newBenFile = dir.files.get(benFile)!;
    // … auf Annas Rechner ist erst der Text angekommen (MemDir-Zeitstempel liegen weit zurück, wie ein
    // vom Sync-Programm übernommener Zeitstempel von gestern), die Projektdatei noch nicht
    dir.files.set(benFile, oldBenFile);
    anna.project = produce(anna.project, (d) => void (d.memo = 'Anna arbeitet weiter'));
    await sync(dir, anna);
    // jetzt kommt Bens Projektdatei an
    dir.files.set(benFile, { ...newBenFile, lastModified: newBenFile.lastModified + 1 });
    clearTextCache(); // anderer Rechner
    const r = await sync(dir, anna);
    expect.soft(r.unreadable).toEqual([]);
    expect.soft(docNames(anna.project)).toContain('Interview D');
  });

  it('ein Text ohne Verweis wird nach der Schonfrist (ab erstem Sehen) entfernt', async () => {
    const { folderSyncOnce, emptyFolderState, TEXT_DIR } = await import('../src/io/folderSync');
    const { MemBases } = await import('./memFolder');
    const dir = new MemDir();
    const start = createSampleProject();
    const who = { id: 'aaaa11', name: 'Anna' };
    let state = emptyFolderState(start.id);
    const bases = new MemBases();
    const t0 = Date.UTC(2027, 0, 1);
    let r = await folderSyncOnce(dir, start, who, state, bases, null, { now: t0 });
    state = r.state;
    const texts = () => [...(dir.dirs.get(TEXT_DIR)?.files.keys() ?? [])];
    const stray = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff.txt';
    dir.dirs.get(TEXT_DIR)!.files.set(stray, { content: 'alte Fassung', lastModified: 1 });
    // erstes Sehen: bleibt (Schonfrist)
    r = await folderSyncOnce(dir, start, who, state, bases, null, { now: t0 + 1000 });
    state = r.state;
    expect(texts()).toContain(stray);
    // 23 Stunden später: weiterhin
    r = await folderSyncOnce(dir, start, who, state, bases, null, { now: t0 + 23 * 3600_000 });
    state = r.state;
    expect(texts()).toContain(stray);
    // 25 Stunden nach dem ersten Sehen: entfernt; die Texte des Projekts bleiben
    r = await folderSyncOnce(dir, start, who, state, bases, null, { now: t0 + 25 * 3600_000 });
    expect(texts()).not.toContain(stray);
    expect(texts().length).toBe(Object.keys(start.documents).length);
  });
});
