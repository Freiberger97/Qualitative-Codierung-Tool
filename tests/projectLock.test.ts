import { claimProject, holdsProject, markClosing, openElsewhere, releaseProject, setLockManager, unmarkClosing, whenClaimed } from '../src/io/projectLock';
import { FakeLocks } from './fakeLocks';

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

    // Wechsel zu einem anderen Projekt: das erste bleibt belegt, bis es ausdrücklich freigegeben wird
    expect(await claimProject('p2')).toBe(true);
    expect(holdsProject('p1')).toBe(true);
    releaseProject('p1');
    expect(holdsProject('p1')).toBe(false);
    expect(holdsProject('p2')).toBe(true);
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
    unmarkClosing('p5');
    expect(await whenClaimed('p5')).toBe(true);
    releaseProject();
  });

  it('beim Projektwechsel bleibt das vorige Projekt belegt, bis es freigegeben wird', async () => {
    setLockManager(new FakeLocks()); // „Tab 1“
    expect(await claimProject('p6')).toBe(true);
    markClosing('p6'); // ein Abgleich von p6 läuft noch
    expect(await claimProject('p7')).toBe(true);
    // „Tab 2“ bekommt p6 noch nicht: Es läse sonst einen Stand ohne das Ergebnis des laufenden Abgleichs
    expect(FakeLocks.held.has('qualicode:project:p6')).toBe(true);
    expect(await whenClaimed('p6')).toBe(false);
    expect(await whenClaimed('p7')).toBe(true);
    releaseProject('p6'); // Abgleich fertig
    await new Promise((r) => setTimeout(r, 0));
    expect(FakeLocks.held.has('qualicode:project:p6')).toBe(false);
    expect(FakeLocks.held.has('qualicode:project:p7')).toBe(true);
    releaseProject();
    await new Promise((r) => setTimeout(r, 0));
    expect(FakeLocks.held.has('qualicode:project:p7')).toBe(false);
  });
});
