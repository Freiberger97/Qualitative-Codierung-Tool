import { createStore, get, set, del } from 'idb-keyval';
import type { ID, Project } from '../model/types';
import { serializeProject } from './projectFile';
import { safeFilename } from './download';

/**
 * Sicherungsdatei auf dem Gerät über die File System Access API (Chrome,
 * Edge, Opera …). Die Datei wird einmal ausgewählt; danach kann sie ohne
 * Rückfrage überschrieben werden, solange die Berechtigung besteht. Nach einem
 * Neustart des Browsers muss die Berechtigung einmal per Klick bestätigt werden.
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
    showSaveFilePicker?: (opts: {
      suggestedName?: string;
      types?: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<FileHandle>;
  }
}

let store: ReturnType<typeof createStore> | null = null;
const handles = () => (store ??= createStore('qualicode-file-handles', 'handles'));

export function fileBackupSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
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
const GUARD_KEY = 'qualicode:fileHandleRead';

export function fileHandleReadBlocked(): boolean {
  try {
    return localStorage.getItem(GUARD_KEY) === 'pending';
  } catch {
    return false;
  }
}

function setGuard(on: boolean) {
  try {
    if (on) localStorage.setItem(GUARD_KEY, 'pending');
    else localStorage.removeItem(GUARD_KEY);
  } catch {
    /* ignorieren */
  }
}

export async function getLinkedFile(projectId: ID): Promise<LinkedFile | null> {
  if (!fileBackupSupported()) return null;
  if (fileHandleReadBlocked()) {
    // vorheriger Leseversuch ist abgestürzt → Verknüpfung verwerfen
    await del(projectId, handles()).catch(() => undefined);
    setGuard(false);
    throw new Error('Die Verknüpfung zur Sicherungsdatei konnte nicht wiederhergestellt werden. Bitte die Datei erneut wählen.');
  }
  setGuard(true);
  try {
    const handle = await get<FileHandle>(projectId, handles());
    return handle ? { handle, name: handle.name } : null;
  } catch {
    return null;
  } finally {
    setGuard(false);
  }
}

/** Fragt nach einem Speicherort und verknüpft ihn mit dem Projekt. Muss aus einem Klick heraus aufgerufen werden. */
export async function linkFile(project: Project): Promise<LinkedFile | null> {
  if (!window.showSaveFilePicker) return null;
  try {
    const handle = await window.showSaveFilePicker({
      suggestedName: `${safeFilename(project.name)}.qcproj`,
      types: [{ description: 'QualiCode-Projekt', accept: { 'application/json': ['.qcproj'] } }],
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

export async function writeProjectToFile(handle: FileHandle, project: Project): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(new Blob([serializeProject(project)], { type: 'application/json' }));
  await writable.close();
}
