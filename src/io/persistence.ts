import { createStore, get, set, del, update } from 'idb-keyval';
import type { Project, ProjectMeta } from '../model/types';
import { sanitizeProject } from '../model/projectOps';

/**
 * Lokale Speicherung aller Projekte im Browser (IndexedDB). Es werden keine
 * Daten an einen Server übertragen – wichtig für vertrauliche Interviewdaten.
 */

const store = typeof indexedDB !== 'undefined' ? createStore('qualicode', 'projects') : undefined;
const META_KEY = 'meta';
const projectKey = (id: string) => `project:${id}`;

export function metaOf(p: Project): ProjectMeta {
  return {
    id: p.id,
    name: p.name,
    updatedAt: p.updatedAt,
    documentCount: Object.keys(p.documents).length,
    codeCount: Object.keys(p.codes).length,
    segmentCount: Object.keys(p.segments).length,
  };
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const list = ((await get<ProjectMeta[]>(META_KEY, store)) ?? []).slice();
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function loadProject(id: string): Promise<Project | null> {
  const p = await get<Project>(projectKey(id), store);
  return p ? sanitizeProject(p) : null;
}

export async function saveProject(p: Project): Promise<void> {
  await set(projectKey(p.id), p, store);
  // in einem Zug lesen und schreiben: Zwei Tabs, die zugleich speichern, verdrängten sich sonst aus der Liste
  await update<ProjectMeta[]>(META_KEY, (list) => [...(list ?? []).filter((m) => m.id !== p.id), metaOf(p)], store);
}

export async function deleteProject(id: string): Promise<void> {
  const doomed = await get<Project>(projectKey(id), store).catch(() => undefined);
  await del(projectKey(id), store);
  let list: ProjectMeta[] = [];
  await update<ProjectMeta[]>(META_KEY, (old) => (list = (old ?? []).filter((m) => m.id !== id)), store);
  // Aufnahmen und Original-PDFs dieses Projekts aus dem Browser löschen, sofern kein anderes Projekt sie nutzt
  const mediaDocs = Object.values(doomed?.documents ?? {})
    .filter((d) => d.media || d.original)
    .map((d) => d.id);
  if (!mediaDocs.length) return;
  const stillUsed = new Set<string>();
  for (const m of list) {
    const other = await get<Project>(projectKey(m.id), store).catch(() => undefined);
    if (!other) return; // nicht lesbar: es könnte dieselben Dateien nutzen – lieber behalten
    for (const d of Object.values(other.documents ?? {})) if (d.media || d.original) stillUsed.add(d.id);
  }
  const { removeMedia, removeOriginal } = await import('./mediaStore');
  await Promise.all(
    mediaDocs.filter((d) => !stillUsed.has(d)).flatMap((d) => [removeMedia(d).catch(() => undefined), removeOriginal(d).catch(() => undefined)]),
  );
}

/**
 * Dokument-IDs aller im Browser gespeicherten Projekte. Lässt sich eines nicht lesen, schlägt der
 * Aufruf fehl: Eine unvollständige Liste ließe Aufnahmen dieses Projekts als verwaist erscheinen.
 */
export async function storedDocumentIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  const list = (await get<ProjectMeta[]>(META_KEY, store)) ?? [];
  for (const m of list) {
    const p = await get<Project>(projectKey(m.id), store);
    if (!p) throw new Error(`Projekt ${m.id} nicht lesbar`);
    for (const id of Object.keys(p.documents ?? {})) ids.add(id);
  }
  return ids;
}

const LAST_KEY = 'qualicode:lastProject';

export function rememberLastProject(id: string | null) {
  try {
    if (id) localStorage.setItem(LAST_KEY, id);
    else localStorage.removeItem(LAST_KEY);
  } catch {
    /* ignorieren */
  }
}

export function lastProjectId(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

/** Kleine UI-Einstellungen pro Projekt (z. B. eingeklappte Codes). */
export function loadUiPref<T>(projectId: string, key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`qualicode:${projectId}:${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveUiPref(projectId: string, key: string, value: unknown) {
  try {
    localStorage.setItem(`qualicode:${projectId}:${key}`, JSON.stringify(value));
  } catch {
    /* ignorieren */
  }
}
