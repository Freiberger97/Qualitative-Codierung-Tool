import type { ID, Project } from '../model/types';
import { mergeProjects, sameContent, type MergeConflict } from '../model/merge';
import { parseProjectFile } from './projectFile';
import { nowIso } from '../model/ids';
import { hashCache, sha256 } from './hash';

/**
 * Zusammenarbeit über einen gemeinsamen Ordner, den ein Sync-Programm
 * (Nextcloud-, Seafile-, Syncthing-, Dropbox-Client …) zwischen den Rechnern
 * abgleicht.
 *
 * Jede Person schreibt ausschließlich ihre EIGENE Datei
 * (`<Projekt>.<person>.qcproj`) – dadurch entstehen beim Sync-Programm keine
 * Konfliktkopien. Die Dateien der anderen werden gelesen und per
 * Drei-Wege-Zusammenführung übernommen. Gemeinsamer Ausgangsstand ist dabei
 * jeweils die zuletzt gelesene Fassung der Datei dieser Person.
 */

/* ------------------------------------------------------------------ */
/* Minimale Verzeichnis-Schnittstelle (File System Access API)         */
/* ------------------------------------------------------------------ */

export interface FileLike {
  kind: 'file';
  name: string;
  getFile(): Promise<{ text(): Promise<string>; lastModified: number; size: number }>;
  createWritable(): Promise<{ write(data: string | Blob): Promise<void>; close(): Promise<void> }>;
}

export interface DirLike {
  kind: 'directory';
  name: string;
  entries(): AsyncIterable<[string, { kind: 'file' | 'directory' }]>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileLike>;
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirLike>;
  removeEntry(name: string): Promise<void>;
}

/* ------------------------------------------------------------------ */
/* Teilnehmende und Dateiformat                                        */
/* ------------------------------------------------------------------ */

export interface Participant {
  /** zufällige, je Browser feste Kennung (verhindert Namenskollisionen) */
  id: string;
  name: string;
}

export const FOLDER_EXT = '.qcproj';

export function slugify(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/ß/g, 'ss')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'projekt'
  );
}

export function participantSlug(p: Participant): string {
  return `${slugify(p.name).slice(0, 24)}-${p.id.slice(0, 4)}`;
}

/** Dateiname der eigenen Datei, z. B. „homeoffice-studie.anna-3f2a.qcproj“ */
export function ownFileName(project: Project, p: Participant): string {
  return `${slugify(project.name)}.${participantSlug(p)}${FOLDER_EXT}`;
}

interface FolderFile {
  format: 'qualicode-project';
  /** 1: Texte eingebettet; 2: Texte im Unterordner TEXT_DIR, hier nur Verweise */
  version: number;
  exportedAt: string;
  participant: Participant;
  project: Project;
  /** Dokument-ID → SHA-256 des Textes (Datei TEXT_DIR/<hash>.txt) */
  textRefs?: Record<ID, string>;
}

/** Unterordner für Dokumenttexte – jeder Text liegt dort genau einmal, benannt nach seinem Inhalt. */
export const TEXT_DIR = 'qualicode-texte';

/** Personendatei; mit `textRefs` ohne eingebettete Texte (klein, wird jede Minute geschrieben). */
export function serializeFolderFile(project: Project, participant: Participant, textRefs?: Record<ID, string>): string {
  const p: Project = textRefs
    ? { ...project, documents: Object.fromEntries(Object.entries(project.documents).map(([id, d]) => [id, { ...d, text: '' }])) }
    : project;
  const f: FolderFile = { format: 'qualicode-project', version: textRefs ? 2 : 1, exportedAt: nowIso(), participant, project: p };
  if (textRefs) f.textRefs = textRefs;
  return JSON.stringify(f);
}

export interface ParsedFolderFile {
  project: Project;
  participant: Participant | null;
  writtenAt: string | null;
}

export class MissingTextError extends Error {
  constructor(hash: string) {
    super(`Text ${hash.slice(0, 8)}… ist noch nicht im Ordner angekommen`);
    this.name = 'MissingTextError';
  }
}

/**
 * Liest eine Personendatei. Verweise auf Texte werden über `resolveText`
 * aufgelöst (vor der Prüfung der Segmentgrenzen!). Fehlt ein Text – etwa weil
 * das Sync-Programm ihn noch nicht übertragen hat –, wird MissingTextError geworfen.
 */
export async function parseFolderFile(text: string, resolveText?: (hash: string) => Promise<string | null>): Promise<ParsedFolderFile> {
  let raw: Partial<FolderFile> | null;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Keine gültige Projektdatei (unvollständig übertragen?)');
  }
  if (raw?.textRefs && raw.project?.documents) {
    if (!resolveText) throw new Error('Texte im Unterordner können ohne Ordnerzugriff nicht gelesen werden');
    for (const [docId, hash] of Object.entries(raw.textRefs)) {
      const doc = raw.project.documents[docId];
      if (!doc) continue;
      const t = await resolveText(hash);
      if (t === null) throw new MissingTextError(hash);
      doc.text = t;
    }
  }
  const project = parseProjectFile(JSON.stringify(raw), false);
  let participant: Participant | null = null;
  if (raw?.participant?.id && typeof raw.participant.name === 'string') participant = { id: String(raw.participant.id), name: raw.participant.name };
  return { project, participant, writtenAt: typeof raw?.exportedAt === 'string' ? raw.exportedAt : null };
}

/* ------------------------------------------------------------------ */
/* Texte im Unterordner                                                */
/* ------------------------------------------------------------------ */

/** Gelesene Texte (unveränderlich, da nach Inhalt benannt). */
const textCache = new Map<string, string>();

/** Nur für Tests: simuliert einen anderen Rechner ohne zwischengespeicherte Texte. */
export function clearTextCache() {
  textCache.clear();
}
const hashOf = hashCache();

async function textDir(dir: DirLike, create: boolean): Promise<DirLike | null> {
  try {
    return await dir.getDirectoryHandle(TEXT_DIR, { create });
  } catch {
    return null;
  }
}

export function textResolver(dir: DirLike): (hash: string) => Promise<string | null> {
  let sub: Promise<DirLike | null> | null = null;
  return async (hash) => {
    const cached = textCache.get(hash);
    if (cached !== undefined) return cached;
    sub ??= textDir(dir, false);
    const d = await sub;
    if (!d) return null;
    try {
      const f = await (await d.getFileHandle(`${hash}.txt`)).getFile();
      const t = await f.text();
      // nur vollständig übertragene Texte übernehmen
      if ((await sha256(t)) !== hash) return null;
      textCache.set(hash, t);
      return t;
    } catch {
      return null;
    }
  };
}

/** Schreibt fehlende Texte in den Unterordner und liefert die Verweise je Dokument. */
async function ensureTexts(dir: DirLike, project: Project): Promise<{ refs: Record<ID, string>; written: number }> {
  const refs: Record<ID, string> = {};
  for (const d of Object.values(project.documents)) refs[d.id] = await hashOf(d.id, d.text);
  const sub = await textDir(dir, true);
  if (!sub) throw new Error(`Unterordner „${TEXT_DIR}“ konnte nicht angelegt werden`);
  const existing = new Set<string>();
  for await (const [name] of sub.entries()) existing.add(name);
  let written = 0;
  for (const d of Object.values(project.documents)) {
    const name = `${refs[d.id]}.txt`;
    if (existing.has(name)) continue;
    await writeFile(sub, name, d.text);
    existing.add(name);
    textCache.set(refs[d.id], d.text);
    written++;
  }
  return { refs, written };
}

/* ------------------------------------------------------------------ */
/* Zustand                                                             */
/* ------------------------------------------------------------------ */

export interface PeerInfo {
  file: string;
  lastModified: number;
  size: number;
  participantName: string;
  participantId: string | null;
  projectName: string;
  writtenAt: string | null;
}

export interface FolderSyncState {
  projectId: ID;
  /** zuletzt geschriebene eigene Datei (für Umbenennungen) */
  ownFile: string | null;
  /** zuletzt gelesene Fassung der Dateien anderer */
  peers: Record<string, PeerInfo>;
  lastSyncAt: number | null;
}

export function emptyFolderState(projectId: ID): FolderSyncState {
  return { projectId, ownFile: null, peers: {}, lastSyncAt: null };
}

/** Ablage der jeweils zuletzt gelesenen Fassung je Datei (gemeinsamer Ausgangsstand). */
export interface PeerBaseStore {
  load(file: string): Promise<Project | null | undefined>;
  save(file: string, project: Project): Promise<void>;
  remove(file: string): Promise<void>;
}

export interface FolderSyncResult {
  /** neuer lokaler Stand (identisch mit der Eingabe, wenn nichts übernommen wurde) */
  project: Project;
  state: FolderSyncState;
  /** Namen der Personen, deren Änderungen übernommen wurden */
  mergedFrom: string[];
  conflicts: MergeConflict[];
  wrote: boolean;
  /** Dateien, die nicht gelesen werden konnten (z. B. gerade in Übertragung) */
  unreadable: string[];
  /** Dateien eines anderen Projekts im selben Ordner */
  otherProjects: string[];
}

async function writeFile(dir: DirLike, name: string, content: string) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(content);
  await w.close();
}

/**
 * Ein Abgleich: Dateien der anderen lesen und zusammenführen, danach die
 * eigene Datei schreiben, falls sich der eigene Stand geändert hat.
 */
export async function folderSyncOnce(
  dir: DirLike,
  local: Project,
  participant: Participant,
  state: FolderSyncState,
  bases: PeerBaseStore,
  lastWritten: Project | null,
): Promise<FolderSyncResult> {
  const next: FolderSyncState = { ...state, peers: { ...state.peers } };
  const own = ownFileName(local, participant);
  const mergedFrom: string[] = [];
  const conflicts: MergeConflict[] = [];
  const unreadable: string[] = [];
  const otherProjects: string[] = [];
  let current = local;
  let ownExists = false;
  const seen = new Set<string>();
  const resolve = textResolver(dir);

  for await (const [name, entry] of dir.entries()) {
    if (entry.kind !== 'file' || !name.endsWith(FOLDER_EXT) || name.startsWith('.')) continue;
    if (name === own) {
      ownExists = true;
      continue;
    }
    if (name === state.ownFile) continue; // eigene alte Datei (wird unten entfernt)
    seen.add(name);
    let fileInfo: { text(): Promise<string>; lastModified: number; size: number };
    try {
      fileInfo = await (await dir.getFileHandle(name)).getFile();
    } catch {
      unreadable.push(name);
      continue;
    }
    const prev = next.peers[name];
    if (prev && prev.lastModified === fileInfo.lastModified && prev.size === fileInfo.size) continue;
    let parsed: ParsedFolderFile;
    try {
      parsed = await parseFolderFile(await fileInfo.text(), resolve);
    } catch {
      // unvollständig übertragen oder keine Projektdatei – beim nächsten Durchlauf erneut versuchen
      unreadable.push(name);
      continue;
    }
    if (parsed.project.id !== local.id) {
      otherProjects.push(name);
      continue;
    }
    if (parsed.participant?.id === participant.id) {
      // eigene Datei unter altem Namen (z. B. nach Umbenennen auf anderem Weg) – nicht einlesen
      continue;
    }
    const base = (await bases.load(name)) ?? null;
    if (!sameContent(parsed.project, current)) {
      const m = mergeProjects(base, current, parsed.project);
      if (!sameContent(m.merged, current)) {
        current = m.merged;
        mergedFrom.push(parsed.participant?.name || name);
      }
      conflicts.push(...m.conflicts);
    }
    await bases.save(name, parsed.project);
    next.peers[name] = {
      file: name,
      lastModified: fileInfo.lastModified,
      size: fileInfo.size,
      participantName: parsed.participant?.name || name.replace(FOLDER_EXT, ''),
      participantId: parsed.participant?.id ?? null,
      projectName: parsed.project.name,
      writtenAt: parsed.writtenAt,
    };
  }

  // Dateien, die nicht mehr im Ordner liegen, vergessen
  for (const name of Object.keys(next.peers)) {
    if (!seen.has(name)) {
      delete next.peers[name];
      await bases.remove(name);
    }
  }

  // Projekt umbenannt → alte eigene Datei entfernen
  const renamed = !!state.ownFile && state.ownFile !== own;
  if (renamed) {
    try {
      await dir.removeEntry(state.ownFile!);
    } catch {
      /* existiert nicht mehr */
    }
  }

  const changed = !lastWritten || !sameContent(current, lastWritten);
  let wrote = false;
  if (changed || !ownExists || renamed) {
    const { refs } = await ensureTexts(dir, current);
    await writeFile(dir, own, serializeFolderFile(current, participant, refs));
    wrote = true;
  }
  next.ownFile = own;
  next.lastSyncAt = Date.now();
  return { project: current, state: next, mergedFrom, conflicts, wrote, unreadable, otherProjects };
}

/* ------------------------------------------------------------------ */
/* Projekte im Ordner finden (zum Öffnen)                              */
/* ------------------------------------------------------------------ */

export interface FolderProject {
  projectId: ID;
  name: string;
  files: { file: string; participantName: string; lastModified: number; project: Project }[];
}

export async function scanFolderProjects(dir: DirLike): Promise<{ projects: FolderProject[]; unreadable: string[] }> {
  const byId = new Map<ID, FolderProject>();
  const unreadable: string[] = [];
  for await (const [name, entry] of dir.entries()) {
    if (entry.kind !== 'file' || !name.endsWith(FOLDER_EXT) || name.startsWith('.')) continue;
    try {
      const f = await (await dir.getFileHandle(name)).getFile();
      const parsed = await parseFolderFile(await f.text(), textResolver(dir));
      let fp = byId.get(parsed.project.id);
      if (!fp) byId.set(parsed.project.id, (fp = { projectId: parsed.project.id, name: parsed.project.name, files: [] }));
      fp.files.push({ file: name, participantName: parsed.participant?.name ?? name, lastModified: f.lastModified, project: parsed.project });
    } catch {
      unreadable.push(name);
    }
  }
  const projects = Array.from(byId.values());
  for (const p of projects) {
    p.files.sort((a, b) => b.lastModified - a.lastModified);
    p.name = p.files[0].project.name;
  }
  projects.sort((a, b) => b.files[0].lastModified - a.files[0].lastModified);
  return { projects, unreadable };
}

/**
 * Baut aus allen Dateien eines Projekts im Ordner einen gemeinsamen Stand
 * (neueste Datei als Ausgang, die übrigen werden vereinigt).
 */
export function combineFolderProject(fp: FolderProject): Project {
  let current = fp.files[0].project;
  for (const f of fp.files.slice(1)) current = mergeProjects(null, current, f.project).merged;
  return current;
}
