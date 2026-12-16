import 'fake-indexeddb/auto';
import { produce } from 'immer';
import { MemDir } from './memFolder';
import { clearTextCache } from '../src/io/folderSync';
import { createEncryption, type Keys } from '../src/io/crypto';
import { clearKeyMemory, rememberKeys } from '../src/io/keystore';

const h = vi.hoisted(() => ({ keys: null as unknown, handles: new Map<string, unknown>() }));
// gespeicherter Ordnerzugriff: im Speicher (der Ordner im Speicher lässt sich nicht in IndexedDB ablegen)
vi.mock('../src/io/fileBackup', async (orig) => ({
  ...(await orig<typeof import('../src/io/fileBackup')>()),
  storeHandle: async (k: string, v: unknown) => void h.handles.set(k, v),
  getStoredHandle: async (k: string) => h.handles.get(k) ?? null,
  removeStoredHandle: async (k: string) => void h.handles.delete(k),
}));
// Passwortdialog: die Nutzerin gibt das richtige Passwort ein
vi.mock('../src/components/security/unlock', async () => {
  const ks = await import('../src/io/keystore');
  return {
    unlockDialog: async () => {
      await ks.rememberKeys(h.keys as Keys, false);
      return true;
    },
  };
});

import { linkFolder, startFolderService, syncFolderNow, useFolder } from '../src/store/folderService';
import { useStore, openProject, closeProject } from '../src/store/store';
import { saveProject, loadProject } from '../src/io/persistence';
import { setParticipantName } from '../src/io/participant';
import { createSampleProject } from '../src/model/sample';
import { addCode } from '../src/model/projectOps';
import { codeNames, person, sync, type Person } from './syncHelpers';

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

/** Uta: echter folderService mit einem (im Speicher nachgebildeten) Ordner. Die anderen: folderSyncOnce direkt. */
async function setup(...others: string[]) {
  const dir = new MemDir();
  vi.stubGlobal('showDirectoryPicker', async () => dir);
  setParticipantName('Uta');
  const start = { ...createSampleProject(), id: `p-${Math.random().toString(36).slice(2)}` };
  await saveProject(start);
  openProject(start);
  expect(await linkFolder()).toBe(true);
  const peers = others.map((n, i) => person(n, `${n.toLowerCase()}${i}${i}${i}`, start));
  for (const p of peers) await sync(dir, p);
  await syncFolderNow(false);
  for (const p of peers) await sync(dir, p);
  expect(useFolder.getState().status).toBe('idle');
  return { start, dir, peers };
}
const work = async (dir: MemDir, p: Person, name: string) => {
  p.project = produce(p.project, (d) => void addCode(d, { name }));
  await sync(dir, p);
};

describe('Ordner: Ausgangsstände werden erst fortgeschrieben, wenn der zusammengeführte Stand gespeichert ist', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ein fehlgeschlagener Schreibvorgang (Datei gesperrt): Bens Änderung kommt beim nächsten Abgleich an', async () => {
    const { dir, peers } = await setup('Ben');
    await work(dir, peers[0], 'Arbeit von Ben');
    let failed = 0;
    dir.setHook(async (op, path) => {
      if (op === 'write' && path.includes('.uta-') && !failed++) throw new DOMException('Die Datei ist gesperrt', 'NoModificationAllowedError');
    });
    await syncFolderNow(false);
    expect(useFolder.getState().status).toBe('error');
    for (let i = 0; i < 3; i++) await syncFolderNow(false); // danach fehlerfrei
    expect(useFolder.getState().status).toBe('idle');
    expect(codeNames(useStore.getState().project!)).toContain('Arbeit von Ben');
  });

  it('Projekt während des Abgleichs geschlossen: Bens Arbeit bleibt bei allen erhalten', async () => {
    const { start, dir, peers } = await setup('Ben');
    const ben = peers[0];
    const stop = startFolderService();
    await tick(100);
    await syncFolderNow(false); // eingeschwungen
    await work(dir, ben, 'Arbeit von Ben');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held = false;
    dir.setHook(async (op, path) => {
      if (op === 'read' && path.includes('.ben-') && !held) {
        held = true;
        await gate; // Bens Datei wird gerade gelesen …
      }
    });
    const running = syncFolderNow(false);
    await tick();
    expect(held).toBe(true);
    closeProject(); // … Uta schließt das Projekt
    release();
    await running;
    dir.setHook(null);
    await sync(dir, ben); // Ben liest Utas Datei (enthält seine Arbeit)
    openProject((await loadProject(start.id))!); // Uta öffnet wieder (Stand aus IndexedDB)
    await tick(100);
    await syncFolderNow(false);
    const r = await sync(dir, ben);
    stop();
    expect(r.conflicts).toEqual([]);
    expect(codeNames(ben.project)).toContain('Arbeit von Ben');
  });

  it('Abgleich mit Passwortabfrage (Passwort geändert): Doras Arbeit und das neue Passwort kommen an', async () => {
    const { dir, peers } = await setup('Anna', 'Dora');
    const [anna, dora] = peers;
    // alle arbeiten bereits verschlüsselt (altes Passwort)
    const old = await createEncryption('altes Passwort', 1000);
    await rememberKeys(old.keys, false);
    anna.project = { ...anna.project, encryption: old.config };
    await sync(dir, anna);
    await sync(dir, dora);
    await syncFolderNow(false);
    expect(useStore.getState().project!.encryption?.keyId).toBe(old.config.keyId);
    // Anna ändert das Passwort
    const neu = await createEncryption('neues Passwort', 1000);
    await rememberKeys(neu.keys, false);
    anna.project = { ...anna.project, encryption: neu.config };
    await sync(dir, anna);
    clearKeyMemory(); // die anderen Rechner kennen nur das alte Passwort
    clearTextCache();
    await rememberKeys(old.keys, false);
    h.keys = neu.keys;
    await work(dir, dora, 'Arbeit von Dora');
    await syncFolderNow(true); // „Jetzt abgleichen“: Doras Datei lesbar, Annas Datei verlangt das neue Passwort
    for (let i = 0; i < 3; i++) await syncFolderNow(false);
    const p = useStore.getState().project!;
    expect(p.encryption?.keyId).toBe(neu.config.keyId);
    expect(codeNames(p)).toContain('Arbeit von Dora');
  });
});
