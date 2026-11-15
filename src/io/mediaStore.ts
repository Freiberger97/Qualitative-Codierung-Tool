import { createStore, get, set, del, type UseStore } from 'idb-keyval';

/**
 * Audio- und Videodateien liegen nur im Browser des jeweiligen Geräts
 * (IndexedDB), nie in Projektdatei, Sicherung oder gemeinsamem Ordner.
 * Schlüssel ist die Dokument-ID.
 */
let store: UseStore | null = null;
const db = () => (store ??= createStore('qualicode-media', 'files'));

const listeners = new Set<(docId: string) => void>();
export function onMediaChange(fn: (docId: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function saveMedia(docId: string, file: Blob): Promise<void> {
  await set(docId, file, db());
  listeners.forEach((fn) => fn(docId));
}

export async function loadMedia(docId: string): Promise<Blob | undefined> {
  try {
    return await get<Blob>(docId, db());
  } catch {
    return undefined;
  }
}

export async function removeMedia(docId: string): Promise<void> {
  await del(docId, db());
  listeners.forEach((fn) => fn(docId));
}
