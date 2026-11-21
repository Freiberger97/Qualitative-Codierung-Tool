import { createStore, get, set, del, keys, type UseStore } from 'idb-keyval';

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

/* Original-PDFs (Ansicht im Originallayout) – gleicher Speicher, eigener Schlüssel */
const origKey = (docId: string) => `orig:${docId}`;

export async function saveOriginal(docId: string, file: Blob): Promise<void> {
  await del(textKey(docId), db()).catch(() => undefined); // anderes PDF: Textcache ungültig
  return saveMedia(origKey(docId), file);
}
export function loadOriginal(docId: string): Promise<Blob | undefined> {
  return loadMedia(origKey(docId));
}
export async function removeOriginal(docId: string): Promise<void> {
  await del(textKey(docId), db()).catch(() => undefined);
  return removeMedia(origKey(docId));
}

/* ausgelesener PDF-Text als Zwischenspeicher: lange PDFs öffnen beim zweiten Mal sofort */
const textKey = (docId: string) => `origText:${docId}`;

export async function loadOriginalText<T>(docId: string): Promise<T | undefined> {
  try {
    return await get<T>(textKey(docId), db());
  } catch {
    return undefined;
  }
}
export async function saveOriginalText(docId: string, value: unknown): Promise<void> {
  await set(textKey(docId), value, db()).catch(() => undefined);
}
export function isOriginalKey(key: string, docId: string): boolean {
  return key === origKey(docId);
}

/** Alle gespeicherten Schlüssel (für das Aufräumen verwaister Dateien) */
export async function mediaKeys(): Promise<string[]> {
  try {
    return (await keys(db())).map(String);
  } catch {
    return [];
  }
}

/** Dokument-ID zu einem Schlüssel (Aufnahme: ID, Original-PDF: orig:ID, Textcache: origText:ID) */
export function docIdOfKey(key: string): string {
  return key.replace(/^(?:orig|origText):/, '');
}

export async function removeKey(key: string): Promise<void> {
  await del(key, db());
  listeners.forEach((fn) => fn(key));
}
