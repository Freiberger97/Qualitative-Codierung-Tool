import type { ID, Project } from '../model/types';
import { mergeProjects, sameContent, type MergeConflict } from '../model/merge';
import { parseProjectFile } from './projectFile';
import { nowIso } from '../model/ids';
import { hashCache, sha256 } from './hash';
import { DecryptError, encryptText, isEnvelope, LockedError, macHex, parseEnvelope, decryptEnvelope } from './crypto';
import { getKeys } from './keystore';
import { acceptsPlaintext, keysFor, openSealed, sealForProject } from './secure';
import { carryTombstones, hasNewTombstones, sameTombstones } from '../model/tombstones';
import { t as tr } from '../i18n';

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
  /** Dokument-ID → SHA-256 des Textes (Datei TEXT_DIR/<hash>.txt) bzw. HMAC (TEXT_DIR/<hmac>.enc) */
  textRefs?: Record<ID, string>;
  /** Texte liegen verschlüsselt im Unterordner */
  textsEncrypted?: boolean;
}

/** Unterordner für Dokumenttexte – jeder Text liegt dort genau einmal, benannt nach seinem Inhalt. */
export const TEXT_DIR = 'qualicode-texte';

/** Personendatei; mit `textRefs` ohne eingebettete Texte (klein, wird jede Minute geschrieben). */
export function serializeFolderFile(project: Project, participant: Participant, textRefs?: Record<ID, string>, textsEncrypted = false): string {
  const p: Project = textRefs
    ? { ...project, documents: Object.fromEntries(Object.entries(project.documents).map(([id, d]) => [id, { ...d, text: '' }])) }
    : project;
  const f: FolderFile = { format: 'qualicode-project', version: textRefs ? 2 : 1, exportedAt: nowIso(), participant, project: p };
  if (textRefs) f.textRefs = textRefs;
  if (textsEncrypted) f.textsEncrypted = true;
  return JSON.stringify(f);
}

/** Wie serializeFolderFile, aber verschlüsselt, wenn das Projekt verschlüsselt ist. */
export async function sealFolderFile(project: Project, participant: Participant, textRefs?: Record<ID, string>): Promise<string> {
  return sealForProject(project, serializeFolderFile(project, participant, textRefs, !!project.encryption && !!textRefs));
}

export interface ParsedFolderFile {
  project: Project;
  participant: Participant | null;
  writtenAt: string | null;
  /** Datei lag unverschlüsselt vor */
  plain: boolean;
  /** Namen der Textdateien im Unterordner, auf die diese Datei verweist */
  textFiles: string[];
}

export class MissingTextError extends Error {
  constructor(hash: string) {
    super(tr('Text {0}… ist noch nicht im Ordner angekommen', [hash.slice(0, 8)]));
    this.name = 'MissingTextError';
  }
}

/**
 * Liest eine Personendatei. Verweise auf Texte werden über `resolveText`
 * aufgelöst (vor der Prüfung der Segmentgrenzen!). Fehlt ein Text – etwa weil
 * das Sync-Programm ihn noch nicht übertragen hat –, wird MissingTextError geworfen.
 */
export async function parseFolderFile(
  text: string,
  resolveText?: (ref: string, encrypted: boolean) => Promise<string | null>,
): Promise<ParsedFolderFile> {
  let raw: Partial<FolderFile> | null;
  const textFiles: string[] = [];
  const plain = await openSealed(text); // LockedError, wenn der Schlüssel fehlt
  try {
    raw = JSON.parse(plain);
  } catch {
    throw new Error(tr("Keine gültige Projektdatei (unvollständig übertragen?)"));
  }
  if (raw?.textRefs && raw.project?.documents) {
    if (!resolveText) throw new Error(tr("Texte im Unterordner können ohne Ordnerzugriff nicht gelesen werden"));
    for (const [docId, hash] of Object.entries(raw.textRefs)) {
      const doc = raw.project.documents[docId];
      textFiles.push(`${hash}${raw.textsEncrypted ? '.enc' : '.txt'}`);
      if (!doc) continue;
      const t = await resolveText(hash, !!raw.textsEncrypted);
      if (t === null) throw new MissingTextError(hash);
      doc.text = t;
    }
  }
  const project = parseProjectFile(JSON.stringify(raw), false);
  let participant: Participant | null = null;
  if (raw?.participant?.id && typeof raw.participant.name === 'string') participant = { id: String(raw.participant.id), name: raw.participant.name };
  return { project, participant, writtenAt: typeof raw?.exportedAt === 'string' ? raw.exportedAt : null, plain: !isEnvelope(text), textFiles };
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

export function textResolver(dir: DirLike): (ref: string, encrypted?: boolean) => Promise<string | null> {
  let sub: Promise<DirLike | null> | null = null;
  return async (ref, encrypted = false) => {
    const cached = textCache.get(ref);
    if (cached !== undefined) return cached;
    sub ??= textDir(dir, false);
    const d = await sub;
    if (!d) return null;
    let content: string;
    try {
      const f = await (await d.getFileHandle(`${ref}${encrypted ? '.enc' : '.txt'}`)).getFile();
      content = await f.text();
    } catch {
      return null;
    }
    if (!encrypted) {
      // nur vollständig übertragene Texte übernehmen
      if ((await sha256(content)) !== ref) return null;
      textCache.set(ref, content);
      return content;
    }
    const env = parseEnvelope(content);
    if (!env) return null; // unvollständig übertragen
    const keys = await getKeys(env.keyId);
    if (!keys) throw new LockedError(env.keyId, env.kdf);
    try {
      const t = await decryptEnvelope(env, keys);
      if ((await macHex(keys, t)) !== ref) return null;
      textCache.set(ref, t);
      return t;
    } catch (e) {
      if (e instanceof DecryptError) return null;
      throw e;
    }
  };
}

/** HMAC-Kennungen je (Schlüssel, Dokument, Text) – Berechnung nur bei Änderungen */
const macCache = new Map<string, { text: string; ref: string }>();

/**
 * Schreibt fehlende Texte in den Unterordner und liefert die Verweise je Dokument.
 * Verschlüsselte Projekte: Texte als <HMAC>.enc, sonst <SHA-256>.txt.
 */
async function ensureTexts(
  dir: DirLike,
  project: Project,
): Promise<{ refs: Record<ID, string>; written: number; sub: DirLike; existing: Set<string>; ext: '.enc' | '.txt' }> {
  const keys = await keysFor(project); // LockedError, wenn der Schlüssel fehlt
  const refs: Record<ID, string> = {};
  for (const d of Object.values(project.documents)) {
    if (!keys) refs[d.id] = await hashOf(d.id, d.text);
    else {
      const k = `${keys.keyId}|${d.id}`;
      const c = macCache.get(k);
      if (c && c.text === d.text) refs[d.id] = c.ref;
      else {
        refs[d.id] = await macHex(keys, d.text);
        macCache.set(k, { text: d.text, ref: refs[d.id] });
      }
    }
  }
  const sub = await textDir(dir, true);
  if (!sub) throw new Error(tr("Unterordner „{0}“ konnte nicht angelegt werden", [TEXT_DIR]));
  const existing = new Set<string>();
  for await (const [name] of sub.entries()) existing.add(name);
  const ext = keys ? '.enc' : '.txt';
  let written = 0;
  for (const d of Object.values(project.documents)) {
    const name = `${refs[d.id]}${ext}`;
    if (existing.has(name)) continue;
    await writeFile(sub, name, keys ? await encryptText(keys, project.encryption!.kdf, d.text) : d.text);
    existing.add(name);
    textCache.set(refs[d.id], d.text);
    written++;
  }
  return { refs, written, sub, existing, ext };
}

/** So lange bleibt ein Text liegen, auf den (noch) keine Projektdatei verweist – das Sync-Programm kann ihn vor der Projektdatei liefern. */
const TEXT_GRACE_MS = 24 * 3600_000;

/**
 * Räumt den Text-Unterordner auf: Texte, auf die keine Projektdatei mehr verweist
 * (frühere Fassungen, gelöschte Dokumente), werden entfernt. In einem verschlüsselten
 * Projekt verschwinden unverschlüsselte Texte sofort, alles andere nach einer Schonfrist.
 *
 * Die Schonfrist zählt ab dem Zeitpunkt, zu dem DIESES Gerät den Text zum ersten Mal ohne
 * Verweis gesehen hat (`orphans`) – nicht ab dem Änderungszeitpunkt der Datei: Sync-Programme
 * übernehmen den Zeitpunkt der Quelle, ein eben angekommener Text kann also „alt“ aussehen,
 * und die zugehörige Projektdatei kommt womöglich erst später an.
 */
async function cleanTexts(
  sub: DirLike,
  existing: Set<string>,
  referenced: Set<string>,
  encrypted: boolean,
  now: number,
  orphans: Record<string, number>,
): Promise<Record<string, number>> {
  const next: Record<string, number> = {};
  for (const name of existing) {
    if (referenced.has(name) || !/\.(txt|enc)$/.test(name)) continue;
    if (!(encrypted && name.endsWith('.txt'))) {
      const since = orphans[name] ?? now;
      if (now - since < TEXT_GRACE_MS) {
        next[name] = since;
        continue;
      }
    }
    try {
      await sub.removeEntry(name);
    } catch {
      /* schon entfernt */
    }
  }
  return next;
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
  /**
   * Datei wird nicht zusammengeführt: `superseded` – von derselben Person liegt eine neuere Datei
   * vor (z. B. nach Umbenennen des Projekts); `plaintext` – unverschlüsselt, obwohl das Projekt
   * verschlüsselt ist.
   */
  ignored?: 'superseded' | 'plaintext';
  /** Textdateien im Unterordner, auf die diese Datei verweist (fürs Aufräumen) */
  textFiles?: string[];
}

export interface FolderSyncState {
  projectId: ID;
  /** zuletzt geschriebene eigene Datei (für Umbenennungen) */
  ownFile: string | null;
  /** zuletzt gelesene Fassung der Dateien anderer */
  peers: Record<string, PeerInfo>;
  lastSyncAt: number | null;
  /** Ausgangsstände, deren Datei gerade fehlt: Schlüssel → seit wann (ms). Sie bleiben vorerst erhalten. */
  gone?: Record<string, number>;
  /** Texte ohne Verweis: Dateiname → seit wann dieses Gerät sie so sieht (Schonfrist beim Aufräumen) */
  orphans?: Record<string, number>;
}

/** Schlüssel des Ausgangsstands: je Person (übersteht Umbenennungen der Datei), sonst je Dateiname */
export const baseKeyOf = (p: Pick<PeerInfo, 'participantId' | 'file'>) => (p.participantId ? `p:${p.participantId}` : p.file);

/** Fehlt die Datei einer Person so lange, wird ihr Ausgangsstand verworfen. */
const BASE_KEEP_MS = 90 * 24 * 3600_000;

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
  /** verschlüsselte Dateien, für die auf diesem Gerät das Passwort fehlt */
  locked: { file: string; keyId: string; kdf: LockedError['kdf'] }[];
  /** eigene Datei nicht geschrieben, weil das Passwort fehlt */
  writeBlocked: boolean;
  /** unverschlüsselte Dateien, die für das verschlüsselte Projekt nicht gelten */
  plaintextIgnored: string[];
  /**
   * Schreibt die neuen Ausgangsstände fest. Erst aufrufen, wenn `project` sicher
   * gespeichert ist – sonst sähe der nächste Abgleich die übernommenen Änderungen
   * als „hier gelöscht“ an. Ohne `deferCommit` ist das bereits geschehen.
   */
  commit(): Promise<void>;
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
  opts: { deferCommit?: boolean; now?: number } = {},
): Promise<FolderSyncResult> {
  const now = opts.now ?? Date.now();
  const next: FolderSyncState = { ...state, peers: { ...state.peers }, gone: { ...state.gone } };
  const own = ownFileName(local, participant);
  const ownSlug = `${slugify(local.name)}.`;
  const mergedFrom: string[] = [];
  const conflicts: MergeConflict[] = [];
  const unreadable: string[] = [];
  const otherProjects: string[] = [];
  const plaintextIgnored: string[] = [];
  const locked: FolderSyncResult['locked'] = [];
  // Sicherheitsnetz: was seit dem letzten Schreiben verschwunden ist, bekommt eine Löschmarke
  // (nur ein Stand DESSELBEN Projekts – sonst gälte alles aus dem anderen Projekt als gelöscht)
  let current = lastWritten && lastWritten.id === local.id ? carryTombstones(lastWritten, local, { now }) : local;
  let ownExists = false;
  const seen = new Set<string>();
  const resolve = textResolver(dir);
  /** Textdateien, auf die Dateien ANDERER Projekte im selben Ordner verweisen */
  const foreignTexts = new Set<string>();

  // 1. Dateien sichten: Unverändertes überspringen, Geändertes lesen
  interface Candidate {
    name: string;
    info: PeerInfo;
    parsed: ParsedFolderFile;
  }
  const candidates: Candidate[] = [];
  for await (const [name, entry] of dir.entries()) {
    if (entry.kind !== 'file' || !name.endsWith(FOLDER_EXT) || name.startsWith('.')) continue;
    if (name === own) {
      ownExists = true;
      continue;
    }
    if (name === state.ownFile) continue; // eigene alte Datei (wird unten entfernt)
    let fileInfo: { text(): Promise<string>; lastModified: number; size: number };
    try {
      fileInfo = await (await dir.getFileHandle(name)).getFile();
    } catch {
      unreadable.push(name);
      continue;
    }
    const prev = next.peers[name];
    // (Einträge älterer Fassungen ohne Textverweise einmal neu lesen)
    if (prev && prev.lastModified === fileInfo.lastModified && prev.size === fileInfo.size && prev.textFiles) {
      seen.add(name);
      continue;
    }
    let parsed: ParsedFolderFile;
    try {
      parsed = await parseFolderFile(await fileInfo.text(), resolve);
    } catch (e) {
      if (e instanceof LockedError) locked.push({ file: name, keyId: e.keyId, kdf: e.kdf });
      // sonst unvollständig übertragen oder keine Projektdatei – beim nächsten Durchlauf erneut versuchen
      else unreadable.push(name);
      if (prev) seen.add(name); // bisherigen Stand und Ausgangsstand behalten
      continue;
    }
    if (parsed.project.id !== local.id) {
      otherProjects.push(name);
      for (const f of parsed.textFiles) foreignTexts.add(f);
      continue;
    }
    if (parsed.participant?.id === participant.id) {
      // eigene Datei unter altem Namen (z. B. nach Umbenennen auf anderem Weg) – nicht einlesen
      continue;
    }
    seen.add(name);
    candidates.push({
      name,
      parsed,
      info: {
        file: name,
        lastModified: fileInfo.lastModified,
        size: fileInfo.size,
        participantName: parsed.participant?.name || name.replace(FOLDER_EXT, ''),
        participantId: parsed.participant?.id ?? null,
        projectName: parsed.project.name,
        writtenAt: parsed.writtenAt,
        textFiles: parsed.textFiles,
      },
    });
  }

  // Unverschlüsselte Dateien eines verschlüsselten Projekts gelten nicht – auch nicht als „neueste Datei“ einer Person
  for (const c of candidates) {
    if (c.parsed.plain && !(await acceptsPlaintext(current, c.parsed.project))) c.info = { ...c.info, ignored: 'plaintext' };
  }

  // 2. Je Person gilt nur die neueste Datei (nach Umbenennen des Projekts liegen kurz zwei im Ordner)
  const newest = new Map<string, string>();
  const stamp = (p: PeerInfo) => p.writtenAt ?? '';
  const consider = (p: PeerInfo) => {
    if (!p.participantId || p.ignored === 'plaintext') return;
    const cur = newest.get(p.participantId);
    const curInfo = cur === undefined ? undefined : (candidates.find((c) => c.name === cur)?.info ?? next.peers[cur]);
    if (!curInfo || stamp(p) > stamp(curInfo) || (stamp(p) === stamp(curInfo) && p.file > curInfo.file)) newest.set(p.participantId, p.file);
  };
  for (const name of seen) if (next.peers[name] && !candidates.some((c) => c.name === name)) consider(next.peers[name]);
  for (const c of candidates) consider(c.info);
  for (const name of seen) {
    const cand = candidates.find((c) => c.name === name);
    const p = cand?.info ?? next.peers[name];
    if (!p?.participantId || p.ignored === 'plaintext') continue;
    const superseded = newest.get(p.participantId) !== name;
    if (superseded === (p.ignored === 'superseded')) continue;
    const updated: PeerInfo = { ...p, ignored: superseded ? 'superseded' : undefined };
    if (cand) cand.info = updated;
    else next.peers[name] = updated;
  }

  // 3. Zusammenführen. Ausgangsstände werden nur vorgemerkt und erst am Ende festgeschrieben.
  const baseSaves = new Map<string, Project>();
  const baseRemovals = new Set<string>();
  // verschlüsselte Dateien zuerst: schaltet eine davon die Verschlüsselung ein, gelten Klartextdateien danach nicht mehr
  candidates.sort((a, b) => Number(a.parsed.plain) - Number(b.parsed.plain) || a.name.localeCompare(b.name));
  for (const c of candidates) {
    const { name, parsed, info } = c;
    if (info.ignored === 'superseded') {
      next.peers[name] = info;
      continue;
    }
    if (info.ignored === 'plaintext' || (parsed.plain && !(await acceptsPlaintext(current, parsed.project)))) {
      // unverschlüsselt, obwohl das Projekt verschlüsselt ist: weder Inhalt noch „unverschlüsselt“ übernehmen
      next.peers[name] = { ...info, ignored: 'plaintext' };
      plaintextIgnored.push(info.participantName);
      continue;
    }
    const key = baseKeyOf(info);
    let base = baseSaves.get(key) ?? (await bases.load(key)) ?? null;
    if (!base && key !== name) {
      // Ausgangsstand aus der Zeit, als er noch je Dateiname abgelegt wurde
      base = (await bases.load(name)) ?? null;
      if (base) baseRemovals.add(name);
    }
    if (!sameContent(parsed.project, current) || hasNewTombstones(parsed.project.deleted, current, now)) {
      const m = mergeProjects(base, current, parsed.project);
      if (!sameContent(m.merged, current)) {
        current = m.merged;
        mergedFrom.push(parsed.participant?.name || name);
      } else if (!sameTombstones(m.merged.deleted, current.deleted)) {
        current = m.merged; // nur neue Löschmarken: still übernehmen (und mit der eigenen Datei weitergeben)
      }
      conflicts.push(...m.conflicts);
    }
    baseSaves.set(key, parsed.project);
    next.peers[name] = info;
  }

  // Dateien, die nicht mehr im Ordner liegen: aus der Liste nehmen, den Ausgangsstand aber vorerst
  // behalten – eine Datei kann kurz fehlen (Umbenennen, Störung beim Auflisten, Sync-Programm).
  const gone = next.gone!;
  for (const [name, p] of Object.entries(next.peers)) {
    if (seen.has(name)) continue;
    delete next.peers[name];
    gone[baseKeyOf(p)] ??= now;
  }
  const presentKeys = new Set(Object.values(next.peers).map(baseKeyOf));
  for (const [key, since] of Object.entries(gone)) {
    if (presentKeys.has(key)) delete gone[key];
    else if (now - since > BASE_KEEP_MS) {
      delete gone[key];
      baseRemovals.add(key);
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

  // auch neue Löschmarken allein sind ein Grund, die eigene Datei zu schreiben
  const changed = !lastWritten || !sameContent(current, lastWritten) || !sameTombstones(current.deleted, lastWritten.deleted);
  let wrote = false;
  let writeBlocked = false;
  // Hat jemand das Projekt verschlüsselt und hier fehlt noch das Passwort, darf dieser Rechner
  // nicht weiter Klartext in den Ordner schreiben.
  // verschlüsselte Datei dieses Projekts? (Name beginnt mit dem Projektnamen – oder gehört einer Person,
  // deren Datei wir schon als zu diesem Projekt gehörig kennen; sie kann das Projekt umbenannt haben)
  const knownPeers = new Set(
    Object.values(state.peers)
      .filter((p) => p.participantId)
      .map((p) => participantSlug({ id: p.participantId!, name: p.participantName })),
  );
  const lockedHere = locked.filter((l) => l.file.startsWith(ownSlug) || knownPeers.has(l.file.split('.').slice(-2, -1)[0] ?? ''));
  if (changed || !ownExists || renamed) {
    if (!current.encryption && lockedHere.length) writeBlocked = true;
    else {
      try {
        const texts = await ensureTexts(dir, current);
        await writeFile(dir, own, await sealFolderFile(current, participant, texts.refs));
        wrote = true;
        // Aufräumen nur, wenn alle Projektdateien im Ordner gelesen werden konnten
        if (!unreadable.length && !locked.length) {
          const referenced = new Set<string>(foreignTexts);
          for (const ref of Object.values(texts.refs)) referenced.add(`${ref}${texts.ext}`);
          // In einem verschlüsselten Projekt hält keine (noch unverschlüsselte) Personendatei Klartext-Texte am Leben
          for (const p of Object.values(next.peers)) {
            for (const f of p.textFiles ?? []) if (!current.encryption || f.endsWith('.enc')) referenced.add(f);
          }
          next.orphans = await cleanTexts(texts.sub, texts.existing, referenced, !!current.encryption, now, state.orphans ?? {}).catch(
            () => state.orphans ?? {},
          );
        }
      } catch (e) {
        if (!(e instanceof LockedError)) throw e;
        // ohne Schlüssel niemals unverschlüsselt schreiben
        writeBlocked = true;
        if (!locked.some((l) => l.keyId === e.keyId)) locked.push({ file: own, keyId: e.keyId, kdf: e.kdf });
      }
    }
  }
  next.ownFile = own;
  next.lastSyncAt = now;
  let committed = false;
  const commit = async () => {
    if (committed) return;
    committed = true;
    for (const [key, p] of baseSaves) await bases.save(key, p);
    for (const key of baseRemovals) if (!baseSaves.has(key)) await bases.remove(key);
  };
  if (!opts.deferCommit) await commit();
  return { project: current, state: next, mergedFrom, conflicts, wrote, unreadable, otherProjects, locked, writeBlocked, plaintextIgnored, commit };
}

/* ------------------------------------------------------------------ */
/* Projekte im Ordner finden (zum Öffnen)                              */
/* ------------------------------------------------------------------ */

export interface FolderProject {
  projectId: ID;
  name: string;
  files: { file: string; participantName: string; participantId: string | null; writtenAt: string | null; plain: boolean; lastModified: number; project: Project }[];
}

export async function scanFolderProjects(
  dir: DirLike,
): Promise<{ projects: FolderProject[]; unreadable: string[]; locked: { file: string; keyId: string; kdf: LockedError['kdf'] }[] }> {
  const byId = new Map<ID, FolderProject>();
  const unreadable: string[] = [];
  const locked: { file: string; keyId: string; kdf: LockedError['kdf'] }[] = [];
  for await (const [name, entry] of dir.entries()) {
    if (entry.kind !== 'file' || !name.endsWith(FOLDER_EXT) || name.startsWith('.')) continue;
    try {
      const f = await (await dir.getFileHandle(name)).getFile();
      const parsed = await parseFolderFile(await f.text(), textResolver(dir));
      let fp = byId.get(parsed.project.id);
      if (!fp) byId.set(parsed.project.id, (fp = { projectId: parsed.project.id, name: parsed.project.name, files: [] }));
      fp.files.push({
        file: name,
        participantName: parsed.participant?.name ?? name,
        participantId: parsed.participant?.id ?? null,
        writtenAt: parsed.writtenAt,
        plain: parsed.plain,
        lastModified: f.lastModified,
        project: parsed.project,
      });
    } catch (e) {
      if (e instanceof LockedError) locked.push({ file: name, keyId: e.keyId, kdf: e.kdf });
      else unreadable.push(name);
    }
  }
  const projects = Array.from(byId.values());
  for (const p of projects) {
    p.files.sort((a, b) => b.lastModified - a.lastModified);
    // In einem verschlüsselten Projekt zählen unverschlüsselte Dateien nicht (alte Fassungen, Untergeschobenes)
    const sealed = p.files.find((f) => !f.plain && f.project.encryption);
    if (sealed) {
      const kept: typeof p.files = [];
      for (const f of p.files) {
        if (!f.plain || (await acceptsPlaintext(sealed.project, f.project))) kept.push(f);
        else unreadable.push(`${f.file} (${tr("unverschlüsselt – ignoriert")})`);
      }
      p.files = kept;
    }
    // je Person nur die neueste Datei
    const newest = new Map<string, string>();
    for (const f of p.files) {
      if (!f.participantId) continue;
      const cur = p.files.find((x) => x.file === newest.get(f.participantId!));
      if (!cur || (f.writtenAt ?? '') > (cur.writtenAt ?? '')) newest.set(f.participantId, f.file);
    }
    p.files = p.files.filter((f) => !f.participantId || newest.get(f.participantId) === f.file);
    p.name = p.files[0].project.name;
  }
  projects.sort((a, b) => b.files[0].lastModified - a.files[0].lastModified);
  return { projects, unreadable, locked };
}

/**
 * Baut aus allen Dateien eines Projekts im Ordner einen gemeinsamen Stand
 * (neueste Datei als Ausgang, die übrigen werden vereinigt). Löschmarken in den
 * Dateien sorgen dafür, dass eine lange liegen gebliebene Datei nichts zurückholt,
 * was die anderen inzwischen gelöscht haben.
 */
export function combineFolderProject(fp: FolderProject): Project {
  let current = fp.files[0].project;
  for (const f of fp.files.slice(1)) current = mergeProjects(null, current, f.project).merged;
  return current;
}
