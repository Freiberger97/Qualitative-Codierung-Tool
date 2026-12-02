// Löschmarken für Codierungen verfallen nach 120 Tagen, die für Codes nicht. Eine alte Datei im
// Ordner (Person hat das Projekt verlassen) enthält noch die gelöschten Codierungen. Kommt eine neue
// Person hinzu (Zusammenführung ohne Ausgangsstand), darf das den gelöschten Code nicht zurückholen.
import { createSampleProject } from '../src/model/sample';
import { deleteCode } from '../src/model/projectOps';
import { combineFolderProject, emptyFolderState, scanFolderProjects } from '../src/io/folderSync';
import { MemDir, MemBases } from './memFolder';
import { person, rounds, sync, codeNames } from './syncHelpers';
import { apply } from './syncFuzz';

describe('gelöschter Code kommt nach 120 Tagen über eine alte Datei zurück', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-10T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('Carol hat das Projekt verlassen, Dave kommt nach vier Monaten dazu', async () => {
    const dir = new MemDir();
    const start = createSampleProject();
    const victim = Object.values(start.codes).find((c) => Object.values(start.segments).some((s) => s.codeId === c.id))!;
    const anna = person('Anna', 'aaaa11', start);
    const carol = person('Carol', 'cccc33', start);
    await rounds(dir, [anna, carol], 2); // Carols Datei bleibt danach unverändert im Ordner liegen

    apply(anna, (d) => void deleteCode(d, victim.id));
    await sync(dir, anna);
    expect(codeNames(anna.project)).not.toContain(victim.name);

    vi.setSystemTime(new Date('2027-05-20T10:00:00Z')); // gut vier Monate später
    apply(anna, (d) => void (d.memo = 'Zwischenstand Mai'));
    await sync(dir, anna);

    // Dave öffnet das Projekt aus dem Ordner
    const scan = await scanFolderProjects(dir);
    const combined = combineFolderProject(scan.projects[0]);
    expect.soft(codeNames(combined)).not.toContain(victim.name);

    const dave = { ...person('Dave', 'dddd44', combined), shared: { state: emptyFolderState(start.id), bases: new MemBases() } };
    await sync(dir, dave);
    await sync(dir, anna);
    expect.soft(codeNames(anna.project)).not.toContain(victim.name);
  });
});
