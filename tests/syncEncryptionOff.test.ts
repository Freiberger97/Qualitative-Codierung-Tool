import 'fake-indexeddb/auto';
import { createEncryption, isEnvelope } from '../src/io/crypto';
import { clearKeyMemory, rememberKeys } from '../src/io/keystore';
import { clearTextCache, ownFileName, serializeFolderFile, TEXT_DIR } from '../src/io/folderSync';
import { createSampleProject } from '../src/model/sample';
import { useStore, openProject, updateSetting } from '../src/store/store';
import { runBackup, restoreBackup } from '../src/store/backupService';
import type { Project } from '../src/model/types';
import { MemDir } from './memFolder';
import { person, rounds, sync } from './syncHelpers';

const plainTexts = (dir: MemDir) => [...(dir.dirs.get(TEXT_DIR)?.files.keys() ?? [])].filter((n) => n.endsWith('.txt'));
const fileOf = (dir: MemDir, start: Project, p: { who: { id: string; name: string } }) => dir.files.get(ownFileName(start, p.who))!.content;

beforeEach(() => {
  clearKeyMemory();
  clearTextCache();
});

describe('Verschlüsselung lässt sich nicht ohne Passwort abschalten', () => {
  it('Sicherung von vor dem Einschalten wiederherstellen: das Projekt bleibt verschlüsselt', async () => {
    const dir = new MemDir();
    const start = { ...createSampleProject(), id: 'p-enc-restore' };
    openProject(start);
    const info = (await runBackup('manual', true))!; // Sicherungspunkt vor dem Einschalten
    const { config, keys } = await createEncryption('gemeinsames Passwort', 1000);
    await rememberKeys(keys, false);
    updateSetting((d) => {
      d.encryption = config; // wie EncryptionDialog.setProjectEncryption
    });
    const anna = person('Anna', 'aaaa11', useStore.getState().project!);
    const ben = person('Ben', 'bbbb22', useStore.getState().project!);
    await rounds(dir, [anna, ben], 2);
    expect(isEnvelope(fileOf(dir, start, anna)) && isEnvelope(fileOf(dir, start, ben))).toBe(true);

    await new Promise((r) => setTimeout(r, 5));
    await restoreBackup(info.key);
    anna.project = useStore.getState().project!;
    await sync(dir, anna);
    await sync(dir, ben);
    expect(anna.project.encryption).toBeDefined();
    expect(isEnvelope(fileOf(dir, start, ben))).toBe(true);
  });

  it('alte unverschlüsselte Fassung einer Personendatei im Ordner wird nicht übernommen', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await rounds(dir, [anna, ben], 2);
    const { config, keys } = await createEncryption('gemeinsames Passwort', 1000);
    await rememberKeys(keys, false);
    anna.project = { ...anna.project, encryption: config };
    await rounds(dir, [anna, ben], 2);
    expect(ben.project.encryption?.keyId).toBe(config.keyId);
    // Wer in den Ordner schreiben kann (Server-Admin, Versionsverlauf, Konfliktkopie), legt Bens Fassung
    // von VOR dem Einschalten zurück – sie lag damals offen im Ordner, ein Passwort ist nicht nötig.
    dir.files.set(ownFileName(start, ben.who), { content: serializeFolderFile(start, ben.who), lastModified: 9_999_999 });
    const r = await sync(dir, anna);
    expect(anna.project.encryption).toBeDefined();
    expect(r.plaintextIgnored).toEqual(['Ben']);
    expect(isEnvelope(fileOf(dir, start, anna))).toBe(true);
    expect(plainTexts(dir)).toEqual([]);
  });
});
