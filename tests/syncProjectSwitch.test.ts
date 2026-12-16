// Projektwechsel, während ein Ordnerabgleich läuft: Der noch laufende Abgleich von A darf seinen
// Stand nicht als „zuletzt geschrieben“ für B hinterlassen – sonst gälte im nächsten Abgleich von B
// jedes Objekt von A als gelöscht, und diese Löschmarken verdrängten B's echte.
import 'fake-indexeddb/auto';
import { MemDir } from './memFolder';
import { scanFolderProjects } from '../src/io/folderSync';
import { linkFolder, startFolderService, syncFolderNow } from '../src/store/folderService';
import { useStore, openProject, update } from '../src/store/store';
import { saveProject, loadProject } from '../src/io/persistence';
import { setParticipantName } from '../src/io/participant';
import { createSampleProject } from '../src/model/sample';
import { addCode, addDocument } from '../src/model/projectOps';
import { makeSegment } from '../src/model/segments';
import { person, sync } from './syncHelpers';
import { produce } from 'immer';

vi.mock('../src/components/security/unlock', () => ({ unlockDialog: async () => false }));
// gespeicherter Ordnerzugriff: im Speicher (der Ordner im Speicher lässt sich nicht in IndexedDB ablegen)
const handles = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../src/io/fileBackup', async (orig) => ({
  ...(await orig<typeof import('../src/io/fileBackup')>()),
  storeHandle: async (k: string, v: unknown) => void handles.set(k, v),
  getStoredHandle: async (k: string) => handles.get(k) ?? null,
  removeStoredHandle: async (k: string) => void handles.delete(k),
}));
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe('Projektwechsel während des Ordnerabgleichs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('B erhält keine Löschmarken für die Objekte von A und behält seine eigenen', async () => {
    const dir = new MemDir();
    vi.stubGlobal('showDirectoryPicker', async () => dir);
    setParticipantName('Uta');
    const stop = startFolderService();

    // Projekt B: verbunden, eine Codierung gelöscht (echte Löschmarke)
    const b0 = { ...createSampleProject(), id: 'proj-b', name: 'Projekt B' };
    await saveProject(b0);
    openProject(b0);
    await tick();
    expect(await linkFolder()).toBe(true);
    const gone = Object.keys(b0.segments)[0];
    update('Codierung entfernen', (d) => void delete d.segments[gone]);
    expect(useStore.getState().project!.deleted?.[`s:${gone}`]).toBeDefined();
    await syncFolderNow(false);
    await saveProject(useStore.getState().project!);

    // Projekt A: groß (über 4000 Codierungen), im selben Ordner, Ben arbeitet mit
    const a0 = produce({ ...createSampleProject(), id: 'proj-a', name: 'Projekt A' }, (d) => {
      const doc = addDocument(d, 'Langes Interview', 'ab'.repeat(5000));
      const code = Object.values(d.codes)[0].id;
      for (let i = 0; i < 4100; i++) {
        const s = makeSegment(doc.id, code, 2 * i, 2 * i + 1);
        d.segments[s.id] = s;
      }
    });
    await saveProject(a0);
    openProject(a0);
    await tick();
    expect(await linkFolder()).toBe(true);
    const ben = person('Ben', 'ben111', a0);
    await sync(dir, ben);
    await syncFolderNow(false);
    ben.project = produce(ben.project, (d) => void addCode(d, { name: 'Neu von Ben' }));
    await sync(dir, ben);

    // Abgleich von A läuft (Bens Datei wird gerade gelesen) – Uta wechselt zu Projekt B
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held = false;
    dir.setHook(async (op, path) => {
      if (op === 'read' && path.includes('.ben-') && !held) {
        held = true;
        await gate;
      }
    });
    const running = syncFolderNow(false);
    await tick();
    expect(held).toBe(true);
    openProject((await loadProject('proj-b'))!);
    await tick();
    release();
    await running;
    dir.setHook(null);
    await tick(100);

    update('Memo', (d) => void (d.memo = 'weiter an B'));
    await syncFolderNow(false);
    stop();

    const scan = await scanFolderProjects(dir);
    const fileB = scan.projects.find((p) => p.projectId === 'proj-b')!.files[0].project;
    const marks = Object.keys(fileB.deleted ?? {});
    const foreign = marks.filter((k) => k.slice(2) in a0.segments || k.slice(2) in a0.codes || k.slice(2) in a0.documents);
    expect.soft(foreign.length).toBe(0);
    expect.soft(marks).toContain(`s:${gone}`);
  }, 60_000);
});
