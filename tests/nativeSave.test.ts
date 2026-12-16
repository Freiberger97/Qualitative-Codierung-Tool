// Android-App: Exporte landen in „Dokumente/QualiCode“. Die Android-Seite (Capacitor-Plugins) ist hier
// durch ein Dateisystem im Speicher ersetzt; geprüft wird, was die App ihr aufträgt.
import { acceptFor, downloadBlob, pickFiles } from '../src/io/download';
import { overwriteInDocuments, saveToDocuments, StoragePermissionError } from '../src/native/saveFile';
import { useStore } from '../src/store/store';

const fs = vi.hoisted(() => ({
  /** Pfad → Bytes (Base64-Stücke werden beim Schreiben wie auf dem Gerät aneinandergehängt) */
  files: new Map<string, Uint8Array>(),
  /** Pfade, die es gibt, die die App aber nicht sieht (fremde Dateien, Android 11+) */
  foreign: new Set<string>(),
  /** Fehlercode, mit dem Android das Schreiben über eine fremde Datei ablehnt */
  foreignCode: 'OS-PLUG-FILE-0013',
  denied: false,
  calls: [] as string[],
  shared: [] as string[],
  native: true,
}));

const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Documents: 'DOCUMENTS' },
  Filesystem: {
    stat: async ({ path }: { path: string }) => {
      if (fs.denied) throw fail('OS-PLUG-FILE-0007', 'denied');
      if (!fs.files.has(path)) throw fail('OS-PLUG-FILE-0008', 'does not exist');
      return { size: fs.files.get(path)!.length };
    },
    writeFile: async ({ path, data, recursive }: { path: string; data: string; recursive?: boolean }) => {
      fs.calls.push(`write ${path}`);
      if (fs.denied) throw fail('OS-PLUG-FILE-0007', 'denied');
      if (fs.foreign.has(path)) throw fail(fs.foreignCode, 'open failed: EEXIST (File exists)');
      if (!recursive) throw fail('OS-PLUG-FILE-0011', 'missing parent');
      fs.files.set(path, decode(data));
      return { uri: `file:///storage/emulated/0/Documents/${path}` };
    },
    appendFile: async ({ path, data }: { path: string; data: string }) => {
      fs.calls.push(`append ${path}`);
      const old = fs.files.get(path)!;
      const add = decode(data);
      const next = new Uint8Array(old.length + add.length);
      next.set(old);
      next.set(add, old.length);
      fs.files.set(path, next);
    },
  },
}));
vi.mock('@capacitor/share', () => ({
  Share: {
    share: async ({ files }: { files: string[] }) => {
      fs.shared.push(...files);
    },
  },
}));
vi.mock('../src/native/platform', () => ({ isNativeApp: () => fs.native }));

const text = (path: string) => new TextDecoder().decode(fs.files.get(path));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  fs.files.clear();
  fs.foreign.clear();
  fs.foreignCode = 'OS-PLUG-FILE-0013';
  fs.calls.length = 0;
  fs.shared.length = 0;
  fs.denied = false;
  fs.native = true;
  useStore.setState({ toasts: [] });
});

describe('Android: Speichern in „Dokumente/QualiCode“', () => {
  it('legt die Datei im Unterordner an und meldet Namen und Adresse', async () => {
    const saved = await saveToDocuments(new Blob(['Hallo Wörld']), 'Codebuch.csv');
    expect(saved).toEqual({ name: 'Codebuch.csv', uri: 'file:///storage/emulated/0/Documents/QualiCode/Codebuch.csv' });
    expect(text('QualiCode/Codebuch.csv')).toBe('Hallo Wörld');
  });

  it('überschreibt nichts: bei gleichem Namen entsteht „Name (2)“, „Name (3)“ …', async () => {
    await saveToDocuments(new Blob(['eins']), 'Projekt.qcproj');
    const second = await saveToDocuments(new Blob(['zwei']), 'Projekt.qcproj');
    const third = await saveToDocuments(new Blob(['drei']), 'Projekt.qcproj');
    expect(second.name).toBe('Projekt (2).qcproj');
    expect(third.name).toBe('Projekt (3).qcproj');
    expect(text('QualiCode/Projekt.qcproj')).toBe('eins');
    expect(text('QualiCode/Projekt (2).qcproj')).toBe('zwei');
  });

  it('schreibt große Dateien stückweise und vollständig', async () => {
    const bytes = new Uint8Array(2 * 1024 * 1024 + 12345);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) % 256;
    await saveToDocuments(new Blob([bytes]), 'Aufnahme.qcproj');
    const written = fs.files.get('QualiCode/Aufnahme.qcproj')!;
    expect(written.length).toBe(bytes.length);
    expect(written.every((b, i) => b === bytes[i])).toBe(true);
    expect(fs.calls.filter((c) => c.startsWith('write')).length).toBe(1);
    expect(fs.calls.filter((c) => c.startsWith('append')).length).toBeGreaterThan(1);
  });

  it('weicht auf einen eindeutigen Namen aus, wenn dort eine fremde (unsichtbare) Datei liegt', async () => {
    // Android 11+: Datei einer früheren Installation – für die App unsichtbar, aber nicht überschreibbar
    fs.foreign.add('QualiCode/Projekt.qcproj');
    const saved = await saveToDocuments(new Blob(['neu']), 'Projekt.qcproj');
    expect(saved.name).toMatch(/^Projekt_\d+\.qcproj$/);
    expect(text(`QualiCode/${saved.name}`)).toBe('neu');
  });

  it('fremde Datei, die Android als „Zugriff verweigert“ meldet: ebenfalls neuer Name statt Berechtigungsfehler', async () => {
    fs.foreign.add('QualiCode/Projekt.qcproj');
    fs.foreignCode = 'OS-PLUG-FILE-0007';
    const saved = await saveToDocuments(new Blob(['neu']), 'Projekt.qcproj');
    expect(saved.name).toMatch(/^Projekt_\d+\.qcproj$/);
    expect(text(`QualiCode/${saved.name}`)).toBe('neu');
  });

  it('meldet eine verweigerte Speicherberechtigung als solche (Android bis 10)', async () => {
    fs.denied = true;
    await expect(saveToDocuments(new Blob(['x']), 'a.txt')).rejects.toBeInstanceOf(StoragePermissionError);
    await expect(overwriteInDocuments('a.txt', new Blob(['x']))).rejects.toBeInstanceOf(StoragePermissionError);
  });

  it('die Sicherungsdatei wird an Ort und Stelle überschrieben', async () => {
    await overwriteInDocuments('Projekt.qcproj', new Blob(['Stand 1']));
    await overwriteInDocuments('Projekt.qcproj', new Blob(['Stand 2']));
    expect([...fs.files.keys()]).toEqual(['QualiCode/Projekt.qcproj']);
    expect(text('QualiCode/Projekt.qcproj')).toBe('Stand 2');
  });
});

describe('Android: Exporte der App', () => {
  it('ein Export wird gespeichert statt heruntergeladen – mit Meldung und Angebot zum Teilen', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    downloadBlob(new Blob(['a;b']), 'Tabelle.csv');
    await vi.waitFor(() => expect(useStore.getState().toasts.length).toBe(1));
    expect(click).not.toHaveBeenCalled(); // kein Browser-Download: den gibt es in der WebView nicht
    const toast = useStore.getState().toasts[0];
    expect(toast.kind).toBe('success');
    expect(toast.text).toContain('Dokumente/QualiCode');
    expect(toast.text).toContain('Tabelle.csv');
    toast.action!.run();
    await tick();
    expect(fs.shared).toEqual(['file:///storage/emulated/0/Documents/QualiCode/Tabelle.csv']);
    click.mockRestore();
  });

  it('ohne Speicherberechtigung erscheint eine verständliche Fehlermeldung', async () => {
    fs.denied = true;
    downloadBlob(new Blob(['x']), 'a.txt');
    await vi.waitFor(() => expect(useStore.getState().toasts.length).toBe(1));
    expect(useStore.getState().toasts[0].kind).toBe('error');
    expect(useStore.getState().toasts[0].text).toContain('Speicherberechtigung');
  });

  it('im Browser bleibt es beim Download', async () => {
    fs.native = false;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const createUrl = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }));
    downloadBlob(new Blob(['x']), 'a.txt');
    expect(click).toHaveBeenCalledTimes(1);
    await tick();
    expect(fs.calls).toEqual([]);
    click.mockRestore();
  });
});

describe('Android: Dateiauswahl', () => {
  it('eigene Endungen kennt Android nicht – dann werden alle Dateien angeboten', () => {
    expect(acceptFor('.qcproj,.json,.qdpx', true)).toBe('');
    expect(acceptFor('audio/*,video/*,.mp3', true)).toBe('');
    expect(acceptFor('audio/*,video/*', true)).toBe('audio/*,video/*');
    // im Browser unverändert
    expect(acceptFor('.qcproj,.json,.qdpx', false)).toBe('.qcproj,.json,.qdpx');
  });

  it('das Auswahlfeld bekommt in der App keinen Endungsfilter; Abbruch ergibt eine leere Liste', async () => {
    let input: HTMLInputElement | undefined;
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      input = this;
    });
    const picked = pickFiles('.qcproj,.qdpx');
    expect(input!.accept).toBe('');
    input!.dispatchEvent(new Event('cancel'));
    expect(await picked).toEqual([]);
    expect(document.querySelector('input[type=file]')).toBeNull();

    fs.native = false;
    void pickFiles('.qcproj,.qdpx');
    expect(input!.accept).toBe('.qcproj,.qdpx');
    input!.remove();
    click.mockRestore();
  });
});
