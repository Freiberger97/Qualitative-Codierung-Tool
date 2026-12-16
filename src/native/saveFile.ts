import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { t } from '../i18n';

/**
 * Dateien speichern in der Android-App: Eine WebView kennt keinen „Download“. Exporte landen deshalb
 * im öffentlichen Ordner „Dokumente/QualiCode“ – sichtbar in der Dateien-App, für andere Apps
 * erreichbar und auch nach dem Deinstallieren noch vorhanden – und lassen sich von dort teilen.
 */

/** Unterordner in „Dokumente“ */
export const EXPORT_FOLDER = 'QualiCode';

/**
 * Daten gehen als Base64-Text über die Brücke zur Android-Seite; große Dateien (Projekte mit
 * Aufnahmen) deshalb stückweise. Durch 3 teilbar: so lassen sich die Base64-Stücke aneinanderhängen.
 */
const CHUNK_BYTES = 3 * 256 * 1024;

/** Android bis Version 10 fragt einmal nach der Speicherberechtigung – abgelehnt */
const PERMISSION_DENIED = 'OS-PLUG-FILE-0007';

export class StoragePermissionError extends Error {
  constructor() {
    super(t("Ohne die Speicherberechtigung kann QualiCode keine Dateien ablegen. Bitte erlauben Sie den Zugriff und versuchen Sie es erneut."));
    this.name = 'StoragePermissionError';
  }
}

export interface SavedFile {
  /** Dateiname, wie er im Ordner steht (bei Namensgleichheit mit Zusatz) */
  name: string;
  /** file://-Adresse – zum Teilen */
  uri: string;
}

const errorCode = (e: unknown) => (e as { code?: string } | null)?.code;

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.readAsDataURL(blob);
  });
}

function splitName(filename: string): [stem: string, ext: string] {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? [filename.slice(0, dot), filename.slice(dot)] : [filename, ''];
}

/** Ob die App dort eine Datei sieht. Fehlende Berechtigung zeigt sich erst beim Schreiben. */
async function exists(path: string): Promise<boolean> {
  try {
    await Filesystem.stat({ path, directory: Directory.Documents });
    return true;
  } catch {
    return false;
  }
}

/** Wie im Browser: nichts überschreiben – „Name (2).txt“, „Name (3).txt“ … */
async function freeName(filename: string): Promise<string> {
  const [stem, ext] = splitName(filename);
  for (let i = 1; i <= 99; i++) {
    const candidate = i === 1 ? filename : `${stem} (${i})${ext}`;
    if (!(await exists(`${EXPORT_FOLDER}/${candidate}`))) return candidate;
  }
  return `${stem}_${Date.now()}${ext}`;
}

/** Schreibt die Datei (über)schreibend an den Pfad unter „Dokumente“. */
async function write(path: string, blob: Blob): Promise<string> {
  const first = await Filesystem.writeFile({
    path,
    directory: Directory.Documents,
    data: await blobToBase64(blob.slice(0, CHUNK_BYTES)),
    recursive: true,
  });
  for (let offset = CHUNK_BYTES; offset < blob.size; offset += CHUNK_BYTES) {
    await Filesystem.appendFile({
      path,
      directory: Directory.Documents,
      data: await blobToBase64(blob.slice(offset, offset + CHUNK_BYTES)),
    });
  }
  return first.uri;
}

async function writeChecked(path: string, blob: Blob): Promise<string> {
  try {
    return await write(path, blob);
  } catch (e) {
    if (errorCode(e) === PERMISSION_DENIED) throw new StoragePermissionError();
    throw e;
  }
}

/**
 * Speichert eine neue Datei in „Dokumente/QualiCode“, ohne eine vorhandene zu überschreiben.
 *
 * Ab Android 11 sieht die App dort nur Dateien, die sie selbst angelegt hat. Liegt unter dem Namen
 * schon eine fremde (etwa aus einer früheren Installation), scheitert das Schreiben – je nach Android
 * als „Datei existiert“ oder als „Zugriff verweigert“. Dann wird einmal mit einem eindeutigen Namen
 * wiederholt; erst wenn auch das am Zugriff scheitert, fehlt wirklich die Speicherberechtigung.
 */
export async function saveToDocuments(blob: Blob, filename: string): Promise<SavedFile> {
  const name = await freeName(filename);
  try {
    return { name, uri: await write(`${EXPORT_FOLDER}/${name}`, blob) };
  } catch {
    const [stem, ext] = splitName(filename);
    const unique = `${stem}_${Date.now()}${ext}`;
    return { name: unique, uri: await writeChecked(`${EXPORT_FOLDER}/${unique}`, blob) };
  }
}

/** Überschreibt eine Datei, die die App selbst angelegt hat (Sicherungsdatei). */
export async function overwriteInDocuments(name: string, blob: Blob): Promise<void> {
  await writeChecked(`${EXPORT_FOLDER}/${name}`, blob);
}

/** Öffnet den „Teilen“-Dialog von Android für eine gespeicherte Datei. */
export async function shareFile(file: SavedFile, dialogTitle: string): Promise<void> {
  try {
    await Share.share({ files: [file.uri], dialogTitle });
  } catch (e) {
    // Abbruch durch die Nutzerin ist kein Fehler
    if (/cancel/i.test((e as Error)?.message ?? '')) return;
    throw e;
  }
}
