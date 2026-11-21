import { MEDIA_EXTENSIONS } from '../model/timecodes';

/**
 * Große Aufnahmen ohne Kopie verknüpfen (File System Access API, Chrome/Edge):
 * Statt die Datei in den Browser zu kopieren, merkt sich QualiCode nur einen
 * Verweis auf die Datei auf dem Rechner. Nach einem Browser-Neustart muss der
 * Zugriff einmal per Klick bestätigt werden; wird die Datei verschoben, muss
 * sie neu ausgewählt werden.
 */

type ReadMode = { mode: 'read' };
export interface MediaFileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  queryPermission?(opts: ReadMode): Promise<PermissionState>;
  requestPermission?(opts: ReadMode): Promise<PermissionState>;
}

declare global {
  interface Window {
    showOpenFilePicker?: (opts?: {
      multiple?: boolean;
      excludeAcceptAllOption?: boolean;
      types?: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<MediaFileHandle[]>;
  }
}

/** ab dieser Größe wird nicht kopiert, sondern verknüpft (wo möglich) */
export function largeMediaBytes(): number {
  try {
    const v = Number(localStorage.getItem('qualicode:largeMediaBytes'));
    if (v > 0) return v; // für Tests einstellbar
  } catch {
    /* Standardwert */
  }
  return 200 * 1024 * 1024;
}

export function linkInPlaceSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function';
}

const VIDEO = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv', 'mkv']);

/** Aufnahme über den Dateiauswahldialog wählen und den Verweis behalten */
export async function pickMediaHandle(): Promise<{ handle: MediaFileHandle; file: File } | null> {
  if (!window.showOpenFilePicker) return null;
  try {
    const [handle] = await window.showOpenFilePicker({
      types: [
        { description: 'Audio', accept: { 'audio/*': MEDIA_EXTENSIONS.filter((e) => !VIDEO.has(e)).map((e) => `.${e}`) } },
        { description: 'Video', accept: { 'video/*': MEDIA_EXTENSIONS.filter((e) => VIDEO.has(e)).map((e) => `.${e}`) } },
      ],
    });
    return handle ? { handle, file: await handle.getFile() } : null;
  } catch {
    return null; // abgebrochen
  }
}

export type HandleAccess = 'granted' | 'prompt' | 'denied';

export async function handleAccess(handle: MediaFileHandle, request = false): Promise<HandleAccess> {
  const opts: ReadMode = { mode: 'read' };
  try {
    let state = (await handle.queryPermission?.(opts)) ?? 'granted';
    if (state === 'prompt' && request) state = (await handle.requestPermission?.(opts)) ?? 'denied';
    return state;
  } catch {
    return 'denied';
  }
}
