// Projektdatei importieren, obwohl das Projekt schon gespeichert ist: „Gespeicherte Version ersetzen“
import 'fake-indexeddb/auto';
let shared = false;
let answer: string | null = 'replace';
vi.mock('../src/io/fileBackup', async (orig) => ({
  ...(await orig<typeof import('../src/io/fileBackup')>()),
  getStoredHandle: async () => (shared ? { name: 'Ordner' } : null),
}));
vi.mock('../src/components/common/modal', async (orig) => ({
  ...(await orig<typeof import('../src/components/common/modal')>()),
  choiceDialog: async () => answer,
}));
import { importProjectInteractive } from '../src/components/projects/importProject';
import { listBackups, loadBackup } from '../src/io/backups';
import { loadProject, saveProject } from '../src/io/persistence';
import { serializeProject } from '../src/io/projectFile';
import { addCode } from '../src/model/projectOps';
import { createSampleProject } from '../src/model/sample';
import { useStore } from '../src/store/store';
import type { Project } from '../src/model/types';

// jsdom kennt File.text() nicht
const fileOf = (p: Project) => Object.assign(new File([serializeProject(p)], 'projekt.qcproj'), { text: async () => serializeProject(p) });
const names = (p: Project | null) => Object.values(p!.codes).map((c) => c.name);

function setup(id: string) {
  const old = { ...createSampleProject(), id };
  const stored = structuredClone(old);
  addCode(stored, { name: 'Von einer Kollegin' });
  stored.encryptionOff = { keyId: 'k', at: '2026-01-01T00:00:00.000Z', proof: 'p' };
  return { old, stored };
}

describe('Import ersetzt die gespeicherte Version', () => {
  afterEach(() => {
    useStore.setState({ project: null, toasts: [] });
    shared = false;
    answer = 'replace';
  });

  it('legt vorher einen Sicherungspunkt an', async () => {
    const { old, stored } = setup('ir-1');
    await saveProject(stored);
    expect(await importProjectInteractive(fileOf(old))).toBe(true);
    expect(names(await loadProject('ir-1'))).not.toContain('Von einer Kollegin');
    const [backup] = await listBackups('ir-1');
    expect(backup.reason).toBe('before-import');
    expect(names(await loadBackup(backup.key))).toContain('Von einer Kollegin');
  });

  it('behält in einem geteilten Projekt, was die Datei noch nicht kennt', async () => {
    const { old, stored } = setup('ir-2');
    shared = true;
    await saveProject(stored);
    await importProjectInteractive(fileOf(old));
    expect(names(await loadProject('ir-2'))).toContain('Von einer Kollegin');
  });

  it('übernimmt die Verschlüsselung des gespeicherten Projekts', async () => {
    const { old, stored } = setup('ir-3');
    await saveProject(stored);
    await importProjectInteractive(fileOf(old));
    expect((await loadProject('ir-3'))!.encryptionOff).toEqual(stored.encryptionOff);
  });

  it('„Abbrechen“ lässt alles, wie es ist', async () => {
    const { old, stored } = setup('ir-4');
    answer = null;
    await saveProject(stored);
    expect(await importProjectInteractive(fileOf(old))).toBe(false);
    expect(names(await loadProject('ir-4'))).toContain('Von einer Kollegin');
  });
});
