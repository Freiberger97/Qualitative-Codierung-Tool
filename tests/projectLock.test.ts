import { claimProject, holdsProject, markClosing, openElsewhere, releaseProject, setLockManager, whenClaimed } from '../src/io/projectLock';

/** Sperrverwaltung im Speicher – wie navigator.locks, von mehreren „Tabs“ geteilt */
class FakeLocks {
  static held = new Map<string, () => void>();
  static waiting = new Map<string, (() => void)[]>();
  async request(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => Promise<void> | void) {
    if (FakeLocks.held.has(name)) {
      if (options.ifAvailable) return cb(null);
      await new Promise<void>((resolve, reject) => {
        const q = FakeLocks.waiting.get(name) ?? [];
        q.push(resolve);
        FakeLocks.waiting.set(name, q);
        options.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    let free!: () => void;
    const released = new Promise<void>((r) => (free = r));
    FakeLocks.held.set(name, free);
    try {
      await cb({ name });
    } finally {
      FakeLocks.held.delete(name);
      FakeLocks.waiting.get(name)?.shift()?.();
    }
    void released;
  }
  async query() {
    return { held: [...FakeLocks.held.keys()].map((name) => ({ name })) };
  }
}

describe('Ein Projekt ist nur in einem Tab geöffnet', () => {
  afterEach(() => setLockManager(undefined));

  it('ohne Web Locks gibt es keine Prüfung', async () => {
    setLockManager(null);
    expect(holdsProject('p1')).toBe(true);
    expect(await claimProject('p1')).toBe(true);
    expect(await openElsewhere('p1')).toBe(false);
  });

  it('zweiter Tab bekommt das Projekt nicht; nach der Freigabe schon', async () => {
    // „Tab 1“ hält die Sperre direkt über die gemeinsame Verwaltung
    let freeTab1!: () => void;
    void new FakeLocks().request('qualicode:project:p1', {}, () => new Promise<void>((r) => (freeTab1 = r)));
    await Promise.resolve();

    setLockManager(new FakeLocks()); // „Tab 2“
    expect(await openElsewhere('p1')).toBe(true);
    expect(holdsProject('p1')).toBe(false);
    expect(await claimProject('p1')).toBe(false);
    expect(await whenClaimed('p1')).toBe(false);

    // Übernahme: Tab 2 wartet, Tab 1 gibt frei
    const taking = claimProject('p1', 2000);
    expect(await Promise.race([taking, new Promise((r) => setTimeout(() => r('wartet'), 20))])).toBe('wartet');
    freeTab1();
    expect(await taking).toBe(true);
    expect(holdsProject('p1')).toBe(true);
    expect(await openElsewhere('p1')).toBe(false); // hier offen, nicht „woanders“

    // Wechsel zu einem anderen Projekt gibt das erste frei
    expect(await claimProject('p2')).toBe(true);
    expect(holdsProject('p1')).toBe(false);
    releaseProject();
    await new Promise((r) => setTimeout(r, 0));
    expect(FakeLocks.held.size).toBe(0);
  });

  it('gibt der andere Tab nicht frei, endet das Warten', async () => {
    void new FakeLocks().request('qualicode:project:p3', {}, () => new Promise<void>(() => undefined));
    await Promise.resolve();
    setLockManager(new FakeLocks());
    expect(await claimProject('p3', 30)).toBe(false);
  });

  it('wird das Projekt geschlossen, bevor die Sperre gewährt ist, wird sie gleich wieder freigegeben', async () => {
    let freeOther!: () => void;
    void new FakeLocks().request('qualicode:project:p4', {}, () => new Promise<void>((r) => (freeOther = r)));
    await Promise.resolve();
    setLockManager(new FakeLocks());
    const pending = claimProject('p4', 2000);
    releaseProject(); // Projekt geschlossen, bevor die Sperre kam
    freeOther();
    expect(await pending).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(FakeLocks.held.has('qualicode:project:p4')).toBe(false);
  });

  it('während des Schließens beginnen keine neuen Abgleiche', async () => {
    setLockManager(new FakeLocks());
    expect(await claimProject('p5')).toBe(true);
    expect(await whenClaimed('p5')).toBe(true);
    markClosing('p5');
    expect(await whenClaimed('p5')).toBe(false);
    markClosing(null);
    expect(await whenClaimed('p5')).toBe(true);
    releaseProject();
  });
});
