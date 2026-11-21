import { createStore, get, set, del, keys, type UseStore } from 'idb-keyval';
import type { MediaFileHandle } from './mediaHandles';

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

/** zuletzt gespeicherte Einträge dieser Sitzung (erspart das erneute Lesen großer Einträge und Verweise) */
const memory = new Map<string, MediaEntry>();

export async function saveMedia(docId: string, file: Blob): Promise<void> {
  await set(docId, file, db());
  memory.set(docId, file);
  listeners.forEach((fn) => fn(docId));
}

/** Verweis auf eine Datei auf dem Rechner (große Aufnahmen, keine Kopie) */
export interface MediaLink {
  kind: 'link';
  handle: MediaFileHandle;
  name: string;
  size: number;
}
export type MediaEntry = Blob | MediaLink;

export async function saveMediaLink(docId: string, handle: MediaFileHandle, file: File): Promise<void> {
  const entry: MediaLink = { kind: 'link', handle, name: file.name, size: file.size };
  await set(docId, entry, db());
  memory.set(docId, entry);
  listeners.forEach((fn) => fn(docId));
}

export async function loadMediaEntry(docId: string): Promise<MediaEntry | undefined> {
  const hit = memory.get(docId);
  if (hit) return hit;
  try {
    return await get<MediaEntry>(docId, db());
  } catch {
    return undefined;
  }
}

export async function removeMedia(docId: string): Promise<void> {
  memory.delete(docId);
  await del(docId, db());
  listeners.forEach((fn) => fn(docId));
}

/* Original-PDFs (Ansicht im Originallayout) – gleicher Speicher, eigener Schlüssel */
const origKey = (docId: string) => `orig:${docId}`;

export async function saveOriginal(docId: string, file: Blob): Promise<void> {
  await del(textKey(docId), db()).catch(() => undefined); // anderes PDF: Textcache ungültig
  return saveMedia(origKey(docId), file);
}
export async function loadOriginal(docId: string): Promise<Blob | undefined> {
  const entry = await loadMediaEntry(origKey(docId));
  return entry instanceof Blob ? entry : undefined;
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
  memory.delete(key);
  await del(key, db());
  listeners.forEach((fn) => fn(key));
}
