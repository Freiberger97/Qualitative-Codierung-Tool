import { createStore, get, set, del } from 'idb-keyval';
import type { ID, Project } from '../model/types';
import { serializeProject } from './projectFile';
import { sealForProject } from './secure';
import { safeFilename } from './download';
import { isNativeApp } from '../native/platform';
import { t } from '../i18n';

/**
 * Sicherungsdatei auf dem Gerät über die File System Access API (Chrome,
 * Edge, Opera …). Die Datei wird einmal ausgewählt; danach kann sie ohne
 * Rückfrage überschrieben werden, solange die Berechtigung besteht. Nach einem
 * Neustart des Browsers muss die Berechtigung einmal per Klick bestätigt werden.
 *
 * In der Android-App gibt es diese Schnittstelle nicht. Dort liegt die Sicherungsdatei ohne
 * Auswahldialog im Ordner „Dokumente/QualiCode“ – außerhalb des App-Speichers, sie übersteht
 * also auch das Deinstallieren der App.
 */

type PermissionMode = { mode: 'readwrite' };
interface FileHandle {
  name: string;
  kind: 'file';
  createWritable(): Promise<{ write(data: Blob | string): Promise<void>; close(): Promise<void> }>;
  queryPermission?(opts: PermissionMode): Promise<PermissionState>;
  requestPermission?(opts: PermissionMode): Promise<PermissionState>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (opts?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<unknown>;
    showSaveFilePicker?: (opts: {
      suggestedName?: string;
      types?: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<FileHandle>;
  }
}

let store: ReturnType<typeof createStore> | null = null;
const handles = () => (store ??= createStore('qualicode-file-handles', 'handles'));

export function fileBackupSupported(): boolean {
  return isNativeApp() || (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function');
}

/** Android-App: gespeichert wird statt eines Browser-Handles nur der Dateiname in „Dokumente/QualiCode“ */
interface NativeFileRef {
  native: true;
  name: string;
}

const isNativeRef = (v: unknown): v is NativeFileRef => !!v && (v as NativeFileRef).native === true && typeof (v as NativeFileRef).name === 'string';

/** Verhält sich wie ein Datei-Handle des Browsers, schreibt aber über die Android-Seite. */
function nativeHandle(name: string): FileHandle {
  return {
    name,
    kind: 'file',
    async createWritable() {
      const parts: (Blob | string)[] = [];
      return {
        async write(data) {
          parts.push(data);
        },
        async close() {
          const { overwriteInDocuments } = await import('../native/saveFile');
          await overwriteInDocuments(name, new Blob(parts));
        },
      };
    },
  };
}

export interface LinkedFile {
  handle: FileHandle;
  name: string;
}

/**
 * Schutz vor Absturzschleifen: Falls das Einlesen eines gespeicherten
 * Datei-Handles die Seite zum Absturz bringt (in manchen Browserumgebungen
 * beobachtet), bleibt die Markierung stehen und das Handle wird beim nächsten
 * Start nicht erneut gelesen.
 */
const GUARD_PREFIX = 'qualicode:handleRead:';
/** Kennung dieses Seitenaufrufs – eigene, gerade laufende Lesevorgänge sind kein Absturz. */
const PAGE_SESSION = Math.random().toString(36).slice(2);
/** Markierungen fremder Seitenaufrufe gelten erst nach dieser Zeit als Absturz (andere Tabs lesen evtl. gleichzeitig). */
const CRASH_AFTER_MS = 10_000;

interface GuardMark {
  session: string;
  t: number;
}

/** True, wenn ein früherer Seitenaufruf beim Lesen dieses Eintrags abgestürzt ist. */
export function handleReadBlocked(key: string): boolean {
  try {
    const raw = localStorage.getItem(GUARD_PREFIX + key);
    if (!raw) return false;
    const mark = JSON.parse(raw) as GuardMark;
    return mark.session !== PAGE_SESSION && Date.now() - mark.t > CRASH_AFTER_MS;
  } catch {
    return false;
  }
}

function setGuard(key: string, on: boolean) {
  try {
    if (on) localStorage.setItem(GUARD_PREFIX + key, JSON.stringify({ session: PAGE_SESSION, t: Date.now() } satisfies GuardMark));
    else localStorage.removeItem(GUARD_PREFIX + key);
  } catch {
    /* ignorieren */
  }
}

/** Liest ein Handle mit Schutz vor Absturzschleifen. */
async function guardedGet<T>(key: string, message: string): Promise<T | null> {
  if (handleReadBlocked(key)) {
    await del(key, handles()).catch(() => undefined);
    setGuard(key, false);
    throw new Error(message);
  }
  setGuard(key, true);
  try {
    return ((await get<T>(key, handles())) as T | undefined) ?? null;
  } catch {
    return null;
  } finally {
    setGuard(key, false);
  }
}

export async function getLinkedFile(projectId: ID): Promise<LinkedFile | null> {
  if (!fileBackupSupported()) return null;
  const stored = await guardedGet<FileHandle | NativeFileRef>(
    projectId,
    t("Die Verknüpfung zur Sicherungsdatei konnte nicht wiederhergestellt werden. Bitte die Datei erneut wählen."),
  );
  if (!stored) return null;
  const handle = isNativeRef(stored) ? nativeHandle(stored.name) : stored;
  return { handle, name: handle.name };
}

/** Fragt nach einem Speicherort und verknüpft ihn mit dem Projekt. Muss aus einem Klick heraus aufgerufen werden. */
export async function linkFile(project: Project): Promise<LinkedFile | null> {
  if (isNativeApp()) {
    // Datei gleich anlegen: Der Name steht damit fest (Vorhandenes wird nicht überschrieben),
    // und ein fehlender Schreibzugriff zeigt sich sofort statt erst bei der nächsten Sicherung.
    const { saveToDocuments } = await import('../native/saveFile');
    const content = await sealForProject(project, serializeProject(project));
    const saved = await saveToDocuments(new Blob([content], { type: 'application/json' }), `${safeFilename(project.name)}.qcproj`);
    await set(project.id, { native: true, name: saved.name } satisfies NativeFileRef, handles());
    return { handle: nativeHandle(saved.name), name: saved.name };
  }
  if (!window.showSaveFilePicker) return null;
  try {
    const handle = await window.showSaveFilePicker({
      suggestedName: `${safeFilename(project.name)}.qcproj`,
      types: [{ description: t("QualiCode-Projekt"), accept: { 'application/json': ['.qcproj'] } }],
    });
    await set(project.id, handle, handles());
    return { handle, name: handle.name };
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    throw e;
  }
}

export async function unlinkFile(projectId: ID): Promise<void> {
  await del(projectId, handles());
}

export type FilePermission = 'granted' | 'prompt' | 'denied';

export async function filePermission(handle: FileHandle, request = false): Promise<FilePermission> {
  const opts: PermissionMode = { mode: 'readwrite' };
  try {
    let state = (await handle.queryPermission?.(opts)) ?? 'granted';
    if (state === 'prompt' && request) state = (await handle.requestPermission?.(opts)) ?? 'denied';
    return state;
  } catch {
    return 'denied';
  }
}

/** Schreibt die Sicherungsdatei – bei verschlüsselten Projekten verschlüsselt (LockedError ohne Passwort). */
export async function writeProjectToFile(handle: FileHandle, project: Project): Promise<void> {
  const content = await sealForProject(project, serializeProject(project)); // vor dem Öffnen: nie halb geschrieben
  const writable = await handle.createWritable();
  await writable.write(new Blob([content], { type: 'application/json' }));
  await writable.close();
}

/* ------------------------------------------------------------------ */
/* Allgemeine Handle-Ablage (z. B. gemeinsamer Ordner)                 */
/* ------------------------------------------------------------------ */

export function folderAccessSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

/** Liest ein gespeichertes Handle – mit Schutz vor Absturzschleifen. */
export async function getStoredHandle<T>(key: string): Promise<T | null> {
  return guardedGet<T>(key, t("Die Verknüpfung zum gemeinsamen Ordner konnte nicht wiederhergestellt werden. Bitte den Ordner erneut wählen."));
}

export async function storeHandle(key: string, handle: unknown): Promise<void> {
  await set(key, handle, handles());
}

export async function removeStoredHandle(key: string): Promise<void> {
  await del(key, handles());
}

/** Ordnerauswahl (muss aus einem Klick heraus aufgerufen werden). Gibt null bei Abbruch zurück. */
export async function pickDirectory<T>(): Promise<T | null> {
  if (!window.showDirectoryPicker) return null;
  try {
    return (await window.showDirectoryPicker({ id: 'qualicode-shared', mode: 'readwrite' })) as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    throw e;
  }
}

/** Berechtigung für ein beliebiges Handle (Datei oder Ordner) prüfen/anfordern. */
export async function handlePermission(handle: unknown, request = false): Promise<FilePermission> {
  return filePermission(handle as FileHandle, request);
}
