// Projektwechsel, während ein Abgleich des vorigen Projekts noch läuft: Die Sperre des vorigen
// Projekts muss bestehen bleiben, bis der Abgleich fertig (und gespeichert) ist. Sonst könnte ein
// anderer Tab das Projekt schon laden und später mit einem älteren Stand überschreiben.
import 'fake-indexeddb/auto';
import { FakeLocks } from './fakeLocks';
import { setLockManager } from '../src/io/projectLock';
import { startTabGuard } from '../src/store/tabGuard';
import { useStore, openProject } from '../src/store/store';
import { createSampleProject } from '../src/model/sample';

let finishSync: (() => void) | null = null;
let syncRunning: Promise<void> | null = null;
vi.mock('../src/store/folderService', async (orig) => ({
  ...(await orig<typeof import('../src/store/folderService')>()),
  folderSyncIdle: () => syncRunning ?? Promise.resolve(),
}));
vi.mock('../src/components/security/unlock', () => ({ unlockDialog: async () => false }));

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const lockOf = (id: string) => `qualicode:project:${id}`;

describe('Sperre beim Projektwechsel', () => {
  afterEach(() => setLockManager(undefined));

  it('gibt das vorige Projekt erst frei, wenn dessen Abgleich fertig ist', async () => {
    setLockManager(new FakeLocks());
    const a = { ...createSampleProject(), id: 'guard-a', name: 'A' };
    const b = { ...createSampleProject(), id: 'guard-b', name: 'B' };
    openProject(a);
    const stop = startTabGuard();
    await tick();
    expect(FakeLocks.held.has(lockOf('guard-a'))).toBe(true);

    // ein Ordnerabgleich von A läuft noch, als B geöffnet wird
    syncRunning = new Promise<void>((r) => (finishSync = r));
    openProject(b);
    await tick();
    expect(useStore.getState().project?.id).toBe('guard-b');
    expect(FakeLocks.held.has(lockOf('guard-b'))).toBe(true);
    expect(FakeLocks.held.has(lockOf('guard-a'))).toBe(true); // noch nicht frei

    finishSync!();
    syncRunning = null;
    await tick();
    expect(FakeLocks.held.has(lockOf('guard-a'))).toBe(false);
    expect(FakeLocks.held.has(lockOf('guard-b'))).toBe(true);

    stop();
    await tick();
    expect(FakeLocks.held.has(lockOf('guard-b'))).toBe(false);
  });
});
