import { t } from '../i18n';
import { createStore, get, set, del, getMany, setMany, delMany, keys, type UseStore } from 'idb-keyval';
import type { ID, Project } from '../model/types';
import { sanitizeProject } from '../model/projectOps';
import { sha256 } from './hash';

/**
 * Automatische Sicherungspunkte im Browser (IndexedDB).
 *
 * Um Platz zu sparen, werden Dokumenttexte getrennt und inhaltsadressiert
 * (SHA-256) abgelegt: Ein Sicherungspunkt enthält nur das „Gerüst“ (Codes,
 * Segmente, Memos …) und Verweise auf die Texte. Unveränderte Texte werden so
 * nur einmal gespeichert.
 */

export interface BackupInfo {
  key: string;
  projectId: ID;
  time: number;
  reason: BackupReason;
  name: string;
  documents: number;
  codes: number;
  segments: number;
  /** Text-Hashes, auf die dieser Sicherungspunkt verweist */
  hashes: string[];
}

export type BackupReason = 'auto' | 'manual' | 'before-restore' | 'before-sync' | 'before-import' | 'close';

interface BackupRecord {
  skeleton: Project;
  textRefs: Record<ID, string>;
}

let stores: { snapshots: UseStore; texts: UseStore; meta: UseStore } | null = null;
function db() {
  if (!stores)
    stores = {
      snapshots: createStore('qualicode-backups', 'snapshots'),
      texts: createStore('qualicode-backup-texts', 'texts'),
      meta: createStore('qualicode-backup-meta', 'meta'),
    };
  return stores;
}

/**
 * Anlegen und Aufräumen immer nacheinander – auch über mehrere Tabs hinweg: Sonst räumte ein Tab
 * Texte weg, die der andere gerade für einen neuen Sicherungspunkt abgelegt hat.
 */
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks?.request) return locks.request('qualicode-backups', run) as Promise<T>;
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

const indexKey = (projectId: ID) => `index:${projectId}`;
const PROJECTS_KEY = 'projects';

export async function listBackups(projectId: ID): Promise<BackupInfo[]> {
  const list = (await get<BackupInfo[]>(indexKey(projectId), db().meta)) ?? [];
  return list.slice().sort((a, b) => b.time - a.time);
}

/* ------------------------------------------------------------------ */
/* Aufbewahrung                                                        */
/* ------------------------------------------------------------------ */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export interface RetentionPolicy {
  /** alle Sicherungen der letzten … ms */
  keepAllFor: number;
  /** danach eine pro Stunde für … ms */
  hourlyFor: number;
  /** danach eine pro Tag für … ms */
  dailyFor: number;
}

export const DEFAULT_RETENTION: RetentionPolicy = { keepAllFor: HOUR, hourlyFor: 2 * DAY, dailyFor: 30 * DAY };

/**
 * Bestimmt, welche Sicherungen behalten werden: alle der letzten Stunde,
 * danach die jeweils neueste pro Stunde bzw. pro Tag. Manuelle Sicherungen
 * bleiben immer erhalten.
 */
export function backupsToKeep(list: Pick<BackupInfo, 'key' | 'time' | 'reason'>[], now: number, policy = DEFAULT_RETENTION): Set<string> {
  const keep = new Set<string>();
  const buckets = new Set<string>();
  for (const b of [...list].sort((x, y) => y.time - x.time)) {
    const age = now - b.time;
    if (b.reason === 'manual' || age <= policy.keepAllFor) {
      keep.add(b.key);
      continue;
    }
    let bucket: string | null = null;
    if (age <= policy.keepAllFor + policy.hourlyFor) bucket = `h${Math.floor(b.time / HOUR)}`;
    else if (age <= policy.keepAllFor + policy.hourlyFor + policy.dailyFor) bucket = `d${Math.floor(b.time / DAY)}`;
    if (bucket && !buckets.has(bucket)) {
      buckets.add(bucket);
      keep.add(b.key);
    }
  }
  return keep;
}

/* ------------------------------------------------------------------ */
/* Anlegen, Laden, Aufräumen                                           */
/* ------------------------------------------------------------------ */

export function createBackup(project: Project, reason: BackupReason = 'auto', now = Date.now()): Promise<BackupInfo> {
  return exclusive(() => writeBackup(project, reason, now));
}

async function writeBackup(project: Project, reason: BackupReason, now: number): Promise<BackupInfo> {
  const { snapshots, texts, meta } = db();
  const textRefs: Record<ID, string> = {};
  const newTexts: [string, string][] = [];
  const docs: Project['documents'] = {};
  const hashes = new Set<string>();
  for (const d of Object.values(project.documents)) {
    const h = await sha256(d.text);
    textRefs[d.id] = h;
    hashes.add(h);
    newTexts.push([h, d.text]);
    docs[d.id] = { ...d, text: '' };
  }
  // nur fehlende Texte schreiben
  if (newTexts.length) {
    const existing = await getMany<string | undefined>(newTexts.map(([h]) => h), texts);
    const missing = newTexts.filter((_, i) => existing[i] === undefined);
    if (missing.length) await setMany(missing, texts);
  }
  const key = `${project.id}:${now}`;
  const record: BackupRecord = { skeleton: { ...project, documents: docs }, textRefs };
  await set(key, record, snapshots);
  const info: BackupInfo = {
    key,
    projectId: project.id,
    time: now,
    reason,
    name: project.name,
    documents: Object.keys(project.documents).length,
    codes: Object.keys(project.codes).length,
    segments: Object.keys(project.segments).length,
    hashes: Array.from(hashes),
  };
  const list = ((await get<BackupInfo[]>(indexKey(project.id), meta)) ?? []).filter((b) => b.key !== key);
  list.push(info);
  await set(indexKey(project.id), list, meta);
  const projects = (await get<ID[]>(PROJECTS_KEY, meta)) ?? [];
  if (!projects.includes(project.id)) await set(PROJECTS_KEY, [...projects, project.id], meta);
  await prune(project.id, now, DEFAULT_RETENTION);
  return info;
}

/** Zu einem Sicherungspunkt fehlen gespeicherte Dokumenttexte. */
export class IncompleteBackupError extends Error {
  constructor(public documents: string[]) {
    super(t('Sicherung unvollständig: {0}', [documents.join(', ')]));
    this.name = 'IncompleteBackupError';
  }
}

export async function loadBackup(key: string): Promise<Project | null> {
  const { snapshots, texts } = db();
  const rec = await get<BackupRecord>(key, snapshots);
  if (!rec) return null;
  const ids = Object.keys(rec.textRefs);
  const values = await getMany<string | undefined>(ids.map((id) => rec.textRefs[id]), texts);
  const p = structuredClone(rec.skeleton);
  // Fehlt ein Text (beschädigter Browserspeicher), darf er nicht stillschweigend durch einen leeren
  // ersetzt werden: Beim Wiederherstellen ginge das Dokument samt allen Codierungen verloren.
  const missing = ids.filter((id, i) => p.documents[id] && values[i] === undefined);
  if (missing.length) throw new IncompleteBackupError(missing.map((id) => p.documents[id].name));
  ids.forEach((id, i) => {
    if (p.documents[id]) p.documents[id].text = values[i]!;
  });
  return sanitizeProject(p);
}

export function deleteBackup(projectId: ID, key: string): Promise<void> {
  return exclusive(async () => {
    const { snapshots, meta } = db();
    await del(key, snapshots);
    const list = ((await get<BackupInfo[]>(indexKey(projectId), meta)) ?? []).filter((b) => b.key !== key);
    await set(indexKey(projectId), list, meta);
    await sweepTexts();
  });
}

/** Entfernt alle Sicherungen eines Projekts (z. B. wenn das Projekt gelöscht wird). */
export function deleteAllBackups(projectId: ID): Promise<void> {
  return exclusive(async () => {
    const { snapshots, meta } = db();
    const list = (await get<BackupInfo[]>(indexKey(projectId), meta)) ?? [];
    if (list.length) await delMany(list.map((b) => b.key), snapshots);
    await del(indexKey(projectId), meta);
    const projects = ((await get<ID[]>(PROJECTS_KEY, meta)) ?? []).filter((id) => id !== projectId);
    await set(PROJECTS_KEY, projects, meta);
    await sweepTexts();
  });
}

export const pruneBackups = (projectId: ID, now = Date.now(), policy = DEFAULT_RETENTION) => exclusive(() => prune(projectId, now, policy));

async function prune(projectId: ID, now: number, policy: RetentionPolicy): Promise<number> {
  const { snapshots, meta } = db();
  const list = (await get<BackupInfo[]>(indexKey(projectId), meta)) ?? [];
  const keep = backupsToKeep(list, now, policy);
  const drop = list.filter((b) => !keep.has(b.key));
  if (!drop.length) return 0;
  await delMany(drop.map((b) => b.key), snapshots);
  await set(
    indexKey(projectId),
    list.filter((b) => keep.has(b.key)),
    meta,
  );
  await sweepTexts();
  return drop.length;
}

/** Löscht Texte, auf die kein Sicherungspunkt mehr verweist. */
export const collectGarbage = () => exclusive(sweepTexts);

async function sweepTexts(): Promise<number> {
  const { texts, meta } = db();
  const projects = (await get<ID[]>(PROJECTS_KEY, meta)) ?? [];
  const used = new Set<string>();
  for (const pid of projects) for (const b of (await get<BackupInfo[]>(indexKey(pid), meta)) ?? []) b.hashes.forEach((h) => used.add(h));
  const all = (await keys(texts)) as string[];
  const unused = all.filter((k) => !used.has(k));
  if (unused.length) await delMany(unused, texts);
  return unused.length;
}

/** Ungefährer Speicherbedarf (für die Anzeige) */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    return est ? { usage: est.usage ?? 0, quota: est.quota ?? 0 } : null;
  } catch {
    return null;
  }
}
