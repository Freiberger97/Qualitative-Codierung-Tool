// Android-App: Die „Sicherungsdatei auf diesem Gerät“ liegt ohne Auswahldialog in „Dokumente/QualiCode“
// und wird bei jeder Sicherung an Ort und Stelle überschrieben.
import 'fake-indexeddb/auto';
import { fileBackupSupported, filePermission, getLinkedFile, linkFile, unlinkFile, writeProjectToFile } from '../src/io/fileBackup';
import { parseProjectFile } from '../src/io/projectFile';
import { createSampleProject } from '../src/model/sample';

const fs = vi.hoisted(() => ({
  files: new Map<string, string>(),
  native: true,
  // jsdom kennt Blob.text() nicht
  read: (blob: Blob) =>
    new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsText(blob);
    }),
}));

vi.mock('../src/native/platform', () => ({ isNativeApp: () => fs.native }));
vi.mock('../src/native/saveFile', () => ({
  saveToDocuments: async (blob: Blob, filename: string) => {
    // wie das Original: nichts überschreiben
    const name = fs.files.has(filename) ? filename.replace(/(\.[^.]+)$/, ' (2)$1') : filename;
    fs.files.set(name, await fs.read(blob));
    return { name, uri: `file:///Documents/QualiCode/${name}` };
  },
  overwriteInDocuments: async (name: string, blob: Blob) => {
    fs.files.set(name, await fs.read(blob));
  },
}));

beforeEach(() => {
  fs.files.clear();
  fs.native = true;
});

describe('Android: Sicherungsdatei', () => {
  it('wird beim Einschalten angelegt, nach einem Neustart wiedergefunden und überschrieben', async () => {
    expect(fileBackupSupported()).toBe(true);
    const project = { ...createSampleProject(), id: 'native-backup', name: 'Mein Projekt' };
    const linked = await linkFile(project);
    expect(linked?.name).toBe('Mein_Projekt.qcproj');
    expect(parseProjectFile(fs.files.get('Mein_Projekt.qcproj')!).name).toBe('Mein Projekt');
    expect(await filePermission(linked!.handle)).toBe('granted');

    // „Neustart“: Die Verknüpfung kommt aus dem Speicher der App
    const again = await getLinkedFile('native-backup');
    expect(again?.name).toBe('Mein_Projekt.qcproj');
    await writeProjectToFile(again!.handle, { ...project, name: 'Umbenannt' });
    expect([...fs.files.keys()]).toEqual(['Mein_Projekt.qcproj']);
    expect(parseProjectFile(fs.files.get('Mein_Projekt.qcproj')!).name).toBe('Umbenannt');

    await unlinkFile('native-backup');
    expect(await getLinkedFile('native-backup')).toBeNull();
    expect(fs.files.has('Mein_Projekt.qcproj')).toBe(true); // die Datei bleibt
  });

  it('überschreibt beim Einschalten keine vorhandene Datei gleichen Namens', async () => {
    fs.files.set('Mein_Projekt.qcproj', 'früherer Export');
    const linked = await linkFile({ ...createSampleProject(), id: 'native-backup-2', name: 'Mein Projekt' });
    expect(linked?.name).toBe('Mein_Projekt (2).qcproj');
    expect(fs.files.get('Mein_Projekt.qcproj')).toBe('früherer Export');
  });
});
