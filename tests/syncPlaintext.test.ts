import { produce } from 'immer';
import { createEncryption, isEnvelope } from '../src/io/crypto';
import { clearKeyMemory, rememberKeys } from '../src/io/keystore';
import { clearTextCache, ownFileName, TEXT_DIR } from '../src/io/folderSync';
import { createSampleProject } from '../src/model/sample';
import { addCode, deleteDocument } from '../src/model/projectOps';
import { MemDir } from './memFolder';
import { person, rounds, sync } from './syncHelpers';

const plainTexts = (dir: MemDir) => [...(dir.dirs.get(TEXT_DIR)?.files.entries() ?? [])].filter(([n]) => n.endsWith('.txt')).map(([, f]) => f.content.slice(0, 40));

beforeEach(() => {
  clearKeyMemory();
  clearTextCache();
});

describe('Kein Klartext im Ordner nach dem Einschalten der Verschlüsselung', () => {
  it('frühere Textfassungen und Texte gelöschter Dokumente werden entfernt', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    await sync(dir, anna);
    const [docA, docB] = Object.values(start.documents);
    // Anna pseudonymisiert Dokument A und löscht Dokument B; erst danach schaltet sie die Verschlüsselung ein
    anna.project = produce(anna.project, (d) => {
      d.documents[docA.id].text = d.documents[docA.id].text.replace(/Projektmanagerin/g, '[Beruf]');
      deleteDocument(d, docB.id);
    });
    await sync(dir, anna);
    const { config, keys } = await createEncryption('gemeinsames Passwort', 1000);
    await rememberKeys(keys, false);
    anna.project = { ...anna.project, encryption: config };
    await sync(dir, anna);
    expect(isEnvelope(dir.files.get(ownFileName(start, anna.who))!.content)).toBe(true);
    expect(plainTexts(dir)).toEqual([]);
  });

  it('Ben (Passwort noch nicht eingegeben) schreibt nach Annas Einschalten nichts mehr im Klartext', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await rounds(dir, [anna, ben], 2);
    const { config, keys } = await createEncryption('gemeinsames Passwort', 1000);
    await rememberKeys(keys, false);
    anna.project = { ...anna.project, encryption: config };
    await sync(dir, anna);
    expect(plainTexts(dir)).toEqual([]); // Anna hat die Klartext-Texte entfernt
    clearKeyMemory(); // Bens Rechner
    clearTextCache();
    ben.project = produce(ben.project, (d) => void addCode(d, { name: 'Vertrauliche Notiz von Ben' }));
    const r = await sync(dir, ben); // Hintergrund-Abgleich (kein Dialog)
    const benFile = dir.files.get(ownFileName(start, ben.who))!.content;
    expect(r.writeBlocked).toBe(true);
    expect(benFile).not.toContain('Vertrauliche Notiz von Ben');
    expect(plainTexts(dir)).toEqual([]);
  });

  it('auch wenn Anna das Projekt gleichzeitig umbenennt (anderer Dateiname)', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await rounds(dir, [anna, ben], 2);
    const { config, keys } = await createEncryption('gemeinsames Passwort', 1000);
    await rememberKeys(keys, false);
    anna.project = { ...anna.project, name: 'Ganz anderer Name', encryption: config };
    await sync(dir, anna);
    clearKeyMemory();
    clearTextCache();
    ben.project = produce(ben.project, (d) => void addCode(d, { name: 'Vertrauliche Notiz von Ben' }));
    const r = await sync(dir, ben);
    expect(r.writeBlocked).toBe(true);
    expect(dir.files.get(ownFileName(start, ben.who))!.content).not.toContain('Vertrauliche Notiz von Ben');
  });
});
