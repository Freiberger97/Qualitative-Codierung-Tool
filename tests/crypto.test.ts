import { produce } from 'immer';
import {
  createEncryption,
  decryptEnvelope,
  DecryptError,
  deriveKeys,
  encryptText,
  isEnvelope,
  LockedError,
  parseEnvelope,
} from '../src/io/crypto';
import { clearKeyMemory, forgetKeys, rememberKeys, unlockWithPassword } from '../src/io/keystore';
import { openSealed, sealForProject } from '../src/io/secure';
import { clearTextCache, emptyFolderState, folderSyncOnce, ownFileName, scanFolderProjects, TEXT_DIR, type FolderSyncState, type Participant } from '../src/io/folderSync';
import { createRemote, parseRemote } from '../src/io/google/syncEngine';
import { mergeProjects } from '../src/model/merge';
import { createSampleProject } from '../src/model/sample';
import { addCode, sanitizeProject } from '../src/model/projectOps';
import type { Project } from '../src/model/types';
import { MemBases, MemDir } from './memFolder';

const FAST = 1000; // wenige PBKDF2-Runden für schnelle Tests

beforeEach(() => clearKeyMemory());

describe('Verschlüsselung: Grundlagen', () => {
  it('ver- und entschlüsselt; gleiches Passwort ergibt denselben Schlüssel', async () => {
    const { config, keys } = await createEncryption('ein langes Passwort', FAST);
    const text = 'Interview mit Frau M.: „Ich arbeite gern im Homeoffice.“ '.repeat(50);
    const sealed = await encryptText(keys, config.kdf, text);
    expect(isEnvelope(sealed)).toBe(true);
    expect(sealed).not.toContain('Homeoffice');
    expect(sealed.length).toBeLessThan(text.length); // komprimiert
    const env = parseEnvelope(sealed)!;
    expect(await decryptEnvelope(env, keys)).toBe(text);
    const again = await deriveKeys('ein langes Passwort', config.kdf);
    expect(again.keyId).toBe(config.keyId);
    expect(await decryptEnvelope(env, again)).toBe(text);
  });

  it('erkennt falsches Passwort, Manipulation und unvollständige Übertragung', async () => {
    const { config, keys } = await createEncryption('richtiges Passwort', FAST);
    expect(await unlockWithPassword('falsches Passwort', config.kdf, config.keyId)).toBeNull();
    expect((await unlockWithPassword('richtiges Passwort', config.kdf, config.keyId))!.keyId).toBe(config.keyId);

    const sealed = await encryptText(keys, config.kdf, 'geheim');
    const env = parseEnvelope(sealed)!;
    const other = await deriveKeys('anderes Passwort', config.kdf);
    await expect(decryptEnvelope(env, other)).rejects.toBeInstanceOf(DecryptError);
    const flipped = { ...env, data: env.data.slice(0, 4) + (env.data[4] === 'A' ? 'B' : 'A') + env.data.slice(5) };
    await expect(decryptEnvelope(flipped, keys)).rejects.toBeInstanceOf(DecryptError);
    expect(parseEnvelope(sealed.slice(0, sealed.length - 10))).toBeNull();
  });

  it('ohne hinterlegten Schlüssel: LockedError statt Klartext', async () => {
    const { config, keys } = await createEncryption('Passwort für Tests', FAST);
    const project: Project = { ...createSampleProject(), encryption: config };
    await expect(sealForProject(project, 'x')).rejects.toBeInstanceOf(LockedError);
    await rememberKeys(keys, false);
    const sealed = await sealForProject(project, '{"format":"qualicode-project"}');
    expect(await openSealed(sealed)).toBe('{"format":"qualicode-project"}');
    clearKeyMemory();
    await expect(openSealed(sealed)).rejects.toBeInstanceOf(LockedError);
    // unverschlüsselte Dateien bleiben unberührt
    expect(await openSealed('{"format":"qualicode-project"}')).toBe('{"format":"qualicode-project"}');
  });

  it('Einstellung wird beim Zusammenführen übernommen und beim Einlesen geprüft', async () => {
    const base = createSampleProject();
    const { config } = await createEncryption('Passwort für Tests', FAST);
    const remote = { ...base, encryption: config };
    expect(mergeProjects(base, base, remote).merged.encryption).toEqual(config);
    expect(mergeProjects(null, base, remote).merged.encryption).toEqual(config);
    const { config: newer } = await createEncryption('neues Passwort!!', FAST);
    const both = mergeProjects(base, { ...base, encryption: { ...config, since: '2020-01-01T00:00:00Z' } }, { ...base, encryption: newer });
    expect(both.merged.encryption?.keyId).toBe(newer.keyId);
    const broken = sanitizeProject({ ...structuredClone(base), encryption: { keyId: 'x' } as never });
    expect(broken.encryption).toBeUndefined();
  });
});

describe('Verschlüsselung im gemeinsamen Ordner', () => {
  interface Person {
    who: Participant;
    project: Project;
    state: FolderSyncState;
    bases: MemBases;
    lastWritten: Project | null;
  }
  const person = (name: string, id: string, p: Project): Person => ({ who: { id, name }, project: p, state: emptyFolderState(p.id), bases: new MemBases(), lastWritten: null });
  const sync = async (dir: MemDir, p: Person) => {
    const r = await folderSyncOnce(dir, p.project, p.who, p.state, p.bases, p.lastWritten);
    p.project = r.project;
    p.state = r.state;
    p.lastWritten = r.writeBlocked ? null : r.project;
    return r;
  };

  it('schreibt nur verschlüsselte Dateien; wer das Passwort nicht hat, liest nichts', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const anna = person('Anna', 'aaaa11', start);
    const ben = person('Ben', 'bbbb22', start);
    await sync(dir, anna);
    await sync(dir, ben);
    const texts = dir.dirs.get(TEXT_DIR)!;
    expect([...texts.files.keys()].every((n) => n.endsWith('.txt'))).toBe(true);

    // Anna schaltet die Verschlüsselung ein
    const { config, keys } = await createEncryption('gemeinsames Passwort', FAST);
    await rememberKeys(keys, false);
    anna.project = { ...anna.project, encryption: config };
    const ra = await sync(dir, anna);
    expect(ra.wrote).toBe(true);
    const annaFile = dir.files.get(ownFileName(start, anna.who))!.content;
    expect(isEnvelope(annaFile)).toBe(true);
    const docName = Object.values(start.documents)[0].name;
    expect(annaFile).not.toContain(docName);
    expect(annaFile).not.toContain('Arbeitsorganisation');
    const encFiles = [...texts.files.keys()].filter((n) => n.endsWith('.enc'));
    expect(encFiles).toHaveLength(Object.keys(start.documents).length);
    for (const n of encFiles) expect(isEnvelope(texts.files.get(n)!.content)).toBe(true);

    // Ben (anderer Rechner, kein Schlüssel): Annas Datei bleibt verschlossen
    clearKeyMemory();
    clearTextCache();
    anna.project = produce(anna.project, (d) => {
      addCode(d, { name: 'Vertraulicher Code' });
    });
    clearKeyMemory();
    const rb = await sync(dir, ben);
    expect(rb.locked.map((l) => l.keyId)).toEqual([config.keyId]);
    expect(Object.values(ben.project.codes).some((c) => c.name === 'Vertraulicher Code')).toBe(false);

    // Ben gibt das Passwort ein → übernimmt Annas Stand samt Verschlüsselung und schreibt verschlüsselt
    await rememberKeys((await unlockWithPassword('gemeinsames Passwort', config.kdf, config.keyId))!, false);
    await sync(dir, anna);
    const rb2 = await sync(dir, ben);
    expect(rb2.mergedFrom).toEqual(['Anna']);
    expect(ben.project.encryption?.keyId).toBe(config.keyId);
    expect(Object.values(ben.project.codes).some((c) => c.name === 'Vertraulicher Code')).toBe(true);
    expect(isEnvelope(dir.files.get(ownFileName(start, ben.who))!.content)).toBe(true);
    // keine unverschlüsselten Texte der eigenen Dokumente mehr im Ordner
    expect([...texts.files.keys()].filter((n) => n.endsWith('.txt'))).toEqual([]);
  });

  it('fehlt der Schlüssel, wird die eigene Datei nicht (unverschlüsselt) geschrieben', async () => {
    const dir = new MemDir();
    const { config, keys } = await createEncryption('gemeinsames Passwort', FAST);
    const p: Project = { ...createSampleProject(), encryption: config };
    const anna = person('Anna', 'aaaa11', p);
    await forgetKeys(keys.keyId);
    const r = await sync(dir, anna);
    expect(r.writeBlocked).toBe(true);
    expect(r.wrote).toBe(false);
    expect(dir.files.size).toBe(0);
    expect(dir.dirs.get(TEXT_DIR)?.files.size ?? 0).toBe(0);
  });

  it('Projekt aus dem Ordner öffnen: verschlüsselte Dateien werden als gesperrt gemeldet', async () => {
    const dir = new MemDir();
    const { config, keys } = await createEncryption('gemeinsames Passwort', FAST);
    await rememberKeys(keys, false);
    const anna = person('Anna', 'aaaa11', { ...createSampleProject(), encryption: config });
    await sync(dir, anna);
    clearKeyMemory();
    clearTextCache();
    const scan = await scanFolderProjects(dir);
    expect(scan.projects).toEqual([]);
    expect(scan.locked).toHaveLength(1);
    await rememberKeys(keys, false);
    const scan2 = await scanFolderProjects(dir);
    expect(scan2.projects).toHaveLength(1);
    expect(Object.values(scan2.projects[0].files[0].project.documents)[0].text.length).toBeGreaterThan(100);
  });
});

describe('Verschlüsselung in Google Drive', () => {
  it('lädt nur verschlüsselt hoch und liest mit Schlüssel', async () => {
    const files = new Map<string, string>();
    const api = {
      create: async (name: string, content: string) => {
        files.set('f1', content);
        return { id: 'f1', name, md5Checksum: 'x', version: '1' };
      },
    };
    const { config, keys } = await createEncryption('gemeinsames Passwort', FAST);
    await rememberKeys(keys, false);
    const p: Project = { ...createSampleProject(), encryption: config };
    await createRemote(api as never, p);
    const stored = files.get('f1')!;
    expect(isEnvelope(stored)).toBe(true);
    expect((await parseRemote(stored, 'lokal')).encryption?.keyId).toBe(config.keyId);
    clearKeyMemory();
    await expect(parseRemote(stored, 'lokal')).rejects.toBeInstanceOf(LockedError);
  });
});
