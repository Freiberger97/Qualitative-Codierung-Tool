import type { ID, Project } from '../model/types';
import { mergeProjects, sameContent, type MergeConflict } from '../model/merge';
import { parseProjectFile } from './projectFile';
import { nowIso } from '../model/ids';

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
  version: number;
  exportedAt: string;
  participant: Participant;
  project: Project;
}

export function serializeFolderFile(project: Project, participant: Participant): string {
  const f: FolderFile = { format: 'qualicode-project', version: 1, exportedAt: nowIso(), participant, project };
  return JSON.stringify(f);
}

export interface ParsedFolderFile {
  project: Project;
  participant: Participant | null;
  writtenAt: string | null;
}

export function parseFolderFile(text: string): ParsedFolderFile {
  const project = parseProjectFile(text, false);
  let participant: Participant | null = null;
  let writtenAt: string | null = null;
  try {
    const raw = JSON.parse(text);
    if (raw?.participant?.id && typeof raw.participant.name === 'string') participant = { id: String(raw.participant.id), name: raw.participant.name };
    writtenAt = typeof raw?.exportedAt === 'string' ? raw.exportedAt : null;
  } catch {
    /* bereits von parseProjectFile geprüft */
  }
  return { project, participant, writtenAt };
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
      parsed = parseFolderFile(await fileInfo.text());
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
    await writeFile(dir, own, serializeFolderFile(current, participant));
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
      const parsed = parseFolderFile(await f.text());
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
